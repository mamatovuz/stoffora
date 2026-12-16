import { afterEach, describe, expect, it, vi } from "vitest";

/*
 * Mobil ilova tarmoq qatlami (mobile/src/lib/api.ts → netRequest): sekin/qotadigan tarmoqda
 * GET hedging, tana uchun vaqt chegarasi, POST takrorlanmasligi va ETag (304) keshi.
 * Expo modullari o‘rniga soddalashtirilgan almashtiruvchilar.
 */
vi.mock("../mobile/src/lib/config", () => ({ API_URL: "https://api.test/api", SERVER_ORIGIN: "https://api.test" }));
vi.mock("../mobile/src/lib/deviceKey", () => ({ devicePublicKey: async () => "pk", signDevice: async () => "sig", signedMessage: () => "msg" }));
vi.mock("../mobile/src/lib/secure", () => ({ KEYS: { session: "s", access: "a" }, secureGet: async () => null, secureSet: async () => undefined, secureDelete: async () => undefined }));

type Call = { url: string; init: RequestInit & { headers?: Record<string, string> } };
type Behaviour = (call: Call) => Promise<Response>;

/** Abort bo‘lguncha osilib turadigan va’da (qotgan ulanish). */
const hang = (signal?: AbortSignal | null) =>
  new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function stubFetch(behaviours: Behaviour[]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init: Call["init"]) => {
    const call = { url, init };
    calls.push(call);
    const next = behaviours[Math.min(calls.length - 1, behaviours.length - 1)];
    return next(call);
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("mobil tarmoq: netRequest", () => {
  it("GET: birinchi ulanish qotsa — 2.5 s dan keyin parallel urinish javobi olinadi", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const calls = stubFetch([(c) => hang(c.init.signal), async () => json({ ok: 1 })]);
    const started = Date.now();
    const result = await netRequest("https://api.test/api/x");
    const took = Date.now() - started;
    expect(result.body).toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
    expect(took).toBeGreaterThanOrEqual(2_400);
    expect(took).toBeLessThan(4_000);
    // G‘olib chiqqandan keyin qotgan urinish bekor qilinadi.
    expect(calls[0].init.signal?.aborted).toBe(true);
  }, 10_000);

  it("GET: sarlavha kelib tana qotsa ham vaqt chegarasi ishlaydi va qayta urinadi", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const stalledBody: Behaviour = async (c) =>
      ({ status: 200, ok: true, headers: new Headers(), text: () => hang(c.init.signal) }) as unknown as Response;
    const calls = stubFetch([stalledBody, async () => json({ fresh: true })]);
    const result = await netRequest("https://api.test/api/y", { timeoutMs: 600, hedge: false });
    expect(result.body).toEqual({ fresh: true });
    expect(calls).toHaveLength(2);
  }, 10_000);

  it("GET: internet umuman yo‘q — tez (≈2 s) «Internet aloqasi yo‘q»", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const calls = stubFetch([async () => Promise.reject(new TypeError("Network request failed"))]);
    const started = Date.now();
    await expect(netRequest("https://api.test/api/z")).rejects.toMatchObject({ code: "NETWORK", message: expect.stringMatching(/^Internet aloqasi yo‘q/) });
    expect(calls).toHaveLength(3);
    expect(Date.now() - started).toBeLessThan(4_000);
  }, 10_000);

  it("GET: 503 (deploy) — qayta urinadi va muvaffaqiyatli javobni oladi", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const calls = stubFetch([async () => json({ message: "x" }, 503), async () => json({ ready: true })]);
    const result = await netRequest("https://api.test/api/w", { hedge: false });
    expect(result.body).toEqual({ ready: true });
    expect(calls).toHaveLength(2);
  });

  it("POST: vaqt tugasa takrorlanmaydi (ikki marta yozilmasin)", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const calls = stubFetch([(c) => hang(c.init.signal)]);
    await expect(netRequest("https://api.test/api/mark", { method: "POST", body: "{}", timeoutMs: 300, retry: true })).rejects.toMatchObject({
      code: "NETWORK",
      body: { timeout: true },
    });
    expect(calls).toHaveLength(1);
  });

  it("POST retry: faqat ulanish xatosida qayta (challenge)", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const calls = stubFetch([async () => Promise.reject(new TypeError("fail")), async () => json({ nonce: "n" })]);
    const result = await netRequest("https://api.test/api/challenge", { method: "POST", body: "{}", retry: true });
    expect(result.body).toEqual({ nonce: "n" });
    expect(calls).toHaveLength(2);
  });

  it("ETag: o‘zgarmagan ma’lumot — 304, tana keshdan (har safar yangi nusxa)", async () => {
    const { netRequest } = await import("../mobile/src/lib/api");
    const calls = stubFetch([
      async () => json({ rows: [1, 2, 3] }, 200, { etag: 'W/"abc"' }),
      async (c) => (c.init.headers?.["if-none-match"] === 'W/"abc"' ? new Response(null, { status: 304 }) : json({ wrong: true })),
    ]);
    const first = await netRequest("https://api.test/api/day", { headers: { accept: "application/json" } });
    (first.body as { rows: number[] }).rows.push(99); // ekran obyektni o‘zgartirsa ham kesh buzilmaydi
    const second = await netRequest("https://api.test/api/day", { headers: { accept: "application/json" } });
    expect(calls[1].init.headers?.["if-none-match"]).toBe('W/"abc"');
    expect(second).toMatchObject({ status: 200, ok: true, body: { rows: [1, 2, 3] } });
  });
});
