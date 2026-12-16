import { API_URL } from "./config";
import { devicePublicKey, signDevice, signedMessage } from "./deviceKey";
import { KEYS, secureDelete, secureGet, secureSet } from "./secure";

/*
 * Staffora API mijoz. Refresh token, sessiya ID va 15 daqiqalik access token — Keychain/Keystore’da
 * (access ham saqlanadi: ilova qayta ochilganda imzo + ikki so‘rovsiz darhol ishlaydi; refresh tokendan
 * kuchsizroq, muddati qisqa). Refresh har safar qurilma kaliti imzosi bilan (challenge) va rotatsiya
 * qilinadi. Tokenlar hech qachon log qilinmaydi.
 *
 * Ikki rejim: xodim (HR, moliya, filial rahbari ham) — /mini/* yo‘llari; direktor — access token
 * panel sessiyasining o‘zi (panel API’lari uchun Bearer, lib/manager.ts).
 */

export type Employee = { id: string; firstName: string; lastName: string; companyId: string };
/** Direktor (panel foydalanuvchisi) — ilovada faqat «Rahbar» paneli. */
export type ManagerUser = { id: string; name: string; role: string; branchIds: string[]; photoDataUrl?: string };
export type Company = { id: string; name: string };
export type SessionMode = "employee" | "manager";
type SessionBase = {
  sessionId: string;
  refreshToken: string;
  deviceId: string;
  /** Kirishda yozilgan to‘liq login (ozodbek@staffora.uz) — Profilda ko‘rsatish uchun. */
  login?: string;
};
/** Xodim: keldi-ketdi + /mini/* yo‘llari. */
export type EmployeeSession = SessionBase & { mode: "employee"; employee: Employee };
/** Direktor: faqat rahbar paneli. */
export type ManagerSession = SessionBase & { mode: "manager"; user: ManagerUser; company: Company };
export type StoredSession = EmployeeSession | ManagerSession;
/** Server javobi: login / refresh / eski faollashtirish (u yerda `mode` yo‘q — xodim). */
type TokenResponse = {
  mode?: SessionMode;
  accessToken: string;
  accessExpiresIn: number;
  sessionId: string;
  refreshToken: string;
  deviceId: string;
  employee?: Employee;
  user?: ManagerUser;
  company?: Company;
};
export type DeviceInfo = { platform: "ios" | "android"; model?: string; osVersion?: string; appVersion?: string };

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public body?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export const errorText = (error: unknown, fallback = "Xatolik yuz berdi") =>
  error instanceof ApiError ? error.message || fallback : error instanceof Error && error.message ? error.message : fallback;
/** Tarmoq xatosi (internet yo‘q yoki server javob bermadi) — server rad etgani emas. */
export const isNetworkError = (error: unknown) => error instanceof ApiError && error.code === "NETWORK";

/*
 * Tarmoq. O‘zbekistondan server yo‘li (Cloudflare orqali) vaqti-vaqti bilan «qotadi»: ulanish yoki
 * TLS bir necha soniya osilib qoladi, ba’zan sarlavha kelib, tana yo‘lda to‘xtaydi (o‘lchov: ~15% so‘rov).
 * Ilgari bitta urinish 20 s kutardi va keyin qizil «Internet aloqasi yo‘q» chiqardi.
 *
 * Endi:
 *  • har urinishning o‘z vaqt chegarasi bor va u javob TANASINI ham qamraydi;
 *  • o‘qish (GET) so‘rovida 2.5 s ichida javob bo‘lmasa — parallel ikkinchi urinish (hedging, yangi
 *    ulanish); qaysi biri birinchi kelsa, o‘sha olinadi, qolgani bekor qilinadi. Qotgan ulanish
 *    foydalanuvchini endi 20 s emas, ~3 s kuttiradi;
 *  • tez yiqiladigan xato (ulanib bo‘lmadi) va 502/503/504 (deploy) — qisqa kutib qayta urinish;
 *  • POST/PUT takrorlanmaydi (ikki marta yozilmasin), faqat `retry: true` berilsa (challenge) va
 *    faqat ulanish xatosida — vaqt tugashida emas (server bajargan bo‘lishi mumkin).
 */
const RETRY_DELAYS = [400, 1_200];
/** Proksi / server qayta ishga tushayotganda (deploy) keladigan qisqa muddatli javoblar. */
const TRANSIENT_STATUS = new Set([502, 503, 504]);
/** O‘qish so‘rovida bitta urinish (ulanish + sarlavha + tana) uchun chegara. */
const GET_ATTEMPT_MS = 10_000;
/** Shuncha vaqt javob bo‘lmasa — parallel zaxira urinish. */
const HEDGE_MS = 2_500;
const MAX_GET_ATTEMPTS = 3;
/** O‘qish so‘rovining umumiy chegarasi (barcha urinishlar). */
const GET_DEADLINE_MS = 22_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const TIMEOUT_TEXT = "Server javob bermadi — internet sekin bo‘lishi mumkin. Qayta urinib ko‘ring.";
const OFFLINE_TEXT = "Internet aloqasi yo‘q. Ulanishni tekshirib, qayta urinib ko‘ring.";
const networkError = (timeout: boolean) => new ApiError(timeout ? TIMEOUT_TEXT : OFFLINE_TEXT, 0, "NETWORK", timeout ? { timeout: true } : undefined);

export type NetInit = RequestInit & { timeoutMs?: number; retry?: boolean; hedge?: boolean };
/** Javob: holat kodi va JSON tanasi (bo‘sh yoki JSON bo‘lmasa — {}). */
export type NetResponse = { status: number; ok: boolean; body: unknown };

class AttemptError extends Error {
  constructor(public timeout: boolean) {
    super(timeout ? "timeout" : "network");
  }
}

type RawResponse = NetResponse & { text: string; etag: string | null };

/*
 * ETag keshi: server (Express) har JSON javobga ETag beradi. Keyingi so‘rovda «If-None-Match» yuboriladi —
 * ma’lumot o‘zgarmagan bo‘lsa server bo‘sh 304 qaytaradi. Har daqiqalik yangilashlar (rahbar paneli,
 * davomat ro‘yxati — katta kompaniyada 1+ MB) sekin tarmoqda yo‘lda qotib qolmaydi va trafik tejaladi.
 * Matn saqlanadi (obyekt emas): har safar yangi nusxa, ekran uni o‘zgartirsa ham kesh buzilmaydi.
 */
const etagCache = new Map<string, { etag: string; text: string }>();
let etagChars = 0;
const ETAG_MAX_TOTAL = 6_000_000;
const ETAG_MAX_ENTRY = 2_500_000;
function rememberEtag(url: string, etag: string, text: string) {
  const old = etagCache.get(url);
  if (old) {
    etagChars -= old.text.length;
    etagCache.delete(url);
  }
  if (text.length > ETAG_MAX_ENTRY) return;
  etagCache.set(url, { etag, text });
  etagChars += text.length;
  // Eng eskisi (Map tartibi — qo‘shilish tartibi) chiqariladi.
  for (const [key, entry] of etagCache) {
    if (etagChars <= ETAG_MAX_TOTAL) break;
    etagChars -= entry.text.length;
    etagCache.delete(key);
  }
}
const forgetEtags = () => {
  etagCache.clear();
  etagChars = 0;
};
/**
 * Server «o‘zgarmadi» (304) degan javoblar. Ekran shu belgiga qarab holatni yangilamaydi —
 * har daqiqalik fondagi yangilashda butun ro‘yxat qayta chizilmaydi (JS oqimi bo‘sh qoladi).
 */
const unchangedBodies = new WeakSet<object>();
export const isUnchanged = (value: unknown) => typeof value === "object" && value !== null && unchangedBodies.has(value);

/** Bitta urinish: so‘rov va tana o‘qilishi bitta vaqt chegarasi ichida; `cancel` — g‘olib chiqqanda boshqalarini to‘xtatish. */
async function attempt(url: string, init: RequestInit, timeoutMs: number, cancel?: AbortSignal): Promise<RawResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCancel = () => controller.abort();
  cancel?.addEventListener("abort", onCancel);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let body: unknown = {};
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = {};
      }
    }
    return { status: response.status, ok: response.ok, body, text, etag: response.headers.get("etag") };
  } catch {
    throw new AttemptError(timedOut);
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener("abort", onCancel);
  }
}

/** POST/PUT/PATCH/DELETE: bitta urinish; `retry` bo‘lsa — faqat ulanish xatosida qayta. */
async function sequential(url: string, init: RequestInit, timeoutMs: number, retry: boolean): Promise<NetResponse> {
  const retries = retry ? RETRY_DELAYS : [];
  for (let index = 0; ; index += 1) {
    try {
      const result = await attempt(url, init, timeoutMs);
      if (TRANSIENT_STATUS.has(result.status) && index < retries.length) {
        await sleep(retries[index]);
        continue;
      }
      return result;
    } catch (error) {
      const timeout = error instanceof AttemptError && error.timeout;
      if (!timeout && index < retries.length) {
        await sleep(retries[index]);
        continue;
      }
      throw networkError(timeout);
    }
  }
}

/** GET: hedging + qayta urinish. Birinchi muvaffaqiyatli (yoki yakuniy) javob olinadi. */
function hedged(url: string, init: RequestInit, attemptMs: number, useHedge: boolean): Promise<RawResponse> {
  return new Promise<RawResponse>((resolve, reject) => {
    const cancel = new AbortController();
    const started = Date.now();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let launched = 0;
    let running = 0;
    let done = false;
    let sawTimeout = false;
    let transient: RawResponse | undefined;
    const later = (fn: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, ms);
      timers.add(timer);
    };
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      cancel.abort();
      settle();
    };
    // Hammasi yiqildi: oxirgi 502/503 javobi bo‘lsa — u (server matni chiqadi), aks holda tarmoq xatosi.
    const giveUp = () => finish(() => (transient ? resolve(transient) : reject(networkError(sawTimeout))));
    const retryDelay = () => RETRY_DELAYS[Math.min(launched - 1, RETRY_DELAYS.length - 1)];
    const launch = () => {
      if (done || launched >= MAX_GET_ATTEMPTS) return;
      const remaining = GET_DEADLINE_MS - (Date.now() - started);
      if (remaining < 1_500) {
        if (!running) giveUp();
        return;
      }
      launched += 1;
      running += 1;
      attempt(url, init, Math.min(attemptMs, remaining), cancel.signal).then(
        (result) => {
          running -= 1;
          if (done) return;
          if (TRANSIENT_STATUS.has(result.status) && launched < MAX_GET_ATTEMPTS) {
            transient = result;
            if (!running) later(launch, retryDelay());
            return;
          }
          finish(() => resolve(result));
        },
        (error: unknown) => {
          running -= 1;
          if (done) return;
          if (error instanceof AttemptError && error.timeout) sawTimeout = true;
          if (running) return; // boshqa urinish hali yo‘lda
          if (launched < MAX_GET_ATTEMPTS) later(launch, sawTimeout ? 0 : retryDelay());
          else giveUp();
        },
      );
    };
    launch();
    if (useHedge) later(launch, HEDGE_MS);
  });
}

/**
 * Tarmoq so‘rovi: vaqt chegarasi, qayta urinish va (GET’da) hedging. Tarmoq xatosida ApiError(NETWORK) —
 * matni sababga qarab: vaqt tugadi («server javob bermadi») yoki ulanib bo‘lmadi («internet yo‘q»).
 * `timeoutMs` — GET’da bitta urinish chegarasi, boshqalarida butun so‘rov chegarasi.
 */
export async function netRequest(url: string, init: NetInit = {}): Promise<NetResponse> {
  const { timeoutMs, retry, hedge, signal: _signal, ...rest } = init;
  const method = (rest.method || "GET").toUpperCase();
  if (method !== "GET") return sequential(url, rest, timeoutMs ?? 20_000, Boolean(retry));
  const cached = etagCache.get(url);
  const headers = cached ? { ...((rest.headers as Record<string, string> | undefined) || {}), "if-none-match": cached.etag } : rest.headers;
  const result = await hedged(url, { ...rest, headers }, timeoutMs ?? GET_ATTEMPT_MS, hedge !== false);
  if (result.status === 304 && cached) {
    const body = JSON.parse(cached.text) as unknown;
    if (body && typeof body === "object") unchangedBodies.add(body);
    return { status: 200, ok: true, body };
  }
  if (result.ok && result.etag && result.text) rememberEtag(url, result.etag, result.text);
  return result;
}

let access: { token: string; expiresAt: number } | null = null;
let refreshing: Promise<string> | null = null;
type SavedAccess = { token: string; expiresAt: number; sessionId: string };
/** Saqlangan access token ilova ochilganda bir marta o‘qiladi. */
let restored: Promise<void> | null = null;
const listeners = new Set<(reason: string) => void>();
/** Sessiya tugaganda (qurilma bekor qilindi, refresh yaroqsiz) — ilova kirish ekraniga qaytadi. */
export const onSignedOut = (fn: (reason: string) => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

async function raw<T>(path: string, init: NetInit & { token?: string } = {}): Promise<T> {
  if (!API_URL) throw new ApiError("Server manzili sozlanmagan (EXPO_PUBLIC_API_URL).", 0, "NO_API_URL");
  const { token, ...rest } = init;
  const response = await netRequest(API_URL + path, {
    ...rest,
    headers: {
      accept: "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  if (!response.ok) {
    const body = (response.body && typeof response.body === "object" ? response.body : {}) as Record<string, unknown>;
    throw new ApiError(String(body.message || statusText(response.status)), response.status, body.code as string | undefined, body);
  }
  return response.body as T;
}
/** Server matn yubormagan xato (masalan, proksi 502) — tushunarli o‘zbekcha matn. */
export const statusText = (status: number) => (status >= 500 ? "Server vaqtincha javob bermayapti. Birozdan keyin qayta urinib ko‘ring." : `Xatolik (${status})`);

/** Ochiq (tokensiz) POST. `retry` — faqat takrorlansa zarari yo‘q so‘rovlar uchun (challenge). */
export const publicPost = <T>(path: string, body: unknown, retry = false) => raw<T>(path, { method: "POST", body: JSON.stringify(body), retry });

/*
 * Saqlangan sessiya. `mode` yo‘q eski sessiya (kod bilan faollashtirilgan) — xodim rejimi.
 * Xotirada ham nusxa turadi: rahbar API’si har chaqiruvda Keychain’ni o‘qimasin.
 */
let current: StoredSession | null = null;
const saved = new Set<(session: StoredSession) => void>();
/** Sessiya yozilganda (kirish, refresh — rol yoki kompaniya nomi o‘zgargan bo‘lishi mumkin). */
export const onSessionSaved = (fn: (session: StoredSession) => void) => {
  saved.add(fn);
  return () => saved.delete(fn);
};

type RawSession = Partial<Omit<TokenResponse, "mode">> & { mode?: SessionMode; login?: string };
function normalize(value: RawSession | null | undefined): StoredSession | null {
  if (!value?.sessionId || !value.refreshToken || !value.deviceId) return null;
  const base = { sessionId: value.sessionId, refreshToken: value.refreshToken, deviceId: value.deviceId, login: value.login };
  if (value.mode === "manager") return value.user && value.company ? { ...base, mode: "manager", user: value.user, company: value.company } : null;
  return value.employee ? { ...base, mode: "employee", employee: value.employee } : null;
}

export async function loadSession() {
  if (current) return current;
  current = normalize(await secureGet<RawSession>(KEYS.session));
  return current;
}
/** Xotiradagi sessiya (yuklangan bo‘lsa) — sinxron. */
export const cachedSession = () => current;

async function saveTokens(tokens: TokenResponse, login?: string) {
  const next = normalize({ ...tokens, login: login || current?.login });
  if (!next) throw new ApiError("Server javobi tushunarsiz. Ilovani yangilang.", 0, "BAD_SESSION");
  access = { token: tokens.accessToken, expiresAt: Date.now() + (tokens.accessExpiresIn - 30) * 1000 };
  current = next;
  await Promise.all([secureSet(KEYS.session, next), secureSet(KEYS.access, { ...access, sessionId: next.sessionId } satisfies SavedAccess)]);
  for (const fn of saved) fn(next);
  return next;
}
/**
 * Sessiya «davri»: har chiqishda oshadi. Chiqish paytida yo‘lda qolgan refresh javobi kelsa —
 * u eski davrga tegishli, tokenlar qayta yozilmaydi (aks holda keyingi ochilishda jimgina kirib qolardi).
 */
let epoch = 0;
/** Sessiyani faqat telefondan o‘chiradi (logout). Qurilma kaliti va bog‘lanish saqlanadi. */
export async function clearSession(reason = "logout") {
  epoch += 1;
  access = null;
  current = null;
  refreshing = null;
  forgetEtags();
  await Promise.all([secureDelete(KEYS.session), secureDelete(KEYS.access)]);
  for (const fn of listeners) fn(reason);
}

/** Hisob bloklangan, xodim bo‘shatilgan, kompaniya to‘xtatilgan — sessiyani saqlashdan foyda yo‘q. */
const FATAL_403 = new Set(["ACCOUNT_BLOCKED", "EMPLOYEE_INACTIVE", "COMPANY_SUSPENDED", "NOT_MANAGER"]);
/** Server sessiyani butunlay rad etdimi (tarmoq xatosi emas) — telefondan chiqish kerak. */
export const isFatalSessionError = (error: unknown) =>
  error instanceof ApiError && (error.status === 401 || (error.status === 403 && FATAL_403.has(error.code || "")));

async function refresh(): Promise<string> {
  const session = await loadSession();
  if (!session) throw new ApiError("Sessiya yo‘q.", 401, "NO_SESSION");
  const started = epoch;
  try {
    const { nonce } = await publicPost<{ nonce: string }>("/mobile/auth/challenge", { deviceId: session.deviceId }, true);
    const signature = await signDevice(signedMessage("refresh", nonce, session.sessionId));
    const tokens = await publicPost<TokenResponse>("/mobile/auth/refresh", { sessionId: session.sessionId, refreshToken: session.refreshToken, nonce, signature });
    if (started !== epoch) throw new ApiError("Sessiya yopildi.", 401, "NO_SESSION");
    // Eski server `mode` yubormasa — saqlangan rejim va ma’lumotlar qoladi.
    const keep = session.mode === "manager" ? { user: session.user, company: session.company } : { employee: session.employee };
    await saveTokens({ ...keep, ...tokens, mode: tokens.mode || session.mode });
    return tokens.accessToken;
  } catch (error) {
    // Tarmoq xatosida sessiya saqlanadi; server rad etsa — chiqamiz.
    if (started === epoch && isFatalSessionError(error)) await clearSession((error as ApiError).code || "SESSION_INVALID");
    throw error;
  }
}
/** Telefonda saqlangan, shu sessiyaga tegishli va muddati o‘tmagan access token’ni xotiraga qaytaradi. */
function restoreAccess() {
  restored ||= (async () => {
    const started = epoch;
    const [saved, session] = await Promise.all([secureGet<SavedAccess>(KEYS.access), loadSession()]);
    if (started === epoch && !access && saved && session && saved.sessionId === session.sessionId && saved.expiresAt > Date.now())
      access = { token: saved.token, expiresAt: saved.expiresAt };
  })();
  return restored;
}
/** Amaldagi access token. `fresh` — server tokenni rad etgan bo‘lsa, yangisini majburan olish. */
export async function accessToken(fresh = false) {
  await restoreAccess();
  if (fresh && !refreshing) access = null;
  const start = () =>
    (refreshing ||= refresh().finally(() => {
      refreshing = null;
    }));
  if (access && access.expiresAt > Date.now()) {
    // Tugashiga oz qolgan — fonda yangilanadi; joriy so‘rov kutmaydi (sekin tarmoqda refresh 2 ta so‘rov).
    if (access.expiresAt - Date.now() < 3 * 60_000) start().catch(() => undefined);
    return access.token;
  }
  return start();
}

/** Xodim API (o‘sha /mini/* va /mobile/* yo‘llari). 401 bo‘lsa bir marta yangilab qayta urinadi. */
export async function api<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const token = await accessToken();
  try {
    return await raw<T>(path, { ...init, token });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (error.code === "DEVICE_REVOKED") {
      await clearSession("DEVICE_REVOKED");
      throw error;
    }
    return raw<T>(path, { ...init, token: await accessToken(true) });
  }
}
export const post = <T>(path: string, body: unknown = {}, timeoutMs?: number) => api<T>(path, { method: "POST", body: JSON.stringify(body), timeoutMs });
export const put = <T>(path: string, body: unknown = {}) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });
export const patch = <T>(path: string, body: unknown = {}) => api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const del = <T>(path: string) => api<T>(path, { method: "DELETE" });

/* ------------------------------------------------------------- kirish --- */
export type LoginResult = { kind: "session"; session: StoredSession } | { kind: "2fa"; message: string };

/**
 * Login + parol bilan kirish. Telefon kaliti shu yerda serverga bog‘lanadi (challenge imzosi):
 * parolning o‘zi yetmaydi — sessiya keyin faqat shu qurilma kaliti bilan yangilanadi.
 * Direktorda Telegram 2FA bo‘lsa — server kod yuboradi, ilova kod bilan qayta chaqiradi (yangi nonce).
 * `fullLogin` — tekshirilgan to‘liq login (ozodbek@staffora.uz).
 */
export async function login(fullLogin: string, password: string, device: DeviceInfo, code?: string): Promise<LoginResult> {
  const publicKey = await devicePublicKey();
  const { nonce } = await publicPost<{ nonce: string }>("/mobile/activation/challenge", { publicKey }, true);
  const normalized = fullLogin.trim().toLowerCase();
  const signature = await signDevice(signedMessage("login", nonce, normalized));
  const result = await publicPost<TokenResponse | { requires2fa: true; message?: string }>("/mobile/auth/login", {
    login: normalized,
    password,
    publicKey,
    nonce,
    signature,
    ...device,
    ...(code ? { code } : {}),
  });
  if ("requires2fa" in result && result.requires2fa) return { kind: "2fa", message: result.message || "Telegram’ga tasdiqlash kodi yuborildi." };
  return { kind: "session", session: await saveTokens(result as TokenResponse, normalized) };
}

/* ------------------------------------- eski faollashtirish (havola orqali) --- */
export type ActivateResult = { kind: "session"; session: StoredSession } | { kind: "pending"; requestId: string; message: string };

/** Faqat eski staffora://activate?code=… havolalari uchun (asosiy kirish — login va parol). */
export async function activate(code: string, device: DeviceInfo): Promise<ActivateResult> {
  const publicKey = await devicePublicKey();
  const { nonce } = await publicPost<{ nonce: string }>("/mobile/activation/challenge", { publicKey }, true);
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const signature = await signDevice(signedMessage("activate", nonce, normalized));
  const result = await publicPost<TokenResponse | { requestId: string; status: "PENDING"; message: string }>("/mobile/activate", {
    code: normalized,
    publicKey,
    nonce,
    signature,
    ...device,
  });
  if ("requestId" in result) return { kind: "pending", requestId: result.requestId, message: result.message };
  return { kind: "session", session: await saveTokens(result) };
}

/** Yangi telefon so‘rovi holati (HR tasdiqlasa — shu yerda sessiya beriladi). */
export async function replacementStatus(requestId: string): Promise<"PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"> {
  const publicKey = await devicePublicKey();
  const { nonce } = await publicPost<{ nonce: string }>("/mobile/activation/challenge", { publicKey }, true);
  const signature = await signDevice(signedMessage("status", nonce, requestId));
  const result = await publicPost<{ status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" } & Partial<TokenResponse>>("/mobile/activation/status", { requestId, publicKey, nonce, signature });
  if (result.status === "APPROVED" && result.accessToken) await saveTokens(result as TokenResponse);
  return result.status;
}

/** Chiqish: serverda sessiya yopiladi, telefondagi tokenlar o‘chiriladi. Qurilma bog‘lanishi qoladi. */
export async function logout() {
  const session = await loadSession();
  if (session) await publicPost("/mobile/auth/logout", { sessionId: session.sessionId, refreshToken: session.refreshToken }).catch(() => undefined);
  await clearSession("logout");
}
