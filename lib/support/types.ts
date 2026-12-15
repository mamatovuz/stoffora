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
  updatedAt?: string;
  updatedBy?: string;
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
