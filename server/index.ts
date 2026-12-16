import "dotenv/config";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import QRCode from "qrcode";
import { z } from "zod";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import compression from "compression";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import {
  audit,
  checkDatabaseHealth,
  databaseStatus,
  dataIndexes,
  dataVersion,
  flushDb,
  queryAuditLogs,
  readDb,
  scrubAuditForEntities,
  updateDb,
} from "../lib/store";
import { calculateAttendance, isValidClockTime } from "../lib/attendance";
import { addDays, isOvernight } from "../lib/shift-time";
import {
  dateParts,
  tashkentClock,
  tashkentIsoDate,
  phoneKey,
} from "../lib/format";
import { can, canAny, homePage } from "../lib/permissions";
import { disabledModules, isModuleKey } from "../lib/modules";
import { companyDisabledModules, moduleGuard } from "./modules";
import { isPracticeDay } from "../lib/counting";
import { dayPlan } from "../lib/schedule";
import { alignDepartment, assertEmployeeCapacity, limitInfo, purgeEmployees } from "../lib/limits";
import { createCompany, createUser } from "../lib/seed";
import type {
  Announcement,
  AnnouncementTarget,
  Attendance,
  Branch,
  Database,
  Employee,
  LeaveRequest,
  PanelSession,
  Schedule,
  User,
} from "../lib/types";
import { normalizePayrollSettings } from "../lib/payroll";
import {
  FILE_LINK_PATH,
  previewGuard,
  requireAuth,
  requireRole,
  signFileLink,
  signSession,
  verifyFileLink,
  type AuthedRequest,
  type Session,
} from "./auth";
import {
  createPanelLinkCode,
  getTelegramBotState,
  sendTelegramMessage,
  startTelegramBot,
  stopTelegramBot,
  telegramBotUsername,
  telegramWebhook,
} from "./telegram";
import { createMiniRouter } from "./mini-routes";
import { startAttendanceReminders } from "./reminders";
import { serveMedia, slimPhotos } from "./media";
import { startPhotoChannelWorker, testPhotoChannel } from "./photo-channel";
import { payrollRows, penaltyText, registerExcelReports } from "./reports";
import { createIntegrationRouter, createIntegrationWebhookRouter } from "./integrations/routes";
import { startIntegrationWorker } from "./integrations/worker";
import { closedPeriod, createPayrollRouter } from "./payroll-routes";
import { createPayRouter } from "./payroll-pay";
import { createDocumentRouter } from "./documents";
import { createAnalyticsRouter } from "./analytics";
import { createSwapRouter } from "./swaps";
import { registerAccountingReports } from "./tabel";
import { registerEmployeeImport } from "./employee-import";
import { dayBranchId } from "../lib/branches";
import { createAdvanceRouter } from "./advances";
import { createAdvanceAnnounceRouter } from "./advance-announce";
import { registerAttendanceGrid } from "./attendance-grid";
import { createManagerAuthRouter } from "./manager";
import { createManagerExtraRouter, createMiniPublicRouter } from "./mini-extra";
import { createHelpdeskRouter } from "./helpdesk";
import { createDayOffRouter } from "./dayoff";
import { createCorrectionRouter } from "./corrections";
import { createFinanceRouter } from "./finance";
import { createRewardsRouter } from "./rewards";
import { createWorkspaceRouter } from "./workspace";
import { assertMonthOpen, createPayrollWorkflowRouter } from "./payroll-workflow";
import { createAssetRouter, createPeopleRouter, offboard } from "./people";
import { createDelegationRouter, delegationMiddleware } from "./delegations";
import { createShiftRouter } from "./shifts";
import { createHistoryRouter } from "./history";
import { createEngageRouter } from "./engage";
import { createBadgeRouter, createPublicBadgeRouter } from "./badge";
import { createLandingStaticMiddleware, createLeadAdminRouter, createPanelSeoRouter, createPublicLeadRouter, indexWithConfig, panelIndexable, siteConfig } from "./landing";
import { createInsightRouter } from "./insight";
import { STAFF_ROLES, branchManagerNames, syncStaffRoles } from "../lib/staff-roles";
import { createMobileAdminRouter, createMobilePublicRouter, createMobileRouter } from "./mobile";
import { createPanelMobileLoginRouter } from "./staff-account";
import { revokeUserSessions } from "../lib/staff-credentials";
import { startPushDispatcher } from "./push";
import { createTileRouter } from "./tiles";
import { startWatchdog } from "./watchdog";
import { applyPanelReference, referenceFromPhoto } from "./face-reference";
import { startHrWorker, upcomingCelebrations } from "./hr-worker";
import {
  createCompanyBotRouter,
  createCompanyBotWebhookRouter,
  startCompanyBots,
  stopAllCompanyBots,
} from "./company-bots";
import { notifyEmployee } from "./integrations/hooks";
import {
  activeMaintenance,
  captureError,
  companyFeatures,
  createCompanySupportRouter,
  createI18nReportRouter,
  createPlatformRouter,
  createPublicApiRouter,
  createPublicSupportRouter,
  createPublicI18nRouter,
  emitWebhook,
  flushTelemetry,
  platformAudit,
  recordSecurityEvent,
  requestContext,
  setRosterProvider,
  startPlatform,
  telemetryMiddleware,
} from "./platform";
import { capacityMessage, effectiveLimits } from "../lib/platform/subscriptions";
import { activeIntegration } from "./integrations/model";
import { enqueueAnnouncementToBot, targetEmployees, targetLabel } from "./integrations/announce";
import { createCorporateRouter } from "./corporate/routes";
import { createAiRouter } from "./ai/routes";
import { createSupportAdminRouter } from "./support/routes";
import { setAiRosterProvider } from "./ai/actions";
import { createMcpPanelRouter, createMcpProtocolRouter, type McpHttpRuntime } from "./mcp/routes";
import { collectRoutes } from "./mcp/server";
import { clientIpMiddleware } from "./client-ip";
import { corporateSignIn, createCorporateAdminRouter, createCorporatePublicRouter, requireCorporateAuth, setCorporateCookie } from "./corporate/auth";

const fieldLabels: Record<string, string> = {
  firstName: "Ism",
  lastName: "Familiya",
  phone: "Telefon",
  email: "Email",
  password: "Parol",
  name: "Nomi",
  address: "Manzil",
  latitude: "Kenglik",
  longitude: "Uzunlik",
  radiusMeters: "Radius",
  startDate: "Boshlanish sanasi",
  endDate: "Tugash sanasi",
  reason: "Sabab",
  checkIn: "Kelish vaqti",
  checkOut: "Ketish vaqti",
  title: "Sarlavha",
  message: "Xabar",
  days: "Ish kunlari",
};
z.setErrorMap((issue, ctx) => {
  if (issue.code === "invalid_type" && issue.received === "undefined")
    return { message: "to‘ldirilishi shart." };
  if (issue.code === "too_small" && issue.type === "string")
    return { message: `kamida ${issue.minimum} belgi bo‘lsin.` };
  if (issue.code === "too_small" && issue.type === "number")
    return { message: `kamida ${issue.minimum} bo‘lsin.` };
  if (issue.code === "too_big" && issue.type === "number")
    return { message: `ko‘pi bilan ${issue.maximum} bo‘lsin.` };
  if (issue.code === "invalid_string" && issue.validation === "email")
    return { message: "email manzil noto‘g‘ri." };
  if (issue.code === "invalid_type") return { message: "qiymat noto‘g‘ri." };
  return { message: ctx.defaultError };
});

const app = express();
const port = Number(process.env.PORT || 4000);
const production = process.env.NODE_ENV === "production";
const publicAppUrl = (
  process.env.APP_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
    : "http://localhost:3000")
).replace(/\/+$/, "");

if (production) {
  for (const key of [
    "SESSION_SECRET",
    "JWT_SECRET",
    "QR_SIGNING_SECRET",
  ] as const) {
    if ((process.env[key] || "").length < 32)
      throw new Error(
        `${key} production uchun kamida 32 belgi bo‘lishi kerak.`,
      );
  }
  if (process.env.TELEGRAM_DEV_MODE === "true")
    throw new Error(
      "Production muhitida TELEGRAM_DEV_MODE=false bo‘lishi kerak.",
    );
}

app.set("trust proxy", 1);
// Cloudflare ortida `req.ip` — Cloudflare serveri; haqiqiy mijoz IP’si (limitlar va audit uchun).
app.use(clientIpMiddleware());
app.disable("x-powered-by");
const site = siteConfig(publicAppUrl);
// staffora.uz → statik Next landing; app.staffora.uz va Railway hosti → Vite panel.
// /api/* va /health hostdan qat’i nazar shu Express backendda qoladi.
app.use(createLandingStaticMiddleware(site, path.join(process.cwd(), "staffora-website", "out")));
// Panel hosti uchun robots.txt / sitemap.xml (landing hosti yuqorida o‘z fayllarini oladi).
app.use(createPanelSeoRouter(site));
// Har bir so‘rovga ID (X-Request-Id) — audit va xatolar markazi uchun.
app.use(requestContext());
app.use(
  helmet({
    contentSecurityPolicy: production
      ? {
          useDefaults: true,
          directives: {
            "script-src": ["'self'", "https://telegram.org"],
            // Rahbar Mini App’idagi filial xaritasi: OpenStreetMap plitkalari (yoki MAP_TILE_ORIGIN — o‘z xizmatingiz).
            "img-src": ["'self'", "data:", "blob:", "https://tile.openstreetmap.org", ...(process.env.MAP_TILE_ORIGIN ? [process.env.MAP_TILE_ORIGIN] : [])],
            "media-src": ["'self'", "blob:"],
            "worker-src": ["'self'", "blob:"],
            "connect-src": ["'self'"],
            // Telegram Web (web.telegram.org) Mini App’ni iframe ichida ochadi.
            "frame-ancestors": [
              "'self'",
              "https://web.telegram.org",
              "https://*.telegram.org",
              "https://t.me",
            ],
          },
        }
      : false,
    frameguard: false,
    crossOriginEmbedderPolicy: false,
  }),
);
// MCP (Claude, ChatGPT, Cursor…): /mcp, /oauth/*, /.well-known/* — o‘z CORS’i (har qanday origin,
// cookie’siz Bearer) bilan, shuning uchun panel CORS’idan oldin.
let apiRoutesCache: ReturnType<typeof collectRoutes> | undefined;
const mcpRuntime: McpHttpRuntime = {
  publicAppUrl,
  internalBase: () => `http://127.0.0.1:${port}`,
  routes: () => (apiRoutesCache ||= collectRoutes(app as unknown as Parameters<typeof collectRoutes>[0])),
};
app.use(createMcpProtocolRouter(mcpRuntime));
const allowedWebOrigins = new Set([publicAppUrl, site.landing].filter(Boolean));
app.use(
  cors({
    origin: (origin, done) =>
      !origin || allowedWebOrigins.has(origin.replace(/\/+$/, ""))
        ? done(null, true)
        : done(null, false),
    credentials: true,
  }),
);
// Javoblarni siqish (JSON 5–10 barobar kichrayadi). Rasmlar allaqachon siqilgan.
app.use(compression({ threshold: 1024 }));
app.use(
  express.json({
    limit: "2mb",
    // Integratsiya webhook imzosi xom tana ustida tekshiriladi.
    verify: (req, _res, buf) => {
      const url = (req as Request).url || "";
      if (url.startsWith("/api/integrations/") && url.endsWith("/webhook"))
        (req as Request & { rawBody?: string }).rawBody = buf.toString("utf8");
    },
  }),
);
// Xarita plitkalari (OSM, server keshi) — ochiq, o‘z limiti bilan.
app.use("/api", createTileRouter());
// Imzolangan rasm URL’lari — auth va umumiy limitdan oldin, uzoq keshlanadi.
app.get("/api/media/:kind/:file", (req, res, next) => {
  Promise.resolve(serveMedia(req, res)).catch(next);
});
// Bitta IP’dan juda ko‘p so‘rov (flood) serverni band qilmasligi uchun.
// Ofisdagi hamma xodim bitta IP’dan kirishi mumkin, shuning uchun limit keng.
app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    limit: Number(process.env.API_RATE_LIMIT_PER_MINUTE) || 3000,
    standardHeaders: true,
    legacyHeaders: false,
    // Mini App yo‘llari o‘z (xodim bo‘yicha) limitiga ega — umumiy IP limiti ofisni bloklamasin.
    skip: (req) =>
      req.path === "/telegram/webhook" ||
      req.path.startsWith("/mini/") ||
      req.path.startsWith("/mobile/") ||
      req.path === "/telegram/auth" ||
      req.path.startsWith("/telegram/company/") ||
      /^\/integrations\/[^/]+\/webhook$/.test(req.path) ||
      // MCP vositasining ichki (127.0.0.1) so‘rovlari — /mcp’ning o‘z limiti bor; aks holda barcha
      // ulanishlar bitta IP sifatida umumiy limitni bo‘lishib oladi.
      (["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip || "") && req.headers["x-staffora-via"] === "mcp"),
    message: { message: "Juda ko‘p so‘rov. Birozdan keyin qayta urinib ko‘ring." },
  }),
);
app.use("/api", slimPhotos);
app.use(cookieParser());
// API metrikalari (davomiylik, status, kompaniya bo‘yicha agregat) — Super Admin monitoringi uchun.
app.use("/api", telemetryMiddleware());

// Event loop kechikishi — server "qotayotgani"ni ko‘rsatadi.
const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();
setInterval(() => loopDelay.reset(), 60_000).unref();
let integrity: { ok: boolean; at: number } | undefined;
app.get("/health", async (_req, res) => {
  // Deploy paytida yangi nusxa eski nusxa to‘xtashini (bazadagi yozuvchi qulfini) kutadi —
  // bu holatda «sog‘lom» deymiz, aks holda Railway eskisini to‘xtatmaydi va ikkalasi kutib qoladi.
  const status = databaseStatus();
  if (!status.ready) {
    const loadingNow = checkDatabaseHealth();
    const settled = await Promise.race([loadingNow.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]).catch(() => null);
    if (settled === false && databaseStatus().waiting)
      return res.json({ status: "starting", database: `${status.kind}-waiting-for-writer-lock`, uptimeSeconds: Math.round(process.uptime()) });
  }
  try {
    // To‘liq tekshiruv og‘ir — 10 daqiqada bir marta.
    if (!integrity || Date.now() - integrity.at > 10 * 60_000)
      integrity = { ok: await checkDatabaseHealth(), at: Date.now() };
    const database = integrity.ok;
    const telegram = getTelegramBotState();
    const memory = process.memoryUsage();
    res.status(database ? 200 : 503).json({
      status: database ? "ok" : "degraded",
      database: `${databaseStatus().kind}-${database ? "ready" : "error"}`,
      eventLoopLagMs: Math.round(loopDelay.percentile(99) / 1e6),
      memoryMb: Math.round(memory.rss / 1024 / 1024),
      telegram: telegram.state,
      telegramMode: telegram.mode,
      telegramBot: telegram.username ? `@${telegram.username}` : undefined,
      telegramError: telegram.error,
      uptimeSeconds: Math.round(process.uptime()),
    });
  } catch {
    res.status(503).json({ status: "error", database: `${databaseStatus().kind}-unavailable` });
  }
});

app.post("/api/telegram/webhook", telegramWebhook);

const asyncRoute =
  (handler: (req: AuthedRequest, res: Response) => Promise<unknown>) =>
  (req: AuthedRequest, res: Response, next: NextFunction) =>
    Promise.resolve(handler(req, res)).catch(next);
const id = () => crypto.randomUUID();
const httpError = (message: string, status: number) =>
  Object.assign(new Error(message), { status });
const companyId = (req: AuthedRequest) => {
  if (!req.session?.companyId)
    throw httpError("Kompaniya tanlanmagan.", 403);
  return req.session.companyId;
};
/**
 * Filial rahbari faqat o‘ziga biriktirilgan filiallarni ko‘radi.
 * Boshqa rollar uchun null — cheklov yo‘q.
 */
const branchScope = (req: AuthedRequest, db: Database): Set<string> | null => {
  if (req.session?.role !== "BRANCH_MANAGER") return null;
  const user = db.users.find((u) => u.id === req.session!.userId);
  return new Set(user?.branchIds || []);
};
const inScope = (scope: Set<string> | null, branchId?: string) => !scope || Boolean(branchId && scope.has(branchId));
/** Filial rahbari: o‘z filiali xodimlari + boshqa filialdan kelib, uning filialida keldi qilganlar. */
const scopeRoster = <T extends { employee: { branchId: string }; branchId?: string }>(scope: Set<string> | null, rows: T[]) =>
  scope ? rows.filter((row) => scope.has(row.employee.branchId) || Boolean(row.branchId && scope.has(row.branchId))) : rows;

/** Ruxsatlardan kamida bittasi bo‘lsa o‘tkazadi. */
const requireAnyPermission =
  (...permissions: string[]) =>
  (req: AuthedRequest, res: Response, next: NextFunction) =>
    canAny(req.session!.role, permissions)
      ? next()
      : res.status(403).json({ message: "Bu amal uchun ruxsat yetarli emas." });
const requirePermission =
  (permission: string) =>
  (req: AuthedRequest, res: Response, next: NextFunction) =>
    can(req.session!.role, permission)
      ? next()
      : res.status(403).json({ message: "Bu amal uchun ruxsat yetarli emas." });
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Sana YYYY-MM-DD formatida bo‘lsin.");
/** Obunadagi tarif limiti (filiallar, rahbarlar). Obunasi yo‘q eski kompaniyalar cheklanmaydi. */
function assertPlanCapacity(db: Database, tenant: string, kind: "branches" | "managers") {
  const company = db.companies.find((c) => c.id === tenant);
  if (!company?.subscription) return;
  const plan = db.subscriptionPlans.find((p) => p.id === company.subscription!.planId);
  const limit = effectiveLimits(plan, company.subscription)[kind];
  const used = kind === "branches" ? db.branches.filter((b) => b.companyId === tenant).length : db.users.filter((u) => u.companyId === tenant && u.role !== "EMPLOYEE").length;
  const message = capacityMessage(kind, limit, used);
  if (message) throw httpError(message, 402);
}
const timeSchema = z
  .string()
  .refine(isValidClockTime, "Vaqt HH:MM formatida bo‘lsin.");
const csvCell = (value: unknown) =>
  `"${String(value ?? "").replaceAll('"', '""')}"`;
const sendCsv = (res: Response, name: string, rows: unknown[][]) =>
  res
    .type("text/csv")
    .attachment(name)
    .send("﻿" + rows.map((row) => row.map(csvCell).join(",")).join("\n"));

function setSessionCookie(res: Response, session: Session) {
  // Cookie 4 KB dan oshmasligi uchun tokenda faqat identifikatorlar saqlanadi.
  const minimal: Session = {
    sid: session.sid,
    userId: session.userId,
    companyId: session.companyId,
    name: session.name,
    email: session.email,
    role: session.role,
  };
  res.cookie("staffora_session", signSession(minimal), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: 12 * 3600_000,
  });
}

/** Yangi panel qurilmasini (sessiyani) ro‘yxatga oladi va cookie o‘rnatadi. */
async function startPanelSession(req: Request, res: Response, user: User) {
  const now = new Date().toISOString();
  const device: PanelSession = {
    id: id(),
    userId: user.id,
    userAgent: String(req.headers["user-agent"] || "").slice(0, 300),
    ip: String(req.ip || "").replace(/^::ffff:/, ""),
    createdAt: now,
    lastSeenAt: now,
  };
  await updateDb((db) => {
    const row = db.users.find((u) => u.id === user.id);
    if (row?.blockedAt) throw httpError("Hisobingiz bloklangan. Administratorga murojaat qiling.", 403);
    if (row) row.lastLoginAt = now;
    // Eski (30 kundan oshgan yoki bekor qilingan) sessiyalarni tozalaymiz.
    const cutoff = Date.now() - 30 * 86_400_000;
    db.panelSessions = db.panelSessions.filter(
      (s) => !s.revokedAt && new Date(s.lastSeenAt).getTime() > cutoff,
    );
    db.panelSessions.push(device);
  });
  const session: Session = {
    sid: device.id,
    userId: user.id,
    companyId: user.companyId,
    name: user.name,
    email: user.email,
    role: user.role,
    photoDataUrl: user.photoDataUrl,
  };
  setSessionCookie(res, session);
  if (user.role === "SUPER_ADMIN") void recordSecurityEvent({ type: "LOGIN_SUCCESS_ADMIN", severity: "LOW", userId: user.id, email: user.email, req });
  return session;
}

/* 2 bosqichli kirish: Telegram orqali yuborilgan 6 xonali kod. */
type LoginChallenge = {
  userId: string;
  codeHash: string;
  expires: number;
  attempts: number;
};
const loginChallenges = new Map<string, LoginChallenge>();
function cleanupChallenges() {
  for (const [key, value] of loginChallenges)
    if (value.expires < Date.now()) loginChallenges.delete(key);
}
const hashCode = (code: string) =>
  createHash("sha256")
    .update(`${code}:${process.env.SESSION_SECRET || "staffora"}`)
    .digest("hex");

// ---------------------------------------------------------------- setup ---
const needsSetup = (db: Database) =>
  !db.users.some((user) => user.role !== "SUPER_ADMIN");

app.get(
  "/api/setup/status",
  asyncRoute(async (_req, res) => {
    const db = await readDb();
    res.json({
      needsSetup: needsSetup(db),
      requiresToken: Boolean(process.env.SETUP_TOKEN),
    });
  }),
);
app.post(
  "/api/setup",
  rateLimit({ windowMs: 15 * 60_000, limit: 10 }),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        companyName: z.string().trim().min(2).max(120),
        ownerName: z.string().trim().min(2).max(120),
        email: z.string().trim().email(),
        password: z.string().min(10, "Parol kamida 10 belgidan iborat bo‘lsin."),
        setupToken: z.string().optional(),
      })
      .parse(req.body);
    if (
      process.env.SETUP_TOKEN &&
      input.setupToken !== process.env.SETUP_TOKEN
    )
      throw httpError("Sozlash kaliti noto‘g‘ri.", 403);
    const owner = await createUser({
      name: input.ownerName,
      email: input.email,
      password: input.password,
      role: "COMPANY_OWNER",
    });
    const user = await updateDb((db) => {
      if (!needsSetup(db))
        throw httpError("Tizim allaqachon sozlangan. Tizimga kiring.", 409);
      // Egasiz qolgan eski kompaniya bo‘lsa — shunga biriktiramiz.
      let company = db.companies[0];
      if (company) {
        company.name = input.companyName;
        company.ownerName = input.ownerName;
      } else {
        company = createCompany({
          name: input.companyName,
          ownerName: input.ownerName,
        });
        db.companies.push(company);
      }
      owner.companyId = company.id;
      db.users.push(owner);
      db.auditLogs.unshift(
        audit(company.id, owner.name, "Kompaniya sozlandi", "company", company.id),
      );
      return owner;
    });
    const session = await startPanelSession(req, res, user);
    res.status(201).json({ user: session, redirect: "/dashboard" });
  }),
);

// ----------------------------------------------------------------- auth ---
app.post(
  "/api/auth/login",
  rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Juda ko‘p urinish. Bir daqiqadan keyin qayta urinib ko‘ring." },
  }),
  asyncRoute(async (req, res) => {
    // Yagona kirish: «email» maydoniga panel emaili yoki Corporate portal logini yoziladi.
    const input = z
      .object({
        email: z.string().trim().min(3, "Email yoki loginni kiriting.").max(160),
        password: z.string().min(1),
        acceptedTerms: z.boolean().optional(),
        termsVersion: z.string().max(40).optional(),
      })
      .parse(req.body);
    const db = await readDb();
    // Login: email yoki telefon (+998…) — Telegram support ochgan sinov kabinetlari telefon bilan kiradi.
    const loginDigits = input.email.replace(/[\s()+-]/g, "");
    const loginPhone = /^(998)?\d{9}$/.test(loginDigits) ? `+998${loginDigits.slice(-9)}` : undefined;
    const user =
      db.users.find((u) => u.email.toLowerCase() === input.email.toLowerCase()) ||
      (loginPhone ? db.users.find((u) => u.phone === loginPhone) : undefined);
    if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
      // Ta’sischi / investor — xuddi shu forma orqali Corporate portalga kiradi (alohida login sahifasi yo‘q).
      const corporate = await corporateSignIn({ login: input.email, password: input.password, acceptedTerms: input.acceptedTerms, termsVersion: input.termsVersion });
      if (corporate.kind === "TERMS_REQUIRED") return res.json({ requiresTerms: true, terms: corporate.terms });
      if (corporate.kind === "OK") {
        setCorporateCookie(res, corporate.participant);
        return res.json({ corporate: true, redirect: "/corporate-portal" });
      }
      void recordSecurityEvent({ type: "LOGIN_FAILED", severity: user?.role === "SUPER_ADMIN" ? "HIGH" : "LOW", userId: user?.id, email: input.email, req });
      return res.status(401).json({ message: "Login yoki parol noto‘g‘ri." });
    }
    if (user.blockedAt) {
      void recordSecurityEvent({ type: "LOGIN_BLOCKED", severity: "MEDIUM", userId: user.id, email: user.email, req });
      return res.status(403).json({ code: "ACCOUNT_BLOCKED", message: "Hisobingiz bloklangan. Administratorga murojaat qiling." });
    }
    const company = db.companies.find((item) => item.id === user.companyId);
    if (user.role !== "SUPER_ADMIN" && company?.status === "SUSPENDED")
      return res
        .status(403)
        .json({ message: "Kompaniya hisobi to‘xtatilgan. Qo‘llab-quvvatlashga murojaat qiling." });
    // Platforma administratorlari uchun 2FA majburiy qilingan bo‘lsa — Telegram ulangan har bir admin kod bilan kiradi.
    const adminMfa = user.role === "SUPER_ADMIN" && Boolean(db.platformSettings?.requireAdminMfa);
    if ((user.twoFactorEnabled || adminMfa) && user.telegramId) {
      cleanupChallenges();
      const code = String(randomInt(100000, 1000000));
      const challengeId = id();
      loginChallenges.set(challengeId, {
        userId: user.id,
        codeHash: hashCode(code),
        expires: Date.now() + 5 * 60_000,
        attempts: 0,
      });
      try {
        const sent = await sendTelegramMessage(
          user.telegramId,
          `🔐 Staffora panelga kirish kodi: ${code}\n\nKod 5 daqiqa amal qiladi. Uni hech kimga bermang.\nAgar kirishga siz urinmagan bo‘lsangiz, darhol parolingizni o‘zgartiring.`,
        );
        if (!sent) throw new Error("bot");
      } catch {
        loginChallenges.delete(challengeId);
        throw httpError(
          "Tasdiqlash kodini Telegram’ga yuborib bo‘lmadi. Bot ishlayotganini tekshiring.",
          503,
        );
      }
      return res.json({
        requires2fa: true,
        challengeId,
        telegram: user.telegramUsername ? `@${user.telegramUsername}` : "Telegram",
      });
    }
    const session = await startPanelSession(req, res, user);
    return res.json({
      user: session,
      redirect: user.role === "SUPER_ADMIN" ? "/super-admin" : homePage(user.role),
    });
  }),
);
/**
 * Telefon raqam + Telegram kodi bilan kirish: lavozim orqali avtomatik ochilgan (parolsiz) hisoblar
 * va Telegram ulangan boshqa rahbarlar uchun. Kod xodimning Telegram’iga (Staffora boti) boradi.
 */
app.post(
  "/api/auth/telegram-code",
  rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { message: "Juda ko‘p urinish. Bir daqiqadan keyin qayta urinib ko‘ring." } }),
  asyncRoute(async (req, res) => {
    const { phone } = z.object({ phone: z.string().trim().min(9).max(20) }).parse(req.body);
    const key = phoneKey(phone);
    if (key.length < 9) throw httpError("Telefon raqamini to‘liq kiriting.", 422);
    const db = await readDb();
    const employee = db.employees.find((e) => e.status === "ACTIVE" && phoneKey(e.phone) === key && e.telegramId && !e.telegramId.startsWith("dev"));
    const user =
      employee &&
      db.users.find(
        (u) => u.companyId === employee.companyId && u.role !== "SUPER_ADMIN" && u.role !== "EMPLOYEE" && (u.employeeId === employee.id || u.telegramId === employee.telegramId),
      );
    const company = user && db.companies.find((c) => c.id === user.companyId);
    if (user?.blockedAt) throw httpError("Hisobingiz bloklangan. Administratorga murojaat qiling.", 403);
    if (!employee || !user || !company)
      throw httpError("Bu raqam bilan rahbar hisobi topilmadi yoki Telegram ulanmagan. HR bilan bog‘laning.", 404);
    if (company.status === "SUSPENDED") throw httpError("Kompaniya hisobi to‘xtatilgan.", 403);
    cleanupChallenges();
    const code = String(randomInt(100000, 1000000));
    const challengeId = id();
    loginChallenges.set(challengeId, { userId: user.id, codeHash: hashCode(code), expires: Date.now() + 5 * 60_000, attempts: 0 });
    const sent = await sendTelegramMessage(
      employee.telegramId!,
      `🔐 Staffora saytiga kirish kodi: ${code}\n\nKod 5 daqiqa amal qiladi. Uni hech kimga bermang.`,
    ).catch(() => false);
    if (!sent) {
      loginChallenges.delete(challengeId);
      throw httpError("Kodni Telegram’ga yuborib bo‘lmadi. Botni oching va /start bosing.", 503);
    }
    res.json({ requires2fa: true, challengeId, telegram: employee.telegramUsername ? `@${employee.telegramUsername}` : "Telegram" });
  }),
);
app.post(
  "/api/auth/login/verify",
  rateLimit({ windowMs: 60_000, limit: 15 }),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        challengeId: z.string().min(10),
        code: z.string().trim().regex(/^\d{6}$/, "Kod 6 ta raqam bo‘lsin."),
      })
      .parse(req.body);
    cleanupChallenges();
    const challenge = loginChallenges.get(input.challengeId);
    if (!challenge) throw httpError("Kod muddati tugagan. Qaytadan kiring.", 410);
    challenge.attempts += 1;
    if (challenge.attempts > 5) {
      loginChallenges.delete(input.challengeId);
      throw httpError("Juda ko‘p noto‘g‘ri urinish. Qaytadan kiring.", 429);
    }
    const expected = Buffer.from(challenge.codeHash, "hex");
    const received = Buffer.from(hashCode(input.code), "hex");
    if (!timingSafeEqual(expected, received)) {
      void recordSecurityEvent({ type: "CODE_FAILED", severity: "MEDIUM", userId: challenge.userId, req, detail: `${challenge.attempts}-urinish` });
      throw httpError(
        `Kod noto‘g‘ri. Yana ${5 - challenge.attempts} ta urinish qoldi.`,
        400,
      );
    }
    loginChallenges.delete(input.challengeId);
    const db = await readDb();
    const user = db.users.find((u) => u.id === challenge.userId);
    if (!user) throw httpError("Foydalanuvchi topilmadi.", 404);
    const session = await startPanelSession(req, res, user);
    res.json({
      user: session,
      redirect: user.role === "SUPER_ADMIN" ? "/super-admin" : homePage(user.role),
    });
  }),
);
app.post("/api/auth/logout", async (req, res) => {
  // Ko‘rish (preview) tabidan chiqish super admin cookie sessiyasini yopmasligi kerak.
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
  if (bearer && (jwt.decode(bearer) as { kind?: string } | null)?.kind === "preview") return res.json({ ok: true, preview: true });
  try {
    const token = req.cookies?.staffora_session;
    const payload = token ? (jwt.decode(token) as Session | null) : null;
    if (payload?.sid)
      await updateDb((db) => {
        const row = db.panelSessions.find((s) => s.id === payload.sid);
        if (row) row.revokedAt = new Date().toISOString();
      });
  } catch {
    /* chiqishdagi xatoni e’tiborsiz qoldiramiz */
  }
  res.clearCookie("staffora_session");
  res.json({ ok: true });
});
app.get(
  "/api/auth/me",
  requireAuth,
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    const device = db.panelSessions.find((s) => s.id === req.session!.sid);
    const lock = req.session!.preview ? undefined : user?.screenLock;
    // Faol kompaniya — sessiyadagi (bir nechta kompaniyali rahbar yoki ko‘rish rejimi).
    const activeCompany = db.companies.find((c) => c.id === req.session!.companyId);
    res.json({
      user: {
        ...req.session,
        companyName: activeCompany?.name,
        // O‘chirilgan modullar — panel menyusi va sahifalar shu bo‘yicha yashiriladi.
        modules: companyDisabledModules(db, activeCompany),
        features: companyFeatures(db, activeCompany?.id),
        maintenance: req.session!.role === "SUPER_ADMIN" ? null : activeMaintenance(db),
        companies:
          user && !req.session!.preview && user.extraCompanyIds?.length
            ? [user.companyId, ...user.extraCompanyIds].map((id) => db.companies.find((c) => c.id === id)).filter((c) => c && !c.archive).map((c) => ({ id: c!.id, name: c!.name }))
            : undefined,
        screenLock: {
          enabled: Boolean(lock?.enabled && lock.passwordHash),
          minutes: lock?.minutes || 5,
          hasPassword: Boolean(lock?.passwordHash),
        },
        locked: Boolean(device?.lockedAt && lock?.enabled && lock.passwordHash),
      },
    });
  }),
);

app.post(
  "/api/auth/preview/exit",
  requireAuth,
  asyncRoute(async (req, res) => {
    const preview = req.session?.preview;
    if (!preview) return res.json({ ok: true });
    await updateDb((db) => {
      const row = db.previewSessions.find((p) => p.id === preview.id);
      if (row && row.status === "ACTIVE") {
        row.status = "ENDED";
        row.endedAt = new Date().toISOString();
        row.endedBy = req.session!.name;
      }
    });
    await platformAudit({ actor: { id: preview.adminId, name: req.session!.name }, companyId: req.session!.companyId, action: "company.preview_end", entity: "preview", entityId: preview.id, summary: "Ko‘rish rejimidan chiqildi" });
    res.json({ ok: true });
  }),
);
/** Bir nechta kompaniyaga ruxsati bor rahbar faol kompaniyani almashtiradi (sessiya qayta imzolanadi). */
app.post(
  "/api/auth/switch-company",
  requireAuth,
  asyncRoute(async (req, res) => {
    const { companyId: target } = z.object({ companyId: z.string().min(1) }).parse(req.body);
    if (req.session!.preview) throw httpError("Ko‘rish rejimida kompaniya almashtirilmaydi.", 409);
    const db = await readDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    if (!user) throw httpError("Foydalanuvchi topilmadi.", 404);
    const allowed = target === user.companyId || (user.extraCompanyIds || []).includes(target);
    const company = db.companies.find((c) => c.id === target && !c.archive);
    if (!allowed || !company) throw httpError("Bu kompaniyaga ruxsatingiz yo‘q.", 403);
    setSessionCookie(res, { ...req.session!, companyId: company.id });
    await updateDb((next) => {
      next.auditLogs.unshift(audit(company.id, user.name, "Panelga boshqa kompaniyadan o‘tildi", "user", user.id));
    });
    res.json({ ok: true, companyId: company.id, companyName: company.name });
  }),
);

app.use("/api", createMiniRouter());
// Native mobil ilova: faollashtirish/sessiya (ochiq, qurilma imzosi bilan) va xodim yo‘llari.
app.use("/api", createMobilePublicRouter());
app.use("/api", createMobileRouter());
app.use("/api", createMiniPublicRouter());
app.use("/api", createManagerAuthRouter());
app.use("/api", createIntegrationWebhookRouter());
app.use("/api", createCompanyBotWebhookRouter());
// Imzolangan hisobot havolasi (Mini App / ilova): yo‘l va sessiya tiklanadi, keyin odatiy marshrut ishlaydi.
// Ochiq ID karta (QR’ni istalgan skaner ochadi) — kirishsiz, so‘rovlar soni cheklangan.
app.use("/api/public", rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false }));
app.use("/api", createPublicBadgeRouter());
app.use("/api/public/lead", rateLimit({ windowMs: 10 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { message: "Juda ko‘p so‘rov. Birozdan keyin qayta urinib ko‘ring." } }));
app.use("/api", createPublicLeadRouter());
app.use("/api", createPublicSupportRouter());
// Kompaniyalar uchun ochiq API (/api/v1, API kalit bilan) va panel tarjima qo‘shimchalari.
app.use("/api", createPublicApiRouter());
app.use("/api", createPublicI18nRouter());
// Alohida Corporate portal: oddiy kompaniya panel sessiyasiga aralashmaydi.
app.use("/api", createCorporatePublicRouter());
app.use("/api", (req, res, next) => /^\/corporate(?:\/|$)/.test(req.path) ? requireCorporateAuth(req as AuthedRequest, res, next) : next(), createCorporateRouter());
app.get("/api/file-link/:token", (req, res, next) => {
  const link = verifyFileLink(String(req.params.token));
  if (!link) return res.status(410).type("text/plain; charset=utf-8").send("Havola muddati tugagan. Qaytadan yuklab oling.");
  req.headers.authorization = `Bearer ${link.s}`;
  req.url = `/api${link.p}`;
  next();
});
app.use("/api", requireAuth);
// Super admin ko‘rish rejimi (READ_ONLY): barcha yozish so‘rovlari serverda bloklanadi.
app.use("/api", previewGuard());
// Yordam kirishi (SUPPORT): kompaniya panelidagi har bir yozish amali platforma auditiga tushadi.
app.use("/api", (req, res, next) => {
  const r = req as AuthedRequest;
  if (r.session?.preview?.mode === "SUPPORT" && !["GET", "HEAD", "OPTIONS"].includes(req.method))
    res.on("finish", () => {
      void platformAudit({
        actor: { id: r.session!.preview!.adminId, name: r.session!.name, role: "SUPPORT_ACCESS" },
        companyId: r.session!.companyId,
        action: "support.write",
        entity: "request",
        summary: `${req.method} ${req.originalUrl.split("?")[0]} → ${res.statusCode}`,
        result: res.statusCode < 400 ? "SUCCESS" : "FAILURE",
        privileged: true,
      });
    });
  next();
});
// Vaqtincha berilgan tasdiqlash vakolati (faqat tasdiqlash yo‘llarida).
app.use("/api", delegationMiddleware());
// Super admin o‘chirgan modullarning API yo‘llari yopiladi.
app.use("/api", moduleGuard());
app.post(
  "/api/file-link",
  asyncRoute(async (req, res) => {
    const { path } = z.object({ path: z.string().max(300).regex(FILE_LINK_PATH, "Bu faylni yuklab bo‘lmaydi.") }).parse(req.body);
    const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : req.cookies?.staffora_session;
    if (!bearer) throw httpError("Sessiya topilmadi.", 401);
    res.json({ path: `/api/file-link/${signFileLink(path, bearer)}` });
  }),
);
// Oylik — moliyaviy ma’lumot: moliya, direktor va HR (xodim qo‘shishda kiritadi) ko‘radi.
// Filial rahbari, IT va boshqalar uchun javoblardan «baseSalary» olib tashlanadi.
app.use("/api", (req, res, next) => {
  const role = (req as AuthedRequest).session?.role;
  if (!role || canAny(role, ["payroll.view", "employees.edit"])) return next();
  const json = res.json.bind(res);
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) if (key !== "baseSalary" && key !== "botSalary") out[key] = strip(item);
      return out;
    }
    return value;
  };
  res.json = (body: unknown) => json(strip(body));
  next();
});
app.use("/api", createIntegrationRouter());
app.use("/api", createCompanyBotRouter());
app.use("/api", createPayRouter());
app.use("/api", createPayrollRouter());
app.use("/api", createDocumentRouter());
app.use("/api", createAnalyticsRouter());
app.use("/api", createSwapRouter());
app.use("/api", createAdvanceRouter());
app.use("/api", createAdvanceAnnounceRouter());
app.use("/api", createManagerExtraRouter());
app.use("/api", createHelpdeskRouter());
app.use("/api", createDayOffRouter());
app.use("/api", createCorrectionRouter());
app.use("/api", createFinanceRouter());
app.use("/api", createRewardsRouter());
app.use("/api", createWorkspaceRouter());
app.use("/api", createPayrollWorkflowRouter());
app.use("/api", createPeopleRouter());
app.use("/api", createAssetRouter());
app.use("/api", createDelegationRouter());
app.use("/api", createShiftRouter());
app.use("/api", createHistoryRouter());
app.use("/api", createEngageRouter());
app.use("/api", createBadgeRouter());
app.use("/api", createInsightRouter());
app.use("/api", createMobileAdminRouter());
// Direktor/rahbar: mobil ilova logini (bir marta; parol — panel paroli).
app.use("/api", createPanelMobileLoginRouter());
// Kompaniya panelidan platformaga murojaat (Yordam markazi) va tarjimasi yo‘q matnlar hisoboti.
app.use("/api", createCompanySupportRouter());
app.use("/api", createI18nReportRouter());
// Corporate Management va Staffora AI — tenant/RBAC tekshiruvi routerlarning o‘zida ham takrorlanadi.
app.use("/api", createAiRouter());
// MCP boshqaruvi: tokenlar, kompaniya sozlamasi, faoliyat va ulanishga rozilik (/connect).
app.use("/api", createMcpPanelRouter(mcpRuntime));
app.use("/api", createCorporateAdminRouter());
// Super Admin Control Center (har bir yo‘l platforma ruxsatini serverda tekshiradi).
app.use("/api", createPlatformRouter([publicAppUrl, site.landing, process.env.NODE_ENV !== "production" ? "http://localhost:3000" : ""]));
// Telegram support AI va Staffora AI tokenlari (platforma routeridan keyin — originGuard undan o‘tadi).
app.use("/api", createSupportAdminRouter());

app.get("/api/telegram/status", (_req, res) => {
  const state = getTelegramBotState();
  res.json({ ...state, username: state.username || telegramBotUsername() });
});
app.put(
  "/api/auth/password",
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(10, "Yangi parol kamida 10 belgi bo‘lsin."),
      })
      .parse(req.body);
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    const db = await readDb();
    const current = db.users.find((item) => item.id === req.session!.userId);
    if (
      !current ||
      !(await bcrypt.compare(input.currentPassword, current.passwordHash))
    )
      throw httpError("Joriy parol noto‘g‘ri.", 400);
    await updateDb((next) => {
      const row = next.users.find((item) => item.id === current.id);
      if (row) row.passwordHash = passwordHash;
      // Boshqa qurilmalardagi panel va mobil (rahbar) sessiyalari yopiladi — joriy sessiya qoladi.
      const revoked = row ? revokeUserSessions(next, row.id, req.session!.sid) : 0;
      if (row?.companyId)
        next.auditLogs.unshift(
          audit(row.companyId, row.name, "Parol o‘zgartirildi", "user", row.id, undefined, { revokedSessions: revoked }),
        );
    });
    res.json({ ok: true });
  }),
);
app.put(
  "/api/profile/photo",
  asyncRoute(async (req, res) => {
    const { photoDataUrl } = z
      .object({
        photoDataUrl: z
          .string()
          .max(700_000)
          .regex(/^data:image\/(jpeg|jpg|png|webp);base64,/),
      })
      .parse(req.body);
    const user = await updateDb((db) => {
      const row = db.users.find((item) => item.id === req.session!.userId);
      if (!row) throw httpError("Foydalanuvchi topilmadi.", 404);
      row.photoDataUrl = photoDataUrl;
      if (row.companyId)
        db.auditLogs.unshift(
          audit(
            row.companyId,
            row.name,
            "Panel profil rasmi yangilandi",
            "user",
            row.id,
          ),
        );
      return row;
    });
    return res.json({
      user: { ...req.session!, photoDataUrl: user.photoDataUrl },
    });
  }),
);
app.put(
  "/api/profile",
  asyncRoute(async (req, res) => {
    const { name } = z
      .object({
        name: z.string().trim().min(3, "Ism familiya kamida 3 harf.").max(80),
      })
      .parse(req.body);
    const user = await updateDb((db) => {
      const row = db.users.find((item) => item.id === req.session!.userId);
      if (!row) throw httpError("Foydalanuvchi topilmadi.", 404);
      const before = row.name;
      row.name = name;
      if (row.role === "COMPANY_OWNER" && row.companyId) {
        const company = db.companies.find((c) => c.id === row.companyId);
        if (company) company.ownerName = name;
      }
      if (row.companyId)
        db.auditLogs.unshift(
          audit(row.companyId, name, "Ism familiya o‘zgartirildi", "user", row.id, { name: before }, { name }),
        );
      return row;
    });
    setSessionCookie(res, { ...req.session!, name: user.name });
    res.json({ user: { ...req.session!, name: user.name } });
  }),
);

/* ---- qurilmalar (panel sessiyalari) ---- */
app.get(
  "/api/auth/devices",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    res.json(
      db.panelSessions
        .filter((s) => s.userId === req.session!.userId && !s.revokedAt)
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
        .map((s) => ({ ...s, current: s.id === req.session!.sid })),
    );
  }),
);
app.delete(
  "/api/auth/devices/:id",
  asyncRoute(async (req, res) => {
    await updateDb((db) => {
      const row = db.panelSessions.find(
        (s) => s.id === req.params.id && s.userId === req.session!.userId,
      );
      if (!row) throw httpError("Qurilma topilmadi.", 404);
      row.revokedAt = new Date().toISOString();
    });
    res.json({ ok: true, current: req.params.id === req.session!.sid });
  }),
);
app.post(
  "/api/auth/devices/revoke-others",
  asyncRoute(async (req, res) => {
    const count = await updateDb((db) => {
      let n = 0;
      for (const row of db.panelSessions)
        if (
          row.userId === req.session!.userId &&
          row.id !== req.session!.sid &&
          !row.revokedAt
        ) {
          row.revokedAt = new Date().toISOString();
          n += 1;
        }
      return n;
    });
    res.json({ ok: true, count });
  }),
);

/* ---- ekran qulfi ---- */
app.post(
  "/api/auth/lock",
  asyncRoute(async (req, res) => {
    const locked = await updateDb((db) => {
      const user = db.users.find((u) => u.id === req.session!.userId);
      const device = db.panelSessions.find((s) => s.id === req.session!.sid);
      if (!user?.screenLock?.enabled || !user.screenLock.passwordHash || !device) return false;
      device.lockedAt = new Date().toISOString();
      return true;
    });
    res.json({ locked });
  }),
);
app.post(
  "/api/auth/unlock",
  rateLimit({
    windowMs: 60_000,
    limit: 8,
    message: { message: "Juda ko‘p urinish. Bir daqiqa kuting." },
  }),
  asyncRoute(async (req, res) => {
    const { password } = z.object({ password: z.string().min(1, "Parolni kiriting.") }).parse(req.body);
    const db = await readDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    const hash = user?.screenLock?.passwordHash;
    if (!user || !hash || !(await bcrypt.compare(password, hash)))
      throw httpError("Parol noto‘g‘ri.", 400);
    await updateDb((next) => {
      const device = next.panelSessions.find((s) => s.id === req.session!.sid);
      if (device) device.lockedAt = undefined;
    });
    res.json({ locked: false });
  }),
);
app.put(
  "/api/auth/screen-lock",
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        enabled: z.boolean(),
        minutes: z.coerce.number().int().min(1, "Kamida 1 daqiqa.").max(240),
        lockPassword: z.string().min(4, "Qulf paroli kamida 4 belgi.").max(64).optional(),
        accountPassword: z.string().min(1, "Hisob parolingizni kiriting."),
      })
      .parse(req.body);
    const db = await readDb();
    const current = db.users.find((u) => u.id === req.session!.userId);
    if (!current || !(await bcrypt.compare(input.accountPassword, current.passwordHash)))
      throw httpError("Hisob paroli noto‘g‘ri.", 400);
    if (input.enabled && !input.lockPassword && !current.screenLock?.passwordHash)
      throw httpError("Qulf uchun parol o‘rnating.", 400);
    const hash = input.lockPassword ? await bcrypt.hash(input.lockPassword, 10) : undefined;
    const lock = await updateDb((next) => {
      const user = next.users.find((u) => u.id === current.id)!;
      user.screenLock = {
        enabled: input.enabled,
        minutes: input.minutes,
        passwordHash: hash || user.screenLock?.passwordHash,
      };
      if (user.companyId)
        next.auditLogs.unshift(
          audit(user.companyId, user.name, input.enabled ? "Ekran qulfi yoqildi" : "Ekran qulfi o‘chirildi", "user", user.id),
        );
      return user.screenLock;
    });
    res.json({ enabled: lock.enabled, minutes: lock.minutes, hasPassword: Boolean(lock.passwordHash) });
  }),
);

/* ---- Telegram ulash va 2 bosqichli kirish ---- */
app.get(
  "/api/auth/security",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    res.json({
      telegramLinked: Boolean(user?.telegramId),
      telegramUsername: user?.telegramUsername,
      twoFactorEnabled: Boolean(user?.twoFactorEnabled && user.telegramId),
      botUsername: telegramBotUsername(),
    });
  }),
);
app.post(
  "/api/auth/telegram-link",
  asyncRoute(async (req, res) => {
    const username = telegramBotUsername();
    if (!username) throw httpError("Telegram bot sozlanmagan.", 503);
    const code = createPanelLinkCode(req.session!.userId);
    res.json({
      code,
      link: `https://t.me/${username}?start=adm_${code}`,
      expiresInMinutes: 10,
    });
  }),
);
app.delete(
  "/api/auth/telegram-link",
  asyncRoute(async (req, res) => {
    await updateDb((db) => {
      const user = db.users.find((u) => u.id === req.session!.userId);
      if (!user) throw httpError("Foydalanuvchi topilmadi.", 404);
      user.telegramId = undefined;
      user.telegramUsername = undefined;
      user.twoFactorEnabled = false;
    });
    res.json({ ok: true });
  }),
);
app.put(
  "/api/auth/two-factor",
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        enabled: z.boolean(),
        password: z.string().min(1, "Parolni kiriting."),
      })
      .parse(req.body);
    const db = await readDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    if (!user || !(await bcrypt.compare(input.password, user.passwordHash)))
      throw httpError("Parol noto‘g‘ri.", 400);
    if (input.enabled && !user.telegramId)
      throw httpError("Avval Telegram hisobingizni ulang.", 409);
    await updateDb((next) => {
      const row = next.users.find((u) => u.id === user.id);
      if (row) row.twoFactorEnabled = input.enabled;
      if (row?.companyId)
        next.auditLogs.unshift(
          audit(
            row.companyId,
            row.name,
            input.enabled ? "2 bosqichli kirish yoqildi" : "2 bosqichli kirish o‘chirildi",
            "user",
            row.id,
          ),
        );
    });
    if (input.enabled && user.telegramId)
      void sendTelegramMessage(
        user.telegramId,
        "✅ Staffora: 2 bosqichli kirish yoqildi. Endi har safar panelga kirganda shu yerga kod keladi.",
      ).catch(() => undefined);
    res.json({ ok: true, enabled: input.enabled });
  }),
);

// ----------------------------------------------------------- directory ---
app.get(
  "/api/meta",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const tenant = companyId(req);
    const active = db.employees.filter(
      (e) => e.companyId === tenant && e.status === "ACTIVE",
    );
    const scope = branchScope(req, db);
    res.json({
      branches: db.branches.filter((x) => x.companyId === tenant && inScope(scope, x.id)),
      departments: db.departments
        .filter((x) => x.companyId === tenant)
        .map((x) => ({
          ...x,
          employees: active.filter((e) => e.departmentId === x.id).length,
        })),
      positions: db.positions
        .filter((x) => x.companyId === tenant)
        .map((x) => ({
          ...x,
          employees: active.filter((e) => e.positionId === x.id).length,
        })),
      schedules: db.schedules.filter((x) => x.companyId === tenant),
    });
  }),
);
app.get(
  "/api/company",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const company = db.companies.find((c) => c.id === companyId(req));
    if (!company) throw httpError("Kompaniya topilmadi.", 404);
    // Maxfiy qismlar (bot tokeni) qaytmaydi.
    res.json({ ...company, bot: undefined, limits: limitInfo(db, company) });
  }),
);
app.put(
  "/api/company",
  requirePermission("settings.manage"),
  asyncRoute(async (req, res) => {
    const input = z
        .object({
          name: z.string().trim().min(2),
          timezone: z.string().min(2),
        })
        .parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const company = db.companies.find((c) => c.id === tenant);
      if (!company) throw httpError("Kompaniya topilmadi.", 404);
      const before = { ...company };
      Object.assign(company, input);
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Kompaniya sozlamalari yangilandi",
          "company",
          tenant,
          before,
          company,
        ),
      );
      return company;
    });
    res.json(row);
  }),
);

const departmentSchema = z.object({
  name: z.string().trim().min(2),
  manager: z.string().trim().optional(),
});
app.post(
  "/api/departments",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = departmentSchema.parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      if (
        db.departments.some(
          (d) =>
            d.companyId === tenant &&
            d.name.toLowerCase() === input.name.toLowerCase(),
        )
      )
        throw httpError("Bu nomdagi bo‘lim mavjud.", 409);
      const value = { id: id(), companyId: tenant, ...input };
      db.departments.push(value);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Bo‘lim yaratildi", "department", value.id),
      );
      return value;
    });
    res.status(201).json(row);
  }),
);
app.put(
  "/api/departments/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = departmentSchema.partial().parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const value = db.departments.find(
        (d) => d.id === req.params.id && d.companyId === tenant,
      );
      if (!value) throw httpError("Bo‘lim topilmadi.", 404);
      Object.assign(value, input);
      return value;
    });
    res.json(row);
  }),
);
app.delete(
  "/api/departments/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const value = db.departments.find(
        (d) => d.id === req.params.id && d.companyId === tenant,
      );
      if (!value) throw httpError("Bo‘lim topilmadi.", 404);
      if (
        db.employees.some(
          (e) => e.departmentId === value.id && occupiesSlot(e),
        ) ||
        db.positions.some((p) => p.departmentId === value.id)
      )
        throw httpError(
          "Bo‘limda xodim yoki lavozim bor. Avval ularni boshqa bo‘limga o‘tkazing.",
          409,
        );
      db.departments = db.departments.filter((d) => d.id !== value.id);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Bo‘lim o‘chirildi", "department", value.id),
      );
    });
    res.json({ ok: true });
  }),
);

const positionSchema = z.object({
  name: z.string().trim().min(2),
  departmentId: z.string().min(1),
  /** Istalgan (yoki tanlangan) filialda keldi-ketdi qilish. */
  anyBranch: z.boolean().optional(),
  branchIds: z.array(z.string()).max(200).optional(),
  /** Shu lavozimdagilarga panel huquqi ("" — yo‘q). */
  panelRole: z.union([z.enum(STAFF_ROLES), z.literal("")]).optional(),
});
/** Lavozimdagi filiallar faqat shu kompaniyaniki bo‘lsin. */
const cleanBranchIds = (db: Database, tenant: string, ids?: string[]) =>
  ids ? [...new Set(ids)].filter((bid) => db.branches.some((b) => b.id === bid && b.companyId === tenant)) : undefined;
app.post(
  "/api/positions",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = positionSchema.parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      if (
        !db.departments.some(
          (d) => d.id === input.departmentId && d.companyId === tenant,
        )
      )
        throw httpError("Bo‘lim topilmadi.", 404);
      const value = { id: id(), companyId: tenant, ...input, branchIds: cleanBranchIds(db, tenant, input.branchIds), panelRole: input.panelRole || undefined };
      db.positions.push(value);
      syncStaffRoles(db, tenant);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Lavozim yaratildi", "position", value.id),
      );
      return value;
    });
    res.status(201).json(row);
  }),
);
app.put(
  "/api/positions/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = positionSchema.partial().parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const value = db.positions.find(
        (p) => p.id === req.params.id && p.companyId === tenant,
      );
      if (!value) throw httpError("Lavozim topilmadi.", 404);
      if (
        input.departmentId &&
        !db.departments.some(
          (d) => d.id === input.departmentId && d.companyId === tenant,
        )
      )
        throw httpError("Bo‘lim topilmadi.", 404);
      const changedAccess = (input.anyBranch !== undefined && input.anyBranch !== Boolean(value.anyBranch)) || input.branchIds !== undefined;
      const roleBefore = value.panelRole;
      Object.assign(value, input, input.branchIds !== undefined ? { branchIds: cleanBranchIds(db, tenant, input.branchIds) } : {});
      if (input.panelRole !== undefined) value.panelRole = input.panelRole || undefined;
      if (value.panelRole !== roleBefore)
        db.auditLogs.unshift(audit(tenant, req.session!.name, `Lavozim «${value.name}»: panel huquqi — ${value.panelRole || "yo‘q"}`, "position", value.id));
      syncStaffRoles(db, tenant);
      if (changedAccess)
        db.auditLogs.unshift(
          audit(tenant, req.session!.name, value.anyBranch ? `Lavozim «${value.name}»: istalgan filialdan keldi-ketdi yoqildi` : `Lavozim «${value.name}»: faqat o‘z filiali`, "position", value.id),
        );
      // Lavozim boshqa bo‘limga o‘tsa — shu lavozimdagi xodimlar ham o‘sha bo‘limga.
      for (const employee of db.employees)
        if (employee.companyId === tenant && employee.positionId === value.id) alignDepartment(db, employee);
      return value;
    });
    res.json(row);
  }),
);
app.delete(
  "/api/positions/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const value = db.positions.find(
        (p) => p.id === req.params.id && p.companyId === tenant,
      );
      if (!value) throw httpError("Lavozim topilmadi.", 404);
      if (
        db.employees.some(
          (e) => e.positionId === value.id && occupiesSlot(e),
        )
      )
        throw httpError("Bu lavozimda xodimlar bor.", 409);
      db.positions = db.positions.filter((p) => p.id !== value.id);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Lavozim o‘chirildi", "position", value.id),
      );
    });
    res.json({ ok: true });
  }),
);

// -------------------------------------------------------------- roster ---
type RosterState =
  | "PRACTICE"
  | "IN"
  | "LEFT"
  | "ABSENT"
  | "ON_LEAVE"
  | "DAY_OFF"
  | "NOT_YET"
  | "UPCOMING";

/** Ro‘yxat uchun xodimning faqat kerakli (va maxfiy bo‘lmagan) maydonlari. */
function rosterEmployee(employee: Employee) {
  return {
    id: employee.id,
    companyId: employee.companyId,
    employeeNo: employee.employeeNo,
    firstName: employee.firstName,
    lastName: employee.lastName,
    phone: employee.phone,
    branchId: employee.branchId,
    departmentId: employee.departmentId,
    positionId: employee.positionId,
    scheduleId: employee.scheduleId,
    status: employee.status,
    startDate: employee.startDate,
    photoDataUrl: employee.photoDataUrl,
    telegramConnected: employee.telegramConnected,
    faceEnrolledAt: employee.faceEnrolledAt,
  } as Employee;
}

// Bir xil (kompaniya, sana, ma’lumot versiyasi, daqiqa) uchun natija qayta hisoblanmaydi.
const rosterCache = new Map<string, ReturnType<typeof computeDayRoster>>();
function dayRoster(db: Database, tenant: string, date: string) {
  const key = `${tenant}|${date}|${dataVersion()}|${tashkentClock()}`;
  const cached = rosterCache.get(key);
  if (cached) return cached;
  const value = computeDayRoster(db, tenant, date);
  if (rosterCache.size > 300) rosterCache.clear();
  rosterCache.set(key, value);
  return value;
}

function computeDayRoster(db: Database, tenant: string, date: string) {
  const today = tashkentIsoDate();
  const nowClock = tashkentClock();
  const weekday = dateParts(date).weekday;
  // O‘qish indekslari: xodim+sana bo‘yicha davomat O(1) — katta bazada ham tez.
  const index = dataIndexes(db);
  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((row) => [row.id, row]));
  const schedules = byId(db.schedules.filter((s) => s.companyId === tenant));
  const branches = byId(db.branches.filter((b) => b.companyId === tenant));
  const departments = byId(db.departments.filter((d) => d.companyId === tenant));
  const positions = byId(db.positions.filter((p) => p.companyId === tenant));
  const company = db.companies.find((c) => c.id === tenant);
  return db.employees
    .filter(
      (employee) =>
        employee.companyId === tenant &&
        (employee.status === "ACTIVE" ||
          index.attendanceByKey.has(`${employee.id}|${date}`)) &&
        employee.startDate <= date,
    )
    .map((employee) => {
      const record = index.attendanceByKey.get(`${employee.id}|${date}`);
      const schedule = schedules.get(employee.scheduleId);
      void weekday;
      // Grafik o‘zgarishi (smena almashish) hisobga olinadi.
      const day = dayPlan(db, employee, date);
      const leave = index.approvedLeaveByEmployee
        .get(employee.id)
        ?.find((l) => l.startDate <= date && l.endDate >= date);
      const practice = isPracticeDay(date, company, employee);
      let state: RosterState;
      if (record?.checkIn) state = record.checkOut ? "LEFT" : "IN";
      else if (leave) state = "ON_LEAVE";
      else if (!day?.enabled) state = "DAY_OFF";
      else if (date > today) state = "UPCOMING";
      // Kechki smena (14:00 → 00:00) bugun tugamaydi — boshlanish+imtiyozgacha «hali kelmagan».
      else if (date === today && (isOvernight(day.start, day.end) || nowClock < day.end)) {
        const [h, m] = day.start.split(":").map(Number);
        const deadline = h * 60 + m + (schedule?.graceMinutes || 0);
        const [nh, nm] = nowClock.split(":").map(Number);
        state = nh * 60 + nm <= deadline ? "NOT_YET" : "ABSENT";
      } else state = "ABSENT";
      // Mashq davrida kelmaslik "Kelmadi" deb sanalmaydi, kechikish ham hisoblanmaydi.
      if (practice && state === "ABSENT") state = "PRACTICE";
      // Istalgan filialdan keldi-ketdi: keldi qilgan filialda ko‘rinadi; asosiy filiali alohida yoziladi.
      const branchId = dayBranchId(employee, record);
      const home = branches.get(employee.branchId);
      return {
        employee: rosterEmployee(employee),
        record: record || null,
        state,
        practice,
        late: !practice && (record?.lateMinutes || 0) > 0,
        leaveType: leave?.type,
        scheduledStart: record?.scheduledStart || (day?.enabled ? day.start : undefined),
        scheduledEnd: record?.scheduledEnd || (day?.enabled ? day.end : undefined),
        branchId,
        branch: branches.get(branchId)?.name || home?.name,
        /** Boshqa filialda keldi qilgan bo‘lsa — xodimning asosiy filiali. */
        homeBranch: branchId !== employee.branchId ? home?.name : undefined,
        department: departments.get(employee.departmentId)?.name,
        position: positions.get(employee.positionId)?.name,
        schedule: schedule?.name,
      };
    });
}

function rosterStats(rows: ReturnType<typeof dayRoster>) {
  const count = (state: RosterState) =>
    rows.filter((row) => row.state === state).length;
  return {
    total: rows.filter((row) => row.employee.status === "ACTIVE").length,
    present: count("IN") + count("LEFT"),
    inNow: count("IN"),
    left: count("LEFT"),
    late: rows.filter((row) => row.late).length,
    absent: count("ABSENT"),
    leave: count("ON_LEAVE"),
    dayOff: count("DAY_OFF"),
    notYet: count("NOT_YET"),
  };
}

app.get(
  "/api/dashboard",
  requirePermission("dashboard.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const now = tashkentIsoDate();
    // Bosh sahifadagi sana tanlagich: bugun yoki o‘tgan kun (bir yil ichida); kelajak — bugun.
    const asked = typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : "";
    const today = asked && asked <= now && asked >= addDays(now, -366) ? asked : now;
    const scope = branchScope(req, db);
    const roster = scopeRoster(scope, dayRoster(db, tenant, today));
    const days = [7, 14, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    const weekly = Array.from({ length: days }, (_, index) => {
      const date = addDays(today, index - (days - 1));
      const stats = rosterStats(scopeRoster(scope, dayRoster(db, tenant, date)));
      const expected = stats.present + stats.absent;
      return {
        date,
        present: stats.present - stats.late,
        late: stats.late,
        absent: stats.absent,
        rate: expected ? Math.round((stats.present / expected) * 100) : null,
      };
    });
    const employees = db.employees.filter(
      (e) => e.companyId === tenant && e.status === "ACTIVE" && inScope(scope, e.branchId),
    );
    res.json({
      date: today,
      stats: rosterStats(roster),
      roster: roster
        .filter((row) => row.employee.status === "ACTIVE")
        .sort((a, b) =>
          (b.record?.updatedAt || "").localeCompare(a.record?.updatedAt || ""),
        ),
      weekly,
      setup: {
        branches: db.branches.filter((x) => x.companyId === tenant).length,
        departments: db.departments.filter((x) => x.companyId === tenant)
          .length,
        positions: db.positions.filter((x) => x.companyId === tenant).length,
        schedules: db.schedules.filter((x) => x.companyId === tenant).length,
        employees: employees.length,
        telegramLinked: employees.filter((e) => e.telegramConnected).length,
        faceEnrolled: employees.filter((e) => e.faceEnrolledAt).length,
        salaries: employees.filter((e) => e.baseSalary > 0).length,
        payrollConfigured: Boolean(db.companies.find((c) => c.id === tenant)?.payroll),
        companyBot: Boolean(db.companies.find((c) => c.id === tenant)?.bot?.tokenEnc),
        panelUsers: db.users.filter((u) => u.companyId === tenant).length,
      },
      // Yaqin 14 kundagi tug‘ilgan kun va ish yubileylari.
      celebrations: upcomingCelebrations(db, tenant, 14).filter((c) => {
        const e = db.employees.find((x) => x.id === c.employeeId);
        return e ? inScope(scope, e.branchId) : false;
      }).slice(0, 8),
      bot: {
        state: getTelegramBotState().state,
        username: telegramBotUsername(),
      },
      notifications: db.notifications
        .filter((n) => n.companyId === tenant && !n.employeeId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 6),
      leave: db.leaveRequests.filter(
        (l) => l.companyId === tenant && l.status === "PENDING",
      ).length,
    });
  }),
);

// ----------------------------------------------------------- employees ---
const photoSchema = z
  .union([
    z
      .string()
      .max(700_000)
      .regex(/^data:image\/(jpeg|jpg|png|webp);base64,/),
    z.literal(""),
    // Forma javobdagi rasm URL’ini qaytarib yuborsa — "o‘zgarmagan" deb hisoblanadi.
    z.string().startsWith("/api/media/").transform(() => undefined),
  ])
  .optional();
const employeeSchema = z.object({
  firstName: z.string().trim().min(2, "Ism kamida 2 harf."),
  lastName: z.string().trim().min(2, "Familiya kamida 2 harf."),
  middleName: z.string().trim().optional(),
  gender: z.union([z.enum(["MALE", "FEMALE"]), z.literal("")]).optional().transform((v) => v || undefined),
  birthDate: z.union([dateSchema, z.literal("")]).optional().transform((v) => v || undefined),
  pinfl: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, ""))
    .refine((v) => v === "" || /^\d{14}$/.test(v), "JShShIR 14 ta raqamdan iborat bo‘lishi kerak.")
    .optional()
    .transform((v) => v || undefined),
  phone: z
    .string()
    .trim()
    .refine((v) => v.replace(/\D/g, "").length >= 9, "Telefon raqami to‘liq emas."),
  email: z.union([z.string().trim().email(), z.literal("")]).default(""),
  employeeNo: z.string().trim().optional(),
  departmentId: z.string().min(1, "Bo‘limni tanlang."),
  positionId: z.string().min(1, "Lavozimni tanlang."),
  branchId: z.string().min(1, "Filialni tanlang."),
  scheduleId: z.string().min(1, "Ish grafigini tanlang."),
  // Shaxsiy dam olish kunlari (0 — yakshanba … 6 — shanba); grafik har kuni ishlasa ham.
  restDays: z.array(z.number().int().min(0).max(6)).max(6).optional().transform((v) => (v ? [...new Set(v)].sort() : v)),
  startDate: dateSchema,
  employmentType: z.enum(["FULL_TIME", "PART_TIME", "CONTRACT"]),
  baseSalary: z.coerce.number().min(0),
  currency: z.string().default("UZS"),
  address: z.string().trim().optional(),
  manager: z.string().trim().optional(),
  telegramUsername: z
    .string()
    .trim()
    .transform((v) => v.replace(/^@/, ""))
    .optional(),
  photoDataUrl: photoSchema,
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
});

function assertEmployeeRefs(
  db: Database,
  tenant: string,
  input: Partial<z.infer<typeof employeeSchema>>,
) {
  const check = (
    rows: { id: string; companyId: string }[],
    value: string | undefined,
    label: string,
  ) => {
    if (value !== undefined && !rows.some((r) => r.id === value && r.companyId === tenant))
      throw httpError(`${label} topilmadi. Avval uni yarating.`, 422);
  };
  check(db.branches, input.branchId, "Filial");
  check(db.departments, input.departmentId, "Bo‘lim");
  check(db.positions, input.positionId, "Lavozim");
  check(db.schedules, input.scheduleId, "Ish grafigi");
}

/** Faol (ishdan bo‘shatilmagan) xodim — bo‘lim, lavozim, filial va grafikni band qiladi. */
const occupiesSlot = (employee: Employee) =>
  employee.status !== "ARCHIVED" && employee.status !== "DISMISSED";

function nextEmployeeNo(db: Database, tenant: string) {
  const numbers = db.employees
    .filter((e) => e.companyId === tenant)
    .map((e) => Number(e.employeeNo.replace(/\D/g, "")) || 0);
  return `EMP-${String(Math.max(0, ...numbers) + 1).padStart(4, "0")}`;
}

// Excel’dan import (shablon va yuklash) — "/api/employees/:id" yo‘llaridan oldin.
registerEmployeeImport(app, {
  requirePermission: requirePermission as unknown as (permission: string) => express.RequestHandler,
  companyId: companyId as (req: Request) => string,
});
app.get(
  "/api/employees",
  requirePermission("employees.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const scope = branchScope(req, db);
    let rows = db.employees.filter((e) => e.companyId === tenant && inScope(scope, e.branchId));
    const q = String(req.query.q || "").toLowerCase().trim();
    if (q)
      rows = rows.filter((e) =>
        `${e.firstName} ${e.lastName} ${e.employeeNo} ${e.phone} ${e.email} ${e.telegramUsername || ""}`
          .toLowerCase()
          .includes(q),
      );
    if (req.query.branch)
      rows = rows.filter((e) => e.branchId === req.query.branch);
    if (req.query.department)
      rows = rows.filter((e) => e.departmentId === req.query.department);
    if (req.query.position)
      rows = rows.filter((e) => e.positionId === req.query.position);
    if (req.query.schedule)
      rows = rows.filter((e) => e.scheduleId === req.query.schedule);
    if (req.query.status === "DISMISSED")
      rows = rows.filter((e) => e.status === "DISMISSED" || e.status === "ARCHIVED");
    else if (req.query.status)
      rows = rows.filter((e) => e.status === req.query.status);
    else rows = rows.filter((e) => e.status !== "ARCHIVED" && e.status !== "DISMISSED");
    const page = Math.max(1, Number(req.query.page || 1)),
      limit = Math.min(200, Math.max(1, Number(req.query.limit || 12))),
      total = rows.length;
    // Saralash: ?sort=name|no|position|department|branch|start|salary|status &dir=asc|desc
    const nameOfRef = (list: { id: string; name: string }[], refId: string) => list.find((x) => x.id === refId)?.name || "";
    const sortKeys: Record<string, (e: Employee) => string | number> = {
      name: (e) => `${e.firstName} ${e.lastName}`,
      no: (e) => Number(e.employeeNo.replace(/\D/g, "")) || 0,
      position: (e) => nameOfRef(db.positions, e.positionId),
      department: (e) => nameOfRef(db.departments, e.departmentId),
      branch: (e) => nameOfRef(db.branches, e.branchId),
      start: (e) => e.startDate || "",
      salary: (e) => e.baseSalary || 0,
      status: (e) => e.status,
    };
    const sortKey = sortKeys[String(req.query.sort || "name")] || sortKeys.name;
    const direction = req.query.dir === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      const x = sortKey(a);
      const y = sortKey(b);
      const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "uz");
      return (order || `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)) * direction;
    });
    const today = tashkentIsoDate();
    const index = dataIndexes(db);
    const items = rows
      .slice((page - 1) * limit, page * limit)
      .map((employee) => ({
        ...employee,
        todayAttendance: index.attendanceByKey.get(`${employee.id}|${today}`),
      }));
    res.json({ items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  }),
);
app.post(
  "/api/employees",
  requirePermission("employees.create"),
  asyncRoute(async (req, res) => {
    const input = employeeSchema.parse(req.body),
      tenant = companyId(req);
    // Saytda yuklangan rasm — Face ID namunasi (yuz topilmasa xodim saqlanmaydi).
    const reference = input.photoDataUrl ? await referenceFromPhoto(input.photoDataUrl) : undefined;
    const created = await updateDb((db) => {
      assertEmployeeRefs(db, tenant, input);
      if ((input.status || "ACTIVE") === "ACTIVE") assertEmployeeCapacity(db, tenant);
      const employeeNo = input.employeeNo || nextEmployeeNo(db, tenant);
      if (
        db.employees.some(
          (e) => e.companyId === tenant && e.employeeNo === employeeNo,
        )
      )
        throw httpError("Bu xodim ID allaqachon mavjud.", 409);
      const now = new Date().toISOString();
      const row: Employee = {
        id: id(),
        companyId: tenant,
        ...input,
        employeeNo,
        email: input.email || "",
        photoDataUrl: input.photoDataUrl || undefined,
        telegramConnected: false,
        deviceStatus: "PENDING",
        status: "ACTIVE",
        createdAt: now,
        updatedAt: now,
      };
      alignDepartment(db, row);
      // Rahbari ko‘rsatilmagan bo‘lsa — filial rahbari(lari).
      if (!row.manager) row.manager = branchManagerNames(db, row.branchId) || undefined;
      db.employees.push(row);
      syncStaffRoles(db, tenant);
      if (reference && input.photoDataUrl) applyPanelReference(db, row, input.photoDataUrl, reference, req.session!.name);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, reference ? "Xodim yaratildi (rasm — Face ID namunasi)" : "Xodim yaratildi", "employee", row.id),
      );
      return row;
    });
    emitWebhook(tenant, "employee.created", { id: created.id, employeeNo: created.employeeNo, firstName: created.firstName, lastName: created.lastName, branchId: created.branchId, status: created.status });
    res.status(201).json(created);
  }),
);
app.get(
  "/api/employees/:id",
  requirePermission("employees.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req),
      employee = db.employees.find(
        (e) => e.id === req.params.id && e.companyId === tenant,
      );
    if (!employee || !inScope(branchScope(req, db), employee.branchId))
      return res.status(404).json({ message: "Xodim topilmadi." });
    res.json({
      employee,
      attendance: db.attendance
        .filter((a) => a.companyId === tenant && a.employeeId === employee.id)
        .sort((a, b) => b.date.localeCompare(a.date)),
      leave: db.leaveRequests
        .filter((l) => l.companyId === tenant && l.employeeId === employee.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      activity: (await queryAuditLogs(tenant, { entityId: employee.id, limit: 50 })).map(
        ({ before: _b, after: _a, ...rest }) => rest,
      ),
      faceSamples:
        db.faceProfiles.find((f) => f.employeeId === employee.id)?.samples
          ?.length || 0,
    });
  }),
);
// Bir nechta xodim maoshini birdan kiritish (masalan, integratsiyadan keyin 0 bo‘lib qolganlar).
app.put(
  "/api/employees/salaries",
  asyncRoute(async (req, res) => {
    const role = req.session!.role;
    if (!can(role, "employees.edit") && !can(role, "payroll.edit"))
      return res.status(403).json({ message: "Bu amal uchun ruxsat yetarli emas." });
    const input = z
      .object({
        items: z
          .array(z.object({ id: z.string().min(1), baseSalary: z.coerce.number().min(0).max(10_000_000_000) }))
          .min(1)
          .max(5000),
      })
      .parse(req.body);
    const tenant = companyId(req);
    const updated = await updateDb((db) => {
      const byId = new Map(db.employees.filter((e) => e.companyId === tenant).map((e) => [e.id, e]));
      let count = 0;
      const now = new Date().toISOString();
      for (const item of input.items) {
        const employee = byId.get(item.id);
        if (!employee) throw httpError("Xodim topilmadi.", 404);
        const amount = Math.round(item.baseSalary);
        if (employee.baseSalary === amount) continue;
        db.auditLogs.unshift(
          audit(tenant, req.session!.name, "Oylik o‘zgartirildi", "employee", employee.id, { baseSalary: employee.baseSalary }, { baseSalary: amount }),
        );
        employee.baseSalary = amount;
        employee.updatedAt = now;
        count += 1;
      }
      return count;
    });
    res.json({ updated });
  }),
);
// Ommaviy amallar: bir nechta xodimga grafik / filial / bo‘lim / lavozim / holat yoki xabar.
app.post(
  "/api/employees/bulk",
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        ids: z.array(z.string().min(1)).min(1, "Xodimlarni tanlang.").max(1000),
        action: z.enum(["schedule", "branch", "department", "position", "status", "message"]),
        value: z.string().trim().optional(),
        message: z.string().trim().max(2000).optional(),
      })
      .parse(req.body);
    const role = req.session!.role;
    const needed = input.action === "message" ? "announcements.create" : "employees.edit";
    if (!can(role, needed)) return res.status(403).json({ message: "Bu amal uchun ruxsat yetarli emas." });
    const tenant = companyId(req);
    const actor = req.session!.name;
    if (input.action === "message") {
      const text = input.message || "";
      if (text.length < 2) throw httpError("Xabar matnini yozing.", 422);
      const db = await readDb();
      const scope = branchScope(req, db);
      const targets = db.employees.filter((e) => e.companyId === tenant && input.ids.includes(e.id) && e.status === "ACTIVE" && inScope(scope, e.branchId));
      if (!targets.length) throw httpError("Tanlangan faol xodim yo‘q.", 422);
      const now = new Date().toISOString();
      await updateDb((next) => {
        for (const e of targets)
          next.notifications.unshift({ id: id(), companyId: tenant, employeeId: e.id, title: "Rahbariyatdan xabar", body: text, type: "INFO", read: false, createdAt: now });
        next.auditLogs.unshift(audit(tenant, actor, `${targets.length} ta xodimga xabar yuborildi`, "company", tenant, undefined, { text }));
      });
      let telegram = 0;
      for (const e of targets) {
        const used = await notifyEmployee(db, e, "announcements", `📩 <b>Rahbariyatdan xabar</b>\n\n${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`, { title: "Rahbariyatdan xabar" }).catch(() => [] as string[]);
        if (used.length) telegram += 1;
      }
      return res.json({ updated: targets.length, delivered: telegram });
    }
    const updated = await updateDb((db) => {
      const scope = branchScope(req, db);
      const targets = db.employees.filter((e) => e.companyId === tenant && input.ids.includes(e.id) && occupiesSlot(e) && inScope(scope, e.branchId));
      if (!targets.length) throw httpError("Tanlangan xodim topilmadi.", 404);
      const value = input.value || "";
      const field = { schedule: "scheduleId", branch: "branchId", department: "departmentId", position: "positionId", status: "status" } as const;
      const key = field[input.action as keyof typeof field];
      if (input.action === "status") {
        if (value !== "ACTIVE" && value !== "INACTIVE") throw httpError("Holat noto‘g‘ri.", 422);
      } else assertEmployeeRefs(db, tenant, { [key]: value } as Partial<z.infer<typeof employeeSchema>>);
      if (!value) throw httpError("Qiymatni tanlang.", 422);
      if (input.action === "status" && value === "ACTIVE") {
        const activating = targets.filter((e) => e.status !== "ACTIVE").length;
        if (activating) assertEmployeeCapacity(db, tenant, activating);
      }
      const now = new Date().toISOString();
      let count = 0;
      for (const e of targets) {
        const before = e[key];
        if (before === value) continue;
        const oldBranch = e.branchId;
        (e as unknown as Record<string, string>)[key] = value;
        e.updatedAt = now;
        if (input.action === "position") alignDepartment(db, e);
        if (input.action === "branch" && (!e.manager || e.manager === branchManagerNames(db, oldBranch, e.id)))
          e.manager = branchManagerNames(db, e.branchId, e.id) || undefined;
        db.auditLogs.unshift(audit(tenant, actor, `Ommaviy o‘zgartirish: ${key}`, "employee", e.id, { [key]: before }, { [key]: value }));
        count += 1;
      }
      syncStaffRoles(db, tenant);
      return count;
    });
    res.json({ updated });
  }),
);
app.put(
  "/api/employees/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = employeeSchema.partial().parse(req.body),
      tenant = companyId(req),
      employeeId = String(req.params.id);
    // Yangi rasm yuklangan bo‘lsa — Face ID namunasi shu rasmdan (bir xil rasm qayta kelsa — hisoblanmaydi).
    const current = (await readDb()).employees.find((e) => e.id === employeeId && e.companyId === tenant);
    const newPhoto = input.photoDataUrl && input.photoDataUrl !== current?.photoDataUrl && !input.photoDataUrl.startsWith("/api/") ? input.photoDataUrl : undefined;
    const reference = newPhoto ? await referenceFromPhoto(newPhoto) : undefined;
    const row = await updateDb((db) => {
      const index = db.employees.findIndex(
        (e) => e.id === employeeId && e.companyId === tenant,
      );
      if (index < 0) throw httpError("Xodim topilmadi.", 404);
      assertEmployeeRefs(db, tenant, input);
      if (
        input.employeeNo &&
        db.employees.some(
          (e) =>
            e.companyId === tenant &&
            e.id !== employeeId &&
            e.employeeNo === input.employeeNo,
        )
      )
        throw httpError("Bu xodim ID boshqa xodimda bor.", 409);
      const before = { ...db.employees[index] };
      const next = {
        ...db.employees[index],
        ...Object.fromEntries(
          Object.entries(input).filter(([, value]) => value !== undefined),
        ),
        updatedAt: new Date().toISOString(),
      } as Employee;
      if (input.photoDataUrl === "") {
        next.photoDataUrl = undefined;
        next.photoSource = undefined;
      }
      // Rasm o‘zgarmagan bo‘lsa (panel eski rasmni qaytarib yuborgan) — avvalgisi qoladi.
      if (input.photoDataUrl && !newPhoto) next.photoDataUrl = before.photoDataUrl;
      if (!next.employeeNo) next.employeeNo = before.employeeNo;
      alignDepartment(db, next);
      // Faol bo‘lmagan xodimni qayta faollashtirish ham tarif chegarasiga kiradi.
      if (next.status === "ACTIVE" && before.status !== "ACTIVE") assertEmployeeCapacity(db, tenant);
      db.employees[index] = next;
      if (next.branchId !== before.branchId && (!next.manager || next.manager === branchManagerNames(db, before.branchId, next.id)))
        next.manager = branchManagerNames(db, next.branchId, next.id) || undefined;
      syncStaffRoles(db, tenant);
      if (reference && newPhoto) {
        applyPanelReference(db, next, newPhoto, reference, req.session!.name);
        db.auditLogs.unshift(audit(tenant, req.session!.name, "Xodim rasmi yangilandi — Face ID namunasi shu rasmdan", "employee", employeeId));
      }
      const { photoDataUrl: _p1, ...beforeLog } = before;
      const { photoDataUrl: _p2, ...afterLog } = next;
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Xodim ma’lumoti yangilandi",
          "employee",
          employeeId,
          beforeLog,
          afterLog,
        ),
      );
      return next;
    });
    emitWebhook(tenant, "employee.updated", { id: row.id, employeeNo: row.employeeNo, firstName: row.firstName, lastName: row.lastName, branchId: row.branchId, status: row.status });
    res.json(row);
  }),
);
app.delete(
  "/api/employees/:id/face-profile",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const employee = db.employees.find(
        (item) => item.id === req.params.id && item.companyId === tenant,
      );
      if (!employee) throw httpError("Xodim topilmadi.", 404);
      db.faceProfiles = db.faceProfiles.filter(
        (item) =>
          !(item.employeeId === employee.id && item.companyId === tenant),
      );
      employee.faceEnrolledAt = undefined;
      employee.updatedAt = new Date().toISOString();
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Face ID qayta ro‘yxatdan o‘tkazish uchun tozalandi",
          "employee",
          employee.id,
        ),
      );
    });
    res.json({ ok: true });
  }),
);
app.delete(
  "/api/employees/:id/telegram",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const employee = db.employees.find(
        (item) => item.id === req.params.id && item.companyId === tenant,
      );
      if (!employee) throw httpError("Xodim topilmadi.", 404);
      employee.telegramId = undefined;
      employee.telegramConnected = false;
      employee.deviceStatus = "PENDING";
      employee.updatedAt = new Date().toISOString();
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Telegram hisobi uzildi", "employee", employee.id),
      );
    });
    res.json({ ok: true });
  }),
);
app.delete(
  "/api/employees/:id",
  requirePermission("employees.delete"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    // ?permanent=1 — butunlay o‘chirish (faqat kompaniya egasi): hech qayerda qolmaydi.
    if (req.query.permanent === "1") {
      if (req.session!.role !== "COMPANY_OWNER" && req.session!.role !== "SUPER_ADMIN")
        throw httpError("Xodimni butunlay o‘chirish faqat kompaniya egasiga ruxsat etilgan.", 403);
      await updateDb((db) => {
        const row = db.employees.find((e) => e.id === req.params.id && e.companyId === tenant);
        if (!row) throw httpError("Xodim topilmadi.", 404);
        purgeEmployees(db, tenant, new Set([row.id]));
        db.auditLogs.unshift(
          audit(tenant, req.session!.name, `Xodim butunlay o‘chirildi: ${row.firstName} ${row.lastName} (${row.employeeNo})`, "employee", row.id),
        );
      });
      void scrubAuditForEntities(tenant, [String(req.params.id)]).catch(() => undefined);
      return res.json({ ok: true, deleted: 1 });
    }
    await updateDb((db) => {
      const row = db.employees.find(
        (e) => e.id === req.params.id && e.companyId === tenant,
      );
      if (!row) throw httpError("Xodim topilmadi.", 404);
      row.status = "ARCHIVED";
      row.telegramConnected = false;
      row.updatedAt = new Date().toISOString();
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Xodim arxivlandi", "employee", row.id),
      );
    });
    res.json({ ok: true });
  }),
);
// Xavfli: kompaniyadagi BARCHA xodimlarni butunlay o‘chirish (faqat egasi, tasdiq so‘zi bilan).
app.post(
  "/api/employees/delete-all",
  asyncRoute(async (req, res) => {
    if (req.session!.role !== "COMPANY_OWNER")
      return res.status(403).json({ message: "Bu amal faqat kompaniya egasiga ruxsat etilgan." });
    const { confirm } = z.object({ confirm: z.literal("O‘CHIRISH", { errorMap: () => ({ message: "Tasdiqlash so‘zi noto‘g‘ri." }) }) }).parse(req.body);
    void confirm;
    const tenant = companyId(req);
    const removedIds: string[] = [];
    const deleted = await updateDb((db) => {
      const ids = new Set(db.employees.filter((e) => e.companyId === tenant).map((e) => e.id));
      removedIds.push(...ids);
      const count = purgeEmployees(db, tenant, ids);
      db.auditLogs.unshift(audit(tenant, req.session!.name, `Barcha xodimlar butunlay o‘chirildi (${count} ta)`, "company", tenant));
      return count;
    });
    await scrubAuditForEntities(tenant, removedIds).catch(() => undefined);
    res.json({ ok: true, deleted });
  }),
);
app.post(
  "/api/employees/:id/dismiss",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        date: dateSchema,
        reason: z.string().trim().max(300).optional(),
        assets: z.array(z.object({ id: z.string().min(1), action: z.enum(["return", "lost"]) })).max(200).optional(),
        settlement: z
          .object({ mode: z.enum(["MONTH_END", "PAID_NOW"]), paid: z.coerce.number().min(0).max(10_000_000_000).optional(), note: z.string().trim().max(300).optional() })
          .optional(),
      })
      .parse(req.body);
    const tenant = companyId(req);
    if (input.settlement && !can(req.session!.role, "payroll.edit") && req.session!.role !== "COMPANY_OWNER")
      throw httpError("Yakuniy hisob-kitobni belgilash uchun ish haqi huquqi kerak.", 403);
    const row = await updateDb((db) => {
      const employee = db.employees.find(
        (e) => e.id === req.params.id && e.companyId === tenant,
      );
      if (!employee) throw httpError("Xodim topilmadi.", 404);
      if (employee.status === "DISMISSED") throw httpError("Xodim allaqachon ishdan bo‘shatilgan.", 409);
      employee.status = "DISMISSED";
      employee.dismissedAt = input.date;
      employee.dismissReason = input.reason || undefined;
      employee.updatedAt = new Date().toISOString();
      // Offboarding: telefonlar, sessiyalar, kelajak smenalari, kutilayotgan so‘rovlar, panel huquqi.
      const result = offboard(db, employee, input.date, req.session!.name, { assets: input.assets, settlement: input.settlement });
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, `Xodim ishdan bo‘shatildi (${input.date})`, "employee", employee.id, undefined, { reason: input.reason, offboarding: result.done }),
      );
      return { ...employee, offboarding: result };
    });
    res.json(row);
  }),
);
app.post(
  "/api/employees/:id/rehire",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        startDate: dateSchema.optional(),
        // Oldingi bo‘lim/lavozim o‘chirilgan bo‘lsa — yangisini tanlash mumkin.
        branchId: z.string().min(1).optional(),
        departmentId: z.string().min(1).optional(),
        positionId: z.string().min(1).optional(),
        scheduleId: z.string().min(1).optional(),
      })
      .parse(req.body);
    const tenant = companyId(req);
    const row = await updateDb((db) => {
      const employee = db.employees.find(
        (e) => e.id === req.params.id && e.companyId === tenant,
      );
      if (!employee) throw httpError("Xodim topilmadi.", 404);
      if (employee.status !== "ACTIVE") assertEmployeeCapacity(db, tenant);
      for (const key of ["branchId", "departmentId", "positionId", "scheduleId"] as const)
        if (input[key]) employee[key] = input[key]!;
      alignDepartment(db, employee);
      syncStaffRoles(db, tenant);
      assertEmployeeRefs(db, tenant, {
        branchId: employee.branchId,
        scheduleId: employee.scheduleId,
        departmentId: employee.departmentId,
        positionId: employee.positionId,
      });
      employee.status = "ACTIVE";
      employee.dismissedAt = undefined;
      employee.dismissReason = undefined;
      if (input.startDate) employee.startDate = input.startDate;
      employee.updatedAt = new Date().toISOString();
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Xodim qayta ishga olindi", "employee", employee.id),
      );
      return employee;
    });
    res.json(row);
  }),
);
app.post(
  "/api/employees/:id/telegram-invite",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    const invite = await updateDb((db) => {
      const employee = db.employees.find(
        (item) => item.id === req.params.id && item.companyId === tenant,
      );
      if (!employee) throw httpError("Xodim topilmadi.", 404);
      const value = {
        id: id(),
        companyId: tenant,
        employeeId: employee.id,
        code: crypto.randomUUID().replaceAll("-", ""),
        expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
      };
      db.telegramInvites = db.telegramInvites.filter(
        (item) =>
          (item.employeeId !== employee.id || Boolean(item.usedAt)) &&
          new Date(item.expiresAt).getTime() > Date.now() - 30 * 86_400_000,
      );
      db.telegramInvites.push(value);
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Telegram taklif havolasi yaratildi",
          "employee",
          employee.id,
        ),
      );
      return value;
    });
    const username = telegramBotUsername();
    res.status(201).json({
      ...invite,
      link: username ? `https://t.me/${username}?start=${invite.code}` : undefined,
      appLink: username
        ? `https://t.me/${username}?startapp=${invite.code}`
        : undefined,
      botUsername: username,
      startParam: invite.code,
    });
  }),
);

// ---------------------------------------------------------- attendance ---
app.get(
  "/api/attendance/day",
  requirePermission("attendance.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const date = dateSchema.parse(String(req.query.date || tashkentIsoDate()));
    const rows = scopeRoster(branchScope(req, db), dayRoster(db, tenant, date));
    res.json({ date, stats: rosterStats(rows), rows });
  }),
);
app.get(
  "/api/attendance",
  requirePermission("attendance.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const scope = branchScope(req, db);
    const scopedEmployees = scope
      ? new Set(db.employees.filter((e) => e.companyId === tenant && inScope(scope, e.branchId)).map((e) => e.id))
      : null;
    let rows = db.attendance.filter(
      (a) => a.companyId === tenant && (!scopedEmployees || scopedEmployees.has(a.employeeId) || inScope(scope, a.branchId)),
    );
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    if (req.query.date) rows = rows.filter((a) => a.date === req.query.date);
    if (from) rows = rows.filter((a) => a.date >= from);
    if (to) rows = rows.filter((a) => a.date <= to);
    if (req.query.employee)
      rows = rows.filter((a) => a.employeeId === req.query.employee);
    if (req.query.status)
      rows = rows.filter((a) => a.status === req.query.status);
    if (req.query.branch)
      rows = rows.filter((a) => a.branchId === req.query.branch);
    res.json(
      rows
        .map((a) => {
          const employee = db.employees.find((e) => e.id === a.employeeId);
          return {
            ...a,
            employee,
            branch: db.branches.find((b) => b.id === a.branchId)?.name,
            department: db.departments.find(
              (d) => d.id === employee?.departmentId,
            )?.name,
          };
        })
        .sort((a, b) => b.date.localeCompare(a.date)),
    );
  }),
);
app.post(
  "/api/attendance",
  requirePermission("attendance.edit"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        employeeId: z.string().min(1),
        date: dateSchema,
        checkIn: timeSchema,
        checkOut: z.union([timeSchema, z.literal("")]).optional(),
        note: z.string().trim().max(300).optional(),
      })
      .parse(req.body);
    const tenant = companyId(req);
    if (input.date > tashkentIsoDate())
      throw httpError("Kelajakdagi sana uchun davomat kiritib bo‘lmaydi.", 422);
    const row = await updateDb((db) => {
      const employee = db.employees.find(
        (e) => e.id === input.employeeId && e.companyId === tenant,
      );
      if (!employee || !inScope(branchScope(req, db), employee.branchId)) throw httpError("Xodim topilmadi.", 404);
      assertMonthOpen(db, tenant, input.date);
      if (
        db.attendance.some(
          (a) => a.employeeId === employee.id && a.date === input.date,
        )
      )
        throw httpError(
          "Bu kun uchun davomat qaydi mavjud. Uni tahrirlang.",
          409,
        );
      const schedule = db.schedules.find((s) => s.id === employee.scheduleId);
      const day = dayPlan(db, employee, input.date);
      const scheduledStart = day?.enabled ? day.start : input.checkIn;
      const scheduledEnd = day?.enabled
        ? day.end
        : input.checkOut || input.checkIn;
      const calculated = calculateAttendance({
        scheduledStart,
        scheduledEnd,
        checkIn: input.checkIn,
        checkOut: input.checkOut || undefined,
        graceMinutes: schedule?.graceMinutes || 0,
      });
      const record: Attendance = {
        id: id(),
        companyId: tenant,
        employeeId: employee.id,
        branchId: employee.branchId,
        date: input.date,
        scheduledStart,
        scheduledEnd,
        checkIn: input.checkIn,
        checkOut: input.checkOut || undefined,
        ...calculated,
        verification: ["MANUAL"],
        note: input.note || `Qo‘lda kiritdi: ${req.session!.name}`,
        updatedAt: new Date().toISOString(),
      };
      db.attendance.push(record);
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Davomat qo‘lda kiritildi",
          "attendance",
          record.id,
          undefined,
          record,
        ),
      );
      return record;
    });
    res.status(201).json(row);
  }),
);
app.put(
  "/api/attendance/:id",
  requirePermission("attendance.edit"),
  asyncRoute(async (req, res) => {
    const input = z
        .object({
          checkIn: timeSchema,
          checkOut: z.union([timeSchema, z.literal("")]).optional(),
          note: z.string().trim().max(300).optional(),
        })
        .parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const record = db.attendance.find(
        (a) => a.id === req.params.id && a.companyId === tenant,
      );
      const owner = record && db.employees.find((e) => e.id === record.employeeId);
      if (!record || !inScope(branchScope(req, db), owner?.branchId || record.branchId))
        throw httpError("Davomat yozuvi topilmadi.", 404);
      assertMonthOpen(db, tenant, record.date);
      const before = { ...record },
        schedule = db.schedules.find(
          (s) =>
            s.id ===
            db.employees.find((e) => e.id === record.employeeId)?.scheduleId,
        );
      const checkOut = input.checkOut || undefined;
      Object.assign(
        record,
        calculateAttendance({
          scheduledStart: record.scheduledStart,
          scheduledEnd: record.scheduledEnd,
          checkIn: input.checkIn,
          checkOut,
          graceMinutes: schedule?.graceMinutes || 0,
        }),
        {
          checkIn: input.checkIn,
          checkOut,
          note: input.note ?? record.note,
          verification: [
            ...new Set([...record.verification, "MANUAL"]),
          ] as Attendance["verification"],
          updatedAt: new Date().toISOString(),
        },
      );
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Davomat qo‘lda tahrirlandi",
          "attendance",
          record.id,
          before,
          record,
        ),
      );
      return record;
    });
    res.json(row);
  }),
);
app.delete(
  "/api/attendance/:id",
  requirePermission("attendance.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const record = db.attendance.find(
        (a) => a.id === req.params.id && a.companyId === tenant,
      );
      const owner = record && db.employees.find((e) => e.id === record.employeeId);
      if (!record || !inScope(branchScope(req, db), owner?.branchId || record.branchId))
        throw httpError("Davomat yozuvi topilmadi.", 404);
      assertMonthOpen(db, tenant, record.date);
      db.attendance = db.attendance.filter((a) => a.id !== record.id);
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Davomat qaydi o‘chirildi",
          "attendance",
          record.id,
          record,
        ),
      );
    });
    res.json({ ok: true });
  }),
);

// ------------------------------------------------------------ branches ---
const branchSchema = z.object({
  name: z.string().trim().min(2),
  address: z.string().trim().min(3),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusMeters: z.coerce.number().int("Radius butun son bo‘lsin.").min(10, "Radius kamida 10 m.").max(10_000, "Radius ko‘pi bilan 10 000 m."),
  manager: z.string().trim().default(""),
  scheduleId: z.string().default(""),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  attendanceMode: z.enum(["QR_GPS_FACE", "GPS_FACE"]).default("QR_GPS_FACE"),
  /** Filial rahbarlari (xodimlar). */
  managerEmployeeIds: z.array(z.string()).max(20).optional(),
  /** Smenaga kerakli xodimlar soni (0 — belgilanmagan). */
  requiredStaff: z.coerce.number().int().min(0).max(1000).optional(),
});
/** Filial rahbarlari faqat shu kompaniyaning faol xodimlari bo‘lsin. */
const cleanManagers = (db: Database, tenant: string, ids?: string[]) =>
  ids ? [...new Set(ids)].filter((eid) => db.employees.some((e) => e.id === eid && e.companyId === tenant && e.status === "ACTIVE")) : undefined;
app.get(
  "/api/branches",
  requireAnyPermission("org.view", "employees.view", "attendance.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const today = tashkentIsoDate();
    const scope = branchScope(req, db);
    res.json(
      db.branches
        .filter((b) => b.companyId === tenant && inScope(scope, b.id))
        .map((b) => ({
          ...b,
          employees: db.employees.filter(
            (e) => e.branchId === b.id && e.status === "ACTIVE",
          ).length,
          presentToday: db.attendance.filter(
            (a) => a.branchId === b.id && a.date === today && a.checkIn,
          ).length,
        })),
    );
  }),
);
app.post(
  "/api/branches",
  requirePermission("branches.create"),
  asyncRoute(async (req, res) => {
    const input = branchSchema.parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      assertPlanCapacity(db, tenant, "branches");
      const branch: Branch = { id: id(), companyId: tenant, ...input, managerEmployeeIds: cleanManagers(db, tenant, input.managerEmployeeIds) };
      db.branches.push(branch);
      syncStaffRoles(db, tenant);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Filial yaratildi", "branch", branch.id),
      );
      return branch;
    });
    res.status(201).json(row);
  }),
);
app.put(
  "/api/branches/:id",
  requirePermission("branches.edit"),
  asyncRoute(async (req, res) => {
    const input = branchSchema.partial().parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const branch = db.branches.find(
        (b) => b.id === req.params.id && b.companyId === tenant,
      );
      if (!branch) throw httpError("Filial topilmadi.", 404);
      const before = { ...branch };
      Object.assign(branch, input, input.managerEmployeeIds !== undefined ? { managerEmployeeIds: cleanManagers(db, tenant, input.managerEmployeeIds) } : {});
      // Rahbarlar olib tashlansa — matn ham tozalanadi.
      if (input.managerEmployeeIds !== undefined && !branch.managerEmployeeIds?.length && input.manager === undefined) branch.manager = "";
      syncStaffRoles(db, tenant);
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Filial yangilandi",
          "branch",
          branch.id,
          before,
          branch,
        ),
      );
      return branch;
    });
    res.json(row);
  }),
);
app.delete(
  "/api/branches/:id",
  requirePermission("branches.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const branch = db.branches.find(
        (b) => b.id === req.params.id && b.companyId === tenant,
      );
      if (!branch) throw httpError("Filial topilmadi.", 404);
      if (
        db.employees.some(
          (e) => e.branchId === branch.id && occupiesSlot(e),
        )
      )
        throw httpError(
          "Filialda xodimlar bor. Avval ularni boshqa filialga o‘tkazing yoki filialni nofaol qiling.",
          409,
        );
      db.branches = db.branches.filter((b) => b.id !== branch.id);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Filial o‘chirildi", "branch", branch.id),
      );
    });
    res.json({ ok: true });
  }),
);

// ----------------------------------------------------------- schedules ---
const scheduleSchema = z.object({
  name: z.string().trim().min(2),
  type: z.enum(["FIXED", "FLEXIBLE", "SHIFT"]),
  graceMinutes: z.coerce.number().min(0).max(120),
  overtimeEnabled: z.boolean(),
  days: z
    .array(
      z.object({
        day: z.number().int().min(0).max(6),
        enabled: z.boolean(),
        start: timeSchema,
        end: timeSchema,
        breakMinutes: z.coerce.number().min(0).max(480),
      }),
    )
    .length(7)
    // Tugash boshlanishdan kichik bo‘lsa — smena keyingi kunga o‘tadi (14:00 → 00:00, 22:00 → 06:00).
    .refine(
      (days) => days.every((d) => !d.enabled || d.end !== d.start),
      "Boshlanish va tugash vaqti bir xil bo‘lmasin.",
    ),
});
app.get(
  "/api/schedules",
  requireAnyPermission("org.view", "employees.view", "attendance.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    res.json(
      db.schedules
        .filter((s) => s.companyId === tenant)
        .map((s) => ({
          ...s,
          employees: db.employees.filter(
            (e) => e.scheduleId === s.id && e.status === "ACTIVE",
          ).length,
        })),
    );
  }),
);
app.post(
  "/api/schedules",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = scheduleSchema.parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const schedule: Schedule = { id: id(), companyId: tenant, ...input };
      db.schedules.push(schedule);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Ish grafigi yaratildi", "schedule", schedule.id),
      );
      return schedule;
    });
    res.status(201).json(row);
  }),
);
app.put(
  "/api/schedules/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const input = scheduleSchema.parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const schedule = db.schedules.find(
        (s) => s.id === req.params.id && s.companyId === tenant,
      );
      if (!schedule) throw httpError("Grafik topilmadi.", 404);
      const before = { ...schedule };
      Object.assign(schedule, input);
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          "Ish grafigi yangilandi",
          "schedule",
          schedule.id,
          before,
          schedule,
        ),
      );
      return schedule;
    });
    res.json(row);
  }),
);
app.delete(
  "/api/schedules/:id",
  requirePermission("employees.edit"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const schedule = db.schedules.find(
        (s) => s.id === req.params.id && s.companyId === tenant,
      );
      if (!schedule) throw httpError("Grafik topilmadi.", 404);
      if (
        db.employees.some(
          (e) => e.scheduleId === schedule.id && occupiesSlot(e),
        )
      )
        throw httpError("Bu grafikdan xodimlar foydalanmoqda.", 409);
      db.schedules = db.schedules.filter((s) => s.id !== schedule.id);
      for (const branch of db.branches)
        if (branch.scheduleId === schedule.id) branch.scheduleId = "";
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Ish grafigi o‘chirildi", "schedule", schedule.id),
      );
    });
    res.json({ ok: true });
  }),
);

// --------------------------------------------------------------- leave ---
app.get(
  "/api/leave",
  requirePermission("leave.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const scope = branchScope(req, db);
    const employeeBranch = new Map(db.employees.filter((e) => e.companyId === tenant).map((e) => [e.id, e.branchId]));
    res.json(
      db.leaveRequests
        .filter((l) => l.companyId === tenant && inScope(scope, employeeBranch.get(l.employeeId)))
        .map((l) => ({
          ...l,
          employee: db.employees.find((e) => e.id === l.employeeId),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
  }),
);
app.post(
  "/api/leave",
  requirePermission("leave.view"),
  asyncRoute(async (req, res) => {
    const input = z
        .object({
          employeeId: z.string(),
          type: z.enum(["VACATION", "SICK", "PERMISSION", "UNPAID", "OTHER"]),
          startDate: dateSchema,
          endDate: dateSchema,
          reason: z.string().trim().min(3),
          approve: z.boolean().optional(),
        })
        .refine((v) => v.endDate >= v.startDate, {
          message: "Tugash sanasi boshlanishdan oldin bo‘lishi mumkin emas.",
        })
        .parse(req.body),
      tenant = companyId(req);
    const autoApprove = input.approve && can(req.session!.role, "leave.approve");
    const row = await updateDb((db) => {
      if (
        !db.employees.some(
          (e) => e.id === input.employeeId && e.companyId === tenant,
        )
      )
        throw httpError("Xodim topilmadi.", 404);
      const { approve: _approve, ...data } = input;
      const leave: LeaveRequest = {
        id: id(),
        companyId: tenant,
        ...data,
        status: autoApprove ? "APPROVED" : "PENDING",
        decidedBy: autoApprove ? req.session!.name : undefined,
        createdAt: new Date().toISOString(),
      };
      db.leaveRequests.push(leave);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Ta’til so‘rovi yaratildi", "leave", leave.id),
      );
      return leave;
    });
    res.status(201).json(row);
  }),
);
app.patch(
  "/api/leave/:id",
  requirePermission("leave.approve"),
  asyncRoute(async (req, res) => {
    const { status } = z
        .object({ status: z.enum(["APPROVED", "REJECTED", "CANCELLED"]) })
        .parse(req.body),
      tenant = companyId(req);
    const row = await updateDb((db) => {
      const leave = db.leaveRequests.find(
        (l) => l.id === req.params.id && l.companyId === tenant,
      );
      if (!leave) throw httpError("So‘rov topilmadi.", 404);
      const before = leave.status;
      leave.status = status;
      leave.decidedBy = req.session!.name;
      db.auditLogs.unshift(
        audit(
          tenant,
          req.session!.name,
          `Ta’til so‘rovi: ${status}`,
          "leave",
          leave.id,
          { status: before },
          { status },
        ),
      );
      const employee = db.employees.find((item) => item.id === leave.employeeId);
      if (employee && status !== "CANCELLED")
        db.notifications.unshift({
          id: id(),
          companyId: tenant,
          employeeId: employee.id,
          title:
            status === "APPROVED"
              ? "Ta’til so‘rovingiz tasdiqlandi"
              : "Ta’til so‘rovingiz rad etildi",
          body: `${leave.startDate} – ${leave.endDate}`,
          type: "LEAVE",
          read: false,
          createdAt: new Date().toISOString(),
          go: `leave_${leave.id}`,
        });
      return { leave, employee };
    });
    if (row.employee && status !== "CANCELLED") {
      const label = status === "APPROVED" ? "tasdiqlandi ✅" : "rad etildi ❌";
      // Sozlamadagi yo‘nalish bo‘yicha: Staffora boti va/yoki xodimlar boti.
      void notifyEmployee(
        await readDb(),
        row.employee,
        "leave",
        `Ta’til so‘rovingiz ${label}\n📅 ${row.leave.startDate} – ${row.leave.endDate}`,
        { go: `leave_${row.leave.id}` },
      ).catch(console.error);
    }
    emitWebhook(row.leave.companyId, "leave.decided", { id: row.leave.id, employeeId: row.leave.employeeId, status, startDate: row.leave.startDate, endDate: row.leave.endDate });
    res.json(row.leave);
  }),
);

// ---------------------------------------------------- audit & messages ---
app.get(
  "/api/audit",
  requirePermission("audit.view"),
  asyncRoute(async (req, res) => {
    const rows = await queryAuditLogs(companyId(req), { limit: 300 });
    res.json(rows.map(({ before: _b, after: _a, ...rest }) => rest));
  }),
);
app.get(
  "/api/notifications",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    res.json(
      db.notifications
        .filter((n) => n.companyId === companyId(req) && !n.employeeId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 200),
    );
  }),
);
app.patch(
  "/api/notifications/read-all",
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      for (const n of db.notifications)
        if (n.companyId === tenant && !n.employeeId) n.read = true;
    });
    res.json({ ok: true });
  }),
);
app.patch(
  "/api/notifications/:id/read",
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const n = db.notifications.find(
        (x) => x.id === req.params.id && x.companyId === tenant,
      );
      if (n) n.read = true;
    });
    res.json({ ok: true });
  }),
);
app.get(
  "/api/announcements",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    res.json(
      db.announcements
        .filter((a) => a.companyId === companyId(req))
        .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt)),
    );
  }),
);
app.post(
  "/api/announcements",
  requirePermission("announcements.create"),
  asyncRoute(async (req, res) => {
    const input = z
        .object({
          title: z.string().trim().min(3).max(200),
          message: z.string().trim().min(5).max(3500),
          audience: z.string().optional(),
          branchId: z.string().optional(),
          // WEB/TELEGRAM — eski nomlar; STAFFORA = ichki bildirishnoma, BOT = xodimlar boti.
          channel: z.array(z.enum(["WEB", "TELEGRAM", "STAFFORA", "BOT"])).min(1),
          target: z
            .object({
              type: z.enum(["ALL", "BRANCHES", "DEPARTMENTS", "POSITIONS", "EMPLOYEES"]),
              ids: z.array(z.string()).max(5000).default([]),
            })
            .optional(),
          ackRequired: z.boolean().optional(),
          options: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
        })
        .parse(req.body),
      tenant = companyId(req);
    const channels = [...new Set(input.channel.map((c) => (c === "WEB" ? "STAFFORA" : c)))];
    const target: AnnouncementTarget =
      input.target || (input.branchId ? { type: "BRANCHES", ids: [input.branchId] } : { type: "ALL", ids: [] });
    if (target.type !== "ALL" && !target.ids.length)
      throw httpError("Qabul qiluvchilarni tanlang.", 400);
    const row = await updateDb((db) => {
      if (channels.includes("BOT") && !activeIntegration(db, tenant))
        throw httpError("Xodimlar boti ulanmagan — «Xodimlar boti» kanalini tanlab bo‘lmaydi.", 400);
      const now = new Date().toISOString();
      const recipients = targetEmployees(db, tenant, target);
      const value: Announcement = {
        id: id(),
        companyId: tenant,
        title: input.title,
        message: input.message,
        audience: targetLabel(db, tenant, target),
        channel: channels,
        target,
        createdBy: req.session!.name,
        scheduledAt: now,
        status: "SENT",
        ackRequired: input.ackRequired || undefined,
        options: input.options && new Set(input.options).size >= 2 ? [...new Set(input.options)] : undefined,
        report: {},
      };
      if (channels.includes("STAFFORA")) {
        for (const employee of recipients)
          db.notifications.unshift({
            id: id(),
            companyId: tenant,
            employeeId: employee.id,
            title: `📢 ${input.title}`,
            body: input.message,
            type: "ANNOUNCEMENT",
            read: false,
            createdAt: now,
            announcementId: value.id,
            ackRequired: value.ackRequired,
            options: value.options,
            go: "notifs",
          });
        value.report!.staffora = {
          recipients: recipients.length,
          delivered: recipients.length,
          ...(value.ackRequired ? { acknowledged: 0 } : {}),
          ...(value.options ? { answers: Object.fromEntries(value.options.map((o) => [o, 0])) } : {}),
        };
      }
      db.announcements.unshift(value);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, `E’lon yuborildi (${channels.join(", ")})`, "announcement", value.id, undefined, { audience: value.audience, recipients: recipients.length }),
      );
      return {
        value,
        telegramIds: recipients
          .filter((item) => item.telegramConnected && item.telegramId && !item.telegramId.startsWith("dev"))
          .map((item) => item.telegramId!),
      };
    });
    let delivered = 0;
    if (channels.includes("TELEGRAM")) {
      const results = await Promise.allSettled(
        row.telegramIds.map((telegramId) =>
          sendTelegramMessage(
            telegramId,
            `📢 ${row.value.title}\n\n${row.value.message}${row.value.options ? "\n\n🗳 Ilovada javob bering." : row.value.ackRequired ? "\n\n✅ Ilovada «Tanishdim» tugmasini bosing." : ""}`,
            { go: "notifs", buttonText: row.value.options ? "🗳 Javob berish" : row.value.ackRequired ? "✅ Tanishdim" : undefined },
          ),
        ),
      );
      delivered = results.filter((r) => r.status === "fulfilled" && r.value).length;
      await updateDb((db) => {
        const a = db.announcements.find((x) => x.id === row.value.id);
        if (a) a.report = { ...(a.report || {}), telegram: { recipients: row.telegramIds.length, delivered, failed: row.telegramIds.length - delivered } };
      });
    }
    if (channels.includes("BOT")) await enqueueAnnouncementToBot(row.value.id);
    const db = await readDb();
    res.status(201).json({ ...db.announcements.find((a) => a.id === row.value.id), delivered });
  }),
);
app.get(
  "/api/announcements/:id",
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const row = db.announcements.find((a) => a.id === req.params.id && a.companyId === companyId(req));
    if (!row) throw httpError("E’lon topilmadi.", 404);
    res.json(row);
  }),
);

// ------------------------------------------------------------- reports ---
function periodFromQuery(req: Request) {
  const today = tashkentIsoDate();
  const from = req.query.from ? dateSchema.parse(String(req.query.from)) : `${today.slice(0, 7)}-01`;
  const to = req.query.to ? dateSchema.parse(String(req.query.to)) : today;
  return { from, to };
}
app.get(
  "/api/reports/attendance.csv",
  requirePermission("reports.export"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const { from, to } = periodFromQuery(req);
    const lateOnly = req.query.type === "late";
    const rows = db.attendance
      .filter(
        (a) =>
          a.companyId === tenant &&
          a.date >= from &&
          a.date <= to &&
          (!lateOnly || a.lateMinutes > 0),
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    sendCsv(res, `staffora-davomat-${from}_${to}.csv`, [
      [
        "Xodim ID",
        "Xodim",
        "Filial",
        "Sana",
        "Reja",
        "Kelish",
        "Ketish",
        "Holat",
        "Kechikish (daq)",
        "Erta ketish (daq)",
        "Ishlangan (daq)",
        "Qo‘shimcha (daq)",
        "Tasdiq",
        "Izoh",
      ],
      ...rows.map((a) => {
        const e = db.employees.find((x) => x.id === a.employeeId);
        return [
          e?.employeeNo,
          `${e?.firstName || ""} ${e?.lastName || ""}`.trim(),
          db.branches.find((b) => b.id === a.branchId)?.name,
          a.date,
          `${a.scheduledStart}-${a.scheduledEnd}`,
          a.checkIn,
          a.checkOut,
          a.status,
          a.lateMinutes,
          a.earlyLeaveMinutes,
          a.workedMinutes,
          a.overtimeMinutes,
          a.verification.join(" "),
          a.note,
        ];
      }),
    ]);
  }),
);
app.get(
  "/api/reports/employees.csv",
  requirePermission("reports.export"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    sendCsv(res, "staffora-xodimlar.csv", [
      [
        "Xodim ID",
        "Ism",
        "Familiya",
        "Telefon",
        "Email",
        "Filial",
        "Bo‘lim",
        "Lavozim",
        "Telegram",
        "Face ID",
        "Holat",
      ],
      ...db.employees
        .filter((e) => e.companyId === tenant)
        .map((e) => [
          e.employeeNo,
          e.firstName,
          e.lastName,
          e.phone,
          e.email,
          db.branches.find((b) => b.id === e.branchId)?.name || "",
          db.departments.find((d) => d.id === e.departmentId)?.name || "",
          db.positions.find((p) => p.id === e.positionId)?.name || "",
          e.telegramConnected ? "Ulangan" : "Ulanmagan",
          e.faceEnrolledAt ? "Faol" : "Yo‘q",
          e.status,
        ]),
    ]);
  }),
);

app.get(
  "/api/payroll",
  requirePermission("payroll.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const month = z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .parse(String(req.query.month || tashkentIsoDate().slice(0, 7)));
    const settings = normalizePayrollSettings(
      db.companies.find((c) => c.id === tenant)?.payroll,
    );
    // Yopilgan oy — muzlatilgan raqamlar; ochiq oy — jonli hisob.
    res.json({
      month,
      settings,
      rule: penaltyText(settings),
      rows: payrollRows(db, tenant, month),
      closed: closedPeriod(db, tenant, month) || null,
    });
  }),
);
app.get(
  "/api/reports/payroll.csv",
  requirePermission("payroll.view"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    const month = z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .parse(String(req.query.month || tashkentIsoDate().slice(0, 7)));
    sendCsv(res, `staffora-ish-haqi-${month}.csv`, [
      [
        "Xodim ID",
        "Xodim",
        "Ish kunlari",
        "Ishlangan (soat)",
        "Bazaviy",
        "Qo‘shimcha ish",
        "Kechikish ushlanmasi",
        "Sof summa",
      ],
      ...payrollRows(db, tenant, month).map((x) => [
        x.employee.employeeNo,
        `${x.employee.firstName} ${x.employee.lastName}`,
        x.days,
        (x.workedMinutes / 60).toFixed(1),
        x.base,
        x.overtimeAmount,
        x.deduction,
        x.net,
      ]),
    ]);
  }),
);

registerExcelReports(app, {
  requirePermission: requirePermission as unknown as (
    permission: string,
  ) => express.RequestHandler,
  companyId: companyId as (req: Request) => string,
});
registerAccountingReports(app, {
  requirePermission: requirePermission as unknown as (permission: string) => express.RequestHandler,
  companyId: companyId as (req: Request) => string,
});
registerAttendanceGrid(app, {
  requirePermission: requirePermission as unknown as (permission: string) => express.RequestHandler,
  companyId: companyId as (req: Request) => string,
  branchScope: branchScope as unknown as (req: Request, db: Database) => Set<string> | null,
});

app.put(
  "/api/company/payroll",
  requirePermission("payroll.edit"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        latePenaltyMode: z.enum(["NONE", "HOURLY", "PER_MINUTE"]),
        latePenaltyPerMinute: z.coerce.number().min(0).max(10_000_000),
        freeLateMinutesPerMonth: z.coerce.number().min(0).max(10_000),
        monthlyHours: z.coerce.number().min(1).max(400),
        overtimePay: z.boolean(),
        absencePenalty: z.enum(["NONE", "DAILY"]).default("NONE"),
        overtimeRequiresApproval: z.boolean().default(false),
        advanceRequestsEnabled: z.boolean().default(true),
        advanceMaxPercent: z.coerce.number().int().min(0).max(100).default(50),
        advanceWindowFrom: z.coerce.number().int().min(1, "Kun 1 dan 31 gacha bo‘lsin.").max(31, "Kun 1 dan 31 gacha bo‘lsin.").default(1),
        advanceWindowTo: z.coerce.number().int().min(1, "Kun 1 dan 31 gacha bo‘lsin.").max(31, "Kun 1 dan 31 gacha bo‘lsin.").default(31),
        advanceHrApproval: z.boolean().default(true),
        advanceAnnounce: z.boolean().default(true),
        absenceCompensation: z.boolean().default(true),
        deductBreaks: z.boolean().default(false),
        overtimeTwoStep: z.boolean().default(false),
        // Kechikishni ishlab yopish. Yuborilmasa (eski panel) — avvalgi qiymat saqlanadi.
        lateOffset: z.boolean().optional(),
      })
      .refine((v) => v.advanceWindowFrom <= v.advanceWindowTo, { message: "Avans oynasi: boshlanish kuni tugash kunidan katta bo‘lmasin.", path: ["advanceWindowTo"] })
      .parse(req.body);
    const tenant = companyId(req);
    const settings = await updateDb((db) => {
      const company = db.companies.find((c) => c.id === tenant);
      if (!company) throw httpError("Kompaniya topilmadi.", 404);
      const before = company.payroll;
      const settings = normalizePayrollSettings({ ...input, lateOffset: input.lateOffset ?? before?.lateOffset });
      company.payroll = settings;
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Ish haqi / jarima sozlamalari o‘zgartirildi", "company", tenant, before, settings),
      );
      return settings;
    });
    res.json(settings);
  }),
);

app.get(
  "/api/company/photo-channel",
  requirePermission("settings.manage"),
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const tenant = companyId(req);
    const company = db.companies.find((c) => c.id === tenant);
    const queue = db.photoQueue.filter((j) => j.companyId === tenant);
    res.json({
      settings: company?.photoChannel || { enabled: false, chatId: "", retentionDays: 30 },
      pending: queue.length,
      lastError: queue.find((j) => j.lastError)?.lastError,
      sent: db.channelPosts.filter((p) => p.companyId === tenant).length,
      botUsername: telegramBotUsername(),
    });
  }),
);
app.post(
  "/api/company/photo-channel/test",
  requirePermission("settings.manage"),
  asyncRoute(async (req, res) => {
    const { chatId } = z.object({ chatId: z.string().trim().min(2, "Kanal ID yoki @username kiriting.") }).parse(req.body);
    res.json(await testPhotoChannel(chatId));
  }),
);
// Rahbarlarga avtomatik hisobot (Telegram): sozlama va «hozir menga yuborish» sinovi.
app.put(
  "/api/company/report-digest",
  requirePermission("settings.manage"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({ weekly: z.boolean(), monthly: z.boolean(), branchManagers: z.boolean(), payroll: z.boolean() })
      .parse(req.body);
    const tenant = companyId(req);
    const saved = await updateDb((db) => {
      const company = db.companies.find((c) => c.id === tenant);
      if (!company) throw httpError("Kompaniya topilmadi.", 404);
      company.reportDigest = input;
      db.auditLogs.unshift(audit(tenant, req.session!.name, "Avtomatik hisobot sozlamasi o‘zgartirildi", "company", tenant, undefined, input));
      return company.reportDigest;
    });
    res.json(saved);
  }),
);
app.post(
  "/api/reports/digest/test",
  requirePermission("reports.export"),
  asyncRoute(async (req, res) => {
    const { kind } = z.object({ kind: z.enum(["weekly", "monthly"]) }).parse(req.body);
    const db = await readDb();
    const user = db.users.find((u) => u.id === req.session!.userId);
    if (!user?.telegramId)
      throw httpError("Telegram hisobingiz ulanmagan. Sozlamalar → Xavfsizlik bo‘limida Telegram’ni ulang.", 422);
    const { sendDigests } = await import("./report-digest");
    const sent = await sendDigests(kind, { companyId: companyId(req), onlyUserId: user.id, force: true });
    if (!sent) throw httpError("Yuborilmadi: bu davr uchun davomat ma’lumoti yo‘q yoki bot sizga yoza olmadi (botda /start bosing).", 422);
    res.json({ sent });
  }),
);
app.put(
  "/api/company/photo-channel",
  requirePermission("settings.manage"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        enabled: z.boolean(),
        chatId: z.string().trim().max(100).default(""),
        retentionDays: z.coerce.number().int().min(0).max(3650),
      })
      .parse(req.body);
    const tenant = companyId(req);
    let chatId = input.chatId;
    let chatTitle: string | undefined;
    if (input.enabled) {
      if (!chatId) throw httpError("Kanal ID yoki @username kiriting.", 400);
      const checked = await testPhotoChannel(chatId);
      chatId = checked.chatId;
      chatTitle = checked.title;
    }
    const settings = await updateDb((db) => {
      const company = db.companies.find((c) => c.id === tenant);
      if (!company) throw httpError("Kompaniya topilmadi.", 404);
      company.photoChannel = {
        enabled: input.enabled,
        chatId,
        chatTitle: chatTitle || company.photoChannel?.chatTitle,
        retentionDays: input.retentionDays,
      };
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Rasm kanali sozlamasi o‘zgartirildi", "company", tenant),
      );
      return company.photoChannel;
    });
    res.json(settings);
  }),
);

// ------------------------------------------------------------------ QR ---
const QR_LIFETIME_SECONDS = 90;
const QR_REFRESH_SECONDS = 30;
app.get(
  "/api/qr/:branchId",
  requirePermission("attendance.view"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    const now = Date.now();
    const value = await updateDb((db) => {
      const branch = db.branches.find(
        (item) => item.id === req.params.branchId && item.companyId === tenant,
      );
      if (!branch || !inScope(branchScope(req, db), branch.id)) throw httpError("Filial topilmadi.", 404);
      const nonce = id();
      const expiresAt = new Date(now + QR_LIFETIME_SECONDS * 1000).toISOString();
      db.qrNonces = db.qrNonces.filter(
        (item) => new Date(item.expiresAt).getTime() > now,
      );
      db.qrNonces.push({
        id: id(),
        companyId: tenant,
        branchId: branch.id,
        nonce,
        expiresAt,
        usedEmployeeIds: [],
      });
      const token = jwt.sign(
        { companyId: tenant, branchId: branch.id, nonce, type: "ATTENDANCE_QR" },
        process.env.QR_SIGNING_SECRET || "staffora-local-qr-secret-change-me",
        { expiresIn: QR_LIFETIME_SECONDS },
      );
      const today = tashkentIsoDate();
      const present = db.attendance.filter(
        (a) => a.branchId === branch.id && a.date === today && a.checkIn,
      );
      return {
        branch,
        token,
        stats: {
          in: present.filter((a) => !a.checkOut).length,
          total: db.employees.filter(
            (e) => e.branchId === branch.id && e.status === "ACTIVE",
          ).length,
        },
      };
    });
    const dataUrl = await QRCode.toDataURL(value.token, {
      width: 560,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#0b1f1a", light: "#ffffff" },
    });
    res.json({
      branch: value.branch,
      stats: value.stats,
      dataUrl,
      refreshAt: now + QR_REFRESH_SECONDS * 1000,
      refreshSeconds: QR_REFRESH_SECONDS,
    });
  }),
);

// --------------------------------------------------------- panel users ---
const assignableRoles = [
  "HR_ADMIN",
  "HR_MANAGER",
  "FINANCE",
  "IT_ADMIN",
  "BRANCH_MANAGER",
] as const;
app.get(
  "/api/users",
  requirePermission("settings.manage"),
  asyncRoute(async (req, res) => {
    const db = await readDb(),
      tenant = companyId(req);
    res.json(
      db.users
        .filter((u) => u.companyId === tenant)
        .map(({ passwordHash: _hash, ...user }) => user),
    );
  }),
);
app.post(
  "/api/users",
  requireRole("COMPANY_OWNER", "HR_ADMIN"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        name: z.string().trim().min(2),
        email: z.string().trim().email(),
        password: z.string().min(10, "Parol kamida 10 belgi bo‘lsin."),
        role: z.enum(assignableRoles),
        branchIds: z.array(z.string()).max(500).optional(),
      })
      .parse(req.body);
    const tenant = companyId(req);
    const { branchIds, ...userInput } = input;
    const user = await createUser({ ...userInput, companyId: tenant });
    await updateDb((db) => {
      if (db.users.some((u) => u.email === user.email))
        throw httpError("Bu email bilan foydalanuvchi mavjud.", 409);
      assertPlanCapacity(db, tenant, "managers");
      if (input.role === "BRANCH_MANAGER")
        user.branchIds = (branchIds || []).filter((id) => db.branches.some((b) => b.id === id && b.companyId === tenant));
      db.users.push(user);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, `Panel foydalanuvchisi qo‘shildi (${input.role})`, "user", user.id),
      );
    });
    const { passwordHash: _hash, ...safe } = user;
    res.status(201).json(safe);
  }),
);
app.put(
  "/api/users/:id",
  requireRole("COMPANY_OWNER", "HR_ADMIN"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        name: z.string().trim().min(3, "Ism familiya kamida 3 harf.").max(80),
        role: z.enum(assignableRoles).optional(),
        branchIds: z.array(z.string()).max(500).optional(),
      })
      .parse(req.body);
    const tenant = companyId(req);
    const user = await updateDb((db) => {
      const row = db.users.find(
        (u) => u.id === req.params.id && u.companyId === tenant,
      );
      if (!row) throw httpError("Foydalanuvchi topilmadi.", 404);
      if (input.role && row.role === "COMPANY_OWNER")
        throw httpError("Kompaniya egasining rolini o‘zgartirib bo‘lmaydi.", 409);
      const before = { name: row.name, role: row.role };
      row.name = input.name;
      if (input.role) row.role = input.role;
      // Filial rahbariga biriktirilgan filiallar (boshqa rollarda kerak emas).
      if (input.branchIds)
        row.branchIds = input.branchIds.filter((id) => db.branches.some((b) => b.id === id && b.companyId === tenant));
      if (row.role !== "BRANCH_MANAGER") row.branchIds = undefined;
      if (row.role === "COMPANY_OWNER") {
        const company = db.companies.find((c) => c.id === tenant);
        if (company) company.ownerName = input.name;
      }
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Panel foydalanuvchisi tahrirlandi", "user", row.id, before, { name: row.name, role: row.role }),
      );
      return row;
    });
    const { passwordHash: _hash, ...safe } = user;
    res.json(safe);
  }),
);
app.delete(
  "/api/users/:id",
  requireRole("COMPANY_OWNER", "HR_ADMIN"),
  asyncRoute(async (req, res) => {
    const tenant = companyId(req);
    await updateDb((db) => {
      const user = db.users.find(
        (u) => u.id === req.params.id && u.companyId === tenant,
      );
      if (!user) throw httpError("Foydalanuvchi topilmadi.", 404);
      if (user.role === "COMPANY_OWNER" || user.id === req.session!.userId)
        throw httpError("Bu foydalanuvchini o‘chirib bo‘lmaydi.", 409);
      db.users = db.users.filter((u) => u.id !== user.id);
      db.auditLogs.unshift(
        audit(tenant, req.session!.name, "Panel foydalanuvchisi o‘chirildi", "user", user.id),
      );
    });
    res.json({ ok: true });
  }),
);

// --------------------------------------------------------- super admin ---
app.get(
  "/api/admin/overview",
  requireRole("SUPER_ADMIN"),
  asyncRoute(async (_req, res) => {
    const db = await readDb();
    const today = tashkentIsoDate();
    // Kompaniya bo‘yicha bugungi qaydlar va oxirgi faollik (davomat yoki audit).
    const eventsToday = new Map<string, number>();
    const lastActivity = new Map<string, string>();
    const touch = (companyId: string, at?: string) => {
      if (at && at > (lastActivity.get(companyId) || "")) lastActivity.set(companyId, at);
    };
    for (const a of db.attendance) {
      if (a.date === today) eventsToday.set(a.companyId, (eventsToday.get(a.companyId) || 0) + 1);
      touch(a.companyId, a.updatedAt || a.date);
    }
    for (const log of db.auditLogs) touch(log.companyId, log.createdAt);
    res.json({
      stats: {
        companies: db.companies.length,
        active: db.companies.filter((c) => c.status === "ACTIVE").length,
        trial: db.companies.filter((c) => c.status === "TRIAL").length,
        employees: db.employees.filter((e) => e.status === "ACTIVE").length,
        eventsToday: db.attendance.filter((a) => a.date === today).length,
      },
      telegram: getTelegramBotState(),
      companies: db.companies.map((c) => {
        const integration = activeIntegration(db, c.id);
        return {
          ...c,
          employees: db.employees.filter(
            (e) => e.companyId === c.id && e.status === "ACTIVE",
          ).length,
          bot: undefined,
          botStatus: c.bot?.enabled ? c.bot.status || "STOPPED" : undefined,
          registrationForm: undefined,
          branches: db.branches.filter((b) => b.companyId === c.id).length,
          users: db.users.filter((u) => u.companyId === c.id).length,
          owner: db.users.find(
            (u) => u.companyId === c.id && u.role === "COMPANY_OWNER",
          )?.email,
          integrationStatus: integration?.status,
          eventsToday: eventsToday.get(c.id) || 0,
          lastActivity: lastActivity.get(c.id),
          disabledModules: disabledModules(c),
        };
      }),
    });
  }),
);
app.post(
  "/api/admin/companies",
  requireRole("SUPER_ADMIN"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        name: z.string().trim().min(2),
        ownerName: z.string().trim().min(2),
        ownerEmail: z.string().trim().email(),
        ownerPassword: z.string().min(10, "Parol kamida 10 belgi bo‘lsin."),
        plan: z.string().min(2),
        status: z.enum(["ACTIVE", "TRIAL", "SUSPENDED"]),
        employeeLimit: z.coerce.number().int().min(1).max(1_000_000).optional(),
        limitContact: z.string().trim().max(80).optional(),
      })
      .parse(req.body);
    const company = createCompany(input);
    if (input.employeeLimit) company.employeeLimit = input.employeeLimit;
    if (input.limitContact) company.limitContact = input.limitContact;
    const owner = await createUser({
      companyId: company.id,
      name: input.ownerName,
      email: input.ownerEmail,
      password: input.ownerPassword,
      role: "COMPANY_OWNER",
    });
    await updateDb((db) => {
      if (db.companies.some((c) => c.slug === company.slug))
        company.slug = `${company.slug}-${Date.now().toString(36)}`;
      if (db.users.some((u) => u.email === owner.email))
        throw httpError("Bu email bilan foydalanuvchi mavjud.", 409);
      db.companies.push(company);
      db.users.push(owner);
    });
    res.status(201).json(company);
  }),
);
app.patch(
  "/api/admin/companies/:id",
  requireRole("SUPER_ADMIN"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        status: z.enum(["ACTIVE", "TRIAL", "SUSPENDED"]).optional(),
        plan: z.string().min(2).optional(),
        // null — cheklovsiz
        employeeLimit: z.union([z.coerce.number().int().min(1).max(1_000_000), z.null()]).optional(),
        limitContact: z.string().trim().max(80).optional(),
        name: z.string().trim().min(2).max(120).optional(),
        adminNote: z.string().trim().max(1000).optional(),
        // Faqat ma’lum modul kalitlari: true — yoqilgan, false — o‘chirilgan.
        modules: z
          .record(z.boolean())
          .refine((value) => Object.keys(value).every(isModuleKey), "Noma’lum modul.")
          .optional(),
      })
      .parse(req.body);
    const row = await updateDb((db) => {
      const company = db.companies.find((c) => c.id === req.params.id);
      if (!company) throw httpError("Kompaniya topilmadi.", 404);
      const before = { plan: company.plan, status: company.status, employeeLimit: company.employeeLimit, modules: disabledModules(company) };
      const { employeeLimit, limitContact, modules, adminNote, ...rest } = input;
      Object.assign(company, rest);
      if (employeeLimit !== undefined) company.employeeLimit = employeeLimit ?? undefined;
      if (limitContact !== undefined) company.limitContact = limitContact || undefined;
      if (adminNote !== undefined) company.adminNote = adminNote || undefined;
      if (modules) {
        // Faqat o‘chirilganlar saqlanadi — keyin qo‘shiladigan yangi modullar avtomatik yoqilgan bo‘ladi.
        const next = { ...(company.modules || {}), ...modules };
        const off = Object.fromEntries(Object.entries(next).filter(([key, on]) => isModuleKey(key) && on === false));
        company.modules = Object.keys(off).length ? off : undefined;
      }
      const after = { plan: company.plan, status: company.status, employeeLimit: company.employeeLimit, modules: disabledModules(company) };
      const action = modules ? "Super admin modullarni o‘zgartirdi" : "Super admin kompaniya sozlamasini o‘zgartirdi";
      db.auditLogs.unshift(audit(company.id, req.session!.name, action, "company", company.id, before, after));
      return { ...company, bot: undefined, registrationForm: undefined, disabledModules: disabledModules(company) };
    });
    res.json(row);
  }),
);

// Kompaniya tafsiloti: foydalanuvchilar, integratsiya, bot, so‘nggi audit.
app.get(
  "/api/admin/companies/:id",
  requireRole("SUPER_ADMIN"),
  asyncRoute(async (req, res) => {
    const db = await readDb();
    const company = db.companies.find((c) => c.id === req.params.id);
    if (!company) throw httpError("Kompaniya topilmadi.", 404);
    const employees = db.employees.filter((e) => e.companyId === company.id);
    const integration = activeIntegration(db, company.id);
    const from = tashkentIsoDate(new Date(Date.now() - 6 * 86_400_000));
    res.json({
      company: { ...company, bot: undefined, registrationForm: undefined },
      disabledModules: disabledModules(company),
      counts: {
        active: employees.filter((e) => e.status === "ACTIVE").length,
        dismissed: employees.filter((e) => e.status === "DISMISSED").length,
        branches: db.branches.filter((b) => b.companyId === company.id).length,
        telegram: employees.filter((e) => e.status === "ACTIVE" && e.telegramConnected).length,
        face: employees.filter((e) => e.status === "ACTIVE" && e.faceEnrolledAt).length,
        attendance7d: db.attendance.filter((a) => a.companyId === company.id && a.date >= from).length,
      },
      users: db.users
        .filter((u) => u.companyId === company.id)
        .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role })),
      bot: company.bot
        ? { enabled: company.bot.enabled, username: company.bot.username, status: company.bot.status, lastError: company.bot.lastError }
        : undefined,
      integration: integration
        ? { status: integration.status, baseUrl: integration.baseUrl, lastSyncAt: integration.lastSyncAt, lastError: integration.lastError }
        : undefined,
      audit: db.auditLogs.filter((log) => log.companyId === company.id).slice(0, 15),
    });
  }),
);
// Egasi parolni unutgan: vaqtinchalik parol bir marta ko‘rsatiladi, eski sessiyalar yopiladi.
app.post(
  "/api/admin/companies/:id/reset-owner-password",
  requireRole("SUPER_ADMIN"),
  asyncRoute(async (req, res) => {
    const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const password = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
    const passwordHash = await bcrypt.hash(password, 12);
    const owner = await updateDb((db) => {
      const user = db.users.find((u) => u.companyId === String(req.params.id) && u.role === "COMPANY_OWNER");
      if (!user) throw httpError("Kompaniya egasi topilmadi.", 404);
      user.passwordHash = passwordHash;
      // Panel va mobil (rahbar rejimi) sessiyalari yopiladi.
      revokeUserSessions(db, user.id, undefined, "Parol tiklandi");
      db.auditLogs.unshift(audit(String(req.params.id), req.session!.name, "Super admin egasining parolini tikladi", "user", user.id));
      return { email: user.email, name: user.name };
    });
    res.json({ ...owner, password });
  }),
);

app.use("/api", createLeadAdminRouter(requireRole("SUPER_ADMIN")));
app.use("/api", (_req, res) =>
  res.status(404).json({ message: "API manzili topilmadi." }),
);

const dist = path.join(process.cwd(), "dist");
if (existsSync(dist)) {
  app.use(
    express.static(dist, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`))
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        else if (filePath.includes(`${path.sep}face-models${path.sep}`))
          res.setHeader("Cache-Control", "public, max-age=604800");
        // Service worker har doim yangisi tekshirilsin.
        else if (filePath.endsWith("mini-sw.js")) res.setHeader("Cache-Control", "no-cache");
      },
    }),
  );
  // index.html — sayt sozlamasi (panel/landing domenlari) bilan.
  const indexFile = path.join(dist, "index.html");
  const indexHtml = indexWithConfig(indexFile, site);
  const publicIndexHtml = new Map(["/privacy", "/terms", "/support"].map((route) => [route, indexWithConfig(indexFile, site, route)]));
  app.get("*", (req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    // Kirish talab qiladigan (va mavjud bo‘lmagan) SPA yo‘llari qidiruvda chiqmasin.
    if (!panelIndexable(req.path)) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.type("html").send(publicIndexHtml.get(req.path) || indexHtml);
  });
}
app.use(
  (
    error: Error & { status?: number; issues?: unknown; code?: unknown },
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    if (error instanceof z.ZodError) {
      const first = error.issues[0];
      const field = first?.path.length ? fieldLabels[String(first.path[0])] : "";
      return res.status(400).json({
        message: `${field ? `${field}: ` : ""}${first?.message || "Kiritilgan ma’lumotlarni tekshiring."}`,
        issues: error.flatten(),
      });
    }
    if (!error.status || error.status >= 500) {
      console.error(error);
      const r = _req as AuthedRequest;
      captureError({ service: "api", error, path: _req.originalUrl, companyId: r.session?.companyId, severity: "HIGH" });
    }
    res.status(error.status || 500).json({
      message: error.status
        ? error.message
        : "Kutilmagan xatolik yuz berdi. Qayta urinib ko‘ring.",
      // Mijozlar (mobil ilova, Mini App) xatoni kod bo‘yicha ajratadi: LOGIN_TAKEN, DEVICE_REVOKED…
      ...(error.status && error.status < 500 && typeof error.code === "string" && /^[A-Z0-9_]{2,40}$/.test(error.code) ? { code: error.code } : {}),
    });
  },
);

const server = app.listen(port, () =>
  console.log(`Staffora API http://localhost:${port}`),
);
// Osilib qolgan ulanishlar resurslarni band qilmasin (proksi keep-alive’dan uzunroq).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 60_000;
// Bazani oldindan yuklab qo‘yamiz — birinchi foydalanuvchi kutmasin.
void readDb().catch((error) => console.error("Bazani yuklashda xato", error));
void startTelegramBot();
startAttendanceReminders();
startPhotoChannelWorker();
startIntegrationWorker();
startHrWorker();
startPushDispatcher();
startWatchdog();
setRosterProvider((db, tenant, date) => rosterStats(dayRoster(db, tenant, date)));
// Staffora AI o‘qish amallari bosh sahifa bilan bir xil holatlarni ishlatadi.
setAiRosterProvider((db, tenant, date) =>
  dayRoster(db, tenant, date)
    .filter((row) => row.employee.status === "ACTIVE")
    .map((row) => ({
      employeeId: row.employee.id,
      name: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
      employeeNo: row.employee.employeeNo,
      branchId: row.branchId,
      branch: row.branch,
      position: row.position,
      state: row.state,
      late: row.late,
      lateMinutes: row.record?.lateMinutes || 0,
      checkIn: row.record?.checkIn,
      checkOut: row.record?.checkOut,
      scheduledStart: row.scheduledStart,
      workedMinutes: row.record?.workedMinutes || 0,
    })),
);
startPlatform();
void startCompanyBots();
void updateDb((db) => {
  const fixed = new Map<string, number>();
  for (const employee of db.employees)
    if (alignDepartment(db, employee)) fixed.set(employee.companyId, (fixed.get(employee.companyId) || 0) + 1);
  for (const [tenant, count] of fixed)
    db.auditLogs.unshift(audit(tenant, "Tizim", `Xodimlar bo‘limi lavozimiga moslandi (${count} ta)`, "company", tenant));
}).catch((error) => console.error("Bo‘limlarni moslashda xato", error));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void Promise.all([stopTelegramBot(), stopAllCompanyBots(), flushTelemetry()])
      .catch(() => undefined)
      .then(() => flushDb())
      .finally(() => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5_000).unref();
      });
  });
}
