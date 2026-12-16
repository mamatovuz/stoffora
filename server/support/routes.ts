import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { readDb, updateDb } from "../../lib/store";
import type { Database } from "../../lib/types";
import type { PlatformAiCredential, SupportChat } from "../../lib/support/types";
import { botApi, getTelegramBotState, telegramBotUsername } from "../telegram";
import { encryptSecret, keyHint } from "../integrations/secrets";
import { actorOf, assertRecentAuth, asyncRoute, httpError, requirePlatform } from "../platform/context";
import { platformAudit } from "../platform/audit";
import { identifyProvider } from "../ai/routes";
import { platformAllowance, testPlatformCredentials } from "../ai/pool";
import { isOpen, operatorOf, resolveChat, sendToClient } from "./operators";
import { previewSupportReply, summarizeSupportChat, suggestSupportReply } from "./agent";
import { isWorkingTime, keywordList, supportAnalytics } from "./insights";

/*
 * Super admin → «Staffora AI»:
 *   - Telegram support AI (asosiy bot + Telegram Business): holat, sozlamalar, suhbatlar;
 *   - Staffora AI tokenlari (zaxira): mijoz tokeni bo‘lmasa yoki limiti tugasa ishlatiladi.
 * Maxfiy kalitlar hech qachon javobda qaytmaydi — faqat shifrlangan holda saqlanadi.
 */

const now = () => new Date().toISOString();
const sumTokens = (rows: Database["aiUsageLogs"]) => rows.reduce((s, x) => s + x.inputTokens + x.outputTokens, 0);

const publicCredential = (c: PlatformAiCredential) => ({
  id: c.id,
  provider: c.provider,
  model: c.model,
  keyHint: c.keyHint.split(" · ")[0],
  label: c.label,
  active: c.active,
  createdAt: c.createdAt,
  lastTestAt: c.lastTestAt,
  lastTestOk: c.lastTestOk,
  lastError: c.lastError,
});

function publicChat(db: Database, chat: SupportChat) {
  const last = chat.history[chat.history.length - 1];
  return {
    id: chat.id,
    username: chat.username,
    displayName: chat.displayName,
    stage: chat.stage,
    admin: Boolean(chat.admin),
    companyId: chat.companyId,
    companyName: chat.companyId ? db.companies.find((c) => c.id === chat.companyId)?.name : undefined,
    escalatedAt: chat.escalatedAt,
    escalationReason: isOpen(chat) ? chat.escalationReason : undefined,
    assignedTo: isOpen(chat) ? chat.assignedTo : undefined,
    resolvedAt: chat.resolvedAt,
    pausedUntil: chat.pausedUntil && chat.pausedUntil > now() ? chat.pausedUntil : undefined,
    messages: chat.messages,
    lastText: last ? last.text.slice(0, 140) : "",
    lastRole: last?.role,
    note: chat.note,
    blockedAt: chat.blockedAt,
    rating: chat.rating,
    language: chat.language,
    updatedAt: chat.updatedAt,
    createdAt: chat.createdAt,
  };
}

const CHAT_FILTERS = ["all", "open", "waiting", "operator", "paused", "resolved", "trial", "rated", "bad", "blocked"] as const;
type ChatFilter = (typeof CHAT_FILTERS)[number];

function chatMatches(db: Database, chat: SupportChat, filter: ChatFilter, q: string) {
  if (filter === "blocked" ? !chat.blockedAt : chat.blockedAt) return false;
  const open = isOpen(chat);
  if (filter === "open" && !open) return false;
  if (filter === "waiting" && !(open && !chat.assignedTo)) return false;
  if (filter === "operator" && !(open && chat.assignedTo)) return false;
  if (filter === "paused" && !(chat.pausedUntil && chat.pausedUntil > now())) return false;
  if (filter === "resolved" && !(chat.resolvedAt && !open)) return false;
  if (filter === "trial" && !chat.companyId) return false;
  if (filter === "rated" && !chat.rating) return false;
  if (filter === "bad" && !(chat.rating && chat.rating.score <= 2)) return false;
  if (!q) return true;
  const company = chat.companyId ? db.companies.find((c) => c.id === chat.companyId)?.name : "";
  const haystack = [chat.displayName, chat.username ? `@${chat.username}` : "", chat.chatId, company, chat.note?.text, chat.draft.phone, ...chat.history.map((m) => m.text)].join("\n").toLowerCase();
  return haystack.includes(q);
}

// AI yordamchi tugmalari (javob taklifi, xulosa, sinov) tokenga tushadi — bir admin uchun soatiga 60 ta.
const assistLog = new Map<string, number[]>();
function assertAssistBudget(actorId: string) {
  const since = Date.now() - 3600_000;
  const list = (assistLog.get(actorId) || []).filter((t) => t > since);
  if (list.length >= 60) throw httpError("AI yordamchi chegarasi: soatiga 60 ta so‘rov. Birozdan keyin urinib ko‘ring.", 429);
  list.push(Date.now());
  assistLog.set(actorId, list);
}

const aiError = (error: unknown) => {
  const status = (error as { status?: number }).status;
  if (status && status < 500 && status !== 503) return error;
  return httpError(status === 503 ? "Staffora AI tokeni sozlanmagan — «Staffora AI tokenlari» bo‘limida qo‘shing." : "AI javob bermadi. Tokenlarni tekshiring yoki birozdan keyin urinib ko‘ring.", status === 503 ? 409 : 502);
};

const clockSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Vaqt HH:MM ko‘rinishida bo‘lsin.");
const settingsSchema = z
  .object({
    enabled: z.boolean(),
    trialDays: z.number().int().min(1).max(60),
    dailyTrialCap: z.number().int().min(0).max(500),
    pauseMinutes: z.number().int().min(5).max(1440),
    knowledge: z.string().max(4000),
    askRating: z.boolean(),
    greeting: z.object({ uz: z.string().trim().max(600).optional(), ru: z.string().trim().max(600).optional() }),
    hours: z.object({
      enabled: z.boolean(),
      start: clockSchema,
      end: clockSchema,
      days: z.array(z.number().int().min(0).max(6)).max(7),
      offMessage: z.string().trim().max(400).optional(),
    }),
    quickReplies: z
      .array(z.object({ id: z.string().max(60).optional(), title: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(1500) }))
      .max(40),
    faq: z
      .array(
        z.object({
          id: z.string().max(60).optional(),
          keywords: z.union([z.string().max(400), z.array(z.string().max(40)).max(20)]),
          answer: z.string().trim().min(1).max(1500),
          enabled: z.boolean().optional(),
        }),
      )
      .max(50),
  })
  .partial();

const platformSchema = z
  .object({
    fallbackEnabled: z.boolean(),
    companyMonthlyTokens: z.number().int().min(0).max(50_000_000),
  })
  .partial();

export function createSupportAdminRouter() {
  const router = Router();

  router.get(
    "/super-admin/support",
    requirePlatform("settings.read", "support.read"),
    asyncRoute(async (req, res) => {
      const db = await readDb();
      const settings = db.platformSettings?.supportBot || {};
      const myLink = settings.adminLinks?.find((l) => l.userId === req.platform?.actor.id);
      const ai = db.platformSettings?.ai || {};
      const today = now().slice(0, 10);
      const month = today.slice(0, 7);
      const trials = db.leads.filter((l) => l.source === "TELEGRAM" && l.companyId);
      const supportUsage = db.aiUsageLogs.filter((x) => x.channel === "SUPPORT" && x.createdAt.slice(0, 7) === month);
      const platformUsage = db.aiUsageLogs.filter((x) => x.source === "PLATFORM" && x.createdAt.slice(0, 7) === month);
      const byCompany = new Map<string, number>();
      for (const row of platformUsage) byCompany.set(row.companyId, (byCompany.get(row.companyId) || 0) + row.inputTokens + row.outputTokens);
      const bot = getTelegramBotState();
      res.json({
        bot: { state: bot.state, username: telegramBotUsername(), error: bot.error },
        settings: {
          enabled: settings.enabled !== false,
          trialDays: settings.trialDays,
          dailyTrialCap: settings.dailyTrialCap ?? 30,
          pauseMinutes: settings.pauseMinutes ?? 60,
          knowledge: settings.knowledge || "",
          askRating: settings.askRating === true,
          greeting: { uz: settings.greeting?.uz || "", ru: settings.greeting?.ru || "" },
          hours: settings.hours || { enabled: false, start: "09:00", end: "18:00", days: [1, 2, 3, 4, 5], offMessage: "" },
          workingNow: isWorkingTime(settings.hours),
          quickReplies: settings.quickReplies || [],
          faq: settings.faq || [],
          updatedAt: settings.updatedAt,
          updatedBy: settings.updatedBy,
        },
        connections: settings.connections || [],
        operators: (settings.operators || []).map((o) => ({
          ...o,
          open: db.supportChats.filter((c) => isOpen(c) && c.assignedTo?.telegramId === o.telegramId).length,
        })),
        admin: { linked: Boolean(myLink), name: myLink?.name, linkedAt: myLink?.linkedAt, total: settings.adminLinks?.length || 0 },
        stats: {
          chats: db.supportChats.length,
          activeToday: db.supportChats.filter((c) => c.updatedAt.slice(0, 10) === today).length,
          trials: trials.length,
          trialsToday: trials.filter((l) => l.createdAt.slice(0, 10) === today).length,
          escalated: db.supportChats.filter((c) => isOpen(c) && !c.blockedAt).length,
          blocked: db.supportChats.filter((c) => c.blockedAt).length,
          tokensMonth: sumTokens(supportUsage),
        },
        chats: db.supportChats
          .filter((c) => !c.blockedAt)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, 60)
          .map((c) => publicChat(db, c)),
        ai: {
          credentials: (ai.credentials || []).map(publicCredential),
          envKey: Boolean(process.env.STAFFORA_AI_API_KEY),
          fallbackEnabled: ai.fallbackEnabled !== false,
          companyMonthlyTokens: platformAllowance(db),
          usedMonth: sumTokens(platformUsage),
          topCompanies: [...byCompany.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 8)
            .map(([companyId, tokens]) => ({ companyId, name: db.companies.find((c) => c.id === companyId)?.name || (companyId.startsWith("__") ? "Telegram support" : "—"), tokens })),
        },
      });
    }),
  );

  /* Suhbatlarni qidirish va filtrlash (ism, @username, kompaniya, telefon, izoh, xabar matni). */
  router.get(
    "/super-admin/support/chats",
    requirePlatform("support.read"),
    asyncRoute(async (req, res) => {
      const input = z
        .object({ q: z.string().trim().max(80).optional(), status: z.enum(CHAT_FILTERS).default("all"), limit: z.coerce.number().int().min(1).max(200).default(80) })
        .parse(req.query);
      const db = await readDb();
      const q = (input.q || "").toLowerCase();
      const rows = db.supportChats.filter((c) => !c.admin || input.status === "all").filter((c) => chatMatches(db, c, input.status, q));
      res.json({
        total: rows.length,
        chats: rows
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, input.limit)
          .map((c) => publicChat(db, c)),
      });
    }),
  );

  /* Analitika: AI hal qilgan ulush, javob vaqti, baholar, sabablar, operatorlar. */
  router.get(
    "/super-admin/support/analytics",
    requirePlatform("support.read"),
    asyncRoute(async (req, res) => {
      const input = z.object({ days: z.coerce.number().int().min(7).max(90).default(14) }).parse(req.query);
      res.json(supportAnalytics(await readDb(), input.days));
    }),
  );

  /* Sinov maydoni: bot shu xabarga nima javob berishini ko‘rsatadi (Telegramga hech narsa ketmaydi). */
  router.post(
    "/super-admin/support/test",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const input = z
        .object({
          text: z.string().trim().min(1).max(1000),
          lang: z.enum(["uz", "ru"]).optional(),
          history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(1500) })).max(10).optional(),
        })
        .parse(req.body);
      const actor = actorOf(req);
      assertAssistBudget(actor.id || actor.name);
      try {
        res.json(await previewSupportReply(input, actor.id || "super-admin"));
      } catch (error) {
        throw aiError(error);
      }
    }),
  );

  router.get(
    "/super-admin/support/chats/:id",
    requirePlatform("support.read"),
    asyncRoute(async (req, res) => {
      const db = await readDb();
      const chat = db.supportChats.find((c) => c.id === req.params.id);
      if (!chat) throw httpError("Suhbat topilmadi.", 404);
      res.json({ ...publicChat(db, chat), draft: chat.draft, history: chat.history, summary: chat.summary, events: chat.events || [], blockedBy: chat.blockedBy });
    }),
  );

  /* Ichki izoh va bloklash (spam). Admin suhbatini bloklab bo‘lmaydi. */
  router.patch(
    "/super-admin/support/chats/:id",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ note: z.string().trim().max(1000).nullable(), blocked: z.boolean() }).partial().parse(req.body);
      const actor = actorOf(req);
      const row = await updateDb((db) => {
        const chat = db.supportChats.find((c) => c.id === req.params.id);
        if (!chat) throw httpError("Suhbat topilmadi.", 404);
        if (input.note !== undefined) chat.note = input.note ? { text: input.note, by: actor.name, at: now() } : undefined;
        if (input.blocked !== undefined) {
          if (input.blocked && chat.admin) throw httpError("Super admin suhbatini bloklab bo‘lmaydi.", 409);
          chat.blockedAt = input.blocked ? now() : undefined;
          chat.blockedBy = input.blocked ? actor.name : undefined;
          if (input.blocked) {
            // Bloklangan suhbat ochiq murojaat bo‘lib qolmasin.
            chat.escalatedAt = undefined;
            chat.assignedTo = undefined;
            chat.pending = undefined;
          }
        }
        chat.updatedAt = now();
        return publicChat(db, chat);
      });
      if (input.blocked !== undefined)
        await platformAudit({ req, actor, action: input.blocked ? "support.chat.block" : "support.chat.unblock", entity: "supportChat", entityId: row.id, summary: `${row.displayName}: ${input.blocked ? "bloklandi (spam)" : "blokdan chiqarildi"}` });
      res.json(row);
    }),
  );

  /* AI: operator uchun javob qoralamasi (mijozga yuborilmaydi). */
  router.post(
    "/super-admin/support/chats/:id/suggest",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      const chat = (await readDb()).supportChats.find((c) => c.id === req.params.id);
      if (!chat) throw httpError("Suhbat topilmadi.", 404);
      assertAssistBudget(actor.id || actor.name);
      try {
        res.json({ text: await suggestSupportReply(chat, actor.id || "super-admin") });
      } catch (error) {
        throw aiError(error);
      }
    }),
  );

  /* AI: suhbat xulosasi — saqlanadi, keyingi ochishda qayta token sarflanmaydi. */
  router.post(
    "/super-admin/support/chats/:id/summary",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      const chat = (await readDb()).supportChats.find((c) => c.id === req.params.id);
      if (!chat) throw httpError("Suhbat topilmadi.", 404);
      assertAssistBudget(actor.id || actor.name);
      let text: string;
      try {
        text = await summarizeSupportChat(chat, actor.id || "super-admin");
      } catch (error) {
        throw aiError(error);
      }
      const summary = { text: text.slice(0, 1200), at: now() };
      await updateDb((db) => {
        const row = db.supportChats.find((c) => c.id === chat.id);
        if (row) row.summary = summary;
      });
      res.json(summary);
    }),
  );

  router.post(
    "/super-admin/support/chats/:id/pause",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ minutes: z.number().int().min(0).max(7 * 1440) }).parse(req.body);
      const actor = actorOf(req);
      const row = await updateDb((db) => {
        const chat = db.supportChats.find((c) => c.id === req.params.id);
        if (!chat) throw httpError("Suhbat topilmadi.", 404);
        chat.pausedUntil = input.minutes ? new Date(Date.now() + input.minutes * 60_000).toISOString() : undefined;
        if (!input.minutes) chat.escalatedAt = undefined;
        chat.updatedAt = now();
        return publicChat(db, chat);
      });
      await platformAudit({ req, actor, action: input.minutes ? "support.chat.pause" : "support.chat.resume", entity: "supportChat", entityId: row.id, summary: `${row.displayName}: AI ${input.minutes ? `${input.minutes} daqiqaga to‘xtatildi` : "qayta yoqildi"}` });
      res.json(row);
    }),
  );

  /* Paneldan mijozga javob: support hisobi nomidan boradi, AI shu suhbatda jim turadi. */
  router.post(
    "/super-admin/support/chats/:id/reply",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ text: z.string().trim().min(1).max(3500) }).parse(req.body);
      const actor = actorOf(req);
      const chat = await sendToClient(String(req.params.id), input.text, { name: actor.name });
      if (!chat) throw httpError("Suhbat topilmadi.", 404);
      await platformAudit({ req, actor, action: "support.chat.reply", entity: "supportChat", entityId: chat.id, summary: `${chat.displayName}: paneldan javob yozildi` });
      res.json(publicChat(await readDb(), chat));
    }),
  );

  router.post(
    "/super-admin/support/chats/:id/resolve",
    requirePlatform("support.manage"),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      const chat = await resolveChat(String(req.params.id), actor.name);
      await platformAudit({ req, actor, action: "support.chat.resolve", entity: "supportChat", entityId: chat.id, summary: `${chat.displayName}: murojaat hal qilindi` });
      res.json(publicChat(await readDb(), chat));
    }),
  );

  /*
   * Support operatorlari: super admin Telegram ID ni kiritadi, xodim @staffora_app ga /support yozib ulanadi.
   * AI hal qila olmagan murojaatlar shu xodimlarga bot orqali keladi.
   */
  router.post(
    "/super-admin/support/operators",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const input = z
        .object({
          telegramId: z.string().trim().regex(/^\d{5,15}$/, "Telegram ID faqat raqamlardan iborat (5–15 ta)."),
          name: z.string().trim().min(2).max(60),
        })
        .parse(req.body);
      const actor = actorOf(req);
      const operator = await updateDb((db) => {
        const settings = ((db.platformSettings ||= {}).supportBot ||= {});
        const list = (settings.operators ||= []);
        if (list.some((o) => o.telegramId === input.telegramId)) throw httpError("Bu Telegram ID allaqachon qo‘shilgan.", 409);
        if (list.length >= 20) throw httpError("Ko‘pi bilan 20 ta operator.", 409);
        const row = { id: randomUUID(), telegramId: input.telegramId, name: input.name, addedAt: now(), addedBy: actor.name };
        list.push(row);
        return row;
      });
      await platformAudit({ req, actor, action: "support.operator.add", entity: "supportOperator", entityId: operator.id, summary: `Support operatori qo‘shildi: ${operator.name} (${operator.telegramId})`, privileged: true });
      res.status(201).json(operator);
    }),
  );

  router.patch(
    "/super-admin/support/operators/:id",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ paused: z.boolean(), name: z.string().trim().min(2).max(60) }).partial().parse(req.body);
      const actor = actorOf(req);
      const operator = await updateDb((db) => {
        const row = db.platformSettings?.supportBot?.operators?.find((o) => o.id === req.params.id);
        if (!row) throw httpError("Operator topilmadi.", 404);
        Object.assign(row, input);
        return row;
      });
      await platformAudit({ req, actor, action: "support.operator.update", entity: "supportOperator", entityId: operator.id, summary: `Support operatori: ${operator.name}${input.paused === undefined ? "" : input.paused ? " to‘xtatildi" : " yoqildi"}` });
      res.json(operator);
    }),
  );

  router.delete(
    "/super-admin/support/operators/:id",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      const removed = await updateDb((db) => {
        const settings = db.platformSettings?.supportBot;
        const row = settings?.operators?.find((o) => o.id === req.params.id);
        if (!settings || !row) throw httpError("Operator topilmadi.", 404);
        settings.operators = settings.operators!.filter((o) => o.id !== row.id);
        // Unga biriktirilgan ochiq murojaatlar boshqa operatorlarga ochiq qoladi.
        for (const chat of db.supportChats) if (chat.assignedTo?.telegramId === row.telegramId) chat.assignedTo = undefined;
        return row;
      });
      await platformAudit({ req, actor, action: "support.operator.remove", entity: "supportOperator", entityId: removed.id, summary: `Support operatori o‘chirildi: ${removed.name}`, privileged: true });
      res.json({ ok: true });
    }),
  );

  /* Sinov xabari: operator botdan xabar olayotganini tekshirish. */
  router.post(
    "/super-admin/support/operators/:id/ping",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const db = await readDb();
      const operator = db.platformSettings?.supportBot?.operators?.find((o) => o.id === req.params.id);
      if (!operator) throw httpError("Operator topilmadi.", 404);
      const api = botApi();
      if (!api) throw httpError("Telegram bot ishlamayapti.", 503);
      try {
        await api.sendMessage(operator.telegramId, `🔔 Sinov xabari. Murojaatlar shu chatga keladi.${operator.activatedAt ? "" : "\nUlanish uchun /support deb yozing."}`);
      } catch {
        throw httpError("Yetib bormadi: xodim botni hali boshlamagan (@bot → Start) yoki ID noto‘g‘ri.", 409);
      }
      res.json({ ok: true, active: Boolean(operatorOf(db, operator.telegramId)?.activatedAt) });
    }),
  );

  /*
   * Super admin o‘z Telegram hisobini support boshqaruviga ulaydi: avval support hisobiga yozadi,
   * so‘ng panelda shu suhbatni «Bu mening hisobim» deb belgilaydi. Faqat o‘ziga, parol qayta so‘raladi.
   */
  router.post(
    "/super-admin/support/chats/:id/link-admin",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      assertRecentAuth(req, await readDb());
      const linked = await updateDb((db) => {
        const chat = db.supportChats.find((c) => c.id === req.params.id);
        if (!chat) throw httpError("Suhbat topilmadi.", 404);
        const settings = ((db.platformSettings ||= {}).supportBot ||= {});
        const links = (settings.adminLinks ||= []).filter((l) => l.userId !== actor.id && l.telegramId !== chat.telegramUserId);
        links.push({ userId: actor.id, telegramId: chat.telegramUserId, name: chat.displayName, linkedAt: now() });
        settings.adminLinks = links;
        chat.admin = true;
        chat.stage = "IDLE";
        chat.pending = undefined;
        return chat;
      });
      await platformAudit({ req, actor, action: "support.admin.link", entity: "supportChat", entityId: linked.id, summary: `Telegram hisobi (${linked.displayName}) support boshqaruviga ulandi`, privileged: true });
      res.json({ ok: true });
    }),
  );

  router.delete(
    "/super-admin/support/admin-link",
    requirePlatform(),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      await updateDb((db) => {
        const settings = db.platformSettings?.supportBot;
        if (settings?.adminLinks) settings.adminLinks = settings.adminLinks.filter((l) => l.userId !== actor.id);
      });
      await platformAudit({ req, actor, action: "support.admin.unlink", entity: "platformSettings", summary: "Telegram hisobi support boshqaruvidan uzildi" });
      res.json({ ok: true });
    }),
  );

  router.patch(
    "/super-admin/support/settings",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const parsed = settingsSchema.parse(req.body);
      const actor = actorOf(req);
      const { faq, quickReplies, hours, ...input } = parsed;
      await updateDb((db) => {
        db.platformSettings ||= {};
        const settings = (db.platformSettings.supportBot ||= {});
        Object.assign(settings, input, { updatedAt: now(), updatedBy: actor.name });
        if (hours) settings.hours = { ...hours, days: [...new Set(hours.days)].sort(), offMessage: hours.offMessage || undefined };
        if (quickReplies) settings.quickReplies = quickReplies.map((r) => ({ id: r.id || randomUUID(), title: r.title, text: r.text }));
        if (faq) {
          // Hisoblagich (hits) saqlanib qoladi; kalit so‘zi qolmagan yozuv olib tashlanadi.
          const previous = new Map((settings.faq || []).map((f) => [f.id, f]));
          settings.faq = faq
            .map((f) => ({ id: f.id || randomUUID(), keywords: keywordList(f.keywords), answer: f.answer, enabled: f.enabled !== false, hits: f.id ? previous.get(f.id)?.hits : undefined }))
            .filter((f) => f.keywords.length);
        }
      });
      await platformAudit({ req, actor, action: "support.settings.update", entity: "platformSettings", summary: "Telegram support AI sozlamalari o‘zgardi", details: { fields: Object.keys(parsed) } });
      res.json({ ok: true });
    }),
  );

  router.patch(
    "/super-admin/ai/platform",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const input = platformSchema.parse(req.body);
      const actor = actorOf(req);
      await updateDb((db) => {
        db.platformSettings ||= {};
        Object.assign((db.platformSettings.ai ||= {}), input);
      });
      await platformAudit({ req, actor, action: "ai.platform.update", entity: "platformSettings", summary: "Staffora AI zaxira sozlamalari o‘zgardi", details: input });
      res.json({ ok: true });
    }),
  );

  router.post(
    "/super-admin/ai/platform/tokens",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ token: z.string().trim().min(20).max(400), label: z.string().trim().max(60).optional() }).parse(req.body);
      const actor = actorOf(req);
      const detected = await identifyProvider(input.token);
      const fingerprint = createHash("sha256").update(input.token).digest("hex").slice(0, 24);
      const credential = await updateDb((db) => {
        db.platformSettings ||= {};
        const ai = (db.platformSettings.ai ||= {});
        const list = (ai.credentials ||= []);
        if (list.some((x) => x.keyHint.includes(fingerprint))) throw httpError("Bu token allaqachon qo‘shilgan.", 409);
        if (list.length >= 12) throw httpError("Ko‘pi bilan 12 ta token saqlanadi.", 409);
        const row: PlatformAiCredential = {
          id: randomUUID(),
          provider: detected.provider as PlatformAiCredential["provider"],
          model: detected.model,
          keyEnc: encryptSecret(input.token),
          keyHint: `${keyHint(input.token)} · ${fingerprint}`,
          label: input.label,
          active: true,
          createdAt: now(),
        };
        list.push(row);
        return row;
      });
      await platformAudit({ req, actor, action: "ai.platform.token.add", entity: "aiCredential", entityId: credential.id, summary: `Staffora AI tokeni qo‘shildi (${credential.provider})`, privileged: true });
      const [test] = await testPlatformCredentials(credential.id);
      res.status(201).json({ credential: publicCredential({ ...credential, lastTestOk: test?.ok, lastError: test?.error }), test });
    }),
  );

  router.patch(
    "/super-admin/ai/platform/tokens/:id",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ active: z.boolean() }).parse(req.body);
      const actor = actorOf(req);
      const row = await updateDb((db) => {
        const credential = db.platformSettings?.ai?.credentials?.find((x) => x.id === req.params.id);
        if (!credential) throw httpError("Token topilmadi.", 404);
        credential.active = input.active;
        return credential;
      });
      await platformAudit({ req, actor, action: "ai.platform.token.toggle", entity: "aiCredential", entityId: row.id, summary: `Staffora AI tokeni ${input.active ? "yoqildi" : "o‘chirildi"} (${row.provider})` });
      res.json(publicCredential(row));
    }),
  );

  router.delete(
    "/super-admin/ai/platform/tokens/:id",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const actor = actorOf(req);
      const removed = await updateDb((db) => {
        const ai = db.platformSettings?.ai;
        const row = ai?.credentials?.find((x) => x.id === req.params.id);
        if (!ai || !row) throw httpError("Token topilmadi.", 404);
        ai.credentials = ai.credentials!.filter((x) => x.id !== row.id);
        return row;
      });
      await platformAudit({ req, actor, action: "ai.platform.token.remove", entity: "aiCredential", entityId: removed.id, summary: `Staffora AI tokeni o‘chirildi (${removed.provider})`, privileged: true });
      res.json({ ok: true });
    }),
  );

  router.post(
    "/super-admin/ai/platform/test",
    requirePlatform("settings.manage"),
    asyncRoute(async (req, res) => {
      const input = z.object({ credentialId: z.string().optional() }).parse(req.body || {});
      const results = await testPlatformCredentials(input.credentialId);
      if (!results.length) throw httpError("Sinash uchun Staffora AI tokeni yo‘q.", 409);
      res.json({ results });
    }),
  );

  return router;
}
