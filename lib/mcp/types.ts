/*
 * Staffora MCP (Model Context Protocol) — Claude, ChatGPT, Cursor kabi AI ilovalar
 * kompaniya paneliga foydalanuvchining O‘Z ruxsatlari bilan ulanadi.
 *
 * Kirish ikki xil: shaxsiy token (PAT — Claude Desktop, Claude Code, Cursor) yoki
 * OAuth 2.1 (Claude.ai va ChatGPT konnektorlari). Tokenlar bazada faqat SHA-256 xeshi
 * bilan saqlanadi; asl qiymat foydalanuvchiga bir marta ko‘rsatiladi.
 */

/** read — faqat o‘qish; write — o‘qish va o‘zgartirish (foydalanuvchi roli doirasida). */
export type McpScope = "read" | "write";

export interface McpToken {
  id: string;
  companyId: string;
  userId: string;
  kind: "PAT" | "OAUTH";
  /** Ko‘rinadigan nom: «Claude Desktop», «ChatGPT» va h.k. */
  name: string;
  /** OAuth: ro‘yxatdan o‘tgan mijoz (McpClient.clientId). */
  clientId?: string;
  scope: McpScope;
  tokenHash: string;
  /** Ro‘yxatda ko‘rsatish uchun boshi: «stf_pat_AbC…». */
  prefix: string;
  /** OAuth: kirish tokeni muddati (PAT uchun ixtiyoriy). */
  expiresAt?: string;
  refreshHash?: string;
  refreshExpiresAt?: string;
  createdAt: string;
  lastUsedAt?: string;
  /** Oxirgi ulanayotgan ilova (MCP initialize’dagi clientInfo.name). */
  lastClient?: string;
  revokedAt?: string;
  revokedBy?: string;
}

/** OAuth dinamik ro‘yxatdan o‘tgan mijoz (RFC 7591) — kompaniyaga bog‘liq emas. */
export interface McpClient {
  id: string;
  clientId: string;
  name: string;
  redirectUris: string[];
  /** client_secret_post / client_secret_basic bo‘lsa — sir xeshi; public (PKCE) mijozda yo‘q. */
  secretHash?: string;
  authMethod: "none" | "client_secret_post" | "client_secret_basic";
  clientUri?: string;
  logoUri?: string;
  createdAt: string;
  lastUsedAt?: string;
}

/** Bir martalik avtorizatsiya kodi (5 daqiqa, PKCE S256 bilan). */
export interface McpAuthCode {
  id: string;
  codeHash: string;
  clientId: string;
  companyId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: McpScope;
  resource?: string;
  expiresAt: string;
  usedAt?: string;
  /** Kod bilan berilgan token (kod qayta ishlatilsa — bekor qilinadi). */
  tokenId?: string;
}

/** Kompaniya bo‘yicha MCP sozlamasi (yozuv bo‘lmasa — yoqilgan, yozishga ruxsat bor). */
export interface McpConfig {
  id: string;
  companyId: string;
  enabled: boolean;
  allowWrite: boolean;
  updatedAt: string;
  updatedBy: string;
}

/** MCP orqali chaqirilgan vosita (faoliyat jurnali, kompaniya bo‘yicha oxirgi 500 ta). */
export interface McpCallLog {
  id: string;
  companyId: string;
  userId: string;
  tokenId: string;
  client?: string;
  tool: string;
  ok: boolean;
  /** O‘zgartiruvchi amalmi (jurnalda ajratib ko‘rsatiladi). */
  write: boolean;
  summary?: string;
  error?: string;
  durationMs: number;
  createdAt: string;
}
