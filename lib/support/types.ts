/*
 * Telegram support AI: @staffora_app boti Telegram Business orqali support hisobiga ulanadi.
 * Hisobga yozilgan xabarlarga AI javob beradi (botning o‘ziga yozilganda — yo‘q).
 */

export type SupportStage = "IDLE" | "DEMO_NAME" | "DEMO_COMPANY" | "DEMO_PHONE" | "DEMO_EMPLOYEES" | "DEMO_CONFIRM";

/** Tasdiq kutayotgan amal: foydalanuvchi «Ha» yoki «Yo‘q» deb yozadi. */
export interface SupportPending {
  kind: string;
  args: Record<string, unknown>;
  summary: string;
  expiresAt: string;
}

export interface SupportChat {
  id: string;
  /** Telegram chat (mijoz) ID. */
  chatId: string;
  telegramUserId: string;
  businessConnectionId: string;
  username?: string;
  displayName: string;
  language?: "uz" | "ru";
  stage: SupportStage;
  draft: { fullName?: string; company?: string; phone?: string; employees?: string };
  /** Shu suhbat orqali ochilgan sinov kompaniyasi. */
  companyId?: string;
  ownerUserId?: string;
  pending?: SupportPending;
  /** Oxirgi xabarlar (AI konteksti uchun, qisqa). */
  history: { role: "user" | "assistant"; text: string; at: string }[];
  /** Support xodimi o‘zi yozsa — AI shu vaqtgacha jim turadi. */
  pausedUntil?: string;
  /** Super admin (Telegram ID orqali tanilgan) — boshqaruv rejimi. */
  admin?: boolean;
  /** Operatorga uzatilgan (AI hal qila olmadi). */
  escalatedAt?: string;
  /** Uzatish sababi (qisqa). */
  escalationReason?: string;
  /** Qisqa kalit — bot tugmalarida (callback_data ≤ 64 bayt). */
  ref?: string;
  /** Murojaatni olgan support operatori. */
  assignedTo?: { telegramId: string; name: string; at: string };
  /** Operator «Hal qilindi» degan vaqt. */
  resolvedAt?: string;
  /** Operatorlarga yuborilgan xabarlar: operator shu xabarga «reply» qilsa, javob mijozga boradi. */
  operatorMessages?: { telegramId: string; messageId: number }[];
  /** Ichki izoh (faqat panelda ko‘rinadi, mijozga bormaydi). */
  note?: { text: string; by: string; at: string };
  /** Spam/bezori: bloklangan suhbatga AI ham, operator ham javob bermaydi. */
  blockedAt?: string;
  blockedBy?: string;
  /** «Hal qilindi» dan keyin baho so‘ralgan vaqt (24 soat ichida 👍/👎 qabul qilinadi). */
  ratingAskedAt?: string;
  /** Mijoz bahosi: 5 — 👍, 1 — 👎 (yoki 1–5 raqam). */
  rating?: { score: number; at: string };
  /** AI tuzgan qisqa xulosa (operator uchun). */
  summary?: { text: string; at: string };
  /** Analitika uchun hodisalar (oxirgi 30 ta). */
  events?: SupportEvent[];
  messages: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupportConnection {
  id: string;
  /** Ulangan hisob egasi (support hisobi). */
  userId: string;
  username?: string;
  name: string;
  canReply: boolean;
  enabled: boolean;
  updatedAt: string;
}

export interface SupportBotSettings {
  /** AI javoblari yoqilgan (standart: yoqiq). */
  enabled?: boolean;
  /** Sinov muddati (kun). Bo‘lmasa — platforma trialDays yoki 14. */
  trialDays?: number;
  /** Bir kunda Telegram orqali ochiladigan sinov kompaniyalari chegarasi. */
  dailyTrialCap?: number;
  /** Support xodimi qo‘lda yozganda AI necha daqiqa jim turadi. */
  pauseMinutes?: number;
  /** Qo‘shimcha bilim: narxlar, aloqa, ko‘p beriladigan savollar (super admin yozadi). */
  knowledge?: string;
  connections?: SupportConnection[];
  /** Support hisobiga yozganda boshqaruv rejimi ochiladigan super adminlar (Telegram ID → foydalanuvchi). */
  adminLinks?: { userId: string; telegramId: string; name: string; linkedAt: string }[];
  /** Support operatorlari: super admin Telegram ID ni kiritadi, xodim botga /support yozib ulanadi. */
  operators?: SupportOperator[];
  /** Operator shablon javoblari (panelda bir bosishda qo‘yiladi). */
  quickReplies?: SupportQuickReply[];
  /** Avto-javoblar: kalit so‘z topilsa AI’siz (token sarflamasdan) shu javob beriladi. */
  faq?: SupportFaq[];
  /** Ish vaqti (Toshkent vaqti): tashqarida operatorga uzatilganda mijozga ogohlantirish qo‘shiladi. */
  hours?: SupportHours;
  /** Birinchi salomlashish matni (bo‘sh bo‘lsa — standart). */
  greeting?: { uz?: string; ru?: string };
  /** «Hal qilindi» dan keyin mijozdan 👍/👎 baho so‘rash (standart: o‘chiq). */
  askRating?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface SupportQuickReply {
  id: string;
  title: string;
  text: string;
}

export interface SupportFaq {
  id: string;
  /** Kichik harfda, vergul bilan kiritiladi: «narx, tarif, цена». */
  keywords: string[];
  answer: string;
  enabled?: boolean;
  /** Necha marta javob berildi. */
  hits?: number;
}

export interface SupportHours {
  enabled: boolean;
  /** «09:00» */
  start: string;
  /** «18:00» */
  end: string;
  /** Ish kunlari: 0 — yakshanba … 6 — shanba. */
  days: number[];
  /** Ish vaqtidan tashqari qo‘shiladigan matn (bo‘sh bo‘lsa — standart). */
  offMessage?: string;
}

export type SupportEvent =
  | { kind: "escalated"; at: string; reason?: string }
  | { kind: "replied"; at: string; by: string; minutes?: number }
  | { kind: "resolved"; at: string; by?: string }
  | { kind: "rated"; at: string; score: number }
  | { kind: "faq"; at: string; id: string };

/**
 * Support operatori (jonli xodim). AI hal qila olmagan murojaatlar unga @staffora_app orqali keladi,
 * u esa javobni shu botning o‘zidan yozadi — mijozga support hisobi nomidan boradi.
 */
export interface SupportOperator {
  id: string;
  telegramId: string;
  name: string;
  username?: string;
  addedAt: string;
  addedBy: string;
  /** Xodim botga /support yozgan va ID mos kelgan vaqt. Bo‘lmasa — murojaatlar hali kelmaydi. */
  activatedAt?: string;
  /** Vaqtincha to‘xtatilgan: murojaatlar kelmaydi. */
  paused?: boolean;
  /** Shu oyda javob berilgan murojaatlar soni (statistika). */
  handled?: number;
}

/** Platformaning o‘z AI tokenlari (zaxira): mijoz tokeni bo‘lmasa yoki limiti tugasa ishlatiladi. */
export interface PlatformAiCredential {
  id: string;
  provider: "OPENAI" | "GEMINI" | "ANTHROPIC" | "GROQ";
  model: string;
  keyEnc: string;
  keyHint: string;
  label?: string;
  active: boolean;
  createdAt: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastError?: string;
}

export interface PlatformAiSettings {
  credentials?: PlatformAiCredential[];
  /** Mijozlar uchun zaxira yoqilgan (standart: yoqiq). */
  fallbackEnabled?: boolean;
  /** Har bir kompaniya oyiga Staffora tokenidan ishlatishi mumkin bo‘lgan token miqdori. */
  companyMonthlyTokens?: number;
}

export const SUPPORT_COMPANY = "__support__";
export const DEFAULT_COMPANY_MONTHLY_TOKENS = 300_000;
