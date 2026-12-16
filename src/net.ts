/*
 * Brauzer (panel va Telegram Mini App) uchun mustahkam fetch. O‘zbekistondan server yo‘li vaqti-vaqti
 * bilan «qotadi» (o‘lchov: ~15% so‘rovda ulanish yoki javob tanasi bir necha soniya osilib qoladi).
 *
 *  • Har urinishning vaqt chegarasi javob TANASINI ham qamraydi (ilgari sarlavha kelib, tana qotsa —
 *    ekran cheksiz «yuklanmoqda»da qolardi: chegara faqat sarlavhagacha edi).
 *  • GET: 3 s ichida javob bo‘lmasa — parallel zaxira urinish (hedging); birinchi kelgani olinadi.
 *  • Tez yiqiladigan xato va 502/503/504 (deploy) — qisqa kutib qayta urinish.
 *  • POST/PUT/DELETE takrorlanmaydi; `retry: true` bo‘lsa — faqat ulanish xatosida (vaqt tugashida emas:
 *    server bajargan bo‘lishi mumkin).
 */

const RETRY_DELAYS = [500, 1_500];
const TRANSIENT_STATUS = new Set([502, 503, 504]);
const GET_ATTEMPT_MS = 12_000;
const HEDGE_MS = 3_000;
const MAX_GET_ATTEMPTS = 3;
const GET_DEADLINE_MS = 25_000;

/** Tarmoq xatosi: `timeout` — server javob bermadi; aks holda — ulanib bo‘lmadi. */
export class NetError extends Error {
  constructor(public timeout: boolean) {
    super(timeout ? "timeout" : "network");
  }
}
export type Fetched = { response: Response; text: string };
export type ResilientInit = RequestInit & { timeoutMs?: number; retry?: boolean; hedge?: boolean };

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;
const abortError = () => new DOMException("So‘rov bekor qilindi.", "AbortError");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function once(url: string, init: RequestInit, timeoutMs: number, signals: (AbortSignal | undefined)[]): Promise<Fetched> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const abort = () => controller.abort();
  for (const signal of signals) signal?.addEventListener("abort", abort);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = response.status === 204 ? "" : await response.text();
    return { response, text };
  } catch {
    throw new NetError(timedOut);
  } finally {
    clearTimeout(timer);
    for (const signal of signals) signal?.removeEventListener("abort", abort);
  }
}

async function sequential(url: string, init: RequestInit, timeoutMs: number, retry: boolean, outer?: AbortSignal): Promise<Fetched> {
  for (let index = 0; ; index += 1) {
    try {
      const result = await once(url, init, timeoutMs, [outer]);
      if (retry && TRANSIENT_STATUS.has(result.response.status) && index < RETRY_DELAYS.length) {
        await sleep(RETRY_DELAYS[index]);
        continue;
      }
      return result;
    } catch (error) {
      if (outer?.aborted) throw abortError();
      const timeout = error instanceof NetError && error.timeout;
      if (retry && !timeout && index < RETRY_DELAYS.length && !offline()) {
        await sleep(RETRY_DELAYS[index]);
        continue;
      }
      throw error instanceof NetError ? error : new NetError(false);
    }
  }
}

function hedged(url: string, init: RequestInit, attemptMs: number, useHedge: boolean, outer?: AbortSignal): Promise<Fetched> {
  return new Promise<Fetched>((resolve, reject) => {
    if (outer?.aborted) return reject(abortError());
    const cancel = new AbortController();
    const started = Date.now();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let launched = 0;
    let running = 0;
    let done = false;
    let sawTimeout = false;
    let transient: Fetched | undefined;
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
      outer?.removeEventListener("abort", onOuter);
      settle();
    };
    const onOuter = () => finish(() => reject(abortError()));
    outer?.addEventListener("abort", onOuter);
    const giveUp = () => finish(() => (transient ? resolve(transient) : reject(new NetError(sawTimeout))));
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
      once(url, init, Math.min(attemptMs, remaining), [cancel.signal]).then(
        (result) => {
          running -= 1;
          if (done) return;
          if (TRANSIENT_STATUS.has(result.response.status) && launched < MAX_GET_ATTEMPTS) {
            transient = result;
            if (!running) later(launch, retryDelay());
            return;
          }
          finish(() => resolve(result));
        },
        (error: unknown) => {
          running -= 1;
          if (done) return;
          if (error instanceof NetError && error.timeout) sawTimeout = true;
          if (running) return; // boshqa urinish hali yo‘lda
          if (launched < MAX_GET_ATTEMPTS && !offline()) later(launch, sawTimeout ? 0 : retryDelay());
          else giveUp();
        },
      );
    };
    launch();
    if (useHedge) later(launch, HEDGE_MS);
  });
}

/** fetch + vaqt chegarasi (tana bilan) + qayta urinish + (GET’da) hedging. Javob tanasi matn sifatida qaytadi. */
export function resilientFetch(url: string, options: ResilientInit = {}): Promise<Fetched> {
  const { timeoutMs, retry, hedge, signal, ...init } = options;
  const method = (init.method || "GET").toUpperCase();
  if (method === "GET") return hedged(url, init, timeoutMs ?? GET_ATTEMPT_MS, hedge !== false, signal ?? undefined);
  return sequential(url, init, timeoutMs ?? 20_000, Boolean(retry), signal ?? undefined);
}

/** Matnni JSON sifatida o‘qiydi (bo‘sh yoki JSON bo‘lmasa — `fallback`). */
export function parseJson<T>(text: string, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
