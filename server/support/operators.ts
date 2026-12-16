import { randomBytes } from "node:crypto";
import type { Api, Bot, Context } from "grammy";
import type { InlineKeyboardMarkup } from "grammy/types";
import { readDb, updateDb } from "../../lib/store";
import type { Database } from "../../lib/types";
import type { SupportChat, SupportOperator } from "../../lib/support/types";
import { daysLeft } from "../../lib/platform/subscriptions";
import { botApi } from "../telegram";
import { platformAudit } from "../platform/audit";
import { lastEvent, pushEvent, RATING_TEXT } from "./insights";

/*
 * Support operatorlari (jonli xodimlar):
 *   1) super admin panelda operatorning Telegram ID sini kiritadi;
 *   2) xodim @staffora_app ga /support yozadi — ID mos kelsa operator sifatida ulanadi;
 *   3) AI hal qila olmagan murojaat shu xodimga bot orqali keladi («✍️ Javob berish» · «✅ Hal qilindi»);
 *   4) xodim javobni botning o‘ziga yozadi (yoki murojaatga reply qiladi) — mijozga support hisobi nomidan boradi.
 * Javob yozilgan suhbatda AI jim turadi; «Hal qilindi» dan keyin AI yana javob beradi.
 */

const now = () => new Date().toISOString();
const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const HISTORY = 20;

export const newRef = () => randomBytes(6).toString("base64url");
export const operatorOf = (db: Database, telegramId: string) => db.platformSettings?.supportBot?.operators?.find((o) => o.telegramId === telegramId);
/** /support yozib ulangan va to‘xtatilmagan operatorlar. */
export const readyOperators = (db: Database) => (db.platformSettings?.supportBot?.operators || []).filter((o) => o.activatedAt && !o.paused);
const replyMinutes = (db: Database) => Math.max(30, db.platformSettings?.supportBot?.pauseMinutes ?? 60);
export const isOpen = (chat: SupportChat) => Boolean(chat.escalatedAt && !chat.resolvedAt);

function pushHistory(chat: SupportChat, role: "user" | "assistant", text: string) {
  chat.history.push({ role, text: text.slice(0, 500), at: now() });
  if (chat.history.length > HISTORY) chat.history = chat.history.slice(-HISTORY);
}

const who = (chat: SupportChat) => `${esc(chat.displayName || "Mijoz")}${chat.username ? ` · @${esc(chat.username)}` : ""}`;

function card(db: Database, chat: SupportChat, text: string, compact: boolean) {
  if (compact) return `💬 <b>${who(chat)}</b>\n${esc(text.slice(0, 900))}`;
  const company = chat.companyId ? db.companies.find((c) => c.id === chat.companyId) : undefined;
  const left = company?.subscription ? daysLeft(company.subscription) : null;
  const recent = chat.history
    .slice(-4)
    .map((m) => `${m.role === "user" ? "👤" : "🤖"} ${esc(m.text.slice(0, 160))}`)
    .join("\n");
  return [
    "🆘 <b>Yangi murojaat</b>",
    who(chat),
    company ? `🏢 ${esc(company.name)}${left !== null ? ` · sinov: ${left} kun` : ""}` : "",
    "",
    `«${esc(text.slice(0, 400))}»`,
    recent ? `\n${recent}` : "",
  ]
    .filter((line, i) => line || i === 3)
    .join("\n");
}

const keyboard = (ref: string): InlineKeyboardMarkup => ({
  inline_keyboard: [
    [
      { text: "✍️ Javob berish", callback_data: `sup:r:${ref}` },
      { text: "✅ Hal qilindi", callback_data: `sup:d:${ref}` },
    ],
  ],
});

/**
 * Murojaatni operatorlarga yuboradi (chat obyektini o‘zgartiradi: ref, operatorMessages).
 * Murojaat kimgadir biriktirilgan bo‘lsa — faqat unga. Qaytaradi: nechta operatorga yetdi.
 */
export async function routeToOperators(chat: SupportChat, text: string, options: { compact?: boolean; db?: Database } = {}) {
  const db = options.db || (await readDb());
  const ready = readyOperators(db);
  const assigned = chat.assignedTo && ready.filter((o) => o.telegramId === chat.assignedTo!.telegramId);
  const targets = assigned?.length ? assigned : ready;
  const api = botApi();
  if (!api || !targets.length) return 0;
  chat.ref ||= newRef();
  let sent = 0;
  for (const operator of targets) {
    try {
      const message = await api.sendMessage(operator.telegramId, card(db, chat, text, Boolean(options.compact)), {
        parse_mode: "HTML",
        reply_markup: keyboard(chat.ref),
        link_preview_options: { is_disabled: true },
      });
      chat.operatorMessages = [...(chat.operatorMessages || []), { telegramId: operator.telegramId, messageId: message.message_id }].slice(-60);
      sent += 1;
    } catch (error) {
      console.warn("Support operatoriga yuborilmadi", operator.telegramId, (error as Error).message);
    }
  }
  return sent;
}

/** Operator yoki super admin (panel) javobi — mijozga support hisobi nomidan. */
export async function sendToClient(chatId: string, text: string, actor: { name: string; telegramId?: string }, api: Api | undefined = botApi()) {
  if (!api) throw Object.assign(new Error("Telegram bot ishlamayapti."), { status: 503 });
  const db = await readDb();
  const chat = db.supportChats.find((c) => c.id === chatId);
  if (!chat) throw Object.assign(new Error("Suhbat topilmadi."), { status: 404 });
  const connection = db.platformSettings?.supportBot?.connections?.find((c) => c.id === chat.businessConnectionId);
  if (!connection?.enabled || !connection.canReply) throw Object.assign(new Error("Support hisobi ulanmagan yoki «Xabarlarga javob berish» ruxsati yo‘q."), { status: 409 });
  try {
    await api.sendMessage(Number(chat.chatId), text, { business_connection_id: chat.businessConnectionId, link_preview_options: { is_disabled: true } });
  } catch (error) {
    const description = String((error as { description?: string }).description || (error as Error).message || "");
    const expired = /BUSINESS_PEER|not allowed|USAGE_INVALID|PEER_ID_INVALID|chat not found/i.test(description);
    throw Object.assign(new Error(expired ? "Mijoz 24 soatdan beri yozmagan — Telegram javob yuborishga ruxsat bermaydi." : `Telegram: ${description}`), { status: 409 });
  }
  const minutes = replyMinutes(db);
  return updateDb((next) => {
    const row = next.supportChats.find((c) => c.id === chatId);
    if (!row) return undefined;
    pushHistory(row, "assistant", `👤 ${actor.name}: ${text}`);
    // Analitika: har bir murojaatga birinchi jonli javob (javob vaqti — uzatilgandan beri).
    const boundary = lastEvent(row, ["escalated", "replied", "resolved"]);
    if (boundary?.kind !== "replied") {
      const since = boundary?.kind === "escalated" ? boundary.at : isOpen(row) ? row.escalatedAt : undefined;
      pushEvent(row, { kind: "replied", at: now(), by: actor.name, minutes: since ? Math.max(0, Math.round((Date.now() - Date.parse(since)) / 60_000)) : undefined });
    }
    row.pausedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
    if (actor.telegramId) row.assignedTo = { telegramId: actor.telegramId, name: actor.name, at: row.assignedTo?.telegramId === actor.telegramId ? row.assignedTo.at : now() };
    row.updatedAt = now();
    return row;
  });
}

/**
 * «Hal qilindi»: AI yana javob beradi, operator statistikasi oshadi.
 * Sozlamada yoqilgan bo‘lsa — mijozdan 👍/👎 baho so‘raladi (faqat haqiqatan ochiq murojaat yopilganda).
 */
export async function resolveChat(chatId: string, by?: string) {
  const { row, ask } = await updateDb((db) => {
    const row = db.supportChats.find((c) => c.id === chatId);
    if (!row) throw Object.assign(new Error("Suhbat topilmadi."), { status: 404 });
    const wasOpen = isOpen(row);
    const operator = row.assignedTo && operatorOf(db, row.assignedTo.telegramId);
    if (operator && wasOpen) operator.handled = (operator.handled || 0) + 1;
    if (wasOpen) pushEvent(row, { kind: "resolved", at: now(), by: by || row.assignedTo?.name });
    row.resolvedAt = now();
    row.escalatedAt = undefined;
    row.assignedTo = undefined;
    row.pausedUntil = undefined;
    row.updatedAt = now();
    for (const [key, mode] of replyMode) if (mode.ref === row.ref) replyMode.delete(key);
    return { row, ask: wasOpen && db.platformSettings?.supportBot?.askRating === true && !row.admin && !row.blockedAt };
  });
  if (ask) await askRating(row).catch((error) => console.warn("Baho so‘rovi yuborilmadi", (error as Error).message));
  return row;
}

async function askRating(chat: SupportChat) {
  const api = botApi();
  if (!api) return;
  const db = await readDb();
  const connection = db.platformSettings?.supportBot?.connections?.find((c) => c.id === chat.businessConnectionId);
  if (!connection?.enabled || !connection.canReply) return;
  const text = RATING_TEXT[chat.language || "uz"].ask;
  await api.sendMessage(Number(chat.chatId), text, { business_connection_id: chat.businessConnectionId });
  await updateDb((next) => {
    const row = next.supportChats.find((c) => c.id === chat.id);
    if (!row) return;
    row.ratingAskedAt = now();
    pushHistory(row, "assistant", text);
  });
}

/* ------------------------------------------------------------ bot --- */

/** Operator hozir kimga javob yozyapti (Telegram ID → murojaat ref). Server qayta ishga tushsa — tugmani qayta bosadi. */
const replyMode = new Map<string, { ref: string; until: number }>();

async function take(chat: SupportChat, operator: SupportOperator) {
  const db = await readDb();
  const minutes = replyMinutes(db);
  await updateDb((next) => {
    const row = next.supportChats.find((c) => c.id === chat.id);
    if (!row) return;
    row.assignedTo = { telegramId: operator.telegramId, name: operator.name, at: now() };
    row.escalatedAt ||= now();
    row.resolvedAt = undefined;
    row.pausedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
    row.updatedAt = now();
  });
  replyMode.set(operator.telegramId, { ref: chat.ref!, until: Date.now() + 3 * 3600_000 });
}

async function supportCommand(ctx: Context) {
  if (ctx.chat?.type !== "private" || !ctx.from) return;
  const id = String(ctx.from.id);
  const db = await readDb();
  const operator = operatorOf(db, id);
  if (!operator) {
    await ctx.reply(
      `Sizning Telegram ID: <code>${id}</code>\n\nSupport operatori bo‘lish uchun super admin shu ID ni <b>Staffora AI → Telegram support → Operatorlar</b> bo‘limiga qo‘shsin, so‘ng /support ni qayta yuboring.`,
      { parse_mode: "HTML" },
    );
    return;
  }
  const first = !operator.activatedAt;
  const open = await updateDb((next) => {
    const row = operatorOf(next, id);
    if (row) {
      row.activatedAt ||= now();
      row.username = ctx.from?.username || row.username;
    }
    const list = next.supportChats.filter(isOpen).slice(0, 6);
    for (const chat of list) chat.ref ||= newRef();
    return list.map((c) => ({ ref: c.ref!, name: c.displayName }));
  });
  if (first) await platformAudit({ actor: { name: `${operator.name} (Telegram)` }, action: "support.operator.activate", entity: "supportOperator", entityId: operator.id, summary: `Support operatori ulandi: ${operator.name}` }).catch(() => undefined);
  await ctx.reply(
    [
      `✅ <b>${esc(operator.name)}</b>, siz Staffora support operatorisiz.`,
      "AI hal qila olmagan murojaatlar shu chatga keladi. Javobingizni shu yerga yozasiz — mijozga support hisobidan boradi.",
      operator.paused ? "\n⏸ Hozir to‘xtatilgansiz — super admin qayta yoqishi kerak." : "",
      "",
      open.length ? `Ochiq murojaatlar: <b>${open.length}</b>` : "Ochiq murojaat yo‘q.",
    ]
      .filter((line, i) => line || i === 3)
      .join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: open.length ? { inline_keyboard: open.map((c) => [{ text: `✍️ ${c.name.slice(0, 40)}`, callback_data: `sup:r:${c.ref}` }]) } : undefined,
    },
  );
}

async function onCallback(ctx: Context & { match: RegExpMatchArray | string }) {
  const [, action, ref] = ctx.match as RegExpMatchArray;
  const from = String(ctx.from?.id || "");
  const db = await readDb();
  const operator = operatorOf(db, from);
  if (!operator?.activatedAt) {
    await ctx.answerCallbackQuery({ text: "Avval botga /support yozing.", show_alert: true });
    return;
  }
  const chat = ref ? db.supportChats.find((c) => c.ref === ref) : undefined;
  if (action === "x" || !chat) {
    await ctx.answerCallbackQuery({ text: chat ? "Bu murojaat yopilgan." : "Murojaat topilmadi." });
    return;
  }
  if (action === "d") {
    await resolveChat(chat.id, operator.name);
    await ctx.answerCallbackQuery({ text: "Hal qilindi. AI yana javob beradi." });
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [[{ text: `✅ Hal qilindi · ${operator.name.slice(0, 30)}`, callback_data: `sup:x:${chat.ref}` }]] } }).catch(() => undefined);
    return;
  }
  const previous = chat.assignedTo && chat.assignedTo.telegramId !== operator.telegramId ? chat.assignedTo.name : undefined;
  await take(chat, operator);
  await ctx.answerCallbackQuery({ text: "Javobingizni yozing" });
  await ctx.reply(
    `✍️ <b>${esc(chat.displayName || "Mijoz")}</b> ga javob yozing — har bir xabaringiz mijozga support hisobidan boradi.${previous ? `\n(Avval ${esc(previous)} olgan edi.)` : ""}\nTugatish: /done`,
    { parse_mode: "HTML" },
  );
}

async function doneCommand(ctx: Context, next: () => Promise<void>) {
  if (ctx.chat?.type !== "private" || !ctx.from) return next();
  const id = String(ctx.from.id);
  const db = await readDb();
  const operator = operatorOf(db, id);
  if (!operator) return next();
  const mode = replyMode.get(id);
  const chat = mode ? db.supportChats.find((c) => c.ref === mode.ref) : undefined;
  replyMode.delete(id);
  if (!chat) {
    await ctx.reply("Faol suhbat yo‘q. Ochiq murojaatlar: /support");
    return;
  }
  await resolveChat(chat.id, operator.name);
  await ctx.reply(`✅ Hal qilindi: ${chat.displayName}. AI yana javob beradi.`);
}

/** Operator botga yozdi: murojaatga reply yoki «Javob berish» rejimi — mijozga yuboriladi. */
async function relay(ctx: Context, next: () => Promise<void>) {
  const message = ctx.message;
  if (ctx.chat?.type !== "private" || !ctx.from || !message) return next();
  if (message.text?.startsWith("/")) return next();
  const id = String(ctx.from.id);
  const db = await readDb();
  const operator = operatorOf(db, id);
  if (!operator?.activatedAt) return next();
  const replyTo = message.reply_to_message?.message_id;
  let chat = replyTo ? db.supportChats.find((c) => c.operatorMessages?.some((m) => m.telegramId === id && m.messageId === replyTo)) : undefined;
  if (!chat) {
    const mode = replyMode.get(id);
    if (mode && mode.until > Date.now()) chat = db.supportChats.find((c) => c.ref === mode.ref);
  }
  if (!chat) {
    if (!message.text) return next();
    await ctx.reply("Qaysi mijozga? Murojaat ostidagi «✍️ Javob berish» ni bosing yoki murojaatga reply qiling. Ochiq murojaatlar: /support");
    return;
  }
  const text = (message.text || message.caption || "").trim();
  if (!text) {
    await ctx.reply("Hozircha faqat matnli javob yuboriladi.");
    return;
  }
  try {
    await sendToClient(chat.id, text.slice(0, 3500), { name: operator.name, telegramId: operator.telegramId }, ctx.api);
    if (chat.ref) replyMode.set(id, { ref: chat.ref, until: Date.now() + 3 * 3600_000 });
    await ctx.react("👍").catch(() => ctx.reply("✅ Yuborildi"));
  } catch (error) {
    await ctx.reply(`⚠️ Yuborilmadi: ${error instanceof Error ? error.message : "xato"}`);
  }
}

/** Asosiy botga (server/support/bot.ts orqali) ulanadi — umumiy «message:text» javobidan OLDIN. */
export function attachOperatorHandlers(bot: Bot) {
  bot.command("support", supportCommand);
  bot.command("done", doneCommand);
  bot.callbackQuery(/^sup:([rdx]):([\w-]{4,16})$/, onCallback);
  bot.on("message", relay);
}
