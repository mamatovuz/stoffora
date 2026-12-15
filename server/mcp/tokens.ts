import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Database, Role } from "../../lib/types";
import type { McpConfig, McpScope, McpToken } from "../../lib/mcp/types";
import { companyModuleEnabled } from "../modules";

/*
 * MCP tokenlari: asl qiymat faqat bir marta qaytariladi, bazada — SHA-256 xeshi.
 *   stf_pat_…  shaxsiy token (Claude Desktop, Claude Code, Cursor)
 *   stf_oat_…  OAuth kirish tokeni (1 soat)
 *   stf_ort_…  OAuth yangilash tokeni (30 kun, har ishlatilganda almashtiriladi)
 */

export const ACCESS_TTL_SECONDS = 3600;
export const REFRESH_TTL_DAYS = 30;
export const CODE_TTL_SECONDS = 300;
/** Kompaniya bo‘yicha saqlanadigan oxirgi chaqiruvlar soni. */
export const CALL_LOG_LIMIT = 500;

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();
const random = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function mintToken(kind: "pat" | "oat" | "ort" | "code" | "client" | "secret") {
  const value = kind === "client" ? `stf_cli_${random(18)}` : `stf_${kind === "code" ? "cod" : kind === "secret" ? "sec" : kind}_${random()}`;
  return { value, hash: sha256(value), prefix: value.slice(0, 14) };
}

/** Uzunligi teng bo‘lmasa ham vaqt bo‘yicha xavfsiz solishtirish. */
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(sha256(a));
  const y = Buffer.from(sha256(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** PKCE S256: base64url(sha256(verifier)) === challenge. */
export function pkceMatches(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return safeEqual(createHash("sha256").update(verifier).digest("base64url"), challenge);
}

export const scopeLabel: Record<McpScope, string> = { read: "Faqat o‘qish", write: "O‘qish va o‘zgartirish" };

/** OAuth `scope` qatoridan: «write» bo‘lsa — write, aks holda read. */
export function parseScope(scope?: string | null): McpScope {
  return (scope || "").split(/[\s,]+/).some((s) => s === "write" || s === "mcp:write" || s === "staffora.write") ? "write" : "read";
}

export function mcpConfigOf(db: Database, companyId: string): McpConfig {
  return db.mcpConfigs.find((c) => c.companyId === companyId) || { id: "", companyId, enabled: true, allowWrite: true, updatedAt: "", updatedBy: "" };
}

/** MCP’dan foydalana oladigan rollar (xodim emas — xodimlar Mini App / mobil ilovadan foydalanadi). */
export const MCP_ROLES: readonly Role[] = ["COMPANY_OWNER", "HR_ADMIN", "HR_MANAGER", "FINANCE", "IT_ADMIN", "BRANCH_MANAGER"];

export type McpIdentity = {
  token: McpToken;
  user: Database["users"][number];
  companyId: string;
  companyName: string;
  /** Kompaniya sozlamasi bilan cheklangan amaldagi ruxsat. */
  scope: McpScope;
};

export type McpAuthFailure = { status: 401 | 403; error: string; message: string };

/**
 * Bearer token → foydalanuvchi va kompaniya. Har chaqiruvda qayta tekshiriladi: token bekor
 * qilinmagan, muddati o‘tmagan; foydalanuvchi bloklanmagan; kompaniyaga hali ham kira oladi;
 * kompaniyada MCP yoqilgan.
 */
export function resolveToken(db: Database, raw: string | undefined, now = nowIso()): McpIdentity | McpAuthFailure {
  if (!raw || !/^stf_(pat|oat)_[A-Za-z0-9_-]{20,}$/.test(raw)) return { status: 401, error: "invalid_token", message: "Token topilmadi yoki noto‘g‘ri." };
  const hash = sha256(raw);
  const token = db.mcpTokens.find((t) => t.tokenHash === hash);
  if (!token || token.revokedAt) return { status: 401, error: "invalid_token", message: "Token bekor qilingan yoki mavjud emas." };
  if (token.expiresAt && token.expiresAt <= now) return { status: 401, error: "invalid_token", message: "Token muddati tugagan." };
  const user = db.users.find((u) => u.id === token.userId);
  if (!user || user.blockedAt) return { status: 401, error: "invalid_token", message: "Foydalanuvchi bloklangan yoki o‘chirilgan." };
  if (!MCP_ROLES.includes(user.role)) return { status: 403, error: "insufficient_scope", message: "Bu rol MCP orqali ulana olmaydi." };
  const allowed = token.companyId === user.companyId || Boolean(user.extraCompanyIds?.includes(token.companyId));
  const company = db.companies.find((c) => c.id === token.companyId);
  if (!allowed || !company || company.archive) return { status: 403, error: "insufficient_scope", message: "Kompaniyaga kirish huquqi yo‘q." };
  if (company.status === "SUSPENDED") return { status: 403, error: "insufficient_scope", message: "Kompaniya to‘xtatilgan." };
  if (!companyModuleEnabled(db, company.id, "mcp")) return { status: 403, error: "insufficient_scope", message: "«AI ulanishlar (MCP)» moduli kompaniyangiz uchun yoqilmagan." };
  const config = mcpConfigOf(db, company.id);
  if (!config.enabled) return { status: 403, error: "insufficient_scope", message: "Kompaniya administratori MCP ulanishini o‘chirgan." };
  return { token, user, companyId: company.id, companyName: company.name, scope: token.scope === "write" && config.allowWrite ? "write" : "read" };
}

/** Faoliyat jurnali: kompaniya bo‘yicha oxirgi CALL_LOG_LIMIT ta yozuv qoladi. */
export function pushCallLog(db: Database, row: Omit<Database["mcpCallLogs"][number], "id" | "createdAt">) {
  db.mcpCallLogs.unshift({ id: newId(), createdAt: nowIso(), ...row });
  let kept = 0;
  db.mcpCallLogs = db.mcpCallLogs.filter((log) => log.companyId !== row.companyId || ++kept <= CALL_LOG_LIMIT);
}

/** Muddati o‘tgan kodlar va eski bekor qilingan OAuth tokenlarini tozalash (yozishda chaqiriladi). */
export function sweepExpired(db: Database, now = nowIso()) {
  // Ishlatilgan kod muddati tugaguncha qoladi — qayta ishlatilsa, u bilan berilgan token bekor qilinadi.
  db.mcpAuthCodes = db.mcpAuthCodes.filter((c) => c.expiresAt > now);
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  db.mcpTokens = db.mcpTokens.filter((t) => !(t.kind === "OAUTH" && ((t.revokedAt && t.revokedAt < cutoff) || (t.refreshExpiresAt && t.refreshExpiresAt < cutoff))));
}

/** Panelda ko‘rsatish uchun — xeshlarsiz. */
export function publicToken(token: McpToken) {
  const { tokenHash: _t, refreshHash: _r, ...safe } = token;
  return safe;
}
