import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { can, canAny } from "../../lib/permissions";
import { readDb, updateDb } from "../../lib/store";
import type { Database } from "../../lib/types";
import { ACTIONS, executeAction, type ActionContext } from "../ai/actions";
import { signSession } from "../auth";
import { pushCallLog, type McpIdentity } from "./tokens";

/*
 * Staffora MCP serveri — har so‘rovda token egasi uchun alohida quriladi (stateless).
 * Vositalar uch qatlamda:
 *   1) Tayyor amallar (Staffora AI bilan bir xil): xodim qidirish, davomat, ta’til, xabar…
 *   2) staffora_api_endpoints — panel API’sining to‘liq ro‘yxati (ruxsat etilgan qismi);
 *   3) staffora_api_request — istalgan panel amali, xuddi panelning o‘zidek: rol, modul,
 *      filial chegarasi va audit — hammasi oddiy API yo‘lidagi tekshiruvlardan o‘tadi.
 */

export type ApiRoute = { method: string; path: string };
export type McpRuntime = {
  /** Ichki API manzili, masalan http://127.0.0.1:4000 (staffora_api_request uchun). */
  internalBase: () => string;
  /** Express’dagi /api yo‘llari (bir marta hisoblanadi). */
  routes: () => ApiRoute[];
};

/* ------------------------------------------------------------- tayyor amallar --- */

const TOOL_INFO: Record<string, { title: string; description: string }> = {
  find_employees: { title: "Xodim qidirish", description: "Search employees by name, surname, employee number, internal ID or phone. Returns id, name, employeeNo, branch, position, status and today's attendance state. Use it first to get an employee id for other tools." },
  get_employee_profile: { title: "Xodim profili", description: "Full profile of one employee (employeeId = internal id or employee number): position, department, branch, schedule, today's attendance, this month's totals and the last 7 attendance records. Optional date (YYYY-MM-DD)." },
  get_attendance_summary: { title: "Kunlik davomat", description: "Attendance summary for one day (default: today in Asia/Tashkent): total, present, in now, left, late, absent, on leave, day off, not yet started, attendance rate." },
  get_late_employees: { title: "Kechikkanlar", description: "Employees who were late on a day (default today), sorted by minutes late. Optional branchId." },
  get_absent_employees: { title: "Kelmaganlar", description: "Employees who did not come to work on a day (default today). Optional branchId." },
  get_branch_statistics: { title: "Filiallar statistikasi", description: "Per-branch attendance for a day: employees, present, in now, late, absent, rate." },
  get_weekly_summary: { title: "Haftalik hisobot", description: "Day-by-day attendance for the last N days (default 7) ending at `to` (default today) with totals." },
  get_month_late_ranking: { title: "Kechikish reytingi", description: "Employees ranked by total lateness in a month (YYYY-MM, default current month)." },
  get_pending_leave: { title: "Kutilayotgan ta’tillar", description: "Leave (vacation, sick leave, time off) requests waiting for a decision." },
  get_work_schedule: { title: "Ish grafiklari", description: "All work schedules with ids, type, grace minutes and per-weekday hours (day 0 = Sunday)." },
  list_branches: { title: "Filiallar", description: "Branches with ids, address, status and active employee count." },
  set_attendance: { title: "Kelish vaqtini kiritish", description: "Record or correct an employee's check-in (and optional check-out) time for a date (default today). Lateness is recalculated from the schedule. Closed payroll months and future dates are rejected." },
  set_checkout: { title: "Ketish vaqtini kiritish", description: "Record the time an employee left work. If no check-in exists for that date, pass checkIn too." },
  send_announcement: { title: "Xabar yuborish", description: "Send an announcement to all employees, to branches (names or ids) or to specific employees (ids/numbers). Delivered as in-app notification and push." },
  decide_leave: { title: "Ta’tilni tasdiqlash/rad etish", description: "Approve or reject a pending leave request (by leaveId, or the single pending request of employeeId). The employee is notified." },
  set_employee_salary: { title: "Oylikni belgilash", description: "Set an employee's base monthly salary in so'm. Sensitive: confirm the amount with the user first." },
  dismiss_employee: { title: "Ishdan bo‘shatish", description: "Dismiss an employee from a date with optional reason. Runs offboarding: revokes their app sessions and devices, closes pending requests. Irreversible from here — always confirm with the user first." },
  create_schedule: { title: "Grafik yaratish", description: "Create a work schedule (start/end HH:MM, work days 0-6 where 0 = Sunday, grace and break minutes)." },
  assign_employee_schedule: { title: "Grafik biriktirish", description: "Assign a work schedule (scheduleId) to an employee." },
  create_branch: { title: "Filial yaratish", description: "Create a branch with address, GPS coordinates, geofence radius (meters) and a default scheduleId." },
  update_branch: { title: "Filialni yangilash", description: "Update a branch's name, address, manager or status." },
  update_work_schedule: { title: "Ish vaqtini o‘zgartirish", description: "Change working hours from an effective date: clones the schedule with new hours for given weekdays and moves its branches to the new version." },
};

const DESTRUCTIVE = new Set(["dismiss_employee", "set_employee_salary", "update_work_schedule"]);

/* ------------------------------------------------------------ umumiy API --- */

/**
 * MCP orqali ochilmaydigan yo‘llar: kirish/parol/sessiya, MCP va OAuth boshqaruvi, platforma
 * (super admin), ochiq/Telegram/mobil kanallari va maxfiy kalitlar.
 */
const DENY_PREFIX = /^\/api\/(auth|mcp|oauth|super-admin|platform|corporate|telegram|mini|mobile|public|tiles?|media|file-link|manager-auth|leads?)(\/|$)/i;
const DENY_WORD = /(password|passcode|secret|token|credential|api-?key|2fa|totp|webauthn|sessions?|webhook|pairing|impersonat|preview)/i;
const SAFE_PATH = /^\/api\/[A-Za-z0-9\-._~/:%@]+$/;

export function apiPathAllowed(path: string, method: string, scope: McpIdentity["scope"]) {
  if (!SAFE_PATH.test(path) || path.includes("..") || path.includes("//")) return false;
  if (DENY_PREFIX.test(path) || DENY_WORD.test(path)) return false;
  if (scope === "read" && method !== "GET") return false;
  return true;
}

/** Express yo‘llar daraxtidan /api yo‘llarini yig‘adi (Express 4 ichki tuzilmasi). */
export function collectRoutes(app: { _router?: { stack: unknown[] } }): ApiRoute[] {
  type Layer = { route?: { path: unknown; methods: Record<string, boolean> }; name?: string; handle?: { stack?: Layer[] }; regexp?: RegExp & { fast_slash?: boolean } };
  const out = new Map<string, ApiRoute>();
  const mountOf = (layer: Layer) => {
    if (!layer.regexp || layer.regexp.fast_slash) return "";
    const match = layer.regexp.source.match(/^\^((?:\\\/[^\\?()|]+)+)\\\/\?\(\?=\\\/\|\$\)$/);
    return match ? match[1].replace(/\\\//g, "/") : "";
  };
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const path of (Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path]).filter((p): p is string => typeof p === "string"))
          for (const method of Object.keys(layer.route.methods).filter((m) => m !== "_all")) {
            const full = `${prefix}${path}`.replace(/\/+/g, "/");
            if (full.startsWith("/api/")) out.set(`${method.toUpperCase()} ${full}`, { method: method.toUpperCase(), path: full });
          }
      } else if (layer.handle?.stack) walk(layer.handle.stack, `${prefix}${mountOf(layer)}`);
    }
  };
  walk((app._router?.stack || []) as Layer[], "");
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

const MAX_RESPONSE_CHARS = 60_000;

/* --------------------------------------------------------------- server --- */

export function buildMcpServer(identity: McpIdentity, runtime: McpRuntime, clientName: string) {
  const { user, companyId, scope } = identity;
  const via = `${clientName} · MCP`;
  const server = new McpServer(
    { name: "staffora", title: "Staffora", version: "1.0.0", websiteUrl: "https://staffora.uz" },
    {
      instructions: [
        `You are connected to Staffora — an HR, attendance and payroll platform — as ${user.name} (${user.role}) of «${identity.companyName}».`,
        `Access: ${scope === "write" ? "read and write" : "read only"}. Everything runs with this user's own permissions; the server enforces them.`,
        "Dates are YYYY-MM-DD in the Asia/Tashkent time zone; 'today' means today there. Money is in Uzbek so'm.",
        "Prefer the ready tools (find_employees, get_attendance_summary, send_announcement, …). For anything else, call staffora_api_endpoints to discover the panel API and then staffora_api_request.",
        "Before changing data (salary, dismissal, attendance, announcements to many people) state exactly what will change and get the user's confirmation. Reply in the user's language (often Uzbek or Russian).",
      ].join("\n"),
    },
  );

  const actionContext = (db: Database): ActionContext => ({
    db,
    companyId,
    userId: user.id,
    userName: `${user.name} (${via})`,
    role: user.role,
    branchScope: user.role === "BRANCH_MANAGER" ? new Set(user.branchIds || []) : null,
  });

  const log = (db: Database, tool: string, write: boolean, started: number, error?: string, summary?: string) =>
    pushCallLog(db, { companyId, userId: user.id, tokenId: identity.token.id, client: clientName, tool, write, ok: !error, error: error?.slice(0, 300), summary: summary?.slice(0, 200), durationMs: Date.now() - started });

  const text = (value: unknown, isError = false): CallToolResult => {
    const body = typeof value === "string" ? value : JSON.stringify(value, null, 1);
    return { content: [{ type: "text", text: body.length > MAX_RESPONSE_CHARS ? `${body.slice(0, MAX_RESPONSE_CHARS)}\n…(qisqartirildi)` : body }], ...(isError ? { isError: true } : {}) };
  };
  const failure = (error: unknown) => {
    if ((error as { name?: string }).name === "ZodError") {
      const issues = ((error as { issues?: { path: (string | number)[]; message: string }[] }).issues || []).map((i) => `${i.path.join(".") || "input"}: ${i.message}`);
      return `Invalid arguments — ${issues.join("; ")}`;
    }
    return error instanceof Error ? error.message : "Kutilmagan xatolik.";
  };

  /* 1) Tayyor amallar — foydalanuvchi roliga ruxsat etilganlari. */
  for (const [name, definition] of Object.entries(ACTIONS)) {
    const permissions = Array.isArray(definition.permission) ? definition.permission : [definition.permission];
    if (!canAny(user.role, permissions)) continue;
    const write = definition.level !== "READ";
    if (write && scope !== "write") continue;
    const info = TOOL_INFO[name] || { title: name, description: name.replace(/_/g, " ") };
    server.registerTool(
      name,
      {
        title: info.title,
        description: info.description,
        inputSchema: definition.schema as z.AnyZodObject,
        annotations: { title: info.title, readOnlyHint: !write, destructiveHint: DESTRUCTIVE.has(name), idempotentHint: !write, openWorldHint: false },
      },
      async (args: Record<string, unknown>) => {
        const started = Date.now();
        try {
          if (!write) {
            const db = await readDb();
            const result = executeAction(name, args, actionContext(db));
            void updateDb((next) => log(next, name, false, started)).catch(() => undefined);
            return text(result);
          }
          const result = await updateDb((db) => {
            const value = executeAction(name, args, actionContext(db));
            log(db, name, true, started, undefined, (value as { message?: string })?.message);
            return value;
          });
          return text(result);
        } catch (error) {
          const message = failure(error);
          void updateDb((next) => log(next, name, write, started, message)).catch(() => undefined);
          return text(message, true);
        }
      },
    );
  }

  /* 2) Kim ulangan va nima mumkin. */
  server.registerTool(
    "staffora_overview",
    {
      title: "Ulanish haqida",
      description: "Who is connected (user, role, company), granted access level, permissions, today's date in Asia/Tashkent and which tool families are available. Call this first if unsure.",
      inputSchema: z.object({}),
      annotations: { title: "Ulanish haqida", readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const db = await readDb();
      const company = db.companies.find((c) => c.id === companyId);
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());
      const permissions = ["dashboard.view", "employees.view", "employees.edit", "attendance.view", "attendance.edit", "leave.view", "leave.approve", "payroll.view", "payroll.edit", "announcements.create", "reports.view", "org.view", "branches.edit", "settings.manage"].filter((p) => can(user.role, p));
      return text({
        user: { name: user.name, email: user.email, role: user.role },
        company: { name: company?.name, plan: company?.plan, timezone: company?.timezone || "Asia/Tashkent" },
        access: scope,
        today,
        permissions,
        branchScope: user.role === "BRANCH_MANAGER" ? (user.branchIds || []).map((id) => db.branches.find((b) => b.id === id)?.name || id) : "all branches",
        counts: {
          employees: db.employees.filter((e) => e.companyId === companyId && e.status === "ACTIVE").length,
          branches: db.branches.filter((b) => b.companyId === companyId).length,
        },
        tips: "Use find_employees to resolve people, staffora_api_endpoints + staffora_api_request for anything not covered by a ready tool.",
      });
    },
  );

  /* 3) Panel API katalogi. */
  server.registerTool(
    "staffora_api_endpoints",
    {
      title: "Panel API ro‘yxati",
      description: "List Staffora panel API endpoints this connection may call (method + path, `:param` = path parameter). Optional `search` filters by path text, e.g. 'payroll', 'leave', 'employees'. GET endpoints only when access is read-only.",
      inputSchema: z.object({ search: z.string().trim().max(60).optional() }),
      annotations: { title: "Panel API ro‘yxati", readOnlyHint: true, openWorldHint: false },
    },
    async ({ search }: { search?: string }) => {
      const needle = search?.toLowerCase();
      const rows = runtime.routes().filter((r) => apiPathAllowed(r.path.replace(/:\w+/g, "x"), r.method, scope) && (!needle || r.path.toLowerCase().includes(needle)));
      return text({ count: rows.length, endpoints: rows.map((r) => `${r.method} ${r.path}`) });
    },
  );

  /* 4) Istalgan panel amali — oddiy API orqali (barcha tekshiruvlar bilan). */
  server.registerTool(
    "staffora_api_request",
    {
      title: "Panel API so‘rovi",
      description:
        "Call any Staffora panel API endpoint as the connected user — the same requests the web panel makes, with the same permission, module and branch checks and audit logging. `path` must start with /api/ (fill path params), `query` for query string, `body` as JSON for POST/PUT/PATCH. Validation errors explain which field is wrong. Use staffora_api_endpoints to discover paths.",
      inputSchema: z.object({
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
        path: z.string().trim().min(5).max(300),
        query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        body: z.unknown().optional(),
      }),
      annotations: { title: "Panel API so‘rovi", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ method, path, query, body }: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; query?: Record<string, string | number | boolean>; body?: unknown }) => {
      const started = Date.now();
      const write = method !== "GET";
      const tool = `${method} ${path.split("?")[0]}`;
      if (!apiPathAllowed(path.split("?")[0], method, scope)) {
        const message = scope === "read" && write ? "Bu ulanish faqat o‘qish uchun — o‘zgartirish taqiqlangan." : "Bu yo‘l MCP orqali ochilmaydi (kirish, parol, kalitlar va platforma boshqaruvi).";
        void updateDb((next) => log(next, tool, write, started, message)).catch(() => undefined);
        return text(message, true);
      }
      const qs = query && Object.keys(query).length ? `?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString()}` : "";
      const session = signSession({ userId: user.id, companyId, name: user.name, email: user.email, role: user.role, via }, 120);
      try {
        const response = await fetch(`${runtime.internalBase()}${path}${qs}`, {
          method,
          headers: { Authorization: `Bearer ${session}`, Accept: "application/json", ...(write ? { "Content-Type": "application/json" } : {}), "X-Staffora-Via": "mcp" },
          ...(write && body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(30_000),
        });
        const type = response.headers.get("content-type") || "";
        const payload = type.includes("json") ? await response.json().catch(() => null) : type.startsWith("text/") ? (await response.text()).slice(0, MAX_RESPONSE_CHARS) : { file: true, contentType: type, bytes: Number(response.headers.get("content-length") || 0), note: "Binary file (Excel/PDF). Open it in the Staffora panel." };
        const ok = response.ok;
        const message = ok ? undefined : (payload as { message?: string } | null)?.message || `HTTP ${response.status}`;
        void updateDb((next) => log(next, tool, write, started, message)).catch(() => undefined);
        return text({ status: response.status, ok, data: payload }, !ok);
      } catch (error) {
        const message = failure(error);
        void updateDb((next) => log(next, tool, write, started, message)).catch(() => undefined);
        return text(message, true);
      }
    },
  );

  return server;
}

/** Panelda ko‘rsatish uchun: shu foydalanuvchiga ochiq bo‘ladigan tayyor vositalar. */
export function toolCatalog(role: McpIdentity["user"]["role"], scope: McpIdentity["scope"]) {
  return Object.entries(ACTIONS)
    .filter(([, d]) => canAny(role, Array.isArray(d.permission) ? d.permission : [d.permission]))
    .map(([name, d]) => ({ name, title: TOOL_INFO[name]?.title || name, write: d.level !== "READ", available: d.level === "READ" || scope === "write" }));
}
