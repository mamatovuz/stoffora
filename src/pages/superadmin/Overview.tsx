import { useState } from "react";
import { Link } from "react-router-dom";
import { useApi, usePolling } from "../../hooks";
import { PageHeader } from "../../components/ui";
import { ActivityTimeline, DateRangeFilter, ErrorState, Section, Skeleton, StatusBadge, ago, num, rangeQuery, usePlatform, type DateRange } from "./kit";
import { ChartCard, Columns, HBars, TrendLine } from "./charts";

/*
 * Umumiy ko‘rinish: Dashboard (asosiy raqamlar, o‘sish va davomat, yangi kompaniyalar va demo so‘rovlari —
 * xatolar/monitoring «Dasturchilar» bo‘limida), Analitika (sana oralig‘i bo‘yicha grafiklar), So‘nggi faollik.
 */

type Check = { key: string; label: string; status: string; detail: string; latencyMs?: number };
type Overview = {
  generatedAt: string;
  today: string;
  kpis: {
    companies: number;
    active: number;
    blocked: number;
    trial: number;
    archived: number;
    demo: number;
    employees: number;
    branches: number;
    leaders: number;
    presentToday: number;
    absentToday: number;
    activeSessions: number;
    errors24h: number;
    openTickets: number;
    expiringSoon: number;
    platformHealth: string;
  };
  health: { overall: string; checks: Check[] };
  openIncidents: { id: string; title: string; severity: string; lastSeen: string; detail: string }[];
};
type Activity = { id: string; at: string; kind: string; action: string; title: string; actor: string; companyId: string | null };
type Analytics = {
  from: string;
  to: string;
  companiesGrowth: { date: string; total: number; added: number }[];
  activeUsers: { date: string; users: number }[];
  mau: number;
  attendance: { date: string; records: number; employees: number }[];
  moduleUsage: { key: string; label: string; companies: number; requests: number }[];
  plans: { plan: string; companies: number }[];
  apiErrors: { date: string; requests: number; errors: number; clientErrors: number }[];
  resources: { bucket: string; rssMb: number; lagMs: number; p95Ms: number; requests: number }[];
};

const toneOf = (action: string, kind: string) => (kind === "error" ? "bad" : /block|archive|revoke|delete|fail/.test(action) ? "warn" : /create|restore|paid|resolve/.test(action) ? "good" : "default");

type RecentCompany = { id: string; name: string; status: string; plan: string; employees: number; createdAt: string; daysLeft: number | null; subscriptionStatus: string | null };
type RecentLead = { id: string; name: string; company: string; phone: string; status: "NEW" | "CONTACTED" | "CLOSED"; source?: "WEBSITE" | "TELEGRAM"; companyId?: string; createdAt: string };
type SupportStats = { stats: { chats: number; activeToday: number; trials: number; trialsToday: number; escalated: number }; settings: { enabled: boolean }; connections: { enabled: boolean }[] };

const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);
const todayLabel = () => new Date().toLocaleDateString("uz-UZ", { weekday: "long", day: "numeric", month: "long" });

/** Katta raqamli plitka — dashboardning asosiy ko‘rsatkichlari. */
function Tile({ label, value, foot, to, tone }: { label: string; value: string; foot?: string; to?: string; tone?: "good" | "warn" }) {
  const body = (
    <>
      <span className="sa-tile-label">
        {tone && <i className={`sa-dot ${tone}`} aria-hidden />}
        {label}
      </span>
      <b className="sa-tile-value">{value}</b>
      {foot && <span className="sa-tile-foot">{foot}</span>}
    </>
  );
  return to ? (
    <Link className="sa-tile" to={to}>
      {body}
    </Link>
  ) : (
    <div className="sa-tile">{body}</div>
  );
}

function Dashboard() {
  const { data, error, reload } = useApi<Overview>("/super-admin/overview");
  const { can } = usePlatform();
  const { data: analytics } = useApi<Analytics>(can("analytics.read") ? "/super-admin/analytics?range=30" : null);
  const { data: recent } = useApi<{ rows: RecentCompany[] }>(can("companies.read") ? "/super-admin/companies?view=live&sort=created&dir=desc&pageSize=6" : null);
  const { data: leads } = useApi<RecentLead[]>(can("companies.read") ? "/admin/leads" : null);
  const { data: support } = useApi<SupportStats>(can("settings.read") || can("support.read") ? "/super-admin/support" : null);
  usePolling(() => void reload(true), 60_000);
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />;
  if (!data) return <Skeleton rows={8} />;
  const k = data.kpis;
  const growth = analytics?.companiesGrowth || [];
  const added30 = growth.reduce((s, r) => s + r.added, 0);
  const expected = k.presentToday + k.absentToday;
  const newLeads = (leads || []).filter((l) => l.status === "NEW").length;
  const healthy = k.platformHealth === "OK";
  return (
    <div className="sa-dash">
      <header className="sa-hello">
        <div>
          <p className="sa-hello-date">{todayLabel()}</p>
          <h1>Dashboard</h1>
        </div>
        {can("monitoring.read") ? (
          <Link className="sa-health" to="/super-admin/monitoring" title="Dasturchilar bo‘limi: monitoring">
            <i className={`sa-dot ${healthy ? "good" : "warn"}`} aria-hidden />
            {healthy ? "Tizim barqaror" : "Tizimda ogohlantirish bor"}
          </Link>
        ) : (
          <span className="sa-health">{ago(data.generatedAt)} yangilandi</span>
        )}
      </header>

      <section className="sa-tiles" aria-label="Asosiy ko‘rsatkichlar">
        <Tile label="Kompaniyalar" value={num(k.companies)} foot={`${num(k.active)} faol · ${num(k.trial)} sinovda${analytics ? ` · 30 kunda +${num(added30)}` : ""}`} to={can("companies.read") ? "/super-admin/companies" : undefined} />
        <Tile label="Xodimlar" value={num(k.employees)} foot={`${num(k.branches)} filial · ${num(k.leaders)} rahbar`} />
        <Tile label="Bugun ishga keldi" value={num(k.presentToday)} foot={expected ? `${pct(k.presentToday, expected)}% · ${num(k.absentToday)} kishi kelmadi` : "Bugun ish kuni boshlanmagan"} tone={expected ? "good" : undefined} />
        <Tile label="Sinov muddati tugayapti" value={num(k.expiringSoon)} foot="Keyingi 7 kun ichida" to={can("subscriptions.read") ? "/super-admin/subscriptions" : undefined} tone={k.expiringSoon ? "warn" : undefined} />
      </section>

      <section className="sa-strip" aria-label="Qo‘shimcha ko‘rsatkichlar">
        <div>
          <small>Faol sessiyalar</small>
          <b>{num(k.activeSessions)}</b>
        </div>
        <div>
          <small>Yangi demo so‘rovlari</small>
          <b>{leads ? num(newLeads) : "—"}</b>
        </div>
        <div>
          <small>Telegram AI · bugun</small>
          <b>{support ? num(support.stats.activeToday) : "—"}</b>
        </div>
        <div>
          <small>AI ochgan sinovlar</small>
          <b>{support ? num(support.stats.trials) : "—"}</b>
        </div>
        <div>
          <small>Ochiq murojaatlar</small>
          <b>{num(k.openTickets)}</b>
        </div>
        <div>
          <small>Bloklangan</small>
          <b>{num(k.blocked)}</b>
        </div>
      </section>

      {analytics && (
        <div className="sa-grid-2">
          <ChartCard title="Kompaniyalar o‘sishi" subtitle="Oxirgi 30 kun" table={{ headers: ["Sana", "Jami", "Yangi"], rows: analytics.companiesGrowth.map((r) => [r.date, r.total, r.added]) }}>
            <TrendLine data={analytics.companiesGrowth} x="date" y="total" name="Kompaniyalar" />
          </ChartCard>
          <ChartCard title="Davomat" subtitle="Kunlik keldi-ketdi qaydlari, 30 kun" table={{ headers: ["Sana", "Qaydlar", "Xodimlar"], rows: analytics.attendance.map((r) => [r.date, r.records, r.employees]) }}>
            <Columns data={analytics.attendance} x="date" y="records" name="Qaydlar" />
          </ChartCard>
        </div>
      )}

      <div className="sa-grid-2">
        {recent && (
          <Section title="Yangi kompaniyalar" actions={<Link className="sa-more" to="/super-admin/companies">Hammasi</Link>}>
            {recent.rows.length ? (
              <ul className="sa-rows">
                {recent.rows.map((c) => (
                  <li key={c.id}>
                    <Link to={`/super-admin/companies/${c.id}`}>
                      <span className="sa-row-main">
                        <b>{c.name}</b>
                        <small>
                          {c.plan} · {num(c.employees)} xodim
                        </small>
                      </span>
                      <span className="sa-row-side">
                        <StatusBadge value={c.subscriptionStatus || c.status} />
                        <small>{ago(c.createdAt)}</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sa-empty">Hozircha kompaniya yo‘q</p>
            )}
          </Section>
        )}
        {leads && (
          <Section title="Demo so‘rovlari" subtitle="Sayt va Telegram support AI orqali" actions={<Link className="sa-more" to="/super-admin/leads">Hammasi</Link>}>
            {leads.length ? (
              <ul className="sa-rows">
                {leads.slice(0, 6).map((l) => (
                  <li key={l.id}>
                    <Link to={l.companyId ? `/super-admin/companies/${l.companyId}` : "/super-admin/leads"}>
                      <span className="sa-row-main">
                        <b>{l.company || l.name}</b>
                        <small>
                          {l.name} · {l.source === "TELEGRAM" ? "Telegram AI" : "Sayt"}
                          {l.companyId ? " · sinov ochildi" : ""}
                        </small>
                      </span>
                      <span className="sa-row-side">
                        {l.status === "NEW" && <i className="sa-dot info" aria-label="Yangi" />}
                        <small>{ago(l.createdAt)}</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sa-empty">So‘rov yo‘q</p>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}

function AnalyticsView() {
  const [range, setRange] = useState<DateRange>({ range: "30" });
  const q = rangeQuery(range);
  const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
  const { data, error, loading, reload } = useApi<Analytics>(`/super-admin/analytics?${params}`);
  return (
    <>
      <PageHeader title="Analitika" subtitle="Faqat haqiqiy ma’lumot; demo kompaniyalar hisobga olinmaydi" actions={<DateRangeFilter value={range} onChange={setRange} />} />
      {error ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Skeleton rows={8} />
      ) : (
        <div className={`sa-grid-2 ${loading ? "is-loading" : ""}`}>
          <ChartCard title="Kompaniyalar o‘sishi" subtitle={`${data.from} — ${data.to}`} table={{ headers: ["Sana", "Jami", "Yangi"], rows: data.companiesGrowth.map((r) => [r.date, r.total, r.added]) }}>
            <TrendLine data={data.companiesGrowth} x="date" y="total" name="Kompaniyalar" />
          </ChartCard>
          <ChartCard title="Faol foydalanuvchilar (DAU)" subtitle={`Panel rahbarlari · davr ichida noyob: ${num(data.mau)}`} table={{ headers: ["Sana", "Foydalanuvchilar"], rows: data.activeUsers.map((r) => [r.date, r.users]) }}>
            <TrendLine data={data.activeUsers} x="date" y="users" name="Faol foydalanuvchilar" />
          </ChartCard>
          <ChartCard title="Davomat faolligi" subtitle="Kunlik keldi-ketdi qaydlari" table={{ headers: ["Sana", "Qaydlar", "Noyob xodimlar"], rows: data.attendance.map((r) => [r.date, r.records, r.employees]) }}>
            <Columns data={data.attendance} x="date" y="records" name="Qaydlar" />
          </ChartCard>
          <ChartCard title="API so‘rovlar" subtitle="Kunlik so‘rovlar soni" table={{ headers: ["Sana", "So‘rovlar", "5xx xatolar", "4xx"], rows: data.apiErrors.map((r) => [r.date, r.requests, r.errors, r.clientErrors]) }}>
            <Columns data={data.apiErrors} x="date" y="requests" name="So‘rovlar" />
          </ChartCard>
          <ChartCard title="API xatoliklari (5xx)" subtitle="Server xatolari — alohida grafikda (boshqa masshtab)" table={{ headers: ["Sana", "5xx", "4xx"], rows: data.apiErrors.map((r) => [r.date, r.errors, r.clientErrors]) }}>
            <Columns data={data.apiErrors} x="date" y="errors" name="Xatolar" color="var(--chart-bad)" />
          </ChartCard>
          <ChartCard title="Tariflar bo‘yicha" subtitle="Kompaniyalar soni" table={{ headers: ["Tarif", "Kompaniyalar"], rows: data.plans.map((r) => [r.plan, r.companies]) }} height={Math.max(160, data.plans.length * 36)}>
            <HBars data={data.plans} label="plan" value="companies" name="Kompaniyalar" />
          </ChartCard>
          <ChartCard title="Modullardan foydalanish" subtitle="Davr ichidagi API so‘rovlari (ko‘pdan kamga)" table={{ headers: ["Modul", "So‘rovlar", "Yoqilgan kompaniyalar"], rows: data.moduleUsage.map((r) => [r.label, r.requests, r.companies]) }} height={Math.max(260, data.moduleUsage.length * 26)}>
            <HBars data={data.moduleUsage} label="label" value="requests" name="So‘rovlar" />
          </ChartCard>
          <div className="sa-stack">
            <ChartCard title="Server xotirasi (RSS, MB)" subtitle="Soatlik, shu server jarayoni" table={{ headers: ["Soat", "RSS MB"], rows: data.resources.map((r) => [r.bucket, r.rssMb]) }} height={140}>
              <TrendLine data={data.resources} x="bucket" y="rssMb" name="RSS" hourly unit="MB" />
            </ChartCard>
            <ChartCard title="Javob vaqti (p95, ms)" subtitle="Soatlik eng yuqori p95" table={{ headers: ["Soat", "p95 ms", "Event loop ms"], rows: data.resources.map((r) => [r.bucket, r.p95Ms, r.lagMs]) }} height={140}>
              <TrendLine data={data.resources} x="bucket" y="p95Ms" name="p95" hourly unit="ms" />
            </ChartCard>
          </div>
        </div>
      )}
    </>
  );
}

function ActivitiesView() {
  const { data, error, reload } = useApi<Activity[]>("/super-admin/activities?limit=100");
  return (
    <>
      <PageHeader title="So‘nggi faollik" subtitle="Platforma auditi, yangi kompaniyalar va yangi muhim xatolar" />
      <Section>{error ? <ErrorState message={error} onRetry={() => void reload()} /> : data ? <ActivityTimeline items={data.map((a) => ({ id: a.id, at: a.at, title: a.title, meta: a.actor || undefined, tone: toneOf(a.action, a.kind) }))} /> : <Skeleton rows={10} />}</Section>
    </>
  );
}

export default function OverviewPages({ view }: { view: string }) {
  if (view === "analytics") return <AnalyticsView />;
  if (view === "activities") return <ActivitiesView />;
  return <Dashboard />;
}

