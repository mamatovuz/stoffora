import type { Database } from "../../lib/types";
import type { SupportChat, SupportEvent, SupportFaq, SupportHours } from "../../lib/support/types";

/*
 * Support AI yordamchi qoidalari (sof funksiyalar, DB’ga yozmaydi):
 *   - analitika hodisalari (uzatildi / javob berildi / hal qilindi / baho / avto-javob);
 *   - ish vaqti (Toshkent, UTC+5) va undan tashqari ogohlantirish;
 *   - avto-javoblar (kalit so‘z → javob, AI tokenisiz);
 *   - mijoz bahosi (👍/👎, 1–5, ⭐);
 *   - super admin analitikasi.
 */

type Lang = "uz" | "ru";
const TASHKENT_MS = 5 * 3600_000;
const DAY_MS = 86_400_000;
const MAX_EVENTS = 30;

export const tashkentDay = (at: string | number | Date) => new Date(new Date(at).getTime() + TASHKENT_MS).toISOString().slice(0, 10);
const normalize = (text: string) => text.toLowerCase().replace(/[‘’ʻʼ`´]/g, "'").replace(/\s+/g, " ").trim();
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ------------------------------------------------------------ hodisalar --- */

export function pushEvent(chat: SupportChat, event: SupportEvent) {
  chat.events = [...(chat.events || []), event].slice(-MAX_EVENTS);
}

export const lastEvent = (chat: SupportChat, kinds: SupportEvent["kind"][]) => [...(chat.events || [])].reverse().find((e) => kinds.includes(e.kind));

/** Navbatdagi nusxa va DB’dagi «jonli» yozuv hodisalarini birlashtiradi (ikkala tomonda yozilgan bo‘lishi mumkin). */
export function mergeEvents(a: SupportEvent[] | undefined, b: SupportEvent[] | undefined) {
  if (!a?.length) return b;
  if (!b?.length) return a;
  const seen = new Set<string>();
  return [...a, ...b]
    .filter((e) => {
      const key = `${e.kind}|${e.at}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => x.at.localeCompare(y.at))
    .slice(-MAX_EVENTS);
}

/* ------------------------------------------------------------ ish vaqti --- */

const minutesOf = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN;
};

/** Ish vaqti o‘chiq bo‘lsa — har doim «ish vaqti». */
export function isWorkingTime(hours: SupportHours | undefined, at: Date = new Date()) {
  if (!hours?.enabled) return true;
  const local = new Date(at.getTime() + TASHKENT_MS);
  if (!hours.days.includes(local.getUTCDay())) return false;
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const start = minutesOf(hours.start);
  const end = minutesOf(hours.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return true;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

const DAY_NAMES: Record<Lang, string[]> = {
  uz: ["Ya", "Du", "Se", "Ch", "Pa", "Ju", "Sh"],
  ru: ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"],
};
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** «Du–Ju» yoki «Du, Ch, Sh». */
export function describeDays(days: number[], lang: Lang) {
  const list = WEEK.filter((d) => days.includes(d));
  if (!list.length) return "—";
  const names = DAY_NAMES[lang];
  const consecutive = list.every((d, i) => i === 0 || WEEK.indexOf(d) === WEEK.indexOf(list[i - 1]) + 1);
  if (consecutive && list.length >= 3) return `${names[list[0]]}–${names[list[list.length - 1]]}`;
  return list.map((d) => names[d]).join(", ");
}

export function offHoursNote(hours: SupportHours, lang: Lang) {
  const custom = hours.offMessage?.trim();
  if (custom) return custom;
  const days = describeDays(hours.days, lang);
  return lang === "ru"
    ? `🌙 Сейчас нерабочее время. Менеджер ответит в рабочие часы: ${hours.start}–${hours.end} (${days}).`
    : `🌙 Hozir ish vaqtidan tashqari. Menejer ish vaqtida javob beradi: ${hours.start}–${hours.end} (${days}).`;
}

/* --------------------------------------------------------- avto-javob --- */

/** Kalit so‘z so‘z boshidan mos kelsa («narx» → «narxi», «narxlar»). Uzun xabarlar AI’ga qoladi. */
export function matchFaq(faq: SupportFaq[] | undefined, text: string) {
  const t = normalize(text);
  if (!faq?.length || !t || t.length > 240) return undefined;
  return faq.find(
    (item) =>
      item.enabled !== false &&
      item.answer.trim() &&
      item.keywords.some((keyword) => {
        const k = normalize(keyword);
        return k.length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(k)}`, "u").test(t);
      }),
  );
}

export const keywordList = (raw: string | string[]) =>
  [...new Set((Array.isArray(raw) ? raw : raw.split(/[,;\n]/)).map((k) => normalize(k)).filter((k) => k.length >= 2))].slice(0, 20).map((k) => k.slice(0, 40));

/* ---------------------------------------------------------------- baho --- */

export const RATING_TEXT: Record<Lang, { ask: string; good: string; bad: string }> = {
  uz: {
    ask: "Murojaatingiz hal qilindi 🙌\nYordamimizni baholang: 👍 yoki 👎 deb yozing.",
    good: "Rahmat! Bahoingiz uchun minnatdormiz 🙂",
    bad: "Uzr so‘raymiz. Fikringizni rahbariyatga yetkazdim — xizmatni yaxshilaymiz.",
  },
  ru: {
    ask: "Ваш вопрос решён 🙌\nОцените нашу помощь: напишите 👍 или 👎.",
    good: "Спасибо за оценку! 🙂",
    bad: "Извините. Передал ваш отзыв руководству — будем работать лучше.",
  },
};

/** 1–5 yoki undefined (baho emas). Faqat qisqa xabarlar. */
export function parseRating(text: string): number | undefined {
  const t = normalize(text).replace(/[.!)]+$/, "");
  if (!t || t.length > 24) return undefined;
  if (/^[1-5]$/.test(t)) return Number(t);
  const stars = t.match(/⭐/gu)?.length || 0;
  if (stars && /^(⭐️?\s*){1,5}$/u.test(t)) return stars;
  if (/^(👍|👌|❤️|❤|🔥|🙏|💯|😊|🙂|😍)/u.test(t)) return 5;
  if (/^(👎|😡|😠|😞|💩)/u.test(t)) return 1;
  if (/^(yaxshi|zo'r|zor|a'lo|alo|ajoyib|rahmat|raxmat|super|супер|отлично|хорошо|спасибо|класс)( |$)/.test(t)) return 5;
  if (/^(yomon|qoniqarsiz|плохо|ужасно)( |$)/.test(t)) return 1;
  return undefined;
}

/* ----------------------------------------------------------- analitika --- */

const REASONS: [string, RegExp][] = [
  ["To‘lov va tarif", /(narx|tarif|to'lov|tolov|pul|karta|hisob-faktura|oplat|оплат|цен|тариф|сч[её]т|invoice|chek|shartnoma|договор)/],
  ["Kirish va parol", /(parol|login|kira olmay|kirolmay|пароль|логин|войти)/],
  ["Sinov kabinet", /(demo|sinov|kabinet|raqam band|kunlik limit|ochilmadi|тест|демо|кабинет)/],
  ["Texnik muammo", /(xato|ishlamay|bug|error|ошибк|не работа|qotib|qotyap|face|gps|kamera|камер|xatolik)/],
  ["Jonli operator", /(operator|menejer|manager|оператор|менеджер|odam|человек|jonli|живой)/],
];

export const classifyReason = (text: string) => {
  const t = normalize(text);
  return REASONS.find(([, re]) => re.test(t))?.[0] || "Boshqa";
};

const median = (list: number[]) => {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

export function supportAnalytics(db: Database, days: number, at: Date = new Date()) {
  const dates = Array.from({ length: days }, (_, i) => tashkentDay(at.getTime() - (days - 1 - i) * DAY_MS));
  const index = new Map(dates.map((d, i) => [d, i]));
  const series = dates.map((date) => ({ date, chats: 0, newChats: 0, escalated: 0, resolved: 0, trials: 0, aiAnswers: 0 }));
  const operators = new Map<string, { name: string; replies: number; resolved: number; minutes: number[] }>();
  const op = (name: string) => {
    let row = operators.get(name);
    if (!row) operators.set(name, (row = { name, replies: 0, resolved: 0, minutes: [] }));
    return row;
  };
  const reasons = new Map<string, number>();
  const firstReply: number[] = [];
  const ratings = { up: 0, neutral: 0, down: 0 };
  const recentBad: { chatId: string; name: string; score: number; at: string }[] = [];
  let active = 0;
  let escalatedChats = 0;
  let faqHits = 0;

  for (const chat of db.supportChats) {
    if (chat.admin) continue;
    const userDays = new Set(chat.history.filter((m) => m.role === "user").map((m) => tashkentDay(m.at)).filter((d) => index.has(d)));
    for (const d of userDays) series[index.get(d)!].chats += 1;
    const created = index.get(tashkentDay(chat.createdAt));
    if (created !== undefined) series[created].newChats += 1;
    let escalatedHere = false;
    // Hodisalar yozilishidan oldingi suhbatlar: faqat oxirgi uzatish ma’lum.
    const events: SupportEvent[] = chat.events?.length ? chat.events : chat.escalatedAt ? [{ kind: "escalated", at: chat.escalatedAt, reason: chat.escalationReason }] : [];
    for (const event of events) {
      const i = index.get(tashkentDay(event.at));
      if (i === undefined) continue;
      if (event.kind === "escalated") {
        series[i].escalated += 1;
        escalatedHere = true;
        const reason = classifyReason(event.reason || "");
        reasons.set(reason, (reasons.get(reason) || 0) + 1);
      } else if (event.kind === "resolved") {
        series[i].resolved += 1;
        if (event.by) op(event.by).resolved += 1;
      } else if (event.kind === "replied") {
        const row = op(event.by);
        row.replies += 1;
        if (typeof event.minutes === "number") {
          row.minutes.push(event.minutes);
          firstReply.push(event.minutes);
        }
      } else if (event.kind === "rated") {
        if (event.score >= 4) ratings.up += 1;
        else if (event.score <= 2) ratings.down += 1;
        else ratings.neutral += 1;
        if (event.score <= 2) recentBad.push({ chatId: chat.id, name: chat.displayName, score: event.score, at: event.at });
      } else if (event.kind === "faq") faqHits += 1;
    }
    if (userDays.size || escalatedHere) {
      active += 1;
      if (escalatedHere) escalatedChats += 1;
    }
  }

  for (const lead of db.leads) {
    if (lead.source !== "TELEGRAM" || !lead.companyId) continue;
    const i = index.get(tashkentDay(lead.createdAt));
    if (i !== undefined) series[i].trials += 1;
  }
  let tokens = 0;
  for (const row of db.aiUsageLogs) {
    if (row.channel !== "SUPPORT") continue;
    const i = index.get(tashkentDay(row.createdAt));
    if (i === undefined) continue;
    series[i].aiAnswers += 1;
    tokens += row.inputTokens + row.outputTokens;
  }
  const rated = ratings.up + ratings.neutral + ratings.down;
  const total = (key: "escalated" | "resolved" | "trials" | "aiAnswers") => series.reduce((s, d) => s + d[key], 0);
  return {
    from: dates[0],
    to: dates[dates.length - 1],
    days: series,
    totals: {
      active,
      aiOnly: active - escalatedChats,
      aiRate: active ? Math.round(((active - escalatedChats) / active) * 100) : null,
      escalated: total("escalated"),
      resolved: total("resolved"),
      open: db.supportChats.filter((c) => c.escalatedAt && !c.resolvedAt && !c.admin).length,
      trials: total("trials"),
      aiAnswers: total("aiAnswers"),
      tokens,
      faqHits,
      firstReplyMedian: median(firstReply),
      ratings,
      csat: rated ? Math.round((ratings.up / rated) * 100) : null,
    },
    reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count })),
    operators: [...operators.values()]
      .map((o) => ({ name: o.name, replies: o.replies, resolved: o.resolved, medianMinutes: median(o.minutes) }))
      .sort((a, b) => b.resolved + b.replies - (a.resolved + a.replies))
      .slice(0, 12),
    recentBad: recentBad.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6),
  };
}
