import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import {
  AlertOctagon,
  Archive,
  BarChart3,
  Bell,
  Blocks,
  Bug,
  Building2,
  ChevronDown,
  CircleGauge,
  Code2,
  ClipboardCheck,
  Cpu,
  CreditCard,
  Database,
  FileSignature,
  FileText,
  Flag,
  HardDrive,
  History,
  KeyRound,
  Languages,
  LayoutDashboard,
  LifeBuoy,
  ListChecks,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  MonitorSmartphone,
  Package,
  Plug,
  Receipt,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  Tag,
  UserCog,
  Users,
  Webhook,
  X,
  Sparkles,
  BriefcaseBusiness,
} from "lucide-react";
import { api } from "../../api";
import { Logo } from "../../components/Logo";
import { useAuth } from "../../auth";
import { useTheme } from "../../theme";
import { PlatformProvider, ReauthProvider, Skeleton, usePlatform } from "./kit";
import type { PlatformPermission } from "@/lib/platform/permissions";
import "../../superadmin.css";

/*
 * Super Admin Control Center qobig‘i: guruhlangan, yig‘iladigan sidebar (ruxsatga qarab),
 * faol yo‘l belgisi, badge’lar (murojaatlar, incidentlar, yangi xatolar), mobil — chiquvchi menyu.
 * Sahifalar kerak bo‘lganda yuklanadi (lazy) — birinchi ochilish tez.
 */

const pages = {
  overview: lazy(() => import("./Overview")),
  companies: lazy(() => import("./Companies")),
  company: lazy(() => import("./CompanyDetail")),
  people: lazy(() => import("./People")),
  business: lazy(() => import("./Business")),
  platform: lazy(() => import("./PlatformPages")),
  operations: lazy(() => import("./Operations")),
  comms: lazy(() => import("./Communication")),
  security: lazy(() => import("./Security")),
  system: lazy(() => import("./SystemPages")),
  ai: lazy(() => import("./AiControl")),
  corporate: lazy(() => import("./CorporateAccounts")),
};
type PageModule = keyof typeof pages;

type NavItem = { path: string; label: string; icon: ComponentType<{ size?: number }>; perm: PlatformPermission | PlatformPermission[]; module: PageModule; view: string; badge?: "tickets" | "incidents" | "errors" | "approvals" };
type NavGroup = { key: string; label: string; dev?: boolean; items: NavItem[] };

/*
 * Ikki rejim:
 *   Boshqaruv — har kuni ko‘riladigan narsalar: statistika, kompaniyalar, biznes, mijozlar va Staffora AI;
 *   Dasturchilar — texnik bo‘limlar: monitoring, xatolar, incidentlar, integratsiyalar, xavfsizlik, tizim.
 * Yuqoridagi almashtirgich bitta bosishda o‘tkazadi va qaytaradi (yo‘llar o‘zgarmagan).
 */
export const NAV: NavGroup[] = [
  {
    key: "overview",
    label: "Asosiy",
    items: [
      { path: "", label: "Dashboard", icon: LayoutDashboard, perm: "dashboard.read", module: "overview", view: "dashboard" },
      { path: "analytics", label: "Analitika", icon: BarChart3, perm: "analytics.read", module: "overview", view: "analytics" },
    ],
  },
  {
    key: "org",
    label: "Tashkilotlar",
    items: [
      { path: "companies", label: "Kompaniyalar", icon: Building2, perm: "companies.read", module: "companies", view: "list", badge: "approvals" },
      { path: "onboarding", label: "Onboarding", icon: ListChecks, perm: "companies.read", module: "companies", view: "onboarding" },
      { path: "users", label: "Foydalanuvchilar", icon: Users, perm: "users.read", module: "people", view: "users" },
      { path: "leaders", label: "Rahbarlar", icon: UserCog, perm: "users.read", module: "people", view: "leaders" },
      { path: "corporate", label: "Corporate hisoblar", icon: BriefcaseBusiness, perm: "users.read", module: "corporate", view: "accounts" },
      { path: "archived", label: "Arxiv", icon: Archive, perm: "companies.read", module: "companies", view: "archived" },
    ],
  },
  {
    key: "clients",
    label: "Mijozlar",
    items: [
      { path: "ai", label: "Staffora AI", icon: Sparkles, perm: ["settings.read", "support.read"], module: "ai", view: "overview" },
      { path: "leads", label: "Demo so‘rovlari", icon: Send, perm: "companies.read", module: "comms", view: "leads" },
      { path: "support", label: "Murojaatlar", icon: LifeBuoy, perm: "support.read", module: "comms", view: "support", badge: "tickets" },
      { path: "notifications", label: "Bildirishnomalar", icon: Bell, perm: "notifications.read", module: "comms", view: "notifications" },
      { path: "bulk", label: "Ommaviy xabarlar", icon: Megaphone, perm: "notifications.read", module: "comms", view: "bulk" },
    ],
  },
  {
    key: "business",
    label: "Biznes",
    items: [
      { path: "plans", label: "Tariflar", icon: Package, perm: "subscriptions.read", module: "business", view: "plans" },
      { path: "subscriptions", label: "Obunalar", icon: CreditCard, perm: "subscriptions.read", module: "business", view: "subscriptions" },
      { path: "billing", label: "Hisob-kitob", icon: Receipt, perm: "billing.read", module: "business", view: "billing" },
      { path: "promos", label: "Promo kodlar", icon: Tag, perm: "promos.manage", module: "business", view: "promos" },
      { path: "contracts", label: "Shartnomalar", icon: FileSignature, perm: "contracts.read", module: "business", view: "contracts" },
      { path: "modules", label: "Modullar", icon: Blocks, perm: "companies.read", module: "platform", view: "modules" },
    ],
  },
  {
    key: "ops",
    label: "Holat",
    dev: true,
    items: [
      { path: "monitoring", label: "Monitoring", icon: CircleGauge, perm: "monitoring.read", module: "operations", view: "monitoring" },
      { path: "errors", label: "Xatolar", icon: Bug, perm: "monitoring.read", module: "operations", view: "errors", badge: "errors" },
      { path: "incidents", label: "Incidentlar", icon: AlertOctagon, perm: "monitoring.read", module: "operations", view: "incidents", badge: "incidents" },
      { path: "jobs", label: "Fon ishlari", icon: Cpu, perm: "monitoring.read", module: "operations", view: "jobs" },
      { path: "backups", label: "Zaxiralar", icon: Database, perm: "backups.read", module: "operations", view: "backups" },
      { path: "resources", label: "Resurslar", icon: HardDrive, perm: "monitoring.read", module: "platform", view: "resources" },
      { path: "activities", label: "So‘nggi faollik", icon: History, perm: "dashboard.read", module: "overview", view: "activities" },
    ],
  },
  {
    key: "platform",
    label: "Integratsiyalar",
    dev: true,
    items: [
      { path: "flags", label: "Feature flaglar", icon: Flag, perm: "flags.manage", module: "platform", view: "flags" },
      { path: "integrations", label: "Integratsiyalar", icon: Plug, perm: "integrations.read", module: "platform", view: "integrations" },
      { path: "api-keys", label: "API kalitlar", icon: KeyRound, perm: "integrations.read", module: "platform", view: "apikeys" },
      { path: "webhooks", label: "Webhooklar", icon: Webhook, perm: "integrations.read", module: "platform", view: "webhooks" },
    ],
  },
  {
    key: "security",
    label: "Xavfsizlik",
    dev: true,
    items: [
      { path: "security", label: "Xavfsizlik markazi", icon: ShieldCheck, perm: "security.read", module: "security", view: "center" },
      { path: "audit", label: "Audit jurnali", icon: ClipboardCheck, perm: "audit.read", module: "security", view: "audit" },
      { path: "sessions", label: "Sessiyalar", icon: MonitorSmartphone, perm: "users.read", module: "security", view: "sessions" },
      { path: "admins", label: "Admin rollari", icon: Shield, perm: "admins.manage", module: "security", view: "admins" },
    ],
  },
  {
    key: "system",
    label: "Tizim",
    dev: true,
    items: [
      { path: "settings", label: "Global sozlamalar", icon: Settings, perm: "settings.read", module: "system", view: "settings" },
      { path: "languages", label: "Tillar", icon: Languages, perm: "settings.read", module: "system", view: "languages" },
      { path: "exports", label: "Eksport markazi", icon: FileText, perm: "audit.export", module: "system", view: "exports" },
    ],
  },
];

const DEV_PATHS = new Set(NAV.filter((g) => g.dev).flatMap((g) => g.items.map((i) => i.path)));
const LAST_DEV = "sa_dev_last";

/** Joriy yo‘l dasturchilar bo‘limidami. */
function useDevMode() {
  const location = useLocation();
  const first = location.pathname.replace(/^\/super-admin\/?/, "").split("/")[0];
  const dev = DEV_PATHS.has(first);
  useEffect(() => {
    if (!dev) return;
    try {
      sessionStorage.setItem(LAST_DEV, first);
    } catch {
      /* ignore */
    }
  }, [dev, first]);
  return dev;
}

function Page({ item }: { item: NavItem }) {
  const Module = pages[item.module] as ComponentType<{ view: string }>;
  return <Module view={item.view} />;
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me, can } = usePlatform();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("sa_nav") || "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("sa_nav", JSON.stringify(collapsed));
    } catch {
      /* ignore */
    }
  }, [collapsed]);
  const dev = useDevMode();
  const groups = useMemo(
    () => NAV.filter((g) => Boolean(g.dev) === dev).map((g) => ({ ...g, items: g.items.filter((i) => (Array.isArray(i.perm) ? i.perm : [i.perm]).some(can)) })).filter((g) => g.items.length),
    [can, dev],
  );
  const active = (item: NavItem) => {
    const full = `/super-admin${item.path ? `/${item.path}` : ""}`;
    if (!item.path) return location.pathname === "/super-admin" || location.pathname === "/super-admin/";
    return location.pathname === full || location.pathname.startsWith(`${full}/`);
  };
  return (
    <aside className={`sa-sidebar ${open ? "open" : ""} ${dev ? "is-dev" : ""}`} aria-label="Super Admin navigatsiyasi">
      <div className="sa-sidebar-head">
        <Logo />
        <span className="sa-pill">{dev ? "Dasturchilar" : "Control Center"}</span>
        <button className="icon-btn sa-mobile-only" onClick={onClose} aria-label="Menyuni yopish">
          <X size={18} />
        </button>
      </div>
      <nav className="sa-nav">
        {!me && <Skeleton rows={8} />}
        {groups.map((group) => {
          const isCollapsed = collapsed[group.key] && !group.items.some(active);
          return (
            <div key={group.key} className="sa-nav-group">
              <button className="sa-nav-title" aria-expanded={!isCollapsed} onClick={() => setCollapsed({ ...collapsed, [group.key]: !collapsed[group.key] })}>
                {group.label}
                <ChevronDown size={14} className={isCollapsed ? "rot" : ""} />
              </button>
              {!isCollapsed &&
                group.items.map((item) => {
                  const badge = item.badge ? me?.badges[item.badge] || 0 : 0;
                  return (
                    <NavLink key={item.path} to={`/super-admin${item.path ? `/${item.path}` : ""}`} end={!item.path} className={active(item) ? "active" : ""} onClick={onClose}>
                      <item.icon size={17} />
                      <span>{item.label}</span>
                      {badge > 0 && <em className="sa-badge">{badge > 99 ? "99+" : badge}</em>}
                    </NavLink>
                  );
                })}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}

/** Boshqaruv ↔ Dasturchilar: bitta bosishda o‘tish va qaytish. Xato/incident bo‘lsa — kichik nuqta. */
function ModeSwitch() {
  const { me, can } = usePlatform();
  const dev = useDevMode();
  const devItems = useMemo(() => NAV.filter((g) => g.dev).flatMap((g) => g.items).filter((i) => (Array.isArray(i.perm) ? i.perm : [i.perm]).some(can)), [can]);
  if (!devItems.length) return null;
  let last = "";
  try {
    last = sessionStorage.getItem(LAST_DEV) || "";
  } catch {
    /* ignore */
  }
  const target = devItems.find((i) => i.path === last) || devItems[0];
  const alerts = (me?.badges.errors || 0) + (me?.badges.incidents || 0);
  return (
    <nav className="sa-mode" aria-label="Bo‘lim">
      <Link to="/super-admin" className={dev ? "" : "on"} aria-current={dev ? undefined : "page"}>
        <LayoutDashboard size={14} />
        Dashboard
      </Link>
      <Link to={`/super-admin/${target.path}`} className={dev ? "on" : ""} aria-current={dev ? "page" : undefined} title={alerts ? `${alerts} ta yangi xato yoki incident` : undefined}>
        <Code2 size={14} />
        Dasturchilar
        {alerts > 0 && <i className="sa-dot" aria-label={`${alerts} ta ogohlantirish`} />}
      </Link>
    </nav>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { me } = usePlatform();
  const { user } = useAuth();
  const { theme, toggle } = useTheme();
  return (
    <header className="sa-topbar">
      <button className="icon-btn sa-mobile-only" onClick={onMenu} aria-label="Menyuni ochish">
        <Menu size={20} />
      </button>
      <span className="sa-env">{me?.platformName || "Staffora"}</span>
      <ModeSwitch />
      <div className="sa-top-actions">
        <button className="icon-btn" onClick={toggle} aria-label="Ko‘rinishni almashtirish" title={theme === "dark" ? "Yorug‘ rejim" : "Qorong‘i rejim"}>
          {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <span className="sa-me">
          <b>{user?.name}</b>
          <small>{me?.user.roleLabel || "…"}</small>
        </span>
        <button
          className="btn btn-sm"
          onClick={async () => {
            await api("/auth/logout", { method: "POST" }).catch(() => undefined);
            location.href = "/login";
          }}
        >
          <LogOut size={14} /> Chiqish
        </button>
      </div>
    </header>
  );
}

function Routed() {
  const { can, me } = usePlatform();
  const items = NAV.flatMap((g) => g.items);
  const allowed = (item: NavItem) => (Array.isArray(item.perm) ? item.perm : [item.perm]).some(can);
  const home = items.find(allowed);
  const Company = pages.company;
  return (
    <Suspense fallback={<Skeleton rows={6} />}>
      <Routes>
        {items.map((item) => (
          <Route key={item.path} path={item.path || "/"} element={!me ? <Skeleton rows={6} /> : allowed(item) ? <Page item={item} /> : home && home !== item ? <Navigate to={`/super-admin/${home.path}`} replace /> : <Page item={item} />} />
        ))}
        <Route path="companies/:id" element={<Company />} />
        <Route path="companies/:id/:tab" element={<Company />} />
        <Route path="*" element={<Navigate to="/super-admin" replace />} />
      </Routes>
    </Suspense>
  );
}

export function SuperAdminApp() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => {
    setOpen(false);
    window.scrollTo({ top: 0 });
  }, [location.pathname]);
  useEffect(() => {
    document.title = "Control Center · Staffora";
  }, []);
  return (
    <PlatformProvider>
      <ReauthProvider>
        <div className="sa-app">
          {open && <button className="sa-backdrop" aria-label="Menyuni yopish" onClick={() => setOpen(false)} />}
          <Sidebar open={open} onClose={() => setOpen(false)} />
          <div className="sa-main">
            <TopBar onMenu={() => setOpen(true)} />
            <main className="sa-content" id="main-content" tabIndex={-1}>
              <Routed />
            </main>
          </div>
        </div>
      </ReauthProvider>
    </PlatformProvider>
  );
}

