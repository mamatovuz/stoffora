import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../lib/types";
import type { McpToken } from "../lib/mcp/types";

/*
 * MCP (Claude, ChatGPT va boshqa AI ilovalar ulanishi): token tekshiruvi, OAuth yordamchilari,
 * umumiy API proksisi uchun yo‘l filtri va AI amallarining filial doirasi.
 */

let dir = "";
let store: typeof import("../lib/store");
let tokens: typeof import("../server/mcp/tokens");
let routes: typeof import("../server/mcp/routes");
let server: typeof import("../server/mcp/server");
let landing: typeof import("../server/landing");
let actions: typeof import("../server/ai/actions");

const now = new Date().toISOString();
const later = new Date(Date.now() + 3_600_000).toISOString();
const earlier = new Date(Date.now() - 3_600_000).toISOString();

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "staffora-mcp-"));
  process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
  vi.resetModules();
  store = await import("../lib/store");
  tokens = await import("../server/mcp/tokens");
  routes = await import("../server/mcp/routes");
  server = await import("../server/mcp/server");
  landing = await import("../server/landing");
  actions = await import("../server/ai/actions");
  await store.updateDb((db: Database) => {
    db.companies.push({ id: "c1", name: "Alfa", slug: "alfa", status: "ACTIVE", plan: "Pro", timezone: "Asia/Tashkent", createdAt: now } as Database["companies"][number]);
    db.users.push(
      { id: "u1", companyId: "c1", name: "Owner One", email: "one@test.local", role: "COMPANY_OWNER", passwordHash: "x", createdAt: now } as Database["users"][number],
      { id: "u3", companyId: "c1", name: "Xodim", email: "emp@test.local", role: "EMPLOYEE", passwordHash: "x", createdAt: now } as Database["users"][number],
    );
    db.schedules.push({ id: "11111111-1111-4111-8111-111111111111", companyId: "c1", name: "Asosiy", days: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, enabled: true, start: "09:00", end: "18:00" })), graceMinutes: 0 } as Database["schedules"][number]);
    db.branches.push(
      { id: "22222222-2222-4222-8222-222222222222", companyId: "c1", name: "Markaz", address: "Toshkent", latitude: 41.31, longitude: 69.28, radiusMeters: 150, manager: "", status: "ACTIVE", scheduleId: "11111111-1111-4111-8111-111111111111" } as Database["branches"][number],
      { id: "33333333-3333-4333-8333-333333333333", companyId: "c1", name: "Chilonzor", address: "Toshkent", latitude: 41.28, longitude: 69.2, radiusMeters: 150, manager: "", status: "ACTIVE", scheduleId: "11111111-1111-4111-8111-111111111111" } as Database["branches"][number],
    );
  });
}, 60_000);

afterAll(async () => {
  await store.closeDb().catch(() => undefined);
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows’da fayl band bo‘lishi mumkin — vaqtinchalik papka */
  }
});

/** Har test o‘z nusxasida ishlaydi — readDb keshlangan obyektni qaytaradi. */
const fresh = async () => structuredClone(await store.readDb());

function withToken(db: Database, raw: string, patch: Partial<McpToken> = {}) {
  const token: McpToken = { id: `t-${db.mcpTokens.length + 1}`, companyId: "c1", userId: "u1", kind: "PAT", name: "Test", scope: "write", tokenHash: tokens.sha256(raw), prefix: raw.slice(0, 14), createdAt: now, ...patch };
  db.mcpTokens.push(token);
  return token;
}

describe("MCP: OAuth yordamchilari", () => {
  it("PKCE S256 faqat to‘g‘ri verifier bilan mos keladi", () => {
    const verifier = "a".repeat(20) + "B-._~" + "9".repeat(30);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(tokens.pkceMatches(verifier, challenge)).toBe(true);
    expect(tokens.pkceMatches(verifier + "x", challenge)).toBe(false);
    expect(tokens.pkceMatches("qisqa", createHash("sha256").update("qisqa").digest("base64url"))).toBe(false);
  });

  it("scope: faqat aniq «write» o‘zgartirish huquqini beradi", () => {
    expect(tokens.parseScope("read write")).toBe("write");
    expect(tokens.parseScope("mcp:write")).toBe("write");
    expect(tokens.parseScope("read")).toBe("read");
    expect(tokens.parseScope("writer")).toBe("read");
    expect(tokens.parseScope(undefined)).toBe("read");
  });

  it("tokenlar turiga mos prefiks oladi va faqat xeshi saqlanadi", () => {
    const pat = tokens.mintToken("pat");
    expect(pat.value).toMatch(/^stf_pat_[A-Za-z0-9_-]{40,}$/);
    expect(pat.hash).toBe(tokens.sha256(pat.value));
    expect(pat.hash).not.toContain(pat.value);
    expect(tokens.mintToken("code").value.startsWith("stf_cod_")).toBe(true);
    expect(tokens.mintToken("client").value.startsWith("stf_cli_")).toBe(true);
  });

  it("qaytish manzili: https, mahalliy http yoki ilova sxemasi; xavfli sxemalar yo‘q", () => {
    expect(routes.redirectUriAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(routes.redirectUriAllowed("http://localhost:6274/oauth/callback")).toBe(true);
    expect(routes.redirectUriAllowed("http://127.0.0.1:33418/callback")).toBe(true);
    expect(routes.redirectUriAllowed("cursor://anysphere.cursor-retrieval/oauth/callback")).toBe(true);
    expect(routes.redirectUriAllowed("http://evil.example/callback")).toBe(false);
    expect(routes.redirectUriAllowed("javascript:alert(1)")).toBe(false);
    expect(routes.redirectUriAllowed("data:text/html,hi")).toBe(false);
    expect(routes.redirectUriAllowed("https://claude.ai/cb#frag")).toBe(false);
    expect(routes.redirectUriAllowed("not a url")).toBe(false);
  });

  it("ro‘yxatdagi manzil aniq mos; loopback’da port farqi mumkin (RFC 8252)", () => {
    const client = { redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect", "http://127.0.0.1:5000/callback"] };
    expect(routes.redirectMatches(client, "https://chatgpt.com/connector_platform_oauth_redirect")).toBe(true);
    expect(routes.redirectMatches(client, "https://chatgpt.com/other")).toBe(false);
    expect(routes.redirectMatches(client, "http://127.0.0.1:61234/callback")).toBe(true);
    expect(routes.redirectMatches(client, "http://127.0.0.1:61234/other")).toBe(false);
    expect(routes.redirectMatches(client, "http://localhost:61234/callback")).toBe(false);
    expect(routes.redirectMatches(client, "")).toBe(false);
  });

  it("AI ilova nomi odam o‘qiydigan ko‘rinishda", () => {
    expect(routes.prettyClient("claude-ai")).toBe("Claude");
    expect(routes.prettyClient("claude-code")).toBe("Claude Code");
    expect(routes.prettyClient("openai-mcp")).toBe("ChatGPT");
    expect(routes.prettyClient("Cursor")).toBe("Cursor");
    expect(routes.prettyClient("Visual Studio Code")).toBe("VS Code");
    expect(routes.prettyClient("<script>x")).toBe("scriptx");
    expect(routes.prettyClient("")).toBe("AI ilova");
  });
});

describe("MCP: umumiy API proksisi uchun yo‘l filtri", () => {
  it("o‘qish rejimida faqat GET; yozish rejimida boshqa usullar ham", () => {
    expect(server.apiPathAllowed("/api/employees", "GET", "read")).toBe(true);
    expect(server.apiPathAllowed("/api/employees", "POST", "read")).toBe(false);
    expect(server.apiPathAllowed("/api/employees", "POST", "write")).toBe(true);
  });

  it("kirish, parol, token, MCP va platforma yo‘llari yopiq", () => {
    for (const p of ["/api/auth/login", "/api/mcp/tokens", "/api/oauth/token", "/api/super-admin/companies", "/api/users/1/password", "/api/company/bot/token", "/api/settings/webhooks", "/api/telegram/x", "/api/mini/home"]) {
      expect(server.apiPathAllowed(p, "GET", "write"), p).toBe(false);
    }
  });

  it("yo‘ldan chiqib ketish va g‘alati belgilar rad etiladi", () => {
    expect(server.apiPathAllowed("/api/../admin", "GET", "write")).toBe(false);
    expect(server.apiPathAllowed("/api//employees", "GET", "write")).toBe(false);
    expect(server.apiPathAllowed("/api/employees?x=<y>", "GET", "write")).toBe(false);
    expect(server.apiPathAllowed("/employees", "GET", "write")).toBe(false);
  });
});

describe("MCP: token tekshiruvi", () => {
  it("to‘g‘ri token foydalanuvchi va kompaniyani qaytaradi", async () => {
    const db = await fresh();
    const raw = tokens.mintToken("pat").value;
    withToken(db, raw);
    const result = tokens.resolveToken(db, raw);
    expect("user" in result && result.user.id).toBe("u1");
    expect("scope" in result && result.scope).toBe("write");
  });

  it("noto‘g‘ri, bekor qilingan yoki muddati o‘tgan token — 401", async () => {
    const db = await fresh();
    expect(tokens.resolveToken(db, undefined)).toMatchObject({ status: 401 });
    expect(tokens.resolveToken(db, "Bearer something")).toMatchObject({ status: 401 });
    expect(tokens.resolveToken(db, tokens.mintToken("pat").value)).toMatchObject({ status: 401 });
    const revoked = tokens.mintToken("pat").value;
    withToken(db, revoked, { revokedAt: now });
    expect(tokens.resolveToken(db, revoked)).toMatchObject({ status: 401 });
    const expired = tokens.mintToken("oat").value;
    withToken(db, expired, { kind: "OAUTH", expiresAt: earlier });
    expect(tokens.resolveToken(db, expired)).toMatchObject({ status: 401 });
  });

  it("xodim roli va bloklangan foydalanuvchi ulana olmaydi", async () => {
    const db = await fresh();
    const employee = tokens.mintToken("pat").value;
    withToken(db, employee, { userId: "u3" });
    expect(tokens.resolveToken(db, employee)).toMatchObject({ status: 403 });
    const raw = tokens.mintToken("pat").value;
    withToken(db, raw);
    db.users.find((u) => u.id === "u1")!.blockedAt = now;
    expect(tokens.resolveToken(db, raw)).toMatchObject({ status: 401 });
  });

  it("kompaniya sozlamasi: o‘chirilgan — 403; o‘zgartirish taqiqlangan — faqat o‘qish", async () => {
    const db = await fresh();
    const raw = tokens.mintToken("pat").value;
    withToken(db, raw, { expiresAt: later });
    db.mcpConfigs.push({ id: "cfg", companyId: "c1", enabled: true, allowWrite: false, updatedAt: now, updatedBy: "u1" });
    expect(tokens.resolveToken(db, raw)).toMatchObject({ scope: "read" });
    db.mcpConfigs[0].enabled = false;
    expect(tokens.resolveToken(db, raw)).toMatchObject({ status: 403 });
  });

  it("super admin MCP modulini o‘chirsa yoki kompaniya to‘xtatilsa — 403", async () => {
    const db = await fresh();
    const raw = tokens.mintToken("pat").value;
    withToken(db, raw);
    const company = db.companies.find((c) => c.id === "c1")!;
    company.modules = { ...(company.modules || {}), mcp: false };
    expect(tokens.resolveToken(db, raw)).toMatchObject({ status: 403 });
    company.modules = {};
    company.status = "SUSPENDED";
    expect(tokens.resolveToken(db, raw)).toMatchObject({ status: 403 });
  });

  it("ishlatilgan kod muddati tugaguncha saqlanadi, eskisi o‘chadi", async () => {
    const db = await fresh();
    const base = { clientId: "x", companyId: "c1", userId: "u1", redirectUri: "https://a.b/c", codeChallenge: "c", scope: "read" as const };
    db.mcpAuthCodes.push({ ...base, codeHash: "used", expiresAt: later, usedAt: now, tokenId: "t" }, { ...base, codeHash: "old", expiresAt: earlier });
    tokens.sweepExpired(db);
    expect(db.mcpAuthCodes.map((c) => c.codeHash)).toEqual(["used"]);
  });

  it("panelga beriladigan token ma’lumotida xesh yo‘q", () => {
    const safe = tokens.publicToken({ id: "t", companyId: "c1", userId: "u1", kind: "OAUTH", name: "n", scope: "read", tokenHash: "h", refreshHash: "r", prefix: "stf_oat_", createdAt: now });
    expect(safe).not.toHaveProperty("tokenHash");
    expect(safe).not.toHaveProperty("refreshHash");
  });
});

describe("AI amali: filialni yangilash", () => {
  const markaz = "22222222-2222-4222-8222-222222222222";
  const chilonzor = "33333333-3333-4333-8333-333333333333";

  it("filial yozuviga branchId ko‘chmaydi, faqat berilgan maydonlar o‘zgaradi", async () => {
    const db = await fresh();
    const ctx = { db, companyId: "c1", userId: "u1", userName: "Owner One", role: "COMPANY_OWNER" as const };
    const row = actions.ACTIONS.update_branch.execute({ branchId: markaz, name: "Markaziy" }, ctx) as Record<string, unknown>;
    expect(row.name).toBe("Markaziy");
    expect(row.address).toBe("Toshkent");
    expect(row).not.toHaveProperty("branchId");
    expect(db.auditLogs[0]).toMatchObject({ entity: "branch", entityId: markaz });
  });

  it("filial rahbari boshqa filialni o‘zgartira olmaydi", async () => {
    const db = await fresh();
    const ctx = { db, companyId: "c1", userId: "u2", userName: "Filial Rahbar", role: "BRANCH_MANAGER" as const, branchScope: new Set([markaz]) };
    expect(() => actions.ACTIONS.update_branch.execute({ branchId: chilonzor, name: "Boshqa" }, ctx)).toThrow(/topilmadi/);
    expect(db.branches.find((b) => b.id === chilonzor)?.name).toBe("Chilonzor");
  });
});

describe("Qidiruv tizimlari", () => {
  it("Google va Yandex tasdiqlash teglari faqat xavfsiz kod bilan", () => {
    expect(landing.verificationMeta({ GOOGLE_SITE_VERIFICATION: "abc_DEF-123", YANDEX_VERIFICATION: "0123456789abcdef" })).toBe('<meta name="google-site-verification" content="abc_DEF-123" /><meta name="yandex-verification" content="0123456789abcdef" />');
    expect(landing.verificationMeta({ GOOGLE_SITE_VERIFICATION: '"><script>' })).toBe("");
    expect(landing.verificationMeta({})).toBe("");
  });

  it("panel hostida faqat ochiq sahifalar indekslanadi", () => {
    expect(landing.panelIndexable("/login")).toBe(true);
    expect(landing.panelIndexable("/privacy/")).toBe(true);
    expect(landing.panelIndexable("/settings/mcp")).toBe(false);
    expect(landing.panelIndexable("/connect")).toBe(false);
  });
});
