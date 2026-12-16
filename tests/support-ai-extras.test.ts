import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../lib/types";
import { classifyReason, describeDays, isWorkingTime, matchFaq, parseRating } from "../server/support/insights";

/*
 * Support AI qo‘shimchalari: avto-javoblar (AI’siz), maxsus salom, ish vaqtidan tashqari ogohlantirish,
 * bloklash, analitika hodisalari (uzatildi → javob → hal qilindi → baho) va 👍/👎 baho.
 */

const sent: { chatId: string | number; text: string; options?: Record<string, unknown> }[] = [];
let nextMessageId = 500;
const fakeApi = {
  sendMessage: vi.fn(async (chatId: string | number, text: string, options?: Record<string, unknown>) => {
    sent.push({ chatId, text, options });
    nextMessageId += 1;
    return { message_id: nextMessageId };
  }),
};

let dir = "";
let store: typeof import("../lib/store");
let agent: typeof import("../server/support/agent");
let operators: typeof import("../server/support/operators");
let insights: typeof import("../server/support/insights");
const msg = (chatId: string, text: string, name = "Mijoz") => ({ connectionId: "bc1", chatId, from: { id: chatId, name }, text });
const chatOf = async (chatId: string) => (await store.readDb()).supportChats.find((c) => c.id === `bc1:${chatId}`);

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "staffora-support-extra-"));
  process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
  delete process.env.STAFFORA_AI_API_KEY;
  vi.resetModules();
  vi.doMock("../server/telegram", () => ({
    botApi: () => fakeApi,
    sendTelegramMessage: async () => true,
    getTelegramBotState: () => ({ state: "running" }),
    telegramBotUsername: () => "staffora_app",
  }));
  store = await import("../lib/store");
  agent = await import("../server/support/agent");
  operators = await import("../server/support/operators");
  insights = await import("../server/support/insights");
  const now = new Date().toISOString();
  await store.updateDb((db: Database) => {
    db.platformSettings ||= {};
    db.platformSettings.supportBot = {
      connections: [{ id: "bc1", userId: "9000", name: "Staffora Support", canReply: true, enabled: true, updatedAt: now }],
      operators: [{ id: "op1", telegramId: "5001", name: "Dilnoza", addedAt: now, addedBy: "Root", activatedAt: now }],
      faq: [
        { id: "f1", keywords: ["narx", "tarif", "цена"], answer: "Narxlar: 1 xodim — 15 000 so‘m/oy.", enabled: true },
        { id: "f2", keywords: ["o'chiq"], answer: "Bu javob o‘chirilgan.", enabled: false },
      ],
      greeting: { uz: "Xush kelibsiz! <Staffora> yordamchisi." },
      askRating: true,
    };
  });
});
afterAll(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows: SQLite fayli hali band bo‘lishi mumkin */
  }
});
beforeEach(() => {
  sent.length = 0;
});

describe("Support AI yordamchi qoidalari", () => {
  it("ish vaqti Toshkent bo‘yicha (UTC+5) hisoblanadi", () => {
    const hours = { enabled: true, start: "09:00", end: "18:00", days: [1, 2, 3, 4, 5] };
    expect(isWorkingTime(hours, new Date("2026-12-14T05:00:00Z"))).toBe(true); // Du 10:00
    expect(isWorkingTime(hours, new Date("2026-12-14T13:30:00Z"))).toBe(false); // Du 18:30
    expect(isWorkingTime(hours, new Date("2026-12-19T06:00:00Z"))).toBe(false); // Sh 11:00
    expect(isWorkingTime({ ...hours, start: "22:00", end: "06:00", days: [0, 1, 2, 3, 4, 5, 6] }, new Date("2026-12-14T20:00:00Z"))).toBe(true); // 01:00
    expect(isWorkingTime({ ...hours, enabled: false }, new Date("2026-12-19T06:00:00Z"))).toBe(true);
    expect(describeDays([1, 2, 3, 4, 5], "uz")).toBe("Du–Ju");
    expect(describeDays([1, 3, 6], "ru")).toBe("Пн, Ср, Сб");
  });

  it("baho: 👍/👎, 1–5, yulduzlar va qisqa so‘zlar; uzun matn — baho emas", () => {
    expect(parseRating("👍")).toBe(5);
    expect(parseRating("👎")).toBe(1);
    expect(parseRating("4")).toBe(4);
    expect(parseRating("⭐⭐⭐")).toBe(3);
    expect(parseRating("Rahmat!")).toBe(5);
    expect(parseRating("yomon")).toBe(1);
    expect(parseRating("10")).toBeUndefined();
    expect(parseRating("Yana bir savolim bor edi, narxlar qancha?")).toBeUndefined();
  });

  it("avto-javob kalit so‘z boshidan mos keladi, o‘chirilgani ishlamaydi", () => {
    const faq = [
      { id: "a", keywords: ["narx"], answer: "A" },
      { id: "b", keywords: ["o'chiq"], answer: "B", enabled: false },
    ];
    expect(matchFaq(faq, "Narxlari qancha?")?.id).toBe("a");
    expect(matchFaq(faq, "Tovarnarx")).toBeUndefined();
    expect(matchFaq(faq, "o‘chiq")).toBeUndefined();
    expect(classifyReason("To‘lov qanday qilinadi?")).toBe("To‘lov va tarif");
    expect(classifyReason("Face ID ishlamayapti")).toBe("Texnik muammo");
  });
});

describe("Telegram support: yangi funksiyalar", () => {
  it("birinchi salomga maxsus salom matni (HTML xavfsiz)", async () => {
    const replies = await agent.handleSupportMessage(msg("8001", "Assalomu alaykum"));
    expect(replies).toEqual([{ text: "Xush kelibsiz! &lt;Staffora&gt; yordamchisi." }]);
  });

  it("kalit so‘z topilsa AI’siz avto-javob beriladi va hisoblagich oshadi", async () => {
    const replies = await agent.handleSupportMessage(msg("8001", "Salom, narxi qancha?"));
    expect(replies).toEqual([{ text: "Narxlar: 1 xodim — 15 000 so‘m/oy." }]);
    const db = await store.readDb();
    expect(db.platformSettings?.supportBot?.faq?.find((f) => f.id === "f1")?.hits).toBe(1);
    expect((await chatOf("8001"))?.events?.at(-1)).toMatchObject({ kind: "faq", id: "f1" });
    expect(db.aiUsageLogs).toHaveLength(0);
  });

  it("ish vaqtidan tashqari operatorga uzatilganda mijozga ogohlantirish qo‘shiladi (bir marta)", async () => {
    await store.updateDb((db) => {
      // Hech qachon ish vaqti bo‘lmaydi: ish kunlari ro‘yxati bo‘sh.
      db.platformSettings!.supportBot!.hours = { enabled: true, start: "09:00", end: "18:00", days: [] };
    });
    const replies = await agent.handleSupportMessage(msg("8002", "operator kerak"));
    expect(replies.map((r) => r.text)).toEqual([expect.stringMatching(/menejerga uzatdim/), expect.stringMatching(/ish vaqtidan tashqari/)]);
    expect((await chatOf("8002"))?.events).toEqual([expect.objectContaining({ kind: "escalated", reason: "operator kerak" })]);
    const again = await agent.handleSupportMessage(msg("8002", "operator bilan gaplashay"));
    expect(again.map((r) => r.text).join("\n")).not.toMatch(/ish vaqtidan tashqari/);
    await store.updateDb((db) => {
      db.platformSettings!.supportBot!.hours = undefined;
    });
  });

  it("operator javobi va «Hal qilindi»: javob vaqti, hal qiluvchi va baho so‘rovi yoziladi", async () => {
    await operators.sendToClient("bc1:8002", "Salom, yordam beraman", { name: "Dilnoza", telegramId: "5001" });
    await operators.sendToClient("bc1:8002", "Yana bir narsa", { name: "Dilnoza", telegramId: "5001" });
    let row = await chatOf("8002");
    expect(row?.events?.filter((e) => e.kind === "replied")).toEqual([expect.objectContaining({ kind: "replied", by: "Dilnoza", minutes: 0 })]);
    sent.length = 0;
    await operators.resolveChat("bc1:8002", "Dilnoza");
    row = await chatOf("8002");
    expect(row?.events?.at(-1)).toMatchObject({ kind: "resolved", by: "Dilnoza" });
    expect(sent).toEqual([expect.objectContaining({ chatId: 8002, text: expect.stringMatching(/baholang/), options: { business_connection_id: "bc1" } })]);
    expect(row?.ratingAskedAt).toBeTruthy();
  });

  it("mijoz 👍 yozsa baho saqlanadi; keyingi xabar endi baho sifatida olinmaydi", async () => {
    const replies = await agent.handleSupportMessage(msg("8002", "👍"));
    expect(replies[0].text).toMatch(/Rahmat/);
    const row = await chatOf("8002");
    expect(row?.rating?.score).toBe(5);
    expect(row?.events?.at(-1)).toMatchObject({ kind: "rated", score: 5 });
    // Baho bir marta olinadi: «5» endi oddiy savol — AI tokeni yo‘q, shuning uchun operatorga uzatiladi.
    const next = await agent.handleSupportMessage(msg("8002", "5"));
    expect(next[0]?.text).toMatch(/menejerga uzatdim/);
  });

  it("analitika uzatish, javob vaqti, hal qilish, baho va avto-javoblarni hisoblaydi", async () => {
    const stats = insights.supportAnalytics(await store.readDb(), 7);
    expect(stats.days).toHaveLength(7);
    expect(stats.totals).toMatchObject({ escalated: 2, resolved: 1, open: 1, faqHits: 1, firstReplyMedian: 0, csat: 100, ratings: { up: 1, neutral: 0, down: 0 } });
    expect(stats.totals.active).toBeGreaterThanOrEqual(2);
    expect(stats.operators[0]).toMatchObject({ name: "Dilnoza", replies: 1, resolved: 1 });
    expect(stats.reasons).toEqual(expect.arrayContaining([{ label: "Jonli operator", count: 1 }, { label: "Boshqa", count: 1 }]));
  });

  it("bloklangan suhbat: javob ham, uzatish ham, yozish ham yo‘q", async () => {
    await store.updateDb((db) => {
      const row = db.supportChats.find((c) => c.id === "bc1:8001")!;
      row.blockedAt = new Date().toISOString();
    });
    const before = (await chatOf("8001"))!.messages;
    const replies = await agent.handleSupportMessage(msg("8001", "operator!!!"));
    expect(replies).toEqual([]);
    expect(sent).toHaveLength(0);
    expect((await chatOf("8001"))!.messages).toBe(before);
  });

  it("sinov maydoni: avto-javob va operator yo‘lini AI’siz ko‘rsatadi, hech narsa saqlamaydi", async () => {
    const chatsBefore = (await store.readDb()).supportChats.length;
    const faq = await agent.previewSupportReply({ text: "tarif qanaqa?" }, "root");
    expect(faq).toMatchObject({ route: "faq", faqId: "f1", replies: ["Narxlar: 1 xodim — 15 000 so‘m/oy."] });
    const human = await agent.previewSupportReply({ text: "менеджер нужен" }, "root");
    expect(human).toMatchObject({ route: "human", lang: "ru" });
    const free = await agent.previewSupportReply({ text: "Grafikni qanday tuzaman?" }, "root");
    expect(free.route).toBe("human");
    expect(free.note).toMatch(/tokeni yo‘q/);
    expect((await store.readDb()).supportChats.length).toBe(chatsBefore);
  });
});
