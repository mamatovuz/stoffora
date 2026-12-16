import type { Api, Bot } from "grammy";
import type { BusinessConnection, InlineKeyboardButton, Message } from "grammy/types";
import { readDb, updateDb } from "../../lib/store";
import type { SupportConnection } from "../../lib/support/types";
import { handleSupportMessage, ownerWrote, type SupportReply } from "./agent";
import { attachOperatorHandlers } from "./operators";

/*
 * Asosiy @staffora_app boti + Telegram Business:
 *   support hisobi (masalan @staffora_support) Telegram → Sozlamalar → Telegram Business → Chat-botlar
 *   bo‘limida shu botni ulaydi. Shundan keyin hisobga yozilgan xabarlar «business_message» bo‘lib keladi
 *   va AI hisob nomidan javob beradi. Botning o‘ziga yozilgan oddiy xabarlarga support javob bermaydi
 *   (bot avvalgidek xodimlar uchun ishlaydi).
 */

const connectionOf = (c: BusinessConnection): SupportConnection => ({
  id: c.id,
  userId: String(c.user.id),
  username: c.user.username,
  name: [c.user.first_name, c.user.last_name].filter(Boolean).join(" "),
  // Bot API 9.0+: rights.can_reply; eski versiyalarda can_reply.
  canReply: Boolean(c.rights?.can_reply ?? (c as { can_reply?: boolean }).can_reply),
  enabled: c.is_enabled,
  updatedAt: new Date().toISOString(),
});

async function saveConnection(connection: SupportConnection) {
  await updateDb((db) => {
    db.platformSettings ||= {};
    const settings = (db.platformSettings.supportBot ||= {});
    const list = (settings.connections ||= []);
    const index = list.findIndex((c) => c.id === connection.id);
    if (index >= 0) list[index] = connection;
    else list.unshift(connection);
    settings.connections = list.slice(0, 20);
  });
}

async function connectionFor(api: Api, id: string) {
  const saved = (await readDb()).platformSettings?.supportBot?.connections?.find((c) => c.id === id);
  if (saved) return saved;
  try {
    const fresh = connectionOf(await api.getBusinessConnection(id));
    await saveConnection(fresh);
    return fresh;
  } catch {
    return undefined;
  }
}

function keyboard(reply: SupportReply): InlineKeyboardButton[][] | undefined {
  if (!reply.buttons?.length) return undefined;
  return reply.buttons.map((b) => [b.url ? { text: b.text, url: b.url } : { text: b.text, copy_text: { text: b.copy || "" } }]);
}

async function send(api: Api, chatId: number, connectionId: string, reply: SupportReply) {
  const markup = keyboard(reply);
  const base = { business_connection_id: connectionId, parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };
  try {
    await api.sendMessage(chatId, reply.text, markup ? { ...base, reply_markup: { inline_keyboard: markup } } : base);
  } catch (error) {
    // Tugmalar qo‘llanmasa yoki HTML xato bo‘lsa — oddiy matn bilan qayta urinamiz.
    if (markup) return send(api, chatId, connectionId, { text: reply.text });
    if (/parse entities/i.test(String((error as Error).message))) {
      await api.sendMessage(chatId, reply.text.replace(/<[^>]+>/g, ""), { business_connection_id: connectionId });
      return;
    }
    throw error;
  }
}

/** Ko‘p xabar yuboruvchi (spam) — bir chatga 30 soniyada 8 tadan ortiq xabarga javob bermaymiz. */
const recent = new Map<string, number[]>();
function flooding(key: string) {
  const since = Date.now() - 30_000;
  const list = (recent.get(key) || []).filter((t) => t > since);
  list.push(Date.now());
  recent.set(key, list);
  if (recent.size > 5000) recent.clear();
  return list.length > 8;
}

async function onBusinessMessage(api: Api, msg: Message & { business_connection_id?: string; sender_business_bot?: unknown }) {
  const connectionId = msg.business_connection_id;
  if (!connectionId || !msg.from || msg.sender_business_bot) return;
  const connection = await connectionFor(api, connectionId);
  if (!connection?.enabled) return;
  const text = msg.text || msg.caption || "";
  // Hisob egasi (support xodimi) o‘zi yozdi — AI bu chatda jim turadi; «/ai» — qayta yoqish.
  if (String(msg.from.id) === connection.userId) {
    await ownerWrote(connectionId, String(msg.chat.id), text);
    return;
  }
  if (!connection.canReply || msg.chat.type !== "private" || msg.from.is_bot) return;
  if (flooding(`${connectionId}:${msg.chat.id}`)) return;
  void api.sendChatAction(msg.chat.id, "typing", { business_connection_id: connectionId }).catch(() => undefined);
  const replies = await handleSupportMessage({
    connectionId,
    chatId: String(msg.chat.id),
    from: {
      id: String(msg.from.id),
      username: msg.from.username,
      name: [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" "),
      language: msg.from.language_code,
    },
    text,
    contactPhone: msg.contact && String(msg.contact.user_id) === String(msg.from.id) ? msg.contact.phone_number : undefined,
  });
  for (const reply of replies) await send(api, msg.chat.id, connectionId, reply);
}

/** Asosiy botga ulanadi (server/telegram.ts). */
export function attachSupportHandlers(bot: Bot) {
  // Support operatorlari: /support, «Javob berish» tugmalari va javobni mijozga uzatish.
  attachOperatorHandlers(bot);
  bot.on("business_connection", async (ctx) => {
    await saveConnection(connectionOf(ctx.businessConnection));
  });
  bot.on("business_message", async (ctx) => {
    try {
      await onBusinessMessage(ctx.api, ctx.businessMessage);
    } catch (error) {
      console.error("Telegram support xabari ishlanmadi", error);
    }
  });
}

/** Bot qabul qiladigan update turlari (asosiy bot + Business). */
export const SUPPORT_UPDATES = ["business_connection", "business_message"] as const;
