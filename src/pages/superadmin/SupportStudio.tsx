import { useState, type FormEvent } from "react";
import { patch, post } from "../../api";
import { useApi } from "../../hooks";
import { Segmented, useToast } from "../../components/ui";
import { ChartCard, Columns, HBars } from "./charts";
import { ErrorState, Section, Skeleton, ago, compact, num, useAction, usePlatform } from "./kit";

/*
 * Telegram support AI — qo‘shimcha bo‘limlar:
 *   Analitika   — AI o‘zi hal qilgan ulush, operatorga uzatish, javob vaqti, mamnunlik (👍/👎), sabablar, operatorlar;
 *   Javoblar    — sinov maydoni (bot nima deydi), avto-javoblar (AI tokenisiz), operator shablonlari,
 *                 ish vaqti, salomlashish matni va baho so‘rash.
 */

export type QuickReply = { id: string; title: string; text: string };
export type FaqItem = { id: string; keywords: string[]; answer: string; enabled?: boolean; hits?: number };
export type SupportHours = { enabled: boolean; start: string; end: string; days: number[]; offMessage?: string };
export type StudioSettings = {
  askRating: boolean;
  greeting: { uz: string; ru: string };
  hours: SupportHours;
  workingNow: boolean;
  quickReplies: QuickReply[];
  faq: FaqItem[];
};

type Analytics = {
  from: string;
  to: string;
  days: { date: string; chats: number; newChats: number; escalated: number; resolved: number; trials: number; aiAnswers: number }[];
  totals: {
    active: number;
    aiOnly: number;
    aiRate: number | null;
    escalated: number;
    resolved: number;
    open: number;
    trials: number;
    aiAnswers: number;
    tokens: number;
    faqHits: number;
    firstReplyMedian: number | null;
    ratings: { up: number; neutral: number; down: number };
    csat: number | null;
  };
  reasons: { label: string; count: number }[];
  operators: { name: string; replies: number; resolved: number; medianMinutes: number | null }[];
  recentBad: { chatId: string; name: string; score: number; at: string }[];
};

type Preview = { route: "password" | "demo" | "human" | "greeting" | "faq" | "ai"; lang: "uz" | "ru"; replies: string[]; ms: number; offHours: boolean; tag?: string; note?: string; faqId?: string; usage?: { tokens: number; provider: string; model: string } };

const ROUTE: Record<Preview["route"], { label: string; tone: string }> = {
  ai: { label: "AI javobi", tone: "blue" },
  faq: { label: "Avto-javob · tokensiz", tone: "green" },
  human: { label: "Operatorga uzatiladi", tone: "amber" },
  demo: { label: "Sinov kabinet oqimi", tone: "violet" },
  password: { label: "Parol tiklash oqimi", tone: "violet" },
  greeting: { label: "Salomlashish", tone: "gray" },
};
const WEEK: [number, string][] = [
  [1, "Du"],
  [2, "Se"],
  [3, "Ch"],
  [4, "Pa"],
  [5, "Ju"],
  [6, "Sh"],
  [0, "Ya"],
];
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `n${Date.now()}${Math.random().toString(16).slice(2)}`);
/** Bot javoblari Telegram HTML’ida: panelda oddiy matn sifatida ko‘rsatamiz. */
export const plainText = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
const minutes = (value: number | null) => (value === null ? "—" : value < 60 ? `${value} daq` : `${Math.floor(value / 60)} soat ${value % 60 ? `${value % 60} daq` : ""}`.trim());
const AI_TIMEOUT = { timeoutMs: 45_000 };

/* ---------------------------------------------------------------- analitika --- */

export function SupportAnalytics({ onOpenChat }: { onOpenChat: (id: string) => void }) {
  const [days, setDays] = useState<"7" | "14" | "30">("14");
  const { data, error, reload } = useApi<Analytics>(`/super-admin/support/analytics?days=${days}`);
  const head = (
    <div className="sa-views">
      <Segmented<"7" | "14" | "30">
        value={days}
        onChange={setDays}
        options={[
          { value: "7", label: "7 kun" },
          { value: "14", label: "14 kun" },
          { value: "30", label: "30 kun" },
        ]}
      />
    </div>
  );
  if (error) return <>{head}<ErrorState message={error} onRetry={() => void reload()} /></>;
  if (!data) return <>{head}<Skeleton rows={8} /></>;
  const t = data.totals;
  const rated = t.ratings.up + t.ratings.neutral + t.ratings.down;
  return (
    <>
      {head}
      <section className="sa-strip" aria-label="Support analitikasi">
        <div>
          <small>Faol suhbatlar</small>
          <b>{num(t.active)}</b>
        </div>
        <div>
          <small>AI o‘zi hal qildi</small>
          <b>{t.aiRate === null ? "—" : `${t.aiRate}%`}</b>
        </div>
        <div>
          <small>Operatorga uzatildi</small>
          <b>{num(t.escalated)}</b>
        </div>
        <div>
          <small>Birinchi javob (mediana)</small>
          <b>{minutes(t.firstReplyMedian)}</b>
        </div>
        <div>
          <small>Mamnunlik{rated ? ` · ${rated} baho` : ""}</small>
          <b>{t.csat === null ? "—" : `${t.csat}%`}</b>
        </div>
        <div>
          <small>Avto-javoblar</small>
          <b>{num(t.faqHits)}</b>
        </div>
        <div>
          <small>Ochilgan sinovlar</small>
          <b>{num(t.trials)}</b>
        </div>
        <div>
          <small>AI token</small>
          <b>{compact(t.tokens)}</b>
        </div>
      </section>

      <div className="sa-grid-2">
        <ChartCard title="Suhbatlar" subtitle="Kunlik yozgan mijozlar" table={{ headers: ["Sana", "Suhbatlar", "Yangi", "AI javoblari"], rows: data.days.map((d) => [d.date, d.chats, d.newChats, d.aiAnswers]) }}>
          <Columns data={data.days} x="date" y="chats" name="Suhbatlar" />
        </ChartCard>
        <ChartCard title="Operatorga uzatilgan" subtitle={`Hozir ochiq: ${num(t.open)} · hal qilindi: ${num(t.resolved)}`} table={{ headers: ["Sana", "Uzatildi", "Hal qilindi"], rows: data.days.map((d) => [d.date, d.escalated, d.resolved]) }}>
          <Columns data={data.days} x="date" y="escalated" name="Uzatildi" color="var(--chart-late)" />
        </ChartCard>
      </div>

      <div className="sa-grid-2">
        {data.reasons.length ? (
          <ChartCard title="Nima uchun operator kerak bo‘ldi" subtitle="Murojaat matni bo‘yicha guruhlangan" table={{ headers: ["Sabab", "Murojaatlar"], rows: data.reasons.map((r) => [r.label, r.count]) }} height={Math.max(150, data.reasons.length * 38)}>
            <HBars data={data.reasons} label="label" value="count" name="Murojaatlar" />
          </ChartCard>
        ) : (
          <Section title="Nima uchun operator kerak bo‘ldi">
            <p className="sa-empty">Bu davrda operatorga uzatilmagan — AI o‘zi uddaladi</p>
          </Section>
        )}
        <Section title="Operatorlar" subtitle="Birinchi javob vaqti — murojaat uzatilgandan to jonli javobgacha">
          {data.operators.length ? (
            <ul className="sa-rows compact">
              {data.operators.map((o) => (
                <li key={o.name}>
                  <div>
                    <span className="sa-row-main">
                      <b>{o.name}</b>
                      <small>
                        {num(o.replies)} ta murojaatga javob · {num(o.resolved)} ta hal qildi
                      </small>
                    </span>
                    <span className="sa-row-side">
                      <small>{minutes(o.medianMinutes)}</small>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="sa-empty">Bu davrda jonli javob yozilmagan</p>
          )}
        </Section>
      </div>

      <Section title="Past baholar" subtitle={rated ? `👍 ${t.ratings.up} · 😐 ${t.ratings.neutral} · 👎 ${t.ratings.down}` : "Baho so‘rash «Javoblar» bo‘limida yoqiladi"}>
        {data.recentBad.length ? (
          <ul className="sa-rows">
            {data.recentBad.map((r) => (
              <li key={`${r.chatId}-${r.at}`}>
                <button type="button" onClick={() => onOpenChat(r.chatId)}>
                  <span className="sa-row-main">
                    <b>{r.name}</b>
                    <small>Baho: {r.score}/5 — suhbatni ochib sababini ko‘ring</small>
                  </span>
                  <span className="sa-row-side">
                    <small>{ago(r.at)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sa-empty">{rated ? "Past baho yo‘q 🎉" : "Hali baho yo‘q"}</p>
        )}
      </Section>
    </>
  );
}

/* ----------------------------------------------------------- sinov maydoni --- */

function Playground({ faq }: { faq: FaqItem[] }) {
  const toast = useToast();
  const run = useAction();
  const [text, setText] = useState("");
  const [lang, setLang] = useState<"auto" | "uz" | "ru">("auto");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ role: "user" | "assistant"; text: string; meta?: Preview }[]>([]);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    const history = log.slice(-10).map((m) => ({ role: m.role, text: m.text.slice(0, 1500) }));
    const result = await run(() => post<Preview>("/super-admin/support/test", { text: message, lang: lang === "auto" ? undefined : lang, history }, AI_TIMEOUT), toast);
    setBusy(false);
    if (!result) return;
    setText("");
    setLog((prev) => [...prev, { role: "user", text: message }, ...result.replies.map((r, i) => ({ role: "assistant" as const, text: plainText(r), meta: i === 0 ? result : undefined }))]);
  };
  const faqTitle = (id?: string) => faq.find((f) => f.id === id)?.keywords.slice(0, 3).join(", ");
  return (
    <Section
      title="Sinov maydoni"
      subtitle="Yangi mijoz yozganda bot nima javob berishini ko‘ring — Telegramga hech narsa yuborilmaydi"
      actions={
        log.length ? (
          <button className="btn btn-sm btn-ghost" onClick={() => setLog([])}>
            Tozalash
          </button>
        ) : undefined
      }
    >
      <ol className="sa-chat sa-play" aria-label="Sinov suhbati" aria-live="polite">
        {log.map((m, i) => (
          <li key={i} className={m.role === "user" ? "in" : "out"}>
            <p>{m.text}</p>
            {m.meta && (
              <span className="sa-play-meta">
                <span className={`badge ${ROUTE[m.meta.route].tone}`}>{ROUTE[m.meta.route].label}</span>
                {m.meta.route === "faq" && m.meta.faqId ? <small>«{faqTitle(m.meta.faqId)}»</small> : null}
                {m.meta.usage ? (
                  <small>
                    {compact(m.meta.usage.tokens)} token · {m.meta.usage.model}
                  </small>
                ) : null}
                <small>{(m.meta.ms / 1000).toFixed(1)} s</small>
                {m.meta.offHours && (m.meta.route === "human" || m.meta.tag === "HUMAN") && <small>🌙 ish vaqtidan tashqari</small>}
                {m.meta.note && <small>{m.meta.note}</small>}
              </span>
            )}
          </li>
        ))}
        {!log.length && <li className="sa-empty">Masalan: «Narxlar qancha?», «Face ID ishlamayapti», «демо хочу»</li>}
      </ol>
      <form className="sa-reply" onSubmit={submit}>
        <textarea
          className="input"
          rows={2}
          maxLength={1000}
          placeholder="Mijoz xabari…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button className="btn btn-primary" disabled={busy || !text.trim()}>
          {busy ? "Javob…" : "Sinash"}
        </button>
      </form>
      <div className="sa-play-foot">
        <Segmented<"auto" | "uz" | "ru">
          value={lang}
          onChange={setLang}
          options={[
            { value: "auto", label: "Til: avto" },
            { value: "uz", label: "O‘zbek" },
            { value: "ru", label: "Rus" },
          ]}
        />
        <small>AI javoblari token sarflaydi (jurnalga yoziladi). Avto-javob va qat’iy qadamlar — tokensiz.</small>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------- avto-javoblar --- */

type FaqDraft = { id?: string; keywords: string; answer: string; enabled: boolean; hits?: number; key: string };
const toFaqDraft = (f: FaqItem): FaqDraft => ({ id: f.id, keywords: f.keywords.join(", "), answer: f.answer, enabled: f.enabled !== false, hits: f.hits, key: f.id });

function FaqEditor({ items, manage, onSaved }: { items: FaqItem[]; manage: boolean; onSaved: () => void }) {
  const toast = useToast();
  const run = useAction();
  const [rows, setRows] = useState<FaqDraft[]>(() => items.map(toFaqDraft));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const update = (key: string, change: Partial<FaqDraft>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...change } : r)));
    setDirty(true);
  };
  const valid = rows.every((r) => r.keywords.split(/[,;\n]/).some((k) => k.trim().length >= 2) && r.answer.trim());
  const save = async () => {
    setBusy(true);
    const faq = rows.map((r) => ({ id: r.id, keywords: r.keywords, answer: r.answer.trim(), enabled: r.enabled }));
    if (await run(() => patch("/super-admin/support/settings", { faq }), toast, "Avto-javoblar saqlandi")) {
      setDirty(false);
      onSaved();
    }
    setBusy(false);
  };
  return (
    <Section title="Avto-javoblar" subtitle="Xabarda kalit so‘z bo‘lsa, bot darhol shu javobni beradi — AI tokeni sarflanmaydi">
      {rows.length ? (
        <ul className="sa-faq">
          {rows.map((r) => (
            <li key={r.key} className={r.enabled ? "" : "off"}>
              <div className="sa-faq-head">
                <input
                  className="input"
                  placeholder="Kalit so‘zlar: narx, tarif, цена"
                  aria-label="Kalit so‘zlar"
                  value={r.keywords}
                  maxLength={400}
                  disabled={!manage}
                  onChange={(e) => update(r.key, { keywords: e.target.value })}
                />
                <label className="switch" title={r.enabled ? "Yoqilgan" : "O‘chiq"}>
                  <input type="checkbox" checked={r.enabled} disabled={!manage} onChange={(e) => update(r.key, { enabled: e.target.checked })} aria-label="Yoqilgan" />
                  <span />
                </label>
                {manage && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      setRows((prev) => prev.filter((x) => x.key !== r.key));
                      setDirty(true);
                    }}
                  >
                    O‘chirish
                  </button>
                )}
              </div>
              <textarea className="input" rows={2} maxLength={1500} placeholder="Javob matni" aria-label="Javob" value={r.answer} disabled={!manage} onChange={(e) => update(r.key, { answer: e.target.value })} />
              {r.hits ? <small>{num(r.hits)} marta javob berdi</small> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="sa-empty">Hali avto-javob yo‘q. Ko‘p so‘raladigan savollarni qo‘shing: narx, to‘lov, aloqa, ish vaqti.</p>
      )}
      {manage && (
        <div className="sa-form-actions">
          <button
            type="button"
            className="btn"
            disabled={rows.length >= 50}
            onClick={() => {
              setRows((prev) => [...prev, { keywords: "", answer: "", enabled: true, key: uid() }]);
              setDirty(true);
            }}
          >
            Qo‘shish
          </button>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy || !valid} onClick={() => void save()}>
            {busy ? "Saqlanmoqda…" : "Saqlash"}
          </button>
          {!valid && <small className="sa-hint">Har bir javobda kalit so‘z (≥2 harf) va matn bo‘lsin</small>}
        </div>
      )}
    </Section>
  );
}

/* --------------------------------------------------------- shablon javoblar --- */

type ReplyDraft = { id?: string; title: string; text: string; key: string };

function QuickRepliesEditor({ items, manage, onSaved }: { items: QuickReply[]; manage: boolean; onSaved: () => void }) {
  const toast = useToast();
  const run = useAction();
  const [rows, setRows] = useState<ReplyDraft[]>(() => items.map((r) => ({ ...r, key: r.id })));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const update = (key: string, change: Partial<ReplyDraft>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...change } : r)));
    setDirty(true);
  };
  const valid = rows.every((r) => r.title.trim() && r.text.trim());
  const save = async () => {
    setBusy(true);
    const quickReplies = rows.map((r) => ({ id: r.id, title: r.title.trim(), text: r.text.trim() }));
    if (await run(() => patch("/super-admin/support/settings", { quickReplies }), toast, "Shablonlar saqlandi")) {
      setDirty(false);
      onSaved();
    }
    setBusy(false);
  };
  return (
    <Section title="Shablon javoblar" subtitle="Suhbat oynasida bir bosishda javob maydoniga qo‘yiladi">
      {rows.length ? (
        <ul className="sa-faq">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="sa-faq-head">
                <input className="input" placeholder="Nomi: To‘lov rekvizitlari" aria-label="Shablon nomi" value={r.title} maxLength={40} disabled={!manage} onChange={(e) => update(r.key, { title: e.target.value })} />
                {manage && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      setRows((prev) => prev.filter((x) => x.key !== r.key));
                      setDirty(true);
                    }}
                  >
                    O‘chirish
                  </button>
                )}
              </div>
              <textarea className="input" rows={2} maxLength={1500} placeholder="Matn" aria-label="Shablon matni" value={r.text} disabled={!manage} onChange={(e) => update(r.key, { text: e.target.value })} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="sa-empty">Shablon yo‘q. Masalan: salomlashish, to‘lov rekvizitlari, ilovani yuklash havolasi.</p>
      )}
      {manage && (
        <div className="sa-form-actions">
          <button
            type="button"
            className="btn"
            disabled={rows.length >= 40}
            onClick={() => {
              setRows((prev) => [...prev, { title: "", text: "", key: uid() }]);
              setDirty(true);
            }}
          >
            Qo‘shish
          </button>
          <button type="button" className="btn btn-primary" disabled={!dirty || busy || !valid} onClick={() => void save()}>
            {busy ? "Saqlanmoqda…" : "Saqlash"}
          </button>
        </div>
      )}
    </Section>
  );
}

/* ----------------------------------------------- ish vaqti, salom va baho --- */

function Behaviour({ settings, manage, onSaved }: { settings: StudioSettings; manage: boolean; onSaved: () => void }) {
  const toast = useToast();
  const run = useAction();
  const [hours, setHours] = useState<SupportHours>({ ...settings.hours, offMessage: settings.hours.offMessage || "" });
  const [greeting, setGreeting] = useState(settings.greeting);
  const [askRating, setAskRating] = useState(settings.askRating);
  const [busy, setBusy] = useState(false);
  const toggleDay = (day: number) => setHours((h) => ({ ...h, days: h.days.includes(day) ? h.days.filter((d) => d !== day) : [...h.days, day] }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const body = { hours: { ...hours, offMessage: hours.offMessage?.trim() || undefined }, greeting: { uz: greeting.uz.trim(), ru: greeting.ru.trim() }, askRating };
    if (await run(() => patch("/super-admin/support/settings", body), toast, "Saqlandi")) onSaved();
    setBusy(false);
  };
  return (
    <Section title="Ish vaqti, salom va baho" subtitle={settings.hours.enabled ? (settings.workingNow ? "Hozir ish vaqti" : "Hozir ish vaqtidan tashqari") : "Ish vaqti belgilanmagan — doim ochiq"}>
      <form className="sa-form" onSubmit={submit}>
        <label className="sa-toggle">
          <span>
            <b>Ish vaqti</b>
            <small>Tashqarida operatorga uzatilganda mijoz javob qachon kelishini biladi (Toshkent vaqti)</small>
          </span>
          <span className="switch">
            <input type="checkbox" checked={hours.enabled} disabled={!manage} onChange={(e) => setHours({ ...hours, enabled: e.target.checked })} />
            <span />
          </span>
        </label>
        {hours.enabled && (
          <>
            <div className="sa-form-row">
              <label>
                <span>Boshlanadi</span>
                <input className="input" type="time" value={hours.start} disabled={!manage} onChange={(e) => setHours({ ...hours, start: e.target.value })} />
              </label>
              <label>
                <span>Tugaydi</span>
                <input className="input" type="time" value={hours.end} disabled={!manage} onChange={(e) => setHours({ ...hours, end: e.target.value })} />
              </label>
            </div>
            <div className="sa-days" role="group" aria-label="Ish kunlari">
              {WEEK.map(([day, label]) => (
                <button key={day} type="button" className={hours.days.includes(day) ? "on" : ""} aria-pressed={hours.days.includes(day)} disabled={!manage} onClick={() => toggleDay(day)}>
                  {label}
                </button>
              ))}
            </div>
            <label className="sa-field sa-field-short">
              <span>Ish vaqtidan tashqari xabar (ixtiyoriy)</span>
              <textarea className="input" rows={2} maxLength={400} placeholder={`Bo‘sh bo‘lsa: «Hozir ish vaqtidan tashqari. Menejer ish vaqtida javob beradi: ${hours.start}–${hours.end}.»`} value={hours.offMessage} disabled={!manage} onChange={(e) => setHours({ ...hours, offMessage: e.target.value })} />
            </label>
          </>
        )}
        <div className="sa-form-row">
          <label>
            <span>Salomlashish (o‘zbekcha)</span>
            <textarea className="input" rows={3} maxLength={600} placeholder="Bo‘sh bo‘lsa — standart salom" value={greeting.uz} disabled={!manage} onChange={(e) => setGreeting({ ...greeting, uz: e.target.value })} />
          </label>
          <label>
            <span>Salomlashish (ruscha)</span>
            <textarea className="input" rows={3} maxLength={600} placeholder="Пусто — стандартное приветствие" value={greeting.ru} disabled={!manage} onChange={(e) => setGreeting({ ...greeting, ru: e.target.value })} />
          </label>
        </div>
        <label className="sa-toggle">
          <span>
            <b>Baho so‘rash</b>
            <small>Murojaat «Hal qilindi» bo‘lgach mijozdan 👍 yoki 👎 so‘raladi; 👎 bo‘lsa sizga xabar keladi</small>
          </span>
          <span className="switch">
            <input type="checkbox" checked={askRating} disabled={!manage} onChange={(e) => setAskRating(e.target.checked)} />
            <span />
          </span>
        </label>
        {manage && (
          <div className="sa-form-actions">
            <button className="btn btn-primary" disabled={busy || (hours.enabled && !hours.days.length)}>
              {busy ? "Saqlanmoqda…" : "Saqlash"}
            </button>
            {hours.enabled && !hours.days.length && <small className="sa-hint">Kamida bitta ish kunini tanlang</small>}
          </div>
        )}
      </form>
    </Section>
  );
}

export function SupportAnswers({ settings, onSaved }: { settings: StudioSettings; onSaved: () => void }) {
  const { can } = usePlatform();
  const manage = can("settings.manage");
  const canTest = can("support.manage");
  return (
    <>
      {canTest && <Playground faq={settings.faq} />}
      <div className="sa-grid-2">
        <FaqEditor key={`faq-${settings.faq.map((f) => f.id).join()}`} items={settings.faq} manage={manage} onSaved={onSaved} />
        <QuickRepliesEditor key={`qr-${settings.quickReplies.map((r) => r.id).join()}`} items={settings.quickReplies} manage={manage} onSaved={onSaved} />
      </div>
      <Behaviour settings={settings} manage={manage} onSaved={onSaved} />
      {!manage && <p className="sa-note">O‘zgartirish uchun «Global sozlamalar» ruxsati kerak.</p>}
    </>
  );
}
