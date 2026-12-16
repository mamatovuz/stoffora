import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../lib/types";

/*
 * Support operatorlari: AI hal qila olmagan murojaat Telegram ID bilan qo‘shilgan (va /support yozgan)
 * operatorga bot orqali boradi; operator javobi mijozga support hisobi nomidan ketadi; operator olgan
 * suhbatda AI jim, mijozning yangi xabarlari operatorga uzatiladi; «Hal qilindi» — AI qaytadi.
 */

const sent: { chatId: string | number; text: string; options?: Record<string, unknown> }[] = [];
let nextMessageId = 100;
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
const CHAT = "bc1:7001";
const client = (text: string) => ({ connectionId: "bc1", chatId: "7001", from: { id: "7001", name: "Ali Valiyev", username: "ali" }, text });

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "staffora-support-op-"));
  process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
  vi.resetModules();
  // Haqiqiy telegram.ts support modullarini qayta yuklaydi (aylanma import) — minimal o‘rinbosar.
  vi.doMock("../server/telegram", () => ({
    botApi: () => fakeApi,
    sendTelegramMessage: async () => true,
    getTelegramBotState: () => ({ state: "running" }),
    telegramBotUsername: () => "staffora_app",
  }));
  store = await import("../lib/store");
  agent = await import("../server/support/agent");
  operators = await import("../server/support/operators");
  const now = new Date().toISOString();
  await store.updateDb((db: Database) => {
    db.platformSettings ||= {};
    db.platformSettings.supportBot = {
      connections: [{ id: "bc1", userId: "9000", name: "Staffora Support", canReply: true, enabled: true, updatedAt: now }],
      operators: [
        { id: "op1", telegramId: "5001", name: "Dilnoza", addedAt: now, addedBy: "Root", activatedAt: now },
        { id: "op2", telegramId: "5002", name: "Hali ulanmagan", addedAt: now, addedBy: "Root" },
      ],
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

const chat = async () => (await store.readDb()).supportChats.find((c) => c.id === CHAT)!;

describe("Telegram support operatorlari", () => {
  it("«operator» so‘ralsa — murojaat faqat /support yozgan operatorga tugmalar bilan boradi", async () => {
    const replies = await agent.handleSupportMessage(client("operator bilan gaplashmoqchiman"));
    expect(replies[0].text).toMatch(/menejerga uzatdim/);
    expect(sent.map((m) => m.chatId)).toEqual(["5001"]);
    const markup = sent[0].options?.reply_markup as { inline_keyboard: { callback_data: string }[][] };
    const row = await chat();
    expect(row.escalatedAt).toBeTruthy();
    expect(row.ref).toMatch(/^[\w-]{6,}$/);
    expect(markup.inline_keyboard[0].map((b) => b.callback_data)).toEqual([`sup:r:${row.ref}`, `sup:d:${row.ref}`]);
    expect(row.operatorMessages).toEqual([{ telegramId: "5001", messageId: nextMessageId }]);
  });

  it("operator javobi mijozga support hisobidan ketadi va AI shu suhbatda jim turadi", async () => {
    await operators.sendToClient(CHAT, "Salom! Hozir yordam beraman.", { name: "Dilnoza", telegramId: "5001" });
    expect(sent[0]).toMatchObject({ chatId: 7001, text: "Salom! Hozir yordam beraman.", options: { business_connection_id: "bc1" } });
    const row = await chat();
    expect(row.assignedTo?.telegramId).toBe("5001");
    expect(row.pausedUntil! > new Date().toISOString()).toBe(true);
    expect(row.history.at(-1)?.text).toBe("👤 Dilnoza: Salom! Hozir yordam beraman.");
  });

  it("operator olgan suhbatda mijozning yangi xabari AI’siz operatorga uzatiladi", async () => {
    const replies = await agent.handleSupportMessage(client("Rahmat, kutyapman"));
    expect(replies).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0].chatId).toBe("5001");
    expect(sent[0].text).toContain("Rahmat, kutyapman");
    expect((await chat()).history.at(-1)?.text).toBe("Rahmat, kutyapman");
  });

  it("«Hal qilindi» — murojaat yopiladi, AI qaytadi, operator statistikasi oshadi", async () => {
    await operators.resolveChat(CHAT);
    const db = await store.readDb();
    const row = db.supportChats.find((c) => c.id === CHAT)!;
    expect(row.escalatedAt).toBeUndefined();
    expect(row.assignedTo).toBeUndefined();
    expect(row.pausedUntil).toBeUndefined();
    expect(row.resolvedAt).toBeTruthy();
    expect(db.platformSettings?.supportBot?.operators?.find((o) => o.id === "op1")?.handled).toBe(1);
  });

  it("AI o‘chirilgan bo‘lsa — har bir yangi murojaat operatorga boradi, mijozga AI javob bermaydi", async () => {
    await store.updateDb((db) => {
      db.platformSettings!.supportBot!.enabled = false;
    });
    const replies = await agent.handleSupportMessage({ ...client("Narxlar qancha?"), chatId: "7002", from: { id: "7002", name: "Vali" } });
    expect(replies).toEqual([]);
    expect(sent.map((m) => m.chatId)).toEqual(["5001"]);
    expect(sent[0].text).toContain("Narxlar qancha?");
  });

  it("mijoz 24 soatdan beri yozmagan bo‘lsa — tushunarli xato", async () => {
    fakeApi.sendMessage.mockRejectedValueOnce(Object.assign(new Error("Bad Request"), { description: "Bad Request: BUSINESS_PEER_USAGE_MISSING" }));
    await expect(operators.sendToClient(CHAT, "Salom", { name: "Dilnoza" })).rejects.toThrow(/24 soat/);
  });
});
