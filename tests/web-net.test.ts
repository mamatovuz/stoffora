import { afterEach, describe, expect, it, vi } from "vitest";
import { NetError, resilientFetch } from "../src/net";

/*
 * Panel va Telegram Mini App tarmoq qatlami (src/net.ts): qotgan ulanishda hedging, tana uchun
 * vaqt chegarasi, POST takrorlanmasligi va chaqiruvchi bekor qilishi.
 */
type Init = RequestInit & { signal?: AbortSignal };
const hang = (signal?: AbortSignal | null) => new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));

function stubFetch(behaviours: ((init: Init) => Promise<Response>)[]) {
  const calls: Init[] = [];
  vi.stubGlobal("fetch", (_url: string, init: Init) => {
    calls.push(init);
    return behaviours[Math.min(calls.length - 1, behaviours.length - 1)](init);
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("web tarmoq: resilientFetch", () => {
  it("GET: qotgan ulanish o‘rniga 3 s dan keyingi zaxira urinish javobi", async () => {
    const calls = stubFetch([(init) => hang(init.signal), async () => new Response('{"ok":1}', { status: 200 })]);
    const started = Date.now();
    const { response, text } = await resilientFetch("/api/x");
    expect(response.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(4_500);
    expect(calls[0].signal?.aborted).toBe(true);
  }, 10_000);

  it("GET: sarlavha kelib tana qotsa — chegara tanani ham qamraydi", async () => {
    const stalled = async (init: Init) => ({ status: 200, ok: true, text: () => hang(init.signal) }) as unknown as Response;
    const calls = stubFetch([stalled, async () => new Response('{"fresh":true}', { status: 200 })]);
    const { text } = await resilientFetch("/api/y", { timeoutMs: 500, hedge: false });
    expect(JSON.parse(text)).toEqual({ fresh: true });
    expect(calls).toHaveLength(2);
  }, 10_000);

  it("POST: vaqt tugasa takrorlanmaydi va NetError(timeout)", async () => {
    const calls = stubFetch([(init) => hang(init.signal)]);
    await expect(resilientFetch("/api/mark", { method: "POST", body: "{}", timeoutMs: 300, retry: true })).rejects.toMatchObject({ timeout: true });
    expect(calls).toHaveLength(1);
  });

  it("chaqiruvchi bekor qilsa — AbortError, qayta urinish yo‘q", async () => {
    const calls = stubFetch([(init) => hang(init.signal)]);
    const controller = new AbortController();
    const pending = resilientFetch("/api/z", { signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(1);
  });

  it("ulanib bo‘lmasa — 3 urinishdan keyin NetError (vaqt tugashi emas)", async () => {
    const calls = stubFetch([async () => Promise.reject(new TypeError("Failed to fetch"))]);
    const error = await resilientFetch("/api/w").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NetError);
    expect((error as NetError).timeout).toBe(false);
    expect(calls).toHaveLength(3);
  }, 10_000);
});
