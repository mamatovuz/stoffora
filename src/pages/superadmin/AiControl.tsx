import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { del, patch, post } from "../../api";
import { useApi } from "../../hooks";
import { PageHeader, Segmented, useToast } from "../../components/ui";
import {
  ActivityTimeline,
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  ErrorState,
  FilterBar,
  SearchInput,
  Section,
  Select,
  Skeleton,
  StatusBadge,
  ago,
  compact,
  dateTime,
  num,
  useAction,
  usePlatform,
  type TimelineItem,
} from "./kit";
import { SupportAnalytics, SupportAnswers, type QuickReply, type StudioSettings } from "./SupportStudio";

/*
 * Staffora AI (super admin):
 *   Telegram support — asosiy bot Telegram Business orqali support hisobiga ulanadi; suhbatlar, sozlamalar;
 *   AI tokenlari   — Staffora zaxira tokenlari (mijoz tokeni yo‘q / ishlamadi / limit tugadi);
 *   Kompaniyalar   — har bir kompaniyaning AI holati va sarfi.
 * Maxfiy kalitlar hech qachon ko‘rsatilmaydi — faqat oxirgi belgilari.
 */

type Connection = { id: string; userId: string; username?: string; name: string; canReply: boolean; enabled: boolean; updatedAt: string };
type ChatRow = {
  id: string;
  username?: string;
  displayName: string;
  stage: string;
  admin: boolean;
  companyId?: string;
  companyName?: string;
  escalatedAt?: string;
  escalationReason?: string;
  assignedTo?: { telegramId: string; name: string; at: string };
  resolvedAt?: string;
  pausedUntil?: string;
  messages: number;
  lastText: string;
  lastRole?: "user" | "assistant";
  note?: { text: string; by: string; at: string };
  blockedAt?: string;
  rating?: { score: number; at: string };
  language?: "uz" | "ru";
  updatedAt: string;
  createdAt: string;
};
type SupportEvent =
  | { kind: "escalated"; at: string; reason?: string }
  | { kind: "replied"; at: string; by: string; minutes?: number }
  | { kind: "resolved"; at: string; by?: string }
  | { kind: "rated"; at: string; score: number }
  | { kind: "faq"; at: string; id: string };
type ChatDetail = ChatRow & {
  draft: { fullName?: string; company?: string; phone?: string; employees?: string };
  history: { role: "user" | "assistant"; text: string; at: string }[];
  summary?: { text: string; at: string };
  events: SupportEvent[];
  blockedBy?: string;
};
const CHAT_FILTERS: [ChatFilter, string][] = [
  ["all", "Hammasi"],
  ["open", "Ochiq murojaatlar"],
  ["waiting", "Operator kutmoqda"],
  ["operator", "Operator javob bermoqda"],
  ["paused", "AI jim"],
  ["resolved", "Hal qilingan"],
  ["trial", "Sinov ochilgan"],
  ["rated", "Baholangan"],
  ["bad", "Past baho"],
  ["blocked", "Bloklangan"],
];
type ChatFilter = "all" | "open" | "waiting" | "operator" | "paused" | "resolved" | "trial" | "rated" | "bad" | "blocked";
type Operator = { id: string; telegramId: string; name: string; username?: string; addedAt: string; addedBy: string; activatedAt?: string; paused?: boolean; handled?: number; open: number };
type Credential = { id: string; provider: string; model: string; keyHint: string; label?: string; active: boolean; createdAt: string; lastTestAt?: string; lastTestOk?: boolean; lastError?: string };
type SupportData = {
  bot: { state: string; username?: string; error?: string };
  settings: StudioSettings & { enabled: boolean; trialDays?: number; dailyTrialCap: number; pauseMinutes: number; knowledge: string; updatedAt?: string; updatedBy?: string };
  connections: Connection[];
  operators: Operator[];
  admin: { linked: boolean; name?: string; linkedAt?: string; total: number };
  stats: { chats: number; activeToday: number; trials: number; trialsToday: number; escalated: number; blocked: number; tokensMonth: number };
  chats: ChatRow[];
  ai: { credentials: Credential[]; envKey: boolean; fallbackEnabled: boolean; companyMonthlyTokens: number; usedMonth: number; topCompanies: { companyId: string; name: string; tokens: number }[] };
};
type CompanyRow = {
  companyId: string;
  companyName: string;
  config: { enabled: boolean; provider: string; model: string; hasApiKey: boolean; lastTestOk?: boolean; lastError?: string };
  usage: { inputTokens: number; outputTokens: number; requests: number };
  actions: { total: number; failed: number; pending: number };
  telegram: null | { username: string; webhookStatus: string };
};
type CompaniesData = { companies: CompanyRow[]; totals: { configured: number; enabled: number; requests: number; actions: number; failures: number } };

const STAGE: Record<string, string> = {
  IDLE: "Suhbat",
  DEMO_NAME: "Ism so‘ralmoqda",
  DEMO_COMPANY: "Kompaniya so‘ralmoqda",
  DEMO_PHONE: "Telefon so‘ralmoqda",
  DEMO_EMPLOYEES: "Xodimlar soni so‘ralmoqda",
  DEMO_CONFIRM: "Tasdiq kutilmoqda",
};
const PROVIDER: Record<string, string> = { OPENAI: "ChatGPT", GEMINI: "Gemini", ANTHROPIC: "Claude", GROQ: "Groq", STAFFORA: "OpenAI (server)" };

function Dot({ tone, label }: { tone: "good" | "warn" | "bad" | "info" | "muted"; label?: string }) {
  return <i className={`sa-dot ${tone}`} aria-label={label} title={label} />;
}

/* ------------------------------------------------------------------ support --- */

function SupportSettings({ settings, onSaved }: { settings: SupportData["settings"]; onSaved: () => void }) {
  const toast = useToast();
  const run = useAction();
  const [form, setForm] = useState({
    enabled: settings.enabled,
    trialDays: settings.trialDays ? String(settings.trialDays) : "",
    dailyTrialCap: String(settings.dailyTrialCap),
    pauseMinutes: String(settings.pauseMinutes),
    knowledge: settings.knowledge,
  });
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const body = {
      enabled: form.enabled,
      ...(form.trialDays ? { trialDays: Number(form.trialDays) } : {}),
      dailyTrialCap: Number(form.dailyTrialCap) || 0,
      pauseMinutes: Math.max(5, Number(form.pauseMinutes) || 60),
      knowledge: form.knowledge.trim(),
    };
    if (await run(() => patch("/super-admin/support/settings", body), toast, "Saqlandi")) onSaved();
    setBusy(false);
  };
  return (
    <Section title="Sozlamalar" subtitle={settings.updatedAt ? `${settings.updatedBy || "—"} · ${ago(settings.updatedAt)}` : "AI qanday ishlashi"}>
      <form className="sa-form" onSubmit={submit}>
        <label className="sa-toggle">
          <span>
            <b>AI javob beradi</b>
            <small>O‘chirilsa, xabarlarni faqat siz o‘qiysiz va javob berasiz</small>
          </span>
          <span className="switch">
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            <span />
          </span>
        </label>
        <div className="sa-form-row">
          <label>
            <span>Sinov muddati, kun</span>
            <input className="input" inputMode="numeric" placeholder="14" value={form.trialDays} onChange={(e) => setForm({ ...form, trialDays: e.target.value.replace(/\D/g, "") })} />
          </label>
          <label>
            <span>Kuniga ko‘pi bilan sinov</span>
            <input className="input" inputMode="numeric" value={form.dailyTrialCap} onChange={(e) => setForm({ ...form, dailyTrialCap: e.target.value.replace(/\D/g, "") })} />
          </label>
          <label>
            <span>Siz yozganda AI jim turadi, daq.</span>
            <input className="input" inputMode="numeric" value={form.pauseMinutes} onChange={(e) => setForm({ ...form, pauseMinutes: e.target.value.replace(/\D/g, "") })} />
          </label>
        </div>
        <label className="sa-field">
          <span>AI uchun ma’lumot</span>
          <textarea
            className="input"
            rows={5}
            maxLength={4000}
            placeholder="Narxlar, aloqa, ish vaqti, ko‘p so‘raladigan savollarga javoblar."
            value={form.knowledge}
            onChange={(e) => setForm({ ...form, knowledge: e.target.value })}
          />
          <small>{form.knowledge.length} / 4000</small>
        </label>
        <div className="sa-form-actions">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saqlanmoqda…" : "Saqlash"}
          </button>
        </div>
      </form>
    </Section>
  );
}

/** Support operatorlari: Telegram ID bilan qo‘shiladi, xodim botga /support yozib ulanadi. */
function Operators({ data, reload }: { data: SupportData; reload: () => void }) {
  const { can } = usePlatform();
  const toast = useToast();
  const run = useAction();
  const manage = can("settings.manage");
  const [form, setForm] = useState({ telegramId: "", name: "" });
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Operator | null>(null);
  const handle = data.bot.username ? `@${data.bot.username}` : "";
  const toBot = handle ? `${handle} ga` : "botga";
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    if (await run(() => post("/super-admin/support/operators", { telegramId: form.telegramId, name: form.name.trim() }), toast, "Qo‘shildi — endi xodim botga /support yozsin")) {
      setForm({ telegramId: "", name: "" });
      reload();
    }
    setBusy(false);
  };
  const act = async (task: () => Promise<unknown>, done: string) => {
    if (await run(task, toast, done)) reload();
  };
  return (
    <Section title="Operatorlar" subtitle={`AI hal qila olmagan murojaatlar shu xodimlarga ${handle || "bot"} orqali keladi`}>
      {data.operators.length ? (
        <ul className="sa-status-list">
          {data.operators.map((o) => (
            <li key={o.id}>
              <Dot tone={!o.activatedAt ? "muted" : o.paused ? "warn" : "good"} />
              <span>
                <b>
                  {o.name}
                  {o.username ? ` · @${o.username}` : ""}
                </b>
                <small>
                  {!o.activatedAt
                    ? `ID ${o.telegramId} · ${toBot} /support yozishi kerak`
                    : o.paused
                      ? "To‘xtatilgan — murojaat kelmaydi"
                      : `Ulangan · ${num(o.handled || 0)} ta hal qildi${o.open ? ` · hozir ${o.open} ta ochiq` : ""}`}
                </small>
              </span>
              {manage && (
                <span className="sa-op-actions">
                  <button className="btn btn-sm btn-ghost" onClick={() => void act(() => post(`/super-admin/support/operators/${o.id}/ping`), "Sinov xabari yuborildi")}>
                    Sinov
                  </button>
                  {o.activatedAt && (
                    <button className="btn btn-sm btn-ghost" onClick={() => void act(() => patch(`/super-admin/support/operators/${o.id}`, { paused: !o.paused }), o.paused ? "Yoqildi" : "To‘xtatildi")}>
                      {o.paused ? "Yoqish" : "To‘xtatish"}
                    </button>
                  )}
                  <button className="btn btn-sm btn-ghost" onClick={() => setRemoving(o)}>
                    O‘chirish
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="sa-empty">Operator yo‘q — murojaatlar super adminlarga bildirishnoma bo‘lib boradi</p>
      )}
      {manage && (
        <form className="sa-op-form" onSubmit={add}>
          <input
            className="input"
            inputMode="numeric"
            placeholder="Telegram ID"
            aria-label="Telegram ID"
            value={form.telegramId}
            maxLength={15}
            onChange={(e) => setForm({ ...form, telegramId: e.target.value.replace(/\D/g, "") })}
          />
          <input className="input" placeholder="Ism" aria-label="Ism" value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <button className="btn btn-primary" disabled={busy || form.telegramId.length < 5 || form.name.trim().length < 2}>
            Qo‘shish
          </button>
        </form>
      )}
      <p className="sa-note">
        ID ni bilmasa — xodim {toBot} <b>/support</b> yozsin, bot ID ni ko‘rsatadi. Qo‘shilgach yana /support yozadi va ulanadi. Murojaat kelganda «Javob berish» ni bosib, javobni botning o‘ziga yozadi —
        mijozga support hisobidan boradi.
      </p>
      {removing && (
        <ConfirmDialog
          danger
          title="Operatorni o‘chirish"
          text={
            <>
              <b>{removing.name}</b> ga murojaatlar boshqa kelmaydi. Unga biriktirilgan ochiq murojaatlar boshqa operatorlarga ochiq qoladi.
            </>
          }
          confirmLabel="O‘chirish"
          onConfirm={async () => void (await act(() => del(`/super-admin/support/operators/${removing.id}`), "O‘chirildi"))}
          onClose={() => setRemoving(null)}
        />
      )}
    </Section>
  );
}

const rateEmoji = (score: number) => (score >= 4 ? "👍" : score <= 2 ? "👎" : "😐");

function eventItem(event: SupportEvent, index: number): TimelineItem {
  const id = `${event.kind}-${event.at}-${index}`;
  if (event.kind === "escalated") return { id, at: event.at, title: "Operatorga uzatildi", meta: event.reason, tone: "warn" };
  if (event.kind === "replied") return { id, at: event.at, title: `${event.by} javob berdi`, meta: typeof event.minutes === "number" ? `${event.minutes} daqiqada` : undefined };
  if (event.kind === "resolved") return { id, at: event.at, title: "Hal qilindi", meta: event.by, tone: "good" };
  if (event.kind === "rated") return { id, at: event.at, title: `Mijoz bahosi: ${rateEmoji(event.score)} ${event.score}/5`, tone: event.score <= 2 ? "bad" : "good" };
  return { id, at: event.at, title: "Avto-javob berildi (tokensiz)" };
}

function ChatDrawer({ id, quickReplies, onClose, onChanged }: { id: string; quickReplies: QuickReply[]; onClose: () => void; onChanged: () => void }) {
  const { can } = usePlatform();
  const toast = useToast();
  const run = useAction();
  const { data, error, reload } = useApi<ChatDetail>(`/super-admin/support/chats/${id}`);
  const [confirmLink, setConfirmLink] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const manage = can("support.manage");
  const paused = Boolean(data?.pausedUntil);
  const blocked = Boolean(data?.blockedAt);
  const noteValue = note ?? data?.note?.text ?? "";
  const noteChanged = note !== null && note.trim() !== (data?.note?.text || "");
  const changed = () => {
    void reload(true);
    onChanged();
  };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setSending(true);
    if (await run(() => post(`/super-admin/support/chats/${id}/reply`, { text: reply.trim() }), toast, "Yuborildi")) {
      setReply("");
      changed();
    }
    setSending(false);
  };
  const suggest = async () => {
    setSuggesting(true);
    const result = await run(() => post<{ text: string }>(`/super-admin/support/chats/${id}/suggest`, {}, { timeoutMs: 45_000 }), toast);
    setSuggesting(false);
    if (result?.text) setReply(result.text);
  };
  const summarize = async () => {
    setSummarizing(true);
    if (await run(() => post(`/super-admin/support/chats/${id}/summary`, {}, { timeoutMs: 45_000 }), toast)) void reload(true);
    setSummarizing(false);
  };
  const saveNote = async () => {
    if (await run(() => patch(`/super-admin/support/chats/${id}`, { note: (note || "").trim() || null }), toast, "Izoh saqlandi")) {
      setNote(null);
      changed();
    }
  };
  const resolve = async () => {
    if (await run(() => post(`/super-admin/support/chats/${id}/resolve`), toast, "Hal qilindi — AI yana javob beradi")) changed();
  };
  const pause = async (minutes: number) => {
    if (await run(() => post(`/super-admin/support/chats/${id}/pause`, { minutes }), toast, minutes ? "AI bu suhbatda to‘xtatildi" : "AI qayta yoqildi")) changed();
  };
  const setBlocked = async (value: boolean) => {
    if (await run(() => patch(`/super-admin/support/chats/${id}`, { blocked: value }), toast, value ? "Bloklandi — bu suhbatga javob berilmaydi" : "Blokdan chiqarildi")) changed();
  };
  const insert = (text: string) => setReply((prev) => (prev.trim() ? `${prev.trimEnd()}\n${text}` : text));
  const draft = data ? ([["Ism", data.draft.fullName], ["Kompaniya", data.draft.company], ["Telefon", data.draft.phone], ["Xodimlar", data.draft.employees]].filter(([, v]) => v) as [string, string][]) : [];
  return (
    <DetailDrawer
      wide
      title={data ? data.displayName : "Suhbat"}
      subtitle={data ? [data.username ? `@${data.username}` : null, STAGE[data.stage] || data.stage, `${num(data.messages)} xabar`, data.language === "ru" ? "rus tili" : null].filter(Boolean).join(" · ") : undefined}
      onClose={onClose}
    >
      {error ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Skeleton rows={6} />
      ) : (
        <>
          <div className="sa-chat-meta">
            {data.admin && <span className="badge blue">Super admin</span>}
            {blocked && <span className="badge red">Bloklangan{data.blockedBy ? ` · ${data.blockedBy}` : ""}</span>}
            {data.escalatedAt && <span className="badge amber">Operator kerak · {ago(data.escalatedAt)}</span>}
            {data.assignedTo && <span className="badge blue">Javob beryapti: {data.assignedTo.name}</span>}
            {paused && <span className="badge gray">AI {dateTime(data.pausedUntil)} gacha jim</span>}
            {data.rating && (
              <span className={`badge ${data.rating.score <= 2 ? "red" : "green"}`}>
                Baho {rateEmoji(data.rating.score)} {data.rating.score}/5
              </span>
            )}
            {data.companyId && (
              <Link className="badge green" to={`/super-admin/companies/${data.companyId}`}>
                Sinov: {data.companyName || "kompaniya"}
              </Link>
            )}
          </div>
          {draft.length > 0 && (
            <dl className="sa-kv">
              {draft.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {data.history.length >= 2 && (
            <div className="sa-summary">
              <div className="sa-summary-head">
                <b>AI xulosa</b>
                {data.summary && <small>{ago(data.summary.at)}</small>}
                {manage && (
                  <button type="button" className="btn btn-sm btn-ghost" disabled={summarizing} onClick={() => void summarize()}>
                    {summarizing ? "Tayyorlanmoqda…" : data.summary ? "Yangilash" : "Xulosa qilish"}
                  </button>
                )}
              </div>
              {data.summary ? <p>{data.summary.text}</p> : <small>Uzun suhbatni 3 qatorda: mijoz nima istaydi, nima qilindi, keyingi qadam.</small>}
            </div>
          )}
          <ol className="sa-chat" aria-label="Xabarlar">
            {data.history.map((m, i) => (
              <li key={i} className={m.role === "user" ? "in" : "out"}>
                <p>{m.text}</p>
                <time>{dateTime(m.at)}</time>
              </li>
            ))}
            {!data.history.length && <li className="sa-empty">Xabar yo‘q</li>}
          </ol>
          {manage && !blocked && (
            <form className="sa-reply-box" onSubmit={send}>
              <div className="sa-chips" role="group" aria-label="Tez javoblar">
                <button type="button" className="sa-chip ai" disabled={suggesting} onClick={() => void suggest()}>
                  {suggesting ? "Yozilmoqda…" : "✨ AI taklifi"}
                </button>
                {quickReplies.map((r) => (
                  <button key={r.id} type="button" className="sa-chip" title={r.text} onClick={() => insert(r.text)}>
                    {r.title}
                  </button>
                ))}
              </div>
              <div className="sa-reply">
                <textarea
                  className="input"
                  rows={2}
                  maxLength={3500}
                  placeholder="Mijozga javob — support hisobi nomidan boradi (Ctrl+Enter)"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send(e);
                  }}
                />
                <button className="btn btn-primary" disabled={sending || !reply.trim()}>
                  {sending ? "Yuborilmoqda…" : "Yuborish"}
                </button>
              </div>
            </form>
          )}
          {manage && (
            <div className="sa-form-actions">
              {data.escalatedAt && !blocked && (
                <button className="btn btn-primary" onClick={() => void resolve()}>
                  Hal qilindi
                </button>
              )}
              {blocked || data.escalatedAt ? null : paused ? (
                <button className="btn btn-primary" onClick={() => void pause(0)}>
                  AI ni qayta yoqish
                </button>
              ) : (
                <button className="btn" onClick={() => void pause(60 * 24)}>
                  Suhbatni o‘zim olib boraman (24 soat)
                </button>
              )}
              {!data.admin &&
                (blocked ? (
                  <button className="btn" onClick={() => void setBlocked(false)}>
                    Blokdan chiqarish
                  </button>
                ) : (
                  <button className="btn btn-ghost" onClick={() => setConfirmBlock(true)}>
                    Bloklash (spam)
                  </button>
                ))}
              {can("settings.manage") && !data.admin && !blocked && (
                <button className="btn btn-ghost" onClick={() => setConfirmLink(true)}>
                  Bu mening Telegram hisobim
                </button>
              )}
            </div>
          )}
          <label className="sa-field sa-note-field">
            <span>Ichki izoh{data.note ? ` · ${data.note.by}, ${ago(data.note.at)}` : ""} — mijozga ko‘rinmaydi</span>
            <textarea className="input" rows={2} maxLength={1000} placeholder="Masalan: to‘lovni hafta oxirida qiladi, direktor bilan gaplashish kerak" value={noteValue} disabled={!manage} onChange={(e) => setNote(e.target.value)} />
          </label>
          {manage && noteChanged && (
            <div className="sa-form-actions">
              <button className="btn btn-sm btn-primary" onClick={() => void saveNote()}>
                Izohni saqlash
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => setNote(null)}>
                Bekor qilish
              </button>
            </div>
          )}
          {data.events.length > 0 && (
            <div className="sa-events">
              <h3>Murojaat tarixi</h3>
              <ActivityTimeline items={[...data.events].reverse().map(eventItem)} />
            </div>
          )}
          {confirmBlock && (
            <ConfirmDialog
              danger
              title="Suhbatni bloklash"
              text={
                <>
                  <b>{data.displayName}</b> yozgan xabarlarga AI ham, operator ham javob bermaydi va ular murojaat bo‘lib kelmaydi. Istalgan vaqtda blokdan chiqarish mumkin.
                </>
              }
              confirmLabel="Bloklash"
              onConfirm={async () => void (await setBlocked(true))}
              onClose={() => setConfirmBlock(false)}
            />
          )}
          {confirmLink && (
            <ConfirmDialog
              title="Telegram hisobini ulash"
              text={
                <>
                  <b>{data.displayName}</b> hisobi sizning super admin hisobingizga ulanadi. Shu hisobdan support’ga yozsangiz, AI boshqaruv buyruqlarini bajaradi: har bir o‘zgarishdan oldin «Ha/Yo‘q» deb so‘raydi, ommaviy o‘chirish esa taqiqlangan.
                </>
              }
              confirmLabel="Ulash"
              onConfirm={async () => {
                if (await run(() => post(`/super-admin/support/chats/${id}/link-admin`), toast, "Ulandi")) changed();
              }}
              onClose={() => setConfirmLink(false)}
            />
          )}
        </>
      )}
    </DetailDrawer>
  );
}

function SupportTab({ data, reload, onOpenChat }: { data: SupportData; reload: () => void; onOpenChat: (id: string) => void }) {
  const { can } = usePlatform();
  const toast = useToast();
  const run = useAction();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<ChatFilter>("all");
  // Qidiruv yoki filtr bo‘lsa — server qidiradi (barcha suhbatlar); aks holda oxirgi 60 tasi yetarli.
  const searching = Boolean(q.trim()) || filter !== "all";
  const params = new URLSearchParams({ status: filter, ...(q.trim() ? { q: q.trim() } : {}) }).toString();
  const found = useApi<{ total: number; chats: ChatRow[] }>(searching ? `/super-admin/support/chats?${params}` : null);
  const reloadFound = found.reload;
  const seen = useRef(data);
  useEffect(() => {
    if (seen.current === data) return;
    seen.current = data;
    void reloadFound(true);
  }, [data, reloadFound]);
  const chats = searching ? found.data?.chats : data.chats;
  const bot = data.bot.username ? `@${data.bot.username}` : "asosiy bot";
  const live = data.connections.filter((c) => c.enabled);
  const running = data.bot.state === "running";
  return (
    <>
      <section className="sa-strip" aria-label="Support ko‘rsatkichlari">
        <div>
          <small>Suhbatlar</small>
          <b>{num(data.stats.chats)}</b>
        </div>
        <div>
          <small>Bugun yozganlar</small>
          <b>{num(data.stats.activeToday)}</b>
        </div>
        <div>
          <small>Ochilgan sinovlar</small>
          <b>{num(data.stats.trials)}</b>
        </div>
        <div>
          <small>Bugun ochildi</small>
          <b>{num(data.stats.trialsToday)}</b>
        </div>
        <div>
          <small>Operator kerak</small>
          <b>{num(data.stats.escalated)}</b>
        </div>
        <div>
          <small>Token, shu oy</small>
          <b>{compact(data.stats.tokensMonth)}</b>
        </div>
      </section>

      <div className="sa-grid-2">
        <Section title="Ulanish" subtitle="Alohida bot kerak emas: asosiy bot support hisobingizga ulanadi">
          <ul className="sa-status-list">
            <li>
              <Dot tone={running ? "good" : "bad"} />
              <span>
                <b>Bot {bot}</b>
                <small>{running ? "Ishlayapti" : data.bot.error || "Ishlamayapti — TELEGRAM_BOT_TOKEN ni tekshiring"}</small>
              </span>
            </li>
            {live.map((c) => (
              <li key={c.id}>
                <Dot tone={c.canReply ? "good" : "warn"} />
                <span>
                  <b>
                    {c.name}
                    {c.username ? ` · @${c.username}` : ""}
                  </b>
                  <small>{c.canReply ? `Support hisobi ulangan · ${ago(c.updatedAt)}` : "Ulangan, lekin «Xabarlarga javob berish» ruxsati yo‘q"}</small>
                </span>
              </li>
            ))}
            <li>
              <Dot tone={data.admin.linked ? "good" : "muted"} />
              <span>
                <b>Sizning Telegram hisobingiz</b>
                <small>{data.admin.linked ? `${data.admin.name} — support orqali boshqarasiz` : "Ulanmagan: support hisobiga yozing, so‘ng suhbatni ochib «Bu mening Telegram hisobim» ni bosing"}</small>
              </span>
              {data.admin.linked && (
                <button className="btn btn-sm btn-ghost" onClick={async () => void ((await run(() => del("/super-admin/support/admin-link"), toast, "Uzildi")) && reload())}>
                  Uzish
                </button>
              )}
            </li>
          </ul>
          {!live.length && (
            <ol className="sa-steps">
              <li>
                Support hisobida Telegram → <b>Sozlamalar → Telegram Business → Chat-botlar</b> ni oching .
              </li>
              <li>
                <b>{bot}</b> ni kiriting va «Xabarlarga javob berish» ruxsatini yoqing.
              </li>
              <li>Tayyor. Hisobga yozganlarga AI javob beradi, botning o‘ziga yozilgan xabarlarga esa support javob bermaydi.</li>
            </ol>
          )}
          <p className="sa-note">Chatga o‘zingiz yozsangiz, AI shu suhbatda {data.settings.pauseMinutes} daqiqa jim turadi. Qayta yoqish uchun chatga «/ai» deb yozing.</p>
        </Section>
        {can("settings.manage") ? (
          <SupportSettings settings={data.settings} onSaved={reload} />
        ) : (
          <Section title="Sozlamalar">
            <p className="sa-empty">O‘zgartirish uchun «Global sozlamalar» ruxsati kerak.</p>
          </Section>
        )}
      </div>

      <Operators data={data} reload={reload} />

      <Section
        title="Suhbatlar"
        subtitle={
          searching
            ? found.data
              ? `Topildi: ${num(found.data.total)}`
              : "Qidirilmoqda…"
            : `Support hisobiga yozgan mijozlar · ochiq murojaat: ${num(data.stats.escalated)}${data.stats.blocked ? ` · bloklangan: ${num(data.stats.blocked)}` : ""}`
        }
      >
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Ism, @username, kompaniya, telefon yoki xabar matni" />
          <Select<ChatFilter> value={filter} onChange={setFilter} options={CHAT_FILTERS} label="Holat" />
        </FilterBar>
        {found.error && searching ? (
          <ErrorState message={found.error} onRetry={() => void found.reload()} />
        ) : !chats ? (
          <Skeleton rows={5} />
        ) : chats.length ? (
          <ul className="sa-rows">
            {chats.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onOpenChat(c.id)}>
                  <span className="sa-row-main">
                    <b>
                      {c.displayName}
                      {c.username ? <em> @{c.username}</em> : null}
                    </b>
                    <small>
                      {c.escalatedAt && c.escalationReason ? `Murojaat: ${c.escalationReason}` : `${c.lastRole === "assistant" && !c.lastText.startsWith("👤") ? "AI: " : ""}${c.lastText || "—"}`}
                    </small>
                  </span>
                  <span className="sa-row-side">
                    {c.note && <span title={`Izoh: ${c.note.text}`}>📝</span>}
                    {c.rating && <span title={`Baho: ${c.rating.score}/5`}>{c.rating.score >= 4 ? "👍" : c.rating.score <= 2 ? "👎" : "😐"}</span>}
                    {c.blockedAt ? (
                      <span className="badge red">Blok</span>
                    ) : c.admin ? (
                      <span className="badge blue">Admin</span>
                    ) : c.escalatedAt ? (
                      <Dot tone="warn" label="Operator kerak" />
                    ) : c.pausedUntil ? (
                      <Dot tone="muted" label="AI jim" />
                    ) : c.companyId ? (
                      <Dot tone="good" label="Sinov ochildi" />
                    ) : null}
                    <small>{c.assignedTo ? c.assignedTo.name : c.stage !== "IDLE" ? STAGE[c.stage] : ago(c.updatedAt)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sa-empty">{searching ? "Hech narsa topilmadi" : "Hali hech kim yozmagan"}</p>
        )}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------- tokens --- */

function TokensTab({ data, reload }: { data: SupportData; reload: () => void }) {
  const { can } = usePlatform();
  const toast = useToast();
  const run = useAction();
  const manage = can("settings.manage");
  const ai = data.ai;
  const [token, setToken] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [allowance, setAllowance] = useState(String(ai.companyMonthlyTokens));
  const [removing, setRemoving] = useState<Credential | null>(null);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    const result = await run(() => post<{ test?: { ok: boolean; error?: string } }>("/super-admin/ai/platform/tokens", { token: token.trim(), label: label.trim() || undefined }), toast);
    setBusy(false);
    if (!result) return;
    toast(result.test?.ok ? "Token qo‘shildi va ishlayapti" : `Token qo‘shildi, lekin sinovdan o‘tmadi: ${result.test?.error || "xato"}`, result.test?.ok ? "success" : "error");
    setToken("");
    setLabel("");
    reload();
  };
  const test = async (credentialId?: string) => {
    const result = await run(() => post<{ results: { ok: boolean }[] }>("/super-admin/ai/platform/test", credentialId ? { credentialId } : {}), toast);
    if (result) {
      const ok = result.results.filter((r) => r.ok).length;
      toast(`${ok} / ${result.results.length} token ishlayapti`, ok === result.results.length ? "success" : "error");
      reload();
    }
  };
  const tokens = ai.credentials.length + (ai.envKey ? 1 : 0);
  return (
    <>
      <div className="sa-grid-2">
        <Section title="Qanday ishlaydi" subtitle="Token kam sarflanadi: qisqa tarix, qisqa javoblar">
          <ol className="sa-steps">
            <li>Mijoz o‘z tokenini kiritgan bo‘lsa (ChatGPT, Gemini, Claude, Groq), avval o‘sha token ishlatiladi.</li>
            <li>Mijozda token bo‘lmasa, tokeni ishlamasa yoki limiti tugasa, Staffora tokeni ishlatiladi.</li>
            <li>Har bir kompaniya oyiga belgilangan miqdorgacha Staffora tokenidan foydalanadi. Telegram support ham shu tokenlarda ishlaydi.</li>
          </ol>
        </Section>
        <Section title="Zaxira" subtitle={`Shu oy Staffora tokenidan: ${compact(ai.usedMonth)}`}>
          <form
            className="sa-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => patch("/super-admin/ai/platform", { companyMonthlyTokens: Number(allowance) || 0 }), toast, "Saqlandi")) reload();
            }}
          >
            <label className="sa-toggle">
              <span>
                <b>Mijozlarga Staffora tokeni</b>
                <small>O‘chirilsa, faqat mijozning o‘z tokeni ishlaydi</small>
              </span>
              <span className="switch">
                <input type="checkbox" disabled={!manage} checked={ai.fallbackEnabled} onChange={async (e) => void ((await run(() => patch("/super-admin/ai/platform", { fallbackEnabled: e.target.checked }), toast)) && reload())} />
                <span />
              </span>
            </label>
            <div className="sa-form-row">
              <label>
                <span>Bir kompaniyaga oyiga, token</span>
                <input className="input" inputMode="numeric" disabled={!manage} value={allowance} onChange={(e) => setAllowance(e.target.value.replace(/\D/g, ""))} />
              </label>
            </div>
            {manage && (
              <div className="sa-form-actions">
                <button className="btn">Saqlash</button>
              </div>
            )}
          </form>
          {ai.topCompanies.length > 0 && (
            <ul className="sa-rows compact">
              {ai.topCompanies.map((c) => (
                <li key={c.companyId}>
                  <div>
                    <span className="sa-row-main">
                      <b>{c.name}</b>
                    </span>
                    <span className="sa-row-side">
                      <small>{compact(c.tokens)}</small>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Section
        title="Staffora tokenlari"
        subtitle={tokens ? `${tokens} ta token · ishlamaganlari oxirida sinaladi` : "Token yo‘q — mijozda token bo‘lmasa AI ishlamaydi"}
        actions={
          manage && tokens > 0 ? (
            <button className="btn btn-sm" onClick={() => void test()}>
              Hammasini sinash
            </button>
          ) : undefined
        }
      >
        <ul className="sa-rows">
          {ai.envKey && (
            <li>
              <div>
                <span className="sa-row-main">
                  <b>OpenAI · server muhiti</b>
                  <small>STAFFORA_AI_API_KEY</small>
                </span>
                <span className="sa-row-side">
                  <Dot tone="good" label="Sozlangan" />
                </span>
              </div>
            </li>
          )}
          {ai.credentials.map((c) => (
            <li key={c.id}>
              <div>
                <span className="sa-row-main">
                  <b>
                    {PROVIDER[c.provider] || c.provider}
                    {c.label ? ` · ${c.label}` : ""}
                  </b>
                  <small>
                    {c.model} · {c.keyHint}
                    {c.lastError && c.lastTestOk === false ? ` · ${c.lastError}` : ""}
                  </small>
                </span>
                <span className="sa-row-side">
                  <Dot tone={!c.active ? "muted" : c.lastTestOk === false ? "bad" : c.lastTestOk ? "good" : "info"} label={!c.active ? "O‘chiq" : c.lastTestOk === false ? "Ishlamadi" : c.lastTestOk ? "Ishlayapti" : "Sinalmagan"} />
                  {manage && (
                    <>
                      <button className="btn btn-sm btn-ghost" onClick={() => void test(c.id)}>
                        Sinash
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={async () => void ((await run(() => patch(`/super-admin/ai/platform/tokens/${c.id}`, { active: !c.active }), toast)) && reload())}>
                        {c.active ? "O‘chirish" : "Yoqish"}
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => setRemoving(c)}>
                        Olib tashlash
                      </button>
                    </>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
        {manage && (
          <form className="sa-form sa-token-form" onSubmit={add}>
            <label className="sa-field">
              <span>Yangi token</span>
              <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder="sk-…, AIza…, sk-ant-…, gsk_…" value={token} onChange={(e) => setToken(e.target.value)} />
            </label>
            <label className="sa-field">
              <span>Nomi (ixtiyoriy)</span>
              <input className="input" maxLength={60} placeholder="Masalan: asosiy" value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <button className="btn btn-primary" disabled={busy || token.trim().length < 20}>
              {busy ? "Tekshirilmoqda…" : "Qo‘shish"}
            </button>
          </form>
        )}
      </Section>
      {removing && (
        <ConfirmDialog
          title="Tokenni olib tashlash"
          text={`${PROVIDER[removing.provider] || removing.provider} tokeni (${removing.keyHint}) o‘chiriladi. Bu amalni qaytarib bo‘lmaydi.`}
          confirmLabel="Olib tashlash"
          danger
          onConfirm={async () => {
            if (await run(() => del(`/super-admin/ai/platform/tokens/${removing.id}`), toast, "Token olib tashlandi")) reload();
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

/* ---------------------------------------------------------------- companies --- */

function CompaniesTab() {
  const { data, error, reload } = useApi<CompaniesData>("/super-admin/ai/overview");
  const run = useAction();
  const toast = useToast();
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />;
  if (!data) return <Skeleton rows={7} />;
  return (
    <>
      <section className="sa-strip" aria-label="Kompaniyalar AI ko‘rsatkichlari">
        <div>
          <small>Sozlangan</small>
          <b>{num(data.totals.configured)}</b>
        </div>
        <div>
          <small>Yoqilgan</small>
          <b>{num(data.totals.enabled)}</b>
        </div>
        <div>
          <small>AI so‘rovlar</small>
          <b>{num(data.totals.requests)}</b>
        </div>
        <div>
          <small>Amallar</small>
          <b>{num(data.totals.actions)}</b>
        </div>
        <div>
          <small>Amal xatolari</small>
          <b>{num(data.totals.failures)}</b>
        </div>
      </section>
      <Section>
        <DataTable
          rows={data.companies}
          rowKey={(r) => r.companyId}
          empty={<p className="sa-empty">Hech bir kompaniya AI sozlamagan</p>}
          columns={[
            {
              key: "company",
              label: "Kompaniya",
              render: (r) => (
                <span className="stack">
                  <b>{r.companyName}</b>
                  <small>{r.config.hasApiKey ? `${PROVIDER[r.config.provider] || r.config.provider} · o‘z tokeni` : "Staffora tokeni"}</small>
                </span>
              ),
            },
            { key: "state", label: "Holat", render: (r) => <StatusBadge value={r.config.enabled ? "ACTIVE" : "DISABLED"} label={r.config.enabled ? "Yoqilgan" : "O‘chiq"} /> },
            {
              key: "usage",
              label: "Sarf",
              render: (r) => (
                <span className="stack">
                  <b>{num(r.usage.requests)} so‘rov</b>
                  <small>{compact(r.usage.inputTokens + r.usage.outputTokens)} token</small>
                </span>
              ),
            },
            {
              key: "actions",
              label: "Amallar",
              hideOnMobile: true,
              render: (r) => (
                <span className="stack">
                  <b>{num(r.actions.total)}</b>
                  <small>
                    {r.actions.pending} kutmoqda · {r.actions.failed} xato
                  </small>
                </span>
              ),
            },
            {
              key: "toggle",
              label: "",
              render: (r) => (
                <button
                  className="btn btn-sm"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (await run(() => patch(`/super-admin/ai/companies/${r.companyId}`, { enabled: !r.config.enabled }), toast, r.config.enabled ? "AI o‘chirildi" : "AI yoqildi")) void reload(true);
                  }}
                >
                  {r.config.enabled ? "O‘chirish" : "Yoqish"}
                </button>
              ),
            },
          ]}
        />
      </Section>
    </>
  );
}

type Tab = "support" | "analytics" | "answers" | "tokens" | "companies";

export default function AiControl() {
  const [tab, setTab] = useState<Tab>("support");
  const [chat, setChat] = useState<string | null>(null);
  const { data, error, reload } = useApi<SupportData>("/super-admin/support");
  const refresh = () => void reload(true);
  return (
    <>
      <PageHeader title="Staffora AI" subtitle="Telegram support, analitika, avto-javoblar, AI tokenlari va kompaniyalar" />
      <div className="sa-views">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: "support", label: "Telegram support", count: data?.stats.escalated || undefined },
            { value: "analytics", label: "Analitika" },
            { value: "answers", label: "Javoblar va sinov" },
            { value: "tokens", label: "AI tokenlari" },
            { value: "companies", label: "Kompaniyalar" },
          ]}
        />
      </div>
      {tab === "companies" ? (
        <CompaniesTab />
      ) : tab === "analytics" ? (
        <SupportAnalytics onOpenChat={setChat} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Skeleton rows={8} />
      ) : tab === "support" ? (
        <SupportTab data={data} reload={refresh} onOpenChat={setChat} />
      ) : tab === "answers" ? (
        <SupportAnswers settings={data.settings} onSaved={refresh} />
      ) : (
        <TokensTab data={data} reload={refresh} />
      )}
      {chat && <ChatDrawer key={chat} id={chat} quickReplies={data?.settings.quickReplies || []} onClose={() => setChat(null)} onChanged={refresh} />}
    </>
  );
}

export function AiControlPage() {
  return <AiControl />;
}
