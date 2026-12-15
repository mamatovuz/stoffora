import express, { Router, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { can } from "../../lib/permissions";
import { audit, readDb, updateDb } from "../../lib/store";
import type { Database } from "../../lib/types";
import type { McpClient, McpScope, McpToken } from "../../lib/mcp/types";
import type { AuthedRequest } from "../auth";
import { companyModuleEnabled } from "../modules";
import { buildMcpServer, toolCatalog, type McpRuntime } from "./server";
import {
  ACCESS_TTL_SECONDS,
  CODE_TTL_SECONDS,
  MCP_ROLES,
  REFRESH_TTL_DAYS,
  mcpConfigOf,
  mintToken,
  newId,
  nowIso,
  parseScope,
  pkceMatches,
  publicToken,
  resolveToken,
  safeEqual,
  scopeLabel,
  sha256,
  sweepExpired,
} from "./tokens";

/*
 * MCP protokol yo‘llari (panel hostida):
 *   POST /mcp                                  — Streamable HTTP (stateless, JSON javob)
 *   GET  /.well-known/oauth-protected-resource — RFC 9728
 *   GET  /.well-known/oauth-authorization-server — RFC 8414
 *   POST /oauth/register                       — dinamik ro‘yxat (RFC 7591)
 *   GET  /oauth/authorize                      — tekshiradi va paneldagi /connect sahifasiga yuboradi
 *   POST /oauth/token                          — kod (PKCE S256) yoki refresh token → kirish tokeni
 *   POST /oauth/revoke                         — RFC 7009
 * Panel yo‘llari (/api/mcp/*, sessiya bilan): tokenlar, sozlama, faoliyat, ulanishga rozilik.
 */

export type McpHttpRuntime = McpRuntime & { publicAppUrl: string };

const DAY = 86_400_000;
const originOf = (req: Request) => `${req.protocol}://${req.get("host")}`;
const bearerOf = (req: Request) => {
  const header = req.headers.authorization || "";
  return /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, "").trim() : undefined;
};
const inFuture = (ms: number) => new Date(Date.now() + ms).toISOString();

/** clientInfo.name / DCR client_name → odam o‘qiydigan nom. */
export function prettyClient(name = "") {
  const n = name.toLowerCase();
  if (/chatgpt|openai/.test(n)) return "ChatGPT";
  if (/claude[\s_-]?code/.test(n)) return "Claude Code";
  if (/claude/.test(n)) return "Claude";
  if (/cursor/.test(n)) return "Cursor";
  if (/windsurf|codeium/.test(n)) return "Windsurf";
  if (/vs ?code|visual studio code|copilot/.test(n)) return "VS Code";
  if (/gemini/.test(n)) return "Gemini";
  if (/inspector/.test(n)) return "MCP Inspector";
  return name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40) || "AI ilova";
}

/** Qaytish manzili: https, mahalliy http (localhost) yoki ilova sxemasi (cursor://, vscode://). */
export function redirectUriAllowed(uri: string) {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || uri.length > 500) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !["javascript:", "data:", "file:", "vbscript:", "blob:", "about:", "ftp:", "ws:", "wss:", "mailto:", "tel:"].includes(url.protocol);
}

/** Ro‘yxatdagi manzilga aniq mos; mahalliy (loopback) manzilda port farq qilishi mumkin (RFC 8252). */
export function redirectMatches(client: Pick<McpClient, "redirectUris">, uri: string) {
  if (!uri) return false;
  if (client.redirectUris.includes(uri)) return true;
  try {
    const asked = new URL(uri);
    if (asked.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(asked.hostname)) return false;
    return client.redirectUris.some((item) => {
      const known = new URL(item);
      return known.protocol === "http:" && known.hostname === asked.hostname && known.pathname === asked.pathname && known.search === asked.search;
    });
  } catch {
    return false;
  }
}

function withParams(uri: string, params: Record<string, string | undefined>) {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
  return url.toString();
}

const scopeString = (scope: McpScope) => (scope === "write" ? "read write" : "read");

function openCors(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate");
  res.setHeader("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}

function oauthError(res: Response, status: number, error: string, description: string) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ error, error_description: description });
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Mijoz yoki manzil noto‘g‘ri bo‘lsa — qayta yo‘naltirmasdan oddiy sahifa (ochiq redirect bo‘lmasin). */
function errorPage(res: Response, status: number, title: string, text: string) {
  res.status(status).type("html").setHeader("Cache-Control", "no-store");
  return res.send(`<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)} · Staffora</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI",sans-serif;background:#f5f5f7;color:#1d1d1f}
main{max-width:420px;padding:40px 28px;text-align:center}b{display:inline-grid;place-items:center;width:44px;height:44px;border-radius:12px;background:#1d1d1f;color:#fff;font-size:20px;margin-bottom:20px}
h1{font-size:22px;letter-spacing:-.02em;margin:0 0 8px;text-wrap:balance}p{margin:0;color:#6e6e73;text-wrap:pretty}
@media (prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}b{background:#f5f5f7;color:#000}p{color:#a1a1a6}}</style></head>
<body><main><b>S</b><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></main></body></html>`);
}

/* ------------------------------------------------------------ rozilik so‘rovi --- */

const authorizeQuery = z.object({
  client_id: z.string().min(8).max(120),
  redirect_uri: z.string().max(500).optional(),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/, "PKCE code_challenge noto‘g‘ri").optional(),
  code_challenge_method: z.string().max(10).optional(),
  response_type: z.string().max(20).optional(),
  scope: z.string().max(200).optional(),
  state: z.string().max(500).optional(),
  resource: z.string().max(500).optional(),
});
type AuthorizeQuery = z.infer<typeof authorizeQuery>;

/** Mijoz va qaytish manzilini tekshiradi (redirect qilishdan oldin). */
function resolveClient(db: Database, query: AuthorizeQuery) {
  const client = db.mcpClients.find((c) => c.clientId === query.client_id);
  if (!client) return { error: "Bu AI ilova Staffora’da ro‘yxatdan o‘tmagan. Ilovada ulanishni qaytadan boshlang." } as const;
  const redirectUri = query.redirect_uri || (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!redirectMatches(client, redirectUri)) return { error: "Qaytish manzili ilova ro‘yxatdan o‘tgandagidan farq qiladi." } as const;
  return { client, redirectUri } as const;
}

/* ------------------------------------------------------------------ protokol --- */

export function createMcpProtocolRouter(runtime: McpHttpRuntime) {
  const router = Router();
  const lastTouch = new Map<string, number>();
  const touch = (tokenId: string, client?: string) => {
    if (!client && Date.now() - (lastTouch.get(tokenId) || 0) < 60_000) return;
    lastTouch.set(tokenId, Date.now());
    void updateDb((db) => {
      const token = db.mcpTokens.find((t) => t.id === tokenId);
      if (!token) return;
      token.lastUsedAt = nowIso();
      if (client) token.lastClient = client;
    }).catch(() => undefined);
  };

  router.use(["/mcp", "/oauth/register", "/oauth/token", "/oauth/revoke", "/.well-known"], openCors);

  /* Metama’lumotlar. */
  const resourceMetadata = (req: Request) => {
    const base = originOf(req);
    return {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      scopes_supported: ["read", "write"],
      bearer_methods_supported: ["header"],
      resource_name: "Staffora",
      resource_documentation: "https://staffora.uz/mcp/",
    };
  };
  router.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.json(resourceMetadata(req));
  });
  router.get(["/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/mcp"], (req, res) => {
    const base = originOf(req);
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      scopes_supported: ["read", "write"],
      service_documentation: "https://staffora.uz/mcp/",
    });
  });

  /* MCP. */
  const mcpLimit = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, message: { jsonrpc: "2.0", error: { code: -32029, message: "Too many requests. Try again in a minute." }, id: null } });
  router.post("/mcp", mcpLimit, express.json({ limit: "1mb" }), async (req, res, next) => {
    try {
      const raw = bearerOf(req);
      const db = await readDb();
      const identity = resolveToken(db, raw);
      if ("status" in identity) {
        // Sarlavhada faqat ASCII (Node lotin bo‘lmagan belgini rad etadi).
        const challenge = [`Bearer realm="staffora"`, `resource_metadata="${originOf(req)}/.well-known/oauth-protected-resource"`];
        if (raw) challenge.push(`error="${identity.error}"`, `error_description="${identity.status === 401 ? "The access token is invalid, expired or revoked" : "Access to this company is not allowed"}"`);
        res.setHeader("WWW-Authenticate", challenge.join(", "));
        return res.status(identity.status).json({ jsonrpc: "2.0", error: { code: -32001, message: identity.message }, id: null });
      }
      const messages = (Array.isArray(req.body) ? req.body : [req.body]) as { method?: string; params?: { clientInfo?: { name?: string; title?: string } } }[];
      const init = messages.find((m) => m?.method === "initialize");
      const reported = init?.params?.clientInfo?.title || init?.params?.clientInfo?.name;
      const clientName = prettyClient(reported || identity.token.lastClient || identity.token.name);
      const server = buildMcpServer(identity, runtime, clientName);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      touch(identity.token.id, init ? clientName : undefined);
    } catch (error) {
      if (res.headersSent) return;
      next(error);
    }
  });
  // Stateless server: SSE oqimi va sessiyani yopish yo‘q (spetsifikatsiya bo‘yicha 405).
  router.all("/mcp", (_req, res) => {
    res.setHeader("Allow", "POST, OPTIONS");
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Use POST." }, id: null });
  });

  /* Dinamik ro‘yxatdan o‘tish. */
  const registerSchema = z.object({
    redirect_uris: z.array(z.string().max(500)).min(1).max(10),
    client_name: z.string().trim().max(100).optional(),
    token_endpoint_auth_method: z.enum(["none", "client_secret_post", "client_secret_basic"]).optional(),
    client_uri: z.string().url().max(300).optional(),
    logo_uri: z.string().url().max(500).optional(),
    grant_types: z.array(z.string().max(60)).max(5).optional(),
    response_types: z.array(z.string().max(30)).max(3).optional(),
    scope: z.string().max(200).optional(),
  });
  router.post("/oauth/register", rateLimit({ windowMs: 60 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }), express.json({ limit: "32kb" }), async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) return oauthError(res, 400, "invalid_client_metadata", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
      const input = parsed.data;
      const bad = input.redirect_uris.find((uri) => !redirectUriAllowed(uri));
      if (bad) return oauthError(res, 400, "invalid_redirect_uri", "Redirect URIs must be https, http://localhost or an app scheme, without a fragment.");
      if (input.grant_types?.some((g) => !["authorization_code", "refresh_token"].includes(g))) return oauthError(res, 400, "invalid_client_metadata", "Supported grant types: authorization_code, refresh_token.");
      const authMethod = input.token_endpoint_auth_method || "none";
      const clientId = mintToken("client").value;
      const secret = authMethod === "none" ? undefined : mintToken("secret");
      const client: McpClient = {
        id: newId(),
        clientId,
        name: prettyClient(input.client_name || ""),
        redirectUris: input.redirect_uris,
        authMethod,
        secretHash: secret?.hash,
        clientUri: input.client_uri,
        logoUri: input.logo_uri,
        createdAt: nowIso(),
      };
      await updateDb((db) => {
        // Hech qachon ishlatilmagan eski ro‘yxatlar to‘planib qolmasin.
        if (db.mcpClients.length >= 5000) {
          const cutoff = new Date(Date.now() - 7 * DAY).toISOString();
          db.mcpClients = db.mcpClients.filter((c) => c.lastUsedAt || c.createdAt > cutoff);
        }
        db.mcpClients.push(client);
      });
      res.status(201).json({
        client_id: clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        ...(secret ? { client_secret: secret.value, client_secret_expires_at: 0 } : {}),
        client_name: client.name,
        redirect_uris: client.redirectUris,
        token_endpoint_auth_method: authMethod,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope: "read write",
      });
    } catch (error) {
      next(error);
    }
  });

  /* Avtorizatsiya: tekshiradi va panelning rozilik sahifasiga yuboradi. */
  router.get("/oauth/authorize", async (req, res, next) => {
    try {
      const parsed = authorizeQuery.safeParse(req.query);
      if (!parsed.success) return errorPage(res, 400, "Ulanish so‘rovi noto‘g‘ri", "AI ilovada ulanishni qaytadan boshlang.");
      const query = parsed.data;
      const db = await readDb();
      const resolved = resolveClient(db, query);
      if ("error" in resolved) return errorPage(res, 400, "Ulanib bo‘lmadi", resolved.error!);
      const fail = (error: string, description: string) => res.redirect(withParams(resolved.redirectUri, { error, error_description: description, state: query.state }));
      if (query.response_type !== "code") return fail("unsupported_response_type", "Only response_type=code is supported");
      if (!query.code_challenge || query.code_challenge_method !== "S256") return fail("invalid_request", "PKCE with code_challenge_method=S256 is required");
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries({ ...query, redirect_uri: resolved.redirectUri })) if (value) params.set(key, value);
      res.setHeader("Cache-Control", "no-store");
      res.redirect(`${runtime.publicAppUrl}/connect?${params.toString()}`);
    } catch (error) {
      next(error);
    }
  });

  /* Token. */
  const parseBasic = (header?: string) => {
    if (!header?.startsWith("Basic ")) return undefined;
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const at = decoded.indexOf(":");
    if (at < 0) return undefined;
    try {
      return { id: decodeURIComponent(decoded.slice(0, at)), secret: decodeURIComponent(decoded.slice(at + 1)) };
    } catch {
      return undefined;
    }
  };
  router.post(
    "/oauth/token",
    rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false }),
    express.urlencoded({ extended: false, limit: "16kb" }),
    express.json({ limit: "16kb" }),
    async (req, res, next) => {
      try {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Pragma", "no-cache");
        const body = (req.body || {}) as Record<string, string | undefined>;
        const basic = parseBasic(req.headers.authorization);
        const clientId = basic?.id || body.client_id;
        const now = nowIso();
        const result = await updateDb((db): { status: number; body: Record<string, unknown> } => {
          const error = (status: number, code: string, description: string) => ({ status, body: { error: code, error_description: description } });
          const client = db.mcpClients.find((c) => c.clientId === clientId);
          if (!client) return error(401, "invalid_client", "Unknown client_id");
          if (client.authMethod !== "none") {
            const secret = basic?.secret || body.client_secret;
            if (!secret || !client.secretHash || !safeEqual(sha256(secret), client.secretHash)) return error(401, "invalid_client", "Client authentication failed");
          }
          client.lastUsedAt = now;

          if (body.grant_type === "authorization_code") {
            const row = db.mcpAuthCodes.find((c) => c.codeHash === sha256(String(body.code || "")));
            if (!row || row.clientId !== client.clientId) return error(400, "invalid_grant", "Invalid authorization code");
            if (row.usedAt) {
              // Kod qayta ishlatildi — u bilan berilgan token ham bekor (RFC 6749 §4.1.2).
              const issued = db.mcpTokens.find((t) => t.id === row.tokenId);
              if (issued && !issued.revokedAt) Object.assign(issued, { revokedAt: now, revokedBy: "code-reuse" });
              return error(400, "invalid_grant", "Authorization code was already used");
            }
            if (row.expiresAt <= now) return error(400, "invalid_grant", "Authorization code expired");
            if (body.redirect_uri && body.redirect_uri !== row.redirectUri) return error(400, "invalid_grant", "redirect_uri does not match");
            if (!pkceMatches(String(body.code_verifier || ""), row.codeChallenge)) return error(400, "invalid_grant", "PKCE verification failed");
            const user = db.users.find((u) => u.id === row.userId);
            if (!user || user.blockedAt) return error(400, "invalid_grant", "User is not active");
            row.usedAt = now;
            // Shu foydalanuvchi + ilova + kompaniya uchun avvalgi ulanish yangisi bilan almashadi.
            for (const t of db.mcpTokens)
              if (t.kind === "OAUTH" && !t.revokedAt && t.userId === row.userId && t.clientId === client.clientId && t.companyId === row.companyId) Object.assign(t, { revokedAt: now, revokedBy: "reauthorized" });
            const access = mintToken("oat");
            const refresh = mintToken("ort");
            const token: McpToken = {
              id: newId(),
              companyId: row.companyId,
              userId: row.userId,
              kind: "OAUTH",
              name: client.name,
              clientId: client.clientId,
              scope: row.scope,
              tokenHash: access.hash,
              prefix: access.prefix,
              expiresAt: inFuture(ACCESS_TTL_SECONDS * 1000),
              refreshHash: refresh.hash,
              refreshExpiresAt: inFuture(REFRESH_TTL_DAYS * DAY),
              createdAt: now,
            };
            db.mcpTokens.push(token);
            row.tokenId = token.id;
            db.auditLogs.unshift(audit(row.companyId, user.name, `AI ilova ulandi (MCP): ${client.name} — ${scopeLabel[row.scope].toLowerCase()}`, "user", user.id));
            sweepExpired(db);
            return { status: 200, body: { access_token: access.value, token_type: "Bearer", expires_in: ACCESS_TTL_SECONDS, refresh_token: refresh.value, scope: scopeString(row.scope) } };
          }

          if (body.grant_type === "refresh_token") {
            const hash = sha256(String(body.refresh_token || ""));
            const token = db.mcpTokens.find((t) => t.kind === "OAUTH" && t.refreshHash === hash);
            if (!token || token.revokedAt || token.clientId !== client.clientId) return error(400, "invalid_grant", "Invalid refresh token");
            if (!token.refreshExpiresAt || token.refreshExpiresAt <= now) return error(400, "invalid_grant", "Refresh token expired");
            const user = db.users.find((u) => u.id === token.userId);
            if (!user || user.blockedAt) return error(400, "invalid_grant", "User is not active");
            // Ruxsat faqat toraytirilishi mumkin.
            if (body.scope && parseScope(body.scope) === "read") token.scope = "read";
            const access = mintToken("oat");
            const refresh = mintToken("ort");
            Object.assign(token, {
              tokenHash: access.hash,
              prefix: access.prefix,
              expiresAt: inFuture(ACCESS_TTL_SECONDS * 1000),
              refreshHash: refresh.hash,
              refreshExpiresAt: inFuture(REFRESH_TTL_DAYS * DAY),
            });
            return { status: 200, body: { access_token: access.value, token_type: "Bearer", expires_in: ACCESS_TTL_SECONDS, refresh_token: refresh.value, scope: scopeString(token.scope) } };
          }
          return error(400, "unsupported_grant_type", "Supported: authorization_code, refresh_token");
        });
        res.status(result.status).json(result.body);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/oauth/revoke", rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false }), express.urlencoded({ extended: false, limit: "16kb" }), express.json({ limit: "16kb" }), async (req, res, next) => {
    try {
      const value = String((req.body as { token?: string })?.token || "");
      if (value) {
        const hash = sha256(value);
        await updateDb((db) => {
          const token = db.mcpTokens.find((t) => t.kind === "OAUTH" && (t.tokenHash === hash || t.refreshHash === hash));
          if (token && !token.revokedAt) Object.assign(token, { revokedAt: nowIso(), revokedBy: "client" });
        });
      }
      res.status(200).json({});
    } catch (error) {
      next(error);
    }
  });

  return router;
}

/* ------------------------------------------------------------- panel API --- */

const isActive = (t: McpToken, now: string) => !t.revokedAt && (t.kind === "PAT" ? !t.expiresAt || t.expiresAt > now : Boolean(t.refreshExpiresAt && t.refreshExpiresAt > now));

export function createMcpPanelRouter(runtime: McpHttpRuntime) {
  const router = Router();
  const fail = (message: string, status: number) => Object.assign(new Error(message), { status });
  const route =
    (handler: (req: AuthedRequest, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) =>
      Promise.resolve(handler(req as AuthedRequest, res)).catch(next);
  const context = (req: AuthedRequest) => {
    const session = req.session!;
    if (!session.companyId) throw fail("Kompaniya tanlanmagan.", 403);
    if (session.preview) throw fail("Ko‘rish rejimida AI ulanishlarni boshqarib bo‘lmaydi.", 403);
    return { session, companyId: session.companyId, canManage: can(session.role, "settings.manage"), canConnect: MCP_ROLES.includes(session.role) };
  };

  router.get(
    "/mcp",
    route(async (req, res) => {
      const { session, companyId, canManage, canConnect } = context(req);
      const db = await readDb();
      const now = nowIso();
      const config = mcpConfigOf(db, companyId);
      const userName = (id: string) => db.users.find((u) => u.id === id)?.name || "—";
      const tokens = db.mcpTokens
        .filter((t) => t.companyId === companyId && isActive(t, now) && (canManage || t.userId === session.userId))
        .sort((a, b) => (b.lastUsedAt || b.createdAt).localeCompare(a.lastUsedAt || a.createdAt))
        .map((t) => ({ ...publicToken(t), userName: userName(t.userId), mine: t.userId === session.userId }));
      const logs = db.mcpCallLogs.filter((l) => l.companyId === companyId && (canManage || l.userId === session.userId));
      const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
      const week = logs.filter((l) => l.createdAt >= weekAgo);
      res.json({
        serverUrl: `${runtime.publicAppUrl}/mcp`,
        enabled: config.enabled,
        allowWrite: config.allowWrite,
        canManage,
        canConnect,
        role: session.role,
        tokens,
        activity: logs.slice(0, 40).map((l) => ({ ...l, userName: userName(l.userId) })),
        stats: { calls: week.length, writes: week.filter((l) => l.write).length, errors: week.filter((l) => !l.ok).length, connections: tokens.length },
        tools: toolCatalog(session.role, config.allowWrite ? "write" : "read"),
      });
    }),
  );

  router.put(
    "/mcp/config",
    route(async (req, res) => {
      const { session, companyId, canManage } = context(req);
      if (!canManage) throw fail("Bu sozlamani faqat administrator o‘zgartiradi.", 403);
      const input = z.object({ enabled: z.boolean(), allowWrite: z.boolean() }).parse(req.body);
      await updateDb((db) => {
        let row = db.mcpConfigs.find((c) => c.companyId === companyId);
        const before = row ? { enabled: row.enabled, allowWrite: row.allowWrite } : { enabled: true, allowWrite: true };
        if (!row) {
          row = { id: newId(), companyId, enabled: true, allowWrite: true, updatedAt: "", updatedBy: "" };
          db.mcpConfigs.push(row);
        }
        Object.assign(row, input, { updatedAt: nowIso(), updatedBy: session.userId });
        db.auditLogs.unshift(audit(companyId, session.name, `AI ulanishlar (MCP) sozlamasi: ${input.enabled ? "yoqilgan" : "o‘chirilgan"}, ${input.allowWrite ? "o‘zgartirishga ruxsat bor" : "faqat o‘qish"}`, "company", companyId, before, input));
      });
      res.json({ ok: true });
    }),
  );

  router.post(
    "/mcp/tokens",
    route(async (req, res) => {
      const { session, companyId, canConnect } = context(req);
      if (!canConnect) throw fail("Bu rol AI ilovalarni ulay olmaydi.", 403);
      const input = z
        .object({
          name: z.string().trim().min(1, "Nom kiriting").max(60),
          scope: z.enum(["read", "write"]),
          expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]).default(90),
        })
        .parse(req.body);
      const minted = mintToken("pat");
      const item = await updateDb((db) => {
        const config = mcpConfigOf(db, companyId);
        if (!companyModuleEnabled(db, companyId, "mcp")) throw fail("«AI ulanishlar (MCP)» moduli yoqilmagan.", 403);
        if (!config.enabled) throw fail("Administrator MCP ulanishini o‘chirgan.", 403);
        if (input.scope === "write" && !config.allowWrite) throw fail("Kompaniyada faqat o‘qish ruxsati yoqilgan.", 403);
        const now = nowIso();
        if (db.mcpTokens.filter((t) => t.userId === session.userId && t.kind === "PAT" && isActive(t, now)).length >= 20) throw fail("Faol tokenlar soni 20 tadan oshmasin. Keraksizini o‘chiring.", 400);
        const token: McpToken = {
          id: newId(),
          companyId,
          userId: session.userId,
          kind: "PAT",
          name: input.name,
          scope: input.scope,
          tokenHash: minted.hash,
          prefix: minted.prefix,
          ...(input.expiresInDays ? { expiresAt: inFuture(input.expiresInDays * DAY) } : {}),
          createdAt: now,
        };
        db.mcpTokens.push(token);
        db.auditLogs.unshift(audit(companyId, session.name, `MCP token yaratildi: «${input.name}» — ${scopeLabel[input.scope].toLowerCase()}`, "user", session.userId));
        return token;
      });
      res.status(201).json({ token: minted.value, item: { ...publicToken(item), userName: session.name, mine: true } });
    }),
  );

  router.delete(
    "/mcp/tokens/:id",
    route(async (req, res) => {
      const { session, companyId, canManage } = context(req);
      await updateDb((db) => {
        const token = db.mcpTokens.find((t) => t.id === req.params.id && t.companyId === companyId);
        if (!token || token.revokedAt) throw fail("Ulanish topilmadi.", 404);
        if (token.userId !== session.userId && !canManage) throw fail("Faqat o‘z ulanishingizni o‘chira olasiz.", 403);
        Object.assign(token, { revokedAt: nowIso(), revokedBy: session.userId });
        db.auditLogs.unshift(audit(companyId, session.name, `AI ulanish o‘chirildi (MCP): «${token.name}»`, "user", token.userId));
      });
      res.json({ ok: true });
    }),
  );

  /* Rozilik sahifasi (/connect) uchun. */
  const consentContext = async (req: AuthedRequest, query: AuthorizeQuery) => {
    const { session, companyId, canConnect } = context(req);
    if (!canConnect) throw fail("Sizning rolingiz AI ilovalarni ulay olmaydi. Kompaniya rahbari yoki HR administratori ulay oladi.", 403);
    const db = await readDb();
    const resolved = resolveClient(db, query);
    if ("error" in resolved) throw fail(resolved.error!, 400);
    if (!query.code_challenge || query.code_challenge_method !== "S256") throw fail("Ilova PKCE (S256) yubormadi — ulanishni ilovada qaytadan boshlang.", 400);
    if (!companyModuleEnabled(db, companyId, "mcp")) throw fail("«AI ulanishlar (MCP)» moduli kompaniyangiz uchun yoqilmagan.", 403);
    const config = mcpConfigOf(db, companyId);
    if (!config.enabled) throw fail("Kompaniya administratori AI ulanishlarni o‘chirgan.", 403);
    const company = db.companies.find((c) => c.id === companyId);
    return { session, companyId, config, company, ...resolved };
  };

  router.get(
    "/mcp/oauth/request",
    route(async (req, res) => {
      const query = authorizeQuery.parse(req.query);
      const { session, config, company, client, redirectUri } = await consentContext(req, query);
      let host = redirectUri;
      try {
        const url = new URL(redirectUri);
        host = url.host || url.protocol.replace(/:$/, "");
      } catch {
        /* ilova sxemasi */
      }
      res.json({
        client: { name: client.name, clientUri: client.clientUri, redirectHost: host },
        user: { name: session.name, email: session.email, role: session.role },
        company: { name: company?.name || "" },
        requested: query.scope ? parseScope(query.scope) : "write",
        allowWrite: config.allowWrite,
        tools: toolCatalog(session.role, config.allowWrite ? "write" : "read"),
      });
    }),
  );

  router.post(
    "/mcp/oauth/decision",
    route(async (req, res) => {
      const body = z.object({ approve: z.boolean(), access: z.enum(["read", "write"]).default("write") }).passthrough().parse(req.body);
      const query = authorizeQuery.parse(req.body);
      const { session, companyId, config, client, redirectUri } = await consentContext(req, query);
      if (!body.approve) return res.json({ redirect: withParams(redirectUri, { error: "access_denied", error_description: "The user denied access", state: query.state }) });
      const scope: McpScope = body.access === "write" && config.allowWrite ? "write" : "read";
      const code = mintToken("code");
      await updateDb((db) => {
        sweepExpired(db);
        db.mcpAuthCodes.push({
          id: newId(),
          codeHash: code.hash,
          clientId: client.clientId,
          companyId,
          userId: session.userId,
          redirectUri,
          codeChallenge: query.code_challenge!,
          scope,
          resource: query.resource,
          expiresAt: inFuture(CODE_TTL_SECONDS * 1000),
        });
      });
      res.json({ redirect: withParams(redirectUri, { code: code.value, state: query.state }) });
    }),
  );

  return router;
}
