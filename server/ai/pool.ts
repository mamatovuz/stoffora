import { randomUUID } from "node:crypto";
import { readDb, updateDb } from "../../lib/store";
import type { AiConfig, AiProvider } from "../../lib/ai/types";
import type { Database } from "../../lib/types";
import { DEFAULT_COMPANY_MONTHLY_TOKENS, type PlatformAiCredential } from "../../lib/support/types";
import { callProvider, providerDefaults, type ProviderOptions, type ProviderResult } from "./providers";

/*
 * AI tokenlarini tanlash tartibi (kam token, uzluksiz ishlash):
 *   1) mijozning o‘z tokenlari (Groq / Gemini / OpenAI / Claude) — kompaniya limiti tugamagan bo‘lsa;
 *   2) token yo‘q, ishlamadi yoki limit tugagan bo‘lsa — Staffora tokenlari (platforma zaxirasi),
 *      kompaniyaning oylik ulushi doirasida.
 * Har bir so‘rov aiUsageLogs’ga «source» bilan yoziladi — super admin kimning tokeni ketganini ko‘radi.
 */

type Message = Parameters<typeof callProvider>[1][number];
export type AiCallResult = ProviderResult & { provider: AiProvider; source: "CLIENT" | "PLATFORM" };
type Credential = NonNullable<AiConfig["credentials"]>[number];

const now = () => new Date().toISOString();
const tokens = (rows: Database["aiUsageLogs"]) => rows.reduce((sum, x) => sum + x.inputTokens + x.outputTokens, 0);

/** Platforma kalitlari: super admin kiritganlari + STAFFORA_AI_API_KEY (OpenAI) bo‘lsa. */
export function platformCredentials(db: Pick<Database, "platformSettings">): (PlatformAiCredential | { id: "env"; provider: "STAFFORA"; model: string })[] {
  const saved = (db.platformSettings?.ai?.credentials || []).filter((x) => x.active).sort((a, b) => Number(a.lastTestOk === false) - Number(b.lastTestOk === false));
  const env = process.env.STAFFORA_AI_API_KEY ? [{ id: "env" as const, provider: "STAFFORA" as const, model: providerDefaults.STAFFORA[0] }] : [];
  return [...saved, ...env];
}

export const platformAllowance = (db: Pick<Database, "platformSettings">) => db.platformSettings?.ai?.companyMonthlyTokens ?? DEFAULT_COMPANY_MONTHLY_TOKENS;

/** Kompaniya shu oyda Staffora tokenidan qancha ishlatgan. */
export function platformUsed(db: Pick<Database, "aiUsageLogs">, companyId: string) {
  const month = now().slice(0, 7);
  return tokens(db.aiUsageLogs.filter((x) => x.companyId === companyId && x.source === "PLATFORM" && x.createdAt.slice(0, 7) === month));
}

/** Mijoz tokenlari uchun kompaniya qo‘ygan kunlik/oylik limit tugaganmi. */
export function clientLimitReached(db: Pick<Database, "aiUsageLogs">, config: AiConfig) {
  const rows = db.aiUsageLogs.filter((x) => x.companyId === config.companyId && x.source !== "PLATFORM");
  const day = now().slice(0, 10);
  if (config.dailyTokenLimit && tokens(rows.filter((x) => x.createdAt.slice(0, 10) === day)) >= config.dailyTokenLimit) return "daily" as const;
  if (config.monthlyTokenLimit && tokens(rows.filter((x) => x.createdAt.slice(0, 7) === day.slice(0, 7))) >= config.monthlyTokenLimit) return "monthly" as const;
  return null;
}

/** Kompaniya Staffora zaxirasidan foydalana oladimi (kalit bor, yoqilgan, ulush tugamagan). */
export function platformAvailableFor(db: Pick<Database, "platformSettings" | "aiUsageLogs">, companyId: string) {
  if (db.platformSettings?.ai?.fallbackEnabled === false) return false;
  if (!platformCredentials(db).length) return false;
  const allowance = platformAllowance(db);
  return allowance > 0 && platformUsed(db, companyId) < allowance;
}

export function clientCredentials(config: AiConfig): Credential[] {
  const rows = config.credentials?.length
    ? config.credentials
    : config.apiKeyEnc && config.provider !== "STAFFORA"
      ? [{ id: "legacy", provider: config.provider, model: config.model, keyEnc: config.apiKeyEnc, keyHint: config.apiKeyHint || "••••", active: true, createdAt: config.updatedAt }]
      : [];
  return rows.filter((x) => x.active).sort((a, b) => Number(a.lastTestOk === false) - Number(b.lastTestOk === false));
}

const asConfig = (base: Pick<AiConfig, "companyId">, provider: AiProvider, model: string, keyEnc?: string): AiConfig => ({
  id: "call",
  companyId: base.companyId,
  enabled: true,
  provider,
  model,
  apiKeyEnc: keyEnc,
  responseLanguage: "uz",
  voiceEnabled: false,
  updatedAt: now(),
  updatedBy: "ai",
});

async function markClient(configId: string, credentialId: string, ok: boolean, error?: string, model?: string) {
  if (credentialId === "legacy") return;
  await updateDb((db) => {
    const credential = db.aiConfigs.find((x) => x.id === configId)?.credentials?.find((x) => x.id === credentialId);
    if (!credential) return;
    credential.lastTestAt = now();
    credential.lastTestOk = ok;
    credential.lastError = ok ? undefined : error?.slice(0, 240);
    if (ok && model) credential.model = model;
  });
}

export async function markPlatform(credentialId: string, ok: boolean, error?: string, model?: string) {
  if (credentialId === "env") return;
  await updateDb((db) => {
    const credential = db.platformSettings?.ai?.credentials?.find((x) => x.id === credentialId);
    if (!credential) return;
    credential.lastTestAt = now();
    credential.lastTestOk = ok;
    credential.lastError = ok ? undefined : error?.slice(0, 240);
    if (ok && model) credential.model = model;
  });
}

/** Faqat Staffora tokenlari bilan (support bot, zaxira). */
export async function callPlatform(companyId: string, messages: Message[], options: ProviderOptions = {}): Promise<AiCallResult> {
  const credentials = platformCredentials(await readDb());
  if (!credentials.length) throw Object.assign(new Error("Staffora AI tokeni sozlanmagan (Super admin → Staffora AI)."), { status: 503, code: "AI_PLATFORM_MISSING" });
  let last: unknown;
  for (const credential of credentials) {
    try {
      const config = asConfig({ companyId }, credential.provider, credential.model, "keyEnc" in credential ? credential.keyEnc : undefined);
      const result = await callProvider(config, messages, options);
      await markPlatform(credential.id, true, undefined, result.model);
      return { ...result, provider: credential.provider, source: "PLATFORM" };
    } catch (error) {
      last = error;
      await markPlatform(credential.id, false, error instanceof Error ? error.message : "Provider xatosi");
    }
  }
  throw last;
}

/** Super admin: Staffora tokenlarini sinash (bittasi yoki hammasi) — juda qisqa so‘rov bilan. */
export async function testPlatformCredentials(credentialId?: string) {
  const list = platformCredentials(await readDb()).filter((x) => !credentialId || x.id === credentialId);
  const results: { id: string; provider: AiProvider; ok: boolean; model?: string; error?: string }[] = [];
  for (const credential of list) {
    try {
      const config = asConfig({ companyId: "__platform_test__" }, credential.provider, credential.model, "keyEnc" in credential ? credential.keyEnc : undefined);
      const result = await callProvider(config, [{ role: "user", content: "OK deb javob bering." }], { maxTokens: 16 });
      await markPlatform(credential.id, true, undefined, result.model);
      results.push({ id: credential.id, provider: credential.provider, ok: true, model: result.model });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Provider xatosi";
      await markPlatform(credential.id, false, message);
      results.push({ id: credential.id, provider: credential.provider, ok: false, error: message.slice(0, 240) });
    }
  }
  return results;
}

/**
 * Kompaniya uchun AI chaqiruvi: mijoz tokenlari → (bo‘lmasa / ishlamasa / limit) → Staffora zaxirasi.
 * Hammasi tugasa — tushunarli xato (429 limit yoki 409 token yo‘q).
 */
export async function callCompanyAi(config: AiConfig, messages: Message[], options: ProviderOptions = {}): Promise<AiCallResult> {
  const db = await readDb();
  const limit = clientLimitReached(db, config);
  const own = limit ? [] : clientCredentials(config);
  let last: unknown;
  for (const credential of own) {
    try {
      const result = await callProvider(asConfig(config, credential.provider, credential.model, credential.keyEnc), messages, options);
      await markClient(config.id, credential.id, true, undefined, result.model);
      return { ...result, provider: credential.provider, source: "CLIENT" };
    } catch (error) {
      last = error;
      await markClient(config.id, credential.id, false, error instanceof Error ? error.message : "Provider xatosi");
    }
  }
  if (platformAvailableFor(db, config.companyId)) return callPlatform(config.companyId, messages, options);
  if (limit) throw Object.assign(new Error(limit === "daily" ? "Staffora AI kunlik token limiti tugagan." : "Staffora AI oylik token limiti tugagan."), { status: 429, code: limit === "daily" ? "AI_DAILY_LIMIT" : "AI_MONTHLY_LIMIT" });
  if (last) throw last;
  throw Object.assign(new Error("AI token topilmadi. Sozlamalardan token kiriting."), { status: 409, code: "AI_KEY_MISSING" });
}

/** Foydalanish jurnali (har bir model chaqiruvidan keyin). */
export async function logUsage(input: { companyId: string; userId: string; channel: "WEB" | "TELEGRAM" | "SUPPORT"; result: AiCallResult }) {
  await updateDb((db) =>
    db.aiUsageLogs.push({
      id: randomUUID(),
      companyId: input.companyId,
      userId: input.userId,
      provider: input.result.provider,
      model: input.result.model,
      inputTokens: input.result.inputTokens,
      outputTokens: input.result.outputTokens,
      estimatedCostMicros: 0,
      channel: input.channel,
      source: input.result.source,
      createdAt: now(),
    }),
  );
}
