import path from "node:path";
import type BetterSqlite3 from "better-sqlite3";
import { PostgresBackend, SqliteBackend, type Backend, type CoreRow, type Delta } from "./backend";
import type {
  Attendance,
  AuditLog,
  Database,
  LeaveRequest,
  PhotoJob,
} from "./types";
import { createSeed, createUser, purgeLegacyDemoData } from "./seed";
import { CORPORATE_TENANT } from "./corporate/types";

/*
 * Saqlash qatlami.
 *
 * Ma’lumotlar xotirada (bitta jarayon) ushlab turiladi va bazaga yoziladi —
 * DATABASE_URL bo‘lsa PostgreSQL, aks holda SQLite (lib/backend.ts):
 *   core_rows   — "yadro" (kompaniyalar, xodimlar, grafiklar…): har bir yozuv alohida qator;
 *                 yozishda faqat o‘zgargan qatorlar yoziladi (3-sxema). app_state — faqat belgi.
 *   attendance  — davomat qatorlari (faqat o‘zgargan qatorlar yoziladi)
 *   audit_logs  — audit jurnali (faqat yangi yozuvlar qo‘shiladi)
 *   media       — xodim/foydalanuvchi rasmlari (JSON’ni og‘irlashtirmaydi)
 *   photo_queue — kanalga yuborilishi kutilayotgan rasmlar
 *
 * O‘qish (readDb) — diskka murojaat qilmaydi. Yozishlar navbatga tushadi,
 * bir nechta amal birlashtirilib (batch) bitta tranzaksiyada saqlanadi.
 * Amal xato bersa, xotira oxirgi saqlangan holatga qaytariladi.
 */

const localDataDirectory = path.join(process.cwd(), "data");
const volumeDirectory = process.env.RAILWAY_VOLUME_MOUNT_PATH || localDataDirectory;
export const sqlitePath =
  process.env.SQLITE_PATH || path.join(volumeDirectory, "staffora.sqlite");

const SCHEMA_VERSION = 3;
const AUDIT_MEMORY_LIMIT = 2000;
const NOTIFICATIONS_PER_COMPANY = 500;
const PHOTO_QUEUE_LIMIT = 3000;
const CHANNEL_POSTS_LIMIT = 50_000;
const BATCH_SIZE = 100;

let backend: Backend | undefined;
let state: Database | undefined;
let loading: Promise<Database> | undefined;
let version = 0;

// Diskdagi holat (farqni aniqlash va xatoda orqaga qaytarish uchun)
const persistedAttendance = new Map<string, string>(); // id -> updatedAt
const persistedAudit = new Set<string>();
const persistedMedia = new Map<string, string>(); // key -> dataUrl
const persistedQueue = new Map<string, string>(); // id -> attempts|lastAttemptAt

function normalizeDatabase(database: Database): Database {
  database.companies ||= [];
  database.branches ||= [];
  database.departments ||= [];
  database.positions ||= [];
  database.schedules ||= [];
  database.employees ||= [];
  database.attendance ||= [];
  database.leaveRequests ||= [];
  database.auditLogs ||= [];
  database.announcements ||= [];
  database.notifications ||= [];
  database.users ||= [];
  database.telegramInvites ||= [];
  database.attendanceSessions ||= [];
  database.qrNonces ||= [];
  database.faceProfiles ||= [];
  database.panelSessions ||= [];
  database.photoQueue ||= [];
  database.channelPosts ||= [];
  database.integrations ||= [];
  database.entityMappings ||= [];
  database.syncJobs ||= [];
  database.integrationConflicts ||= [];
  database.registrations ||= [];
  database.payrollAdjustments ||= [];
  database.payrollPeriods ||= [];
  database.scheduleOverrides ||= [];
  database.shiftSwaps ||= [];
  database.advanceRequests ||= [];
  database.documents ||= [];
  database.sentGreetings ||= [];
  database.biometricDevices ||= [];
  database.lateNotices ||= [];
  database.clientLogs ||= [];
  database.tickets ||= [];
  database.certificateRequests ||= [];
  database.payoutCards ||= [];
  database.dayOffMoves ||= [];
  database.attendanceCorrections ||= [];
  database.rewardAwards ||= [];
  database.payrollWorkflows ||= [];
  database.payRates ||= [];
  database.pieceWorkEntries ||= [];
  database.payrollPayments ||= [];
  database.holidays ||= [];
  database.leads ||= [];
  database.branchTransfers ||= [];
  database.assets ||= [];
  database.delegations ||= [];
  database.shiftTemplates ||= [];
  database.mobileDevices ||= [];
  database.mobileSessions ||= [];
  database.mobileActivationCodes ||= [];
  database.deviceChangeRequests ||= [];
  database.mobilePushTokens ||= [];
  // Ilovaga kirish loginlari (parol xeshlari) — eski bazalarda bo‘sh boshlanadi.
  database.staffCredentials ||= [];
  // Super Admin Control Center — yangi to‘plamlar (eski bazalarda bo‘sh boshlanadi).
  database.subscriptionPlans ||= [];
  database.promoCodes ||= [];
  database.promoRedemptions ||= [];
  database.billingRecords ||= [];
  database.companyContracts ||= [];
  database.supportTickets ||= [];
  database.platformNotifications ||= [];
  database.featureFlags ||= [];
  database.apiKeys ||= [];
  database.webhookEndpoints ||= [];
  database.platformIncidents ||= [];
  database.backupRecords ||= [];
  database.previewSessions ||= [];
  database.translationOverrides ||= [];
  database.platformSettings ||= {};
  database.corporateParticipants ||= [];
  database.legalOwnershipRecords ||= [];
  database.economicInterestVersions ||= [];
  database.corporateTransactions ||= [];
  database.corporateLedgerEntries ||= [];
  database.profitDistributions ||= [];
  database.participantWalletEntries ||= [];
  database.withdrawalRequests ||= [];
  database.reserveExpenses ||= [];
  database.corporateInvestments ||= [];
  database.corporateAgreements ||= [];
  database.agreementAcceptances ||= [];
  database.agreementWithdrawalRequests ||= [];
  database.corporateApprovals ||= [];
  database.corporateAuditEntries ||= [];
  // Corporate — Staffora platformasining o‘z boshqaruvi: avval mijoz kompaniyasiga bog‘lab yaratilgan
  // yozuvlar yagona platforma tenantiga o‘tkaziladi (hech narsa o‘chirilmaydi).
  for (const rows of [
    database.corporateParticipants,
    database.legalOwnershipRecords,
    database.economicInterestVersions,
    database.corporateTransactions,
    database.corporateLedgerEntries,
    database.profitDistributions,
    database.participantWalletEntries,
    database.withdrawalRequests,
    database.reserveExpenses,
    database.corporateInvestments,
    database.corporateAgreements,
    database.agreementAcceptances,
    database.agreementWithdrawalRequests,
    database.corporateApprovals,
    database.corporateAuditEntries,
  ] as { companyId: string; legacyCompanyId?: string }[][])
    for (const row of rows)
      if (row.companyId !== CORPORATE_TENANT) {
        row.legacyCompanyId ||= row.companyId;
        row.companyId = CORPORATE_TENANT;
      }
  database.aiConfigs ||= [];
  database.aiConversations ||= [];
  database.aiMessages ||= [];
  database.aiActions ||= [];
  database.aiUsageLogs ||= [];
  database.aiTelegramIntegrations ||= [];
  database.aiTelegramLinks ||= [];
  database.aiPairingTokens ||= [];
  database.mcpTokens ||= [];
  database.mcpClients ||= [];
  database.mcpAuthCodes ||= [];
  database.mcpConfigs ||= [];
  database.mcpCallLogs ||= [];
  database.supportChats ||= [];
  return database;
}

/** Saqlash qatlami: DATABASE_URL bo‘lsa — PostgreSQL (eski SQLite’dan bir martalik ko‘chirish bilan). */
function connect(): Backend {
  if (backend) return backend;
  const url = process.env.DATABASE_URL?.trim();
  backend = url && /^postgres(ql)?:\/\//.test(url) ? new PostgresBackend(url, sqlitePath) : new SqliteBackend(sqlitePath);
  return backend;
}

/* ------------------------------------------------------------ yuklash --- */

const queueStamp = (job: PhotoJob) => `${job.attempts}|${job.lastAttemptAt || ""}`;

/* -------------------------------------------------- yadro qatorlari --- */

/** Alohida jadvallarda saqlanadigan to‘plamlar (yadroga kirmaydi). */
const OWN_TABLES = new Set(["attendance", "auditLogs", "photoQueue"]);
// Xizmat kalitlari. NUL belgisi ishlatilmaydi — PostgreSQL TEXT unga ruxsat bermaydi.
const ORDER = "@@order"; // to‘plamdagi tartib (id’lar ro‘yxati)
const WHOLE = "@@all"; // id’siz yoki takroriy id’li to‘plam — bitta qator
const SCALAR = "@@scalar"; // massiv bo‘lmagan maydonlar (to‘plam o‘rnida, id — maydon nomi)
/** Dastlabki versiya SQLite’ga NUL bilan yozgan kalitlar — yangisiga moslanadi; eski qatorlar keyingi yozishda o‘chadi. */
const NUL = String.fromCharCode(0);
const legacyMarker = (value: string) => (value.startsWith(NUL) ? `@@${value.slice(1)}` : value);

/**
 * Diskdagi qator: JSON va solishtirishni tezlashtiruvchi ma’lumot.
 * seen — oxirgi farqlashda xotirada bor edimi (o‘chirilganlarni Set’siz topish uchun).
 * head/lines — yopilgan oy: bosh qism JSON’i va muzlatilgan qatorlar massivi.
 */
type SavedRow = { json: string; seen: number; head?: string; lines?: unknown };
const savedRows = new Map<string, Map<string, SavedRow>>(); // to‘plam → id → qator
let generation = 0;

/*
 * Yopilgan oylar qatorlari (payrollPeriods[].lines) o‘zgarmaydi — birinchi saqlashda muzlatiladi
 * va JSON’i keshlanadi. Shu sabab har yozishda ularni qayta seriyalash shart emas (yadroning
 * eng katta qismi). Ularni joyida o‘zgartirishga urinish xato beradi va amal bekor qilinadi.
 */
const frozenJson = new WeakMap<object, string>();
function deepFreeze(value: unknown) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
}
function frozenArrayJson(list: unknown[]) {
  let json = frozenJson.get(list);
  if (json === undefined) {
    deepFreeze(list);
    json = JSON.stringify(list);
    frozenJson.set(list, json);
  }
  return json;
}
const withLines = (head: string, lines: string) => `${head.slice(0, -1)}${head.length > 2 ? "," : ""}"lines":${lines}}`;

type RowChange = { collection: string; id: string; json: string; head?: string; lines?: unknown };

/**
 * Xotiradagi yadroni diskdagi qatorlar bilan solishtiradi.
 *   onChange — yangi yoki o‘zgargan qator; onSame — o‘zgarmagan qator (xotiradagi obyekt).
 * Qaytaradi: diskda bor, xotirada yo‘q qatorlar (o‘chirilganlar).
 */
function diffCore(db: Database, onChange: (row: RowChange) => void, onSame?: (collection: string, id: string, item: unknown) => void) {
  const gen = ++generation;
  const check = (collection: string, id: string, item: unknown, json: () => string) => {
    const saved = savedRows.get(collection)?.get(id);
    if (saved) saved.seen = gen;
    const value = json();
    if (saved?.json === value) onSame?.(collection, id, item);
    else onChange({ collection, id, json: value });
  };
  for (const [collection, value] of Object.entries(db)) {
    if (OWN_TABLES.has(collection)) continue;
    if (!Array.isArray(value)) {
      check(SCALAR, collection, value, () => JSON.stringify(value ?? null));
      continue;
    }
    const ids: string[] = [];
    const unique = new Set<string>();
    for (const item of value) {
      const id = item && typeof item === "object" ? (item as { id?: unknown }).id : undefined;
      if (typeof id !== "string" || !id || unique.has(id)) break;
      unique.add(id);
      ids.push(id);
    }
    if (ids.length !== value.length) {
      check(collection, WHOLE, value, () => JSON.stringify(value));
      continue;
    }
    check(collection, ORDER, ids, () => JSON.stringify(ids));
    const rows = savedRows.get(collection);
    const payroll = collection === "payrollPeriods";
    const photos = collection === "employees" || collection === "users";
    for (let index = 0; index < value.length; index += 1) {
      const id = ids[index];
      const item = value[index] as Record<string, unknown>;
      const saved = rows?.get(id);
      if (saved) saved.seen = gen;
      if (payroll && Array.isArray(item.lines)) {
        const head = JSON.stringify({ ...item, lines: undefined });
        if (saved && saved.lines === item.lines && saved.head === head) {
          onSame?.(collection, id, item);
          continue;
        }
        const json = withLines(head, frozenArrayJson(item.lines));
        if (saved?.json === json) {
          // Mazmun bir xil — keyingi safar tez yo‘l uchun keshni yangilaymiz.
          saved.head = head;
          saved.lines = item.lines;
          onSame?.(collection, id, item);
        } else onChange({ collection, id, json, head, lines: item.lines });
        continue;
      }
      // Rasmlar media jadvalida
      const json = photos && item.photoDataUrl ? JSON.stringify({ ...item, photoDataUrl: undefined }) : JSON.stringify(item);
      if (saved?.json === json) onSame?.(collection, id, item);
      else onChange({ collection, id, json });
    }
  }
  const deletes: [string, string][] = [];
  for (const [collection, rows] of savedRows) for (const [id, saved] of rows) if (saved.seen !== gen) deletes.push([collection, id]);
  return deletes;
}

function saveRow(collection: string, id: string, row: SavedRow) {
  let rows = savedRows.get(collection);
  if (!rows) savedRows.set(collection, (rows = new Map()));
  rows.set(id, row);
}

/** Holatning barcha qatorlari (ko‘chirish uchun). */
function allCoreRows(db: Database): CoreRow[] {
  const rows: CoreRow[] = [];
  const keep = new Map(savedRows);
  savedRows.clear(); // hammasi "yangi" bo‘lib chiqishi uchun
  diffCore(db, (row) => rows.push([row.collection, row.id, row.json]));
  for (const [key, value] of keep) savedRows.set(key, value);
  return rows;
}

/**
 * Diskdagi qatorlardan holatni yig‘adi. reuse — o‘zgarmagan qatorlar uchun xotiradagi obyekt
 * (orqaga qaytarishda qayta JSON.parse qilmaslik uchun).
 */
function assembleCore(reuse?: Map<string, Map<string, unknown>>): Database {
  const db: Record<string, unknown> = {};
  for (const [savedCollection, rows] of savedRows) {
    const collection = legacyMarker(savedCollection);
    const reused = reuse?.get(collection);
    const value = (id: string, saved: SavedRow) => (reused?.has(id) ? reused.get(id) : JSON.parse(saved.json));
    if (collection === SCALAR) {
      for (const [id, saved] of rows) db[id] = value(id, saved);
      continue;
    }
    const whole = rows.get(WHOLE) || rows.get(`${NUL}all`);
    if (whole) {
      db[collection] = value(WHOLE, whole);
      continue;
    }
    const order = rows.get(ORDER) || rows.get(`${NUL}order`);
    const list: unknown[] = [];
    const placed = new Set<string>();
    for (const id of order ? (JSON.parse(order.json) as string[]) : []) {
      const saved = rows.get(id);
      if (!saved) continue;
      list.push(value(id, saved));
      placed.add(id);
    }
    // Tartib qatoriga tushmay qolganlar (bo‘lmasligi kerak, lekin ma’lumot yo‘qolmasin)
    for (const [id, saved] of rows) if (legacyMarker(id) !== ORDER && !placed.has(id)) list.push(value(id, saved));
    db[collection] = list;
  }
  return db as unknown as Database;
}

/** Bazadan to‘liq holatni o‘qiydi (xotiradagi obyektlarga tegmaydi). */
async function loadFromDisk(): Promise<Database> {
  const snap = await connect().load(AUDIT_MEMORY_LIMIT);
  if (!snap.core) throw new Error("app_state yozuvi topilmadi.");
  if (snap.schema < 3) throw new Error("Yadro qatorlarga ko‘chirilmagan (3-sxema).");
  savedRows.clear();
  for (const [collection, id, json] of snap.rows) saveRow(collection, id, { json, seen: 0 });
  const core = normalizeDatabase(assembleCore());

  core.attendance = [];
  persistedAttendance.clear();
  for (const payload of snap.attendance) {
    const record = JSON.parse(payload) as Attendance;
    core.attendance.push(record);
    persistedAttendance.set(record.id, record.updatedAt);
  }

  core.auditLogs = snap.audit.map((payload) => JSON.parse(payload) as AuditLog);
  persistedAudit.clear();
  for (const log of core.auditLogs) persistedAudit.add(log.id);

  persistedMedia.clear();
  const photos = new Map<string, string>();
  for (const [key, data] of snap.media) {
    photos.set(key, data);
    persistedMedia.set(key, data);
  }
  for (const employee of core.employees) {
    const photo = photos.get(`employee:${employee.id}`);
    if (photo) employee.photoDataUrl = photo;
  }
  for (const user of core.users) {
    const photo = photos.get(`user:${user.id}`);
    if (photo) user.photoDataUrl = photo;
  }

  core.photoQueue = [];
  persistedQueue.clear();
  for (const payload of snap.queue) {
    const job = JSON.parse(payload) as PhotoJob;
    core.photoQueue.push(job);
    persistedQueue.set(job.id, queueStamp(job));
  }
  return core;
}

/** 1-sxemadan (hammasi bitta JSON’da) 2-sxemaga o‘tkazish. */
function migrateLegacy(db: BetterSqlite3.Database, legacy: Database) {
  const now = new Date().toISOString();
  const insertAttendance = db.prepare(
    "INSERT OR REPLACE INTO attendance (id, company_id, employee_id, date, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const insertAudit = db.prepare(
    "INSERT OR IGNORE INTO audit_logs (id, company_id, entity_id, created_at, payload) VALUES (?, ?, ?, ?, ?)",
  );
  const insertMedia = db.prepare("INSERT OR REPLACE INTO media (key, data, updated_at) VALUES (?, ?, ?)");
  const insertQueue = db.prepare(
    "INSERT OR REPLACE INTO photo_queue (id, company_id, created_at, payload) VALUES (?, ?, ?, ?)",
  );
  db.transaction(() => {
    for (const a of legacy.attendance)
      insertAttendance.run(a.id, a.companyId, a.employeeId, a.date, a.updatedAt, JSON.stringify(a));
    for (const log of legacy.auditLogs)
      insertAudit.run(log.id, log.companyId, log.entityId || "", log.createdAt, JSON.stringify(log));
    for (const e of legacy.employees)
      if (e.photoDataUrl) insertMedia.run(`employee:${e.id}`, e.photoDataUrl, now);
    for (const u of legacy.users)
      if (u.photoDataUrl) insertMedia.run(`user:${u.id}`, u.photoDataUrl, now);
    for (const job of legacy.photoQueue)
      insertQueue.run(job.id, job.companyId, job.createdAt, JSON.stringify(job));
    db.prepare("UPDATE app_state SET payload = ?, updated_at = ? WHERE id = 1").run(
      JSON.stringify(coreSnapshot(legacy)),
      now,
    );
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '2')").run();
  })();
  console.log(
    `Baza yangi formatga o‘tkazildi: ${legacy.attendance.length} davomat, ${legacy.auditLogs.length} audit yozuvi.`,
  );
}

/** 2-sxemadan (yadro — bitta JSON) 3-sxemaga: har bir yozuv alohida qator. Bitta tranzaksiyada. */
async function migrateToRows(store: Backend) {
  const snap = await store.load(1);
  if (!snap.core || snap.schema >= SCHEMA_VERSION) return;
  const core = normalizeDatabase(JSON.parse(snap.core) as Database);
  const rows = allCoreRows(core);
  await store.write({ ...emptyDelta(new Date().toISOString()), core: CORE_MARKER, rowUpserts: rows, schema: SCHEMA_VERSION });
  if (snap.core.length > 100_000)
    console.log(`Yadro qatorlarga ko‘chirildi: ${rows.length} qator (${(snap.core.length / 1e6).toFixed(1)} MB JSON o‘rniga).`);
}
/** 3-sxemada app_state faqat belgi — ma’lumot core_rows jadvalida. */
const CORE_MARKER = JSON.stringify({ storage: "core_rows", schema: SCHEMA_VERSION });
const emptyDelta = (now: string): Delta => ({
  now,
  attendanceUpserts: [],
  attendanceDeletes: [],
  auditInserts: [],
  mediaUpserts: [],
  mediaDeletes: [],
  queueUpserts: [],
  queueDeletes: [],
});

async function initialize(): Promise<Database> {
  const store = connect();
  await store.init();
  const snap = await store.load(1);
  if (!snap.core) {
    const seed = normalizeDatabase(await createSeed());
    await store.insertInitial(JSON.stringify(coreSnapshot(seed)), SCHEMA_VERSION);
  } else if (snap.schema < 2 && store instanceof SqliteBackend) {
    const legacy = normalizeDatabase(JSON.parse(snap.core) as Database);
    migrateLegacy(store.db, legacy);
  }
  await migrateToRows(store);

  const loaded = await loadFromDisk();
  // Bir martalik tozalash va bootstrap (demo yozuvlar, egasi yo‘q kompaniya, super admin).
  if (await bootstrap(loaded)) await persist(loaded);
  state = loaded;
  console.log(`Ma’lumotlar bazasi: ${store.label}`);
  return loaded;
}

async function bootstrap(current: Database) {
  const removed = purgeLegacyDemoData(current);
  let changed = removed > 0;
  if (!current.users.some((user) => user.role !== "SUPER_ADMIN")) {
    const seed = await createSeed();
    if (seed.users.length) {
      const orphan = current.companies[0];
      if (orphan && seed.companies[0]) {
        for (const user of seed.users)
          if (user.companyId === seed.companies[0].id) user.companyId = orphan.id;
        orphan.name = seed.companies[0].name;
        orphan.ownerName = seed.companies[0].ownerName;
      } else current.companies.push(...seed.companies);
      current.users.push(
        ...seed.users.filter((user) => !current.users.some((existing) => existing.email === user.email)),
      );
      changed = true;
    }
  }
  const superEmail = process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const superPassword = process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD;
  if (
    superEmail &&
    superPassword &&
    superPassword.length >= 10 &&
    !current.users.some((user) => user.role === "SUPER_ADMIN") &&
    !current.users.some((user) => user.email === superEmail)
  ) {
    current.users.push(
      await createUser({
        name: "Staffora Super Admin",
        email: superEmail,
        password: superPassword,
        role: "SUPER_ADMIN",
      }),
    );
    console.log(`Super admin yaratildi: ${superEmail}`);
    changed = true;
  }
  if (removed > 0) console.log(`Eski demo ma’lumotlar olib tashlandi: ${removed} ta yozuv.`);
  return changed;
}

async function ensureLoaded() {
  if (state) return state;
  loading ||= initialize().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/* ----------------------------------------------------------- saqlash --- */

/** Yadro: katta/o‘sib boruvchi to‘plamlar va rasmlarsiz. */
function coreSnapshot(db: Database) {
  return {
    ...db,
    attendance: [],
    auditLogs: [],
    photoQueue: [],
    employees: db.employees.map((e) => (e.photoDataUrl ? { ...e, photoDataUrl: undefined } : e)),
    users: db.users.map((u) => (u.photoDataUrl ? { ...u, photoDataUrl: undefined } : u)),
  };
}

function trimCollections(db: Database) {
  if (db.auditLogs.length > AUDIT_MEMORY_LIMIT) db.auditLogs.length = AUDIT_MEMORY_LIMIT;
  if (db.notifications.length > NOTIFICATIONS_PER_COMPANY * 2) {
    // Kompaniya bildirishnomalari: oxirgi 500 tasi; xodimning shaxsiy xabarlari: oxirgi 50 tasi.
    const perCompany = new Map<string, number>();
    const perEmployee = new Map<string, number>();
    db.notifications = db.notifications.filter((item) => {
      const map = item.employeeId ? perEmployee : perCompany;
      const key = item.employeeId || item.companyId;
      const n = (map.get(key) || 0) + 1;
      map.set(key, n);
      return n <= (item.employeeId ? 50 : NOTIFICATIONS_PER_COMPANY);
    });
  }
  if (db.photoQueue.length > PHOTO_QUEUE_LIMIT)
    db.photoQueue = db.photoQueue.slice(db.photoQueue.length - PHOTO_QUEUE_LIMIT);
  if (db.syncJobs.length > 300) db.syncJobs = db.syncJobs.slice(0, 300);
  if (db.clientLogs.length > 500) db.clientLogs = db.clientLogs.slice(0, 500);
  // Mobil: muddati 30 kundan oshgan (yoki bekor qilingan) sessiya va kodlar tozalanadi.
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  if (db.mobileSessions.length > 200)
    db.mobileSessions = db.mobileSessions.filter((s) => s.expiresAt > cutoff && !(s.revokedAt && s.revokedAt < cutoff));
  if (db.mobileActivationCodes.length > 200)
    db.mobileActivationCodes = db.mobileActivationCodes.filter((c) => c.expiresAt > cutoff);
  if (db.lateNotices.length > 5000) db.lateNotices = db.lateNotices.slice(0, 5000);
  // Platforma: yopilgan incidentlar va tugagan ko‘rish sessiyalari cheklanadi (eng yangilari qoladi).
  if (db.platformIncidents.length > 500) db.platformIncidents = db.platformIncidents.filter((i, index) => i.status !== "RESOLVED" || index < 300);
  if (db.previewSessions.length > 500) db.previewSessions = db.previewSessions.filter((p, index) => p.status === "ACTIVE" || p.status === "PENDING_APPROVAL" || index < 300);
  if (db.backupRecords.length > 200) db.backupRecords = db.backupRecords.slice(0, 200);
  if (db.attendanceCorrections.length > 20000) db.attendanceCorrections = db.attendanceCorrections.slice(0, 20000);
  if (db.sentGreetings.length > 5000) db.sentGreetings = db.sentGreetings.slice(-3000);
  // Tugallanmagan anketalar 14 kundan keyin o‘chadi; ko‘rib chiqilganlar tarixda qoladi.
  if (db.registrations.length > 200) {
    const cutoff = new Date(Date.now() - 14 * 86_400_000).toISOString();
    db.registrations = db.registrations.filter((r) => r.status !== "DRAFT" || r.updatedAt > cutoff);
  }
  if (db.integrationConflicts.length > 1000)
    db.integrationConflicts = db.integrationConflicts.filter(
      (c, index) => c.status === "OPEN" || index < 500,
    );
  if (db.channelPosts.length > CHANNEL_POSTS_LIMIT)
    db.channelPosts = db.channelPosts.slice(db.channelPosts.length - CHANNEL_POSTS_LIMIT);
}

/** Xotiradagi holatni bazaga yozadi — faqat o‘zgargan qismlar, bitta tranzaksiyada. */
async function persist(db: Database) {
  trimCollections(db);
  const now = new Date().toISOString();

  // Yadro: faqat o‘zgargan qatorlar
  const rowChanges: RowChange[] = [];
  const rowDeletes = diffCore(db, (row) => rowChanges.push(row));
  const rowUpserts = rowChanges.map((row): CoreRow => [row.collection, row.id, row.json]);

  // Davomat: yangi yoki o‘zgargan (updatedAt) qatorlar va o‘chirilganlar
  const attendanceUpserts: Attendance[] = [];
  let knownAttendance = 0;
  for (const record of db.attendance) {
    const saved = persistedAttendance.get(record.id);
    if (saved !== undefined) knownAttendance += 1;
    if (saved !== record.updatedAt) attendanceUpserts.push(record);
  }
  const attendanceDeletes: string[] = [];
  // Saqlanganlarning hammasi xotirada bo‘lsa — o‘chirilgan qator yo‘q. Aks holda (kam) to‘liq solishtiriladi:
  // ilgari har yozuvda 100 000+ ID’li to‘plam qurilardi (har «keldi»da ~50 ms va katta GC bosimi).
  if (knownAttendance !== persistedAttendance.size) {
    const currentAttendance = new Set<string>();
    for (const record of db.attendance) currentAttendance.add(record.id);
    for (const id of persistedAttendance.keys()) if (!currentAttendance.has(id)) attendanceDeletes.push(id);
  }

  const auditInserts = db.auditLogs.filter((log) => !persistedAudit.has(log.id));

  const mediaUpserts: [string, string][] = [];
  const currentMedia = new Set<string>();
  const checkMedia = (key: string, photo?: string) => {
    if (!photo) return;
    currentMedia.add(key);
    if (persistedMedia.get(key) !== photo) mediaUpserts.push([key, photo]);
  };
  for (const e of db.employees) checkMedia(`employee:${e.id}`, e.photoDataUrl);
  for (const u of db.users) checkMedia(`user:${u.id}`, u.photoDataUrl);
  const mediaDeletes = [...persistedMedia.keys()].filter((key) => !currentMedia.has(key));

  const queueUpserts = db.photoQueue.filter((job) => persistedQueue.get(job.id) !== queueStamp(job));
  const currentQueue = new Set(db.photoQueue.map((job) => job.id));
  const queueDeletes = [...persistedQueue.keys()].filter((id) => !currentQueue.has(id));

  if (
    !rowUpserts.length &&
    !rowDeletes.length &&
    !attendanceUpserts.length &&
    !attendanceDeletes.length &&
    !auditInserts.length &&
    !mediaUpserts.length &&
    !mediaDeletes.length &&
    !queueUpserts.length &&
    !queueDeletes.length
  )
    return;

  const delta: Delta = {
    now,
    rowUpserts,
    rowDeletes,
    attendanceUpserts,
    attendanceDeletes,
    auditInserts,
    mediaUpserts,
    mediaDeletes,
    queueUpserts,
    queueDeletes,
  };
  await connect().write(delta);

  // Tranzaksiya muvaffaqiyatli — "diskdagi holat"ni yangilaymiz.
  for (const row of rowChanges) saveRow(row.collection, row.id, { json: row.json, seen: generation, head: row.head, lines: row.lines });
  for (const [collection, id] of rowDeletes) savedRows.get(collection)?.delete(id);
  for (const a of attendanceUpserts) persistedAttendance.set(a.id, a.updatedAt);
  for (const id of attendanceDeletes) persistedAttendance.delete(id);
  for (const log of auditInserts) persistedAudit.add(log.id);
  if (persistedAudit.size > AUDIT_MEMORY_LIMIT * 4) {
    persistedAudit.clear();
    for (const log of db.auditLogs) persistedAudit.add(log.id);
  }
  for (const [key, data] of mediaUpserts) persistedMedia.set(key, data);
  for (const key of mediaDeletes) persistedMedia.delete(key);
  for (const job of queueUpserts) persistedQueue.set(job.id, queueStamp(job));
  for (const id of queueDeletes) persistedQueue.delete(id);
}

/* --------------------------------------------------------- API qatlami --- */

/** Xotiradagi joriy holat. Qaytgan obyektlarni o‘zgartirmang — faqat updateDb ichida. */
export async function readDb(): Promise<Database> {
  return ensureLoaded();
}

/** Yuklangan bo‘lsa — xotiradagi holat (sinxron; yuklanmagan bo‘lsa undefined). Faqat o‘qish uchun. */
export function peekDb(): Database | undefined {
  return state;
}

/** Ma’lumot o‘zgarganda oshadi — hisoblangan indekslar keshini bekor qilish uchun. */
export function dataVersion() {
  return version;
}

type Job = {
  operation: (database: Database) => unknown;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};
const pending: Job[] = [];
let draining: Promise<void> | undefined;

export function updateDb<T>(operation: (database: Database) => T | Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    pending.push({ operation, resolve: resolve as (value: unknown) => void, reject });
    kick();
  });
}

function kick() {
  if (draining) return;
  draining = drain().finally(() => {
    draining = undefined;
    // Partiya tugayotgan paytda kelgan yozuvlar navbatda qolib ketmasin.
    if (pending.length) kick();
  });
}

async function drain() {
  let db: Database;
  try {
    db = await ensureLoaded();
  } catch (error) {
    for (const job of pending.splice(0)) job.reject(error);
    return;
  }
  while (pending.length) {
    const batch = pending.splice(0, BATCH_SIZE);
    let done: { job: Job; value: unknown }[] = [];
    for (const job of batch) {
      try {
        const value = await job.operation(db);
        done.push({ job, value });
        version += 1;
      } catch (error) {
        // Xato bergan amal xotirani qisman o‘zgartirgan bo‘lishi mumkin —
        // oxirgi saqlangan holatga qaytamiz va shu partiyadagi muvaffaqiyatli
        // amallarni qayta bajaramiz.
        db = await rollback();
        version += 1;
        const replayed: typeof done = [];
        for (const item of done) {
          try {
            item.value = await item.job.operation(db);
            replayed.push(item);
          } catch (replayError) {
            db = await rollback();
            item.job.reject(replayError);
          }
        }
        done = replayed;
        job.reject(error);
      }
    }
    try {
      await persist(db);
      for (const item of done) item.job.resolve(item.value);
    } catch (error) {
      console.error("Bazaga yozishda xato", error);
      db = await rollback();
      version += 1;
      for (const item of done) item.job.reject(error);
    }
  }
}

/**
 * Xotirani diskdagi oxirgi holatga qaytaradi. Arzon: yadro oxirgi saqlangan
 * JSON’dan tiklanadi, katta to‘plamlardan faqat o‘zgargan qatorlar qayta o‘qiladi.
 */
async function rollback(): Promise<Database> {
  if (!state) return (state = await loadFromDisk());
  const store = connect();
  // O‘zgarmagan qatorlar xotiradagi obyekt bilan qoladi, o‘zgarganlari diskdagi JSON’dan tiklanadi.
  const reuse = new Map<string, Map<string, unknown>>();
  diffCore(
    state,
    () => undefined,
    (collection, id, item) => {
      let items = reuse.get(collection);
      if (!items) reuse.set(collection, (items = new Map()));
      items.set(id, item);
    },
  );
  const core = normalizeDatabase(assembleCore(reuse));
  for (const employee of core.employees) {
    const photo = persistedMedia.get(`employee:${employee.id}`);
    if (photo) employee.photoDataUrl = photo;
  }
  for (const user of core.users) {
    const photo = persistedMedia.get(`user:${user.id}`);
    if (photo) user.photoDataUrl = photo;
  }

  const attendance: Attendance[] = [];
  const seen = new Set<string>();
  for (const record of state.attendance) {
    const saved = persistedAttendance.get(record.id);
    if (saved === undefined) continue; // saqlanmagan yangi qator
    seen.add(record.id);
    if (saved === record.updatedAt) attendance.push(record);
    else {
      const payload = await store.readAttendance(record.id);
      if (payload) attendance.push(JSON.parse(payload) as Attendance);
    }
  }
  // Xotiradan o‘chirilgan, lekin diskda bor qatorlar
  for (const id of persistedAttendance.keys())
    if (!seen.has(id)) {
      const payload = await store.readAttendance(id);
      if (payload) attendance.push(JSON.parse(payload) as Attendance);
    }

  const photoQueue: PhotoJob[] = [];
  const queueById = new Map(state.photoQueue.map((job) => [job.id, job]));
  for (const id of persistedQueue.keys()) {
    const current = queueById.get(id);
    if (current && queueStamp(current) === persistedQueue.get(id)) photoQueue.push(current);
    else {
      const payload = await store.readQueue(id);
      if (payload) photoQueue.push(JSON.parse(payload) as PhotoJob);
    }
  }

  const auditLogs = state.auditLogs.filter((log) => persistedAudit.has(log.id));
  // Mavjud havolani saqlaymiz (readDb chaqirganlar ham yangi holatni ko‘radi).
  Object.assign(state, core, { attendance, photoQueue, auditLogs });
  return state;
}

/** Navbatdagi barcha yozuvlar diskka tushguncha kutadi (to‘xtatishdan oldin). */
export async function flushDb() {
  while (draining || pending.length) {
    if (draining) await draining;
    else await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Baza holati: health-check uchun (qulf kutilayotganda «starting»). */
export function databaseStatus() {
  return { kind: backend?.kind || (process.env.DATABASE_URL ? "postgres" : "sqlite"), waiting: PostgresBackend.waitingForLock, ready: Boolean(state) };
}

/** Bazani yopadi (testlar va to‘xtatish uchun): navbatni yozib bo‘lib, ulanishni bo‘shatadi. */
export async function closeDb() {
  await flushDb();
  await backend?.close();
  backend = undefined;
  state = undefined;
  loading = undefined;
}

/** Hujjat fayllari (document_files) — joriy bazada (SQLite yoki PostgreSQL). */
export async function documentFiles() {
  await ensureLoaded();
  return connect();
}

/** Platforma jurnallari uchun SQL (platform_* jadvallari, lib/backend.ts → PLATFORM_DDL). */
export async function opsStore() {
  await ensureLoaded();
  return connect();
}

export async function checkDatabaseHealth() {
  await ensureLoaded();
  return connect().health();
}

/** Audit jurnalining to‘liq tarixi (xotirada faqat oxirgilari saqlanadi). */
export async function queryAuditLogs(
  companyId: string,
  options: { entityId?: string; limit?: number } = {},
): Promise<AuditLog[]> {
  await ensureLoaded();
  await flushDb();
  const limit = Math.min(1000, Math.max(1, options.limit || 300));
  const rows = await connect().queryAudit(companyId, options.entityId, limit);
  return rows.map((payload) => JSON.parse(payload) as AuditLog);
}

/* ------------------------------------------------ o‘qish uchun indekslar --- */

export type DataIndexes = {
  attendanceByKey: Map<string, Attendance>;
  attendanceByEmployee: Map<string, Attendance[]>;
  approvedLeaveByEmployee: Map<string, LeaveRequest[]>;
};
/** Indekslangan davomat qatori: qaysi kalit ostida turgani va oxirgi ko‘rilgan avlod. */
type IndexEntry = { employeeId: string; date: string; seen: number };
type IndexState = { db: Database; version: number; gen: number; value: DataIndexes; entries: Map<Attendance, IndexEntry> };
let indexState: IndexState | undefined;
const attendanceKey = (record: { employeeId: string; date: string }) => `${record.employeeId}|${record.date}`;

function approvedLeaves(db: Database) {
  const approvedLeaveByEmployee = new Map<string, LeaveRequest[]>();
  for (const leave of db.leaveRequests) {
    if (leave.status !== "APPROVED") continue;
    const list = approvedLeaveByEmployee.get(leave.employeeId);
    if (list) list.push(leave);
    else approvedLeaveByEmployee.set(leave.employeeId, [leave]);
  }
  return approvedLeaveByEmployee;
}

function rebuildIndexes(db: Database): DataIndexes {
  const entries = new Map<Attendance, IndexEntry>();
  const attendanceByKey = new Map<string, Attendance>();
  const attendanceByEmployee = new Map<string, Attendance[]>();
  for (const record of db.attendance) {
    entries.set(record, { employeeId: record.employeeId, date: record.date, seen: 0 });
    attendanceByKey.set(attendanceKey(record), record);
    const list = attendanceByEmployee.get(record.employeeId);
    if (list) list.push(record);
    else attendanceByEmployee.set(record.employeeId, [record]);
  }
  const value = { attendanceByKey, attendanceByEmployee, approvedLeaveByEmployee: approvedLeaves(db) };
  indexState = { db, version, gen: 0, value, entries };
  return value;
}

/**
 * Faqat o‘zgargan davomat qatorlari qayta indekslanadi. Ilgari har yozuvdan (har «keldi»dan) keyin
 * butun davomat (100 000+ qator) noldan qurilardi — ~0.6 s server to‘xtab qolardi; endi bir o‘tish
 * (obyekt bo‘yicha Map, satr kalit yasalmaydi) va faqat yangi/o‘chirilgan qatorlar.
 * Ro‘yxatlar copy-on-write: oldin olingan massiv o‘zgarmaydi (qo‘llovchi kod uchun xavfsiz).
 * Qatorning xodimi yoki sanasi joyida o‘zgarsa yoki o‘zgarish juda ko‘p bo‘lsa — to‘liq qayta quriladi.
 */
function refreshIndexes(state: IndexState, db: Database): DataIndexes {
  const gen = ++state.gen;
  const added: Attendance[] = [];
  let marked = 0;
  for (const record of db.attendance) {
    const entry = state.entries.get(record);
    if (!entry) {
      added.push(record);
      continue;
    }
    if (entry.employeeId !== record.employeeId || entry.date !== record.date) return rebuildIndexes(db);
    if (entry.seen !== gen) {
      entry.seen = gen;
      marked += 1;
    }
  }
  const removedCount = state.entries.size - marked;
  const changes = added.length + removedCount;
  if (changes > 2_000 && changes > db.attendance.length / 10) return rebuildIndexes(db);

  const { attendanceByKey, attendanceByEmployee } = state.value;
  if (removedCount > 0) {
    const removed = new Set<Attendance>();
    const missingKeys = new Set<string>();
    const affected = new Set<string>();
    for (const [record, entry] of state.entries) {
      if (entry.seen === gen) continue;
      removed.add(record);
      affected.add(entry.employeeId);
      const key = attendanceKey(entry);
      if (attendanceByKey.get(key) === record) {
        attendanceByKey.delete(key);
        missingKeys.add(key);
      }
    }
    for (const record of removed) state.entries.delete(record);
    for (const employeeId of affected) {
      const next = (attendanceByEmployee.get(employeeId) || []).filter((record) => !removed.has(record));
      if (next.length) attendanceByEmployee.set(employeeId, next);
      else attendanceByEmployee.delete(employeeId);
      // Bir kalitda ikki qator bo‘lgan bo‘lsa (eski xato), qolgani kalitga qaytadi — oxirgisi ustun, xuddi to‘liq qurishdagidek.
      for (const record of next) if (missingKeys.has(attendanceKey(record))) attendanceByKey.set(attendanceKey(record), record);
    }
  }
  if (added.length) {
    const grouped = new Map<string, Attendance[]>();
    for (const record of added) {
      state.entries.set(record, { employeeId: record.employeeId, date: record.date, seen: gen });
      attendanceByKey.set(attendanceKey(record), record);
      const list = grouped.get(record.employeeId);
      if (list) list.push(record);
      else grouped.set(record.employeeId, [record]);
    }
    for (const [employeeId, list] of grouped) attendanceByEmployee.set(employeeId, [...(attendanceByEmployee.get(employeeId) || []), ...list]);
  }
  // Ta’tillar kam — holati joyida o‘zgaradi (tasdiqlash), shuning uchun har safar qayta yig‘iladi.
  state.value.approvedLeaveByEmployee = approvedLeaves(db);
  state.version = version;
  return state.value;
}

/**
 * Tez qidirish uchun indekslar (xodim+sana → davomat va h.k.). Ma’lumot
 * o‘zgarganda faqat o‘zgargan qismi yangilanadi. Faqat o‘qish (GET) yo‘llarida ishlating.
 */
export function dataIndexes(db: Database): DataIndexes {
  const state = indexState;
  if (state && state.db === db && state.version === version) return state.value;
  if (!state || state.db !== db) return rebuildIndexes(db);
  return refreshIndexes(state, db);
}

/** Audit yozuvida biometrik ma’lumot va rasm saqlanmaydi (yuz vektori, Face ID namunalari, foto). */
const SENSITIVE_KEYS = new Set(["photoDataUrl", "descriptor", "samples", "lastDescriptor", "passwordHash", "appPasswordHash"]);
export function scrubSensitive(value: unknown, depth = 0): unknown {
  if (!value || typeof value !== "object" || depth > 4) return value;
  if (Array.isArray(value)) return value.map((item) => scrubSensitive(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>))
    if (!SENSITIVE_KEYS.has(key)) out[key] = scrubSensitive(item, depth + 1);
  return out;
}

/**
 * Xodim butunlay o‘chirilganda uning eski audit yozuvlaridan ham rasm va yuz
 * ma’lumotlari tozalanadi (voqealar tarixi qoladi, biometrika qolmaydi).
 */
export async function scrubAuditForEntities(companyId: string, entityIds: string[]) {
  if (!entityIds.length) return 0;
  await ensureLoaded();
  await flushDb();
  return connect().rewriteAudit(companyId, entityIds, (payload) => JSON.stringify(scrubSensitive(JSON.parse(payload))));
}

export function audit(
  companyId: string,
  actor: string,
  action: string,
  entity: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
): AuditLog {
  return {
    id: crypto.randomUUID(),
    companyId,
    actor,
    action,
    entity,
    entityId,
    before: scrubSensitive(before),
    after: scrubSensitive(after),
    createdAt: new Date().toISOString(),
  };
}
