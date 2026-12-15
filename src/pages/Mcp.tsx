import { useMemo, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { ArrowLeftRight, Check, Copy, KeyRound, Plus, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { del, errorText, post, put } from "../api";
import { useApi } from "../hooks";
import { roleLabels, useAuth } from "../auth";
import { Confirm, Modal, Segmented, useToast } from "../components/ui";
import mark from "../assets/staffora-mark.svg";
import type { Role } from "@/lib/types";
import "../mcp.css";

/*
 * AI ulanishlar (MCP): Claude, ChatGPT, Claude Code, Cursor va boshqa ilovalar Staffora’ga
 * foydalanuvchining o‘z ruxsatlari bilan ulanadi. Bu yerda: server manzili, ulash yo‘riqnomasi,
 * faol ulanishlar (OAuth va tokenlar), vositalar, kompaniya sozlamasi va faoliyat jurnali.
 */

type Token = {
  id: string;
  kind: "PAT" | "OAUTH";
  name: string;
  scope: "read" | "write";
  prefix: string;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  lastClient?: string;
  userName: string;
  mine: boolean;
};
type Activity = { id: string; client?: string; tool: string; ok: boolean; write: boolean; error?: string; durationMs: number; createdAt: string; userName: string };
type Tool = { name: string; title: string; write: boolean; available: boolean };
type Overview = {
  serverUrl: string;
  enabled: boolean;
  allowWrite: boolean;
  canManage: boolean;
  canConnect: boolean;
  role: Role;
  tokens: Token[];
  activity: Activity[];
  stats: { calls: number; writes: number; errors: number; connections: number };
  tools: Tool[];
};

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("ru-RU", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
const since = (iso?: string) => {
  if (!iso) return "hali ishlatilmagan";
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return "hozirgina";
  if (minutes < 60) return `${minutes} daq oldin`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} soat oldin`;
  return when(iso);
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function CopyButton({ text, label = "Nusxalash", primary }: { text: string; label?: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`btn ${primary ? "btn-primary" : "btn-sm"} mcp-copy`}
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          window.setTimeout(() => setDone(false), 1600);
        }
      }}
    >
      <span className="mcp-swap" data-on={done}>
        <Copy size={15} aria-hidden />
        <Check size={15} aria-hidden />
      </span>
      {done ? "Nusxalandi" : label}
    </button>
  );
}

function Snippet({ code, label, wrap }: { code: string; label: string; wrap?: boolean }) {
  return (
    <div className={`mcp-snippet ${wrap ? "wrap" : ""}`}>
      <div className="mcp-snippet-head">
        <span>{label}</span>
        <CopyButton text={code} />
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

/* ------------------------------------------------------------ yo‘riqnoma --- */

type ClientKey = "claude" | "chatgpt" | "code" | "cursor" | "other";
const CLIENTS: { value: ClientKey; label: string }[] = [
  { value: "claude", label: "Claude" },
  { value: "chatgpt", label: "ChatGPT" },
  { value: "code", label: "Claude Code" },
  { value: "cursor", label: "Cursor" },
  { value: "other", label: "Boshqa" },
];

const cursorConfig = (url: string, token: string) =>
  JSON.stringify({ mcpServers: { staffora: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
const claudeCodeOAuth = (url: string) => `claude mcp add --transport http staffora ${url}`;
const claudeCodeToken = (url: string, token: string) => `claude mcp add --transport http staffora ${url} --header "Authorization: Bearer ${token}"`;

function Guide({ client, url, onToken }: { client: ClientKey; url: string; onToken: () => void }) {
  if (client === "claude")
    return (
      <div className="mcp-guide">
        <ol className="mcp-steps">
          <li>
            Claude’da <b>Settings → Connectors</b> bo‘limini oching va <b>Add custom connector</b> ni bosing.
          </li>
          <li>
            Nomiga <b>Staffora</b>, manzilga server manzilini qo‘ying va <b>Add</b> ni bosing.
          </li>
          <li>
            <b>Connect</b> ni bosing — ochilgan Staffora oynasida ruxsat bering.
          </li>
        </ol>
        <p className="mcp-hint">claude.ai, Claude Desktop va telefondagi Claude ilovasida bir xil ishlaydi. Suhbatda so‘rang: «Bugun kim kechikdi?»</p>
      </div>
    );
  if (client === "chatgpt")
    return (
      <div className="mcp-guide">
        <ol className="mcp-steps">
          <li>
            ChatGPT’da <b>Settings → Apps &amp; Connectors → Advanced</b> bo‘limida <b>Developer mode</b> ni yoqing.
          </li>
          <li>
            <b>Create</b> ni bosing: nomi <b>Staffora</b>, MCP Server URL — server manzili, Authentication — <b>OAuth</b>.
          </li>
          <li>
            <b>Connect</b> ni bosing va Staffora oynasida ruxsat bering. Suhbatda <b>+ → Staffora</b> ni tanlang.
          </li>
        </ol>
        <p className="mcp-hint">Plus, Pro, Business va Enterprise tariflarida ishlaydi.</p>
      </div>
    );
  if (client === "code")
    return (
      <div className="mcp-guide">
        <Snippet label="Terminalda" code={claudeCodeOAuth(url)} wrap />
        <p className="mcp-hint">
          So‘ng Claude Code ichida <code>/mcp</code> → <b>staffora</b> → <b>Authenticate</b>. Brauzer ochiladi — ruxsat bering. Token bilan ulash uchun{" "}
          <button type="button" className="mcp-link" onClick={onToken}>
            token yarating
          </button>
          .
        </p>
      </div>
    );
  if (client === "cursor")
    return (
      <div className="mcp-guide">
        <ol className="mcp-steps">
          <li>
            <button type="button" className="mcp-link" onClick={onToken}>
              Token yarating
            </button>{" "}
            — tayyor sozlama shu yerda chiqadi.
          </li>
          <li>
            Uni <code>~/.cursor/mcp.json</code> fayliga qo‘ying va Cursor’ni qayta oching.
          </li>
        </ol>
        <Snippet label="~/.cursor/mcp.json" code={cursorConfig(url, "stf_pat_…")} />
      </div>
    );
  return (
    <div className="mcp-guide">
      <dl className="mcp-spec">
        <div>
          <dt>Transport</dt>
          <dd>Streamable HTTP</dd>
        </div>
        <div>
          <dt>Kirish</dt>
          <dd>OAuth 2.1 (PKCE, avtomatik ro‘yxat) yoki Bearer token</dd>
        </div>
        <div>
          <dt>Sarlavha</dt>
          <dd>
            <code>Authorization: Bearer stf_pat_…</code>
          </dd>
        </div>
      </dl>
      <p className="mcp-hint">VS Code, Windsurf, Gemini CLI va MCP’ni qo‘llaydigan boshqa ilovalar shu manzil bilan ulanadi.</p>
    </div>
  );
}

/* --------------------------------------------------------------- sahifa --- */

export function McpSettingsPage() {
  const toast = useToast();
  const overview = useApi<Overview>("/mcp");
  const [client, setClient] = useState<ClientKey>("claude");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ token: string; item: Token } | null>(null);
  const [revoking, setRevoking] = useState<Token | null>(null);
  const [saving, setSaving] = useState(false);
  const data = overview.data;

  async function saveConfig(next: { enabled: boolean; allowWrite: boolean }) {
    setSaving(true);
    try {
      await put("/mcp/config", next);
      await overview.reload(true);
      toast("Sozlama saqlandi");
    } catch (reason) {
      toast(errorText(reason));
    } finally {
      setSaving(false);
    }
  }

  if (overview.loading && !data)
    return (
      <div className="page mcp-page">
        <div className="mcp-skeleton" aria-busy="true" />
      </div>
    );
  if (!data)
    return (
      <div className="page mcp-page">
        <div className="mcp-error" role="alert">
          <TriangleAlert size={16} />
          <span>{overview.error || "Ma’lumot yuklanmadi."}</span>
          <button type="button" className="btn btn-sm" onClick={() => void overview.reload()}>
            Qayta urinish
          </button>
        </div>
      </div>
    );

  const readTools = data.tools.filter((t) => !t.write);
  const writeTools = data.tools.filter((t) => t.write);

  return (
    <div className="page mcp-page">
      <header className="mcp-hero">
        <div>
          <span className="mcp-state">
            <i className={data.enabled ? "on" : "off"} />
            {data.enabled ? (data.allowWrite ? "Yoqilgan · to‘liq ruxsat" : "Yoqilgan · faqat o‘qish") : "O‘chirilgan"}
          </span>
          <h1>AI ulanishlar</h1>
          <p>Claude, ChatGPT va boshqa AI ilovalar Staffora bilan sizning ruxsatlaringiz doirasida ishlaydi: savolga javob beradi, tahlil qiladi va o‘zgartiradi.</p>
        </div>
        <div className="mcp-orbit" aria-hidden>
          <img src={mark} alt="" />
          <span>C</span>
          <span>G</span>
          <span>⌘</span>
        </div>
      </header>

      <section className="mcp-url" aria-label="Server manzili">
        <div>
          <span className="mcp-label">MCP server manzili</span>
          <code>{data.serverUrl}</code>
        </div>
        <CopyButton text={data.serverUrl} primary />
      </section>

      <div className="mcp-stats">
        <div>
          <strong>{data.stats.connections}</strong>
          <span>faol ulanish</span>
        </div>
        <div>
          <strong>{data.stats.calls}</strong>
          <span>so‘rov · 7 kun</span>
        </div>
        <div>
          <strong>{data.stats.writes}</strong>
          <span>o‘zgartirish · 7 kun</span>
        </div>
      </div>

      {data.canConnect && data.enabled && (
        <section className="mcp-card">
          <div className="mcp-card-head">
            <h2>Ulash</h2>
            <Segmented value={client} options={CLIENTS} onChange={setClient} />
          </div>
          <Guide client={client} url={data.serverUrl} onToken={() => setCreating(true)} />
        </section>
      )}

      <section className="mcp-card">
        <div className="mcp-card-head">
          <h2>Ulanishlar</h2>
          {data.canConnect && data.enabled && (
            <button type="button" className="btn btn-sm" onClick={() => setCreating(true)}>
              <Plus size={15} /> Token yaratish
            </button>
          )}
        </div>
        {data.tokens.length ? (
          <ul className="mcp-rows">
            {data.tokens.map((t) => (
              <li key={t.id}>
                <span className="mcp-mono" aria-hidden>
                  {(t.lastClient || t.name).slice(0, 1).toUpperCase()}
                </span>
                <span className="mcp-row-main">
                  <b>{t.kind === "OAUTH" ? t.lastClient || t.name : t.name}</b>
                  <small>
                    {t.kind === "OAUTH" ? "OAuth" : `Token ${t.prefix}…`}
                    {!t.mine && ` · ${t.userName}`} · {since(t.lastUsedAt)}
                    {t.kind === "PAT" && t.expiresAt ? ` · ${when(t.expiresAt).slice(0, 5)} gacha` : ""}
                  </small>
                </span>
                <span className={`mcp-scope ${t.scope}`}>
                  <i />
                  {t.scope === "write" ? "To‘liq" : "O‘qish"}
                </span>
                <button type="button" className="mcp-icon-btn" aria-label={`${t.name} ulanishini o‘chirish`} title="O‘chirish" onClick={() => setRevoking(t)}>
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mcp-empty">Hali hech qanday AI ilova ulanmagan. Yuqoridagi yo‘riqnoma bo‘yicha birinchisini ulang.</p>
        )}
      </section>

      <div className="mcp-split">
        <section className="mcp-card">
          <div className="mcp-card-head">
            <h2>Nima qila oladi</h2>
          </div>
          <div className="mcp-tools">
            <div>
              <span className="mcp-label">Ko‘rish va tahlil</span>
              <ul>
                {readTools.map((t) => (
                  <li key={t.name}>{t.title}</li>
                ))}
                <li>Panelning istalgan bo‘limi (API orqali)</li>
              </ul>
            </div>
            {writeTools.length > 0 && (
              <div>
                <span className="mcp-label">O‘zgartirish</span>
                <ul className="write">
                  {writeTools.map((t) => (
                    <li key={t.name} className={t.available ? "" : "off"}>
                      {t.title}
                    </li>
                  ))}
                  <li className={data.allowWrite ? "" : "off"}>Panelda qila oladigan boshqa amallar</li>
                </ul>
              </div>
            )}
          </div>
        </section>

        <section className="mcp-card">
          <div className="mcp-card-head">
            <h2>Xavfsizlik</h2>
          </div>
          {data.canManage && (
            <div className="mcp-toggles">
              <Toggle
                label="AI ulanishlar"
                hint="O‘chirilsa — barcha ulangan ilovalar darhol to‘xtaydi"
                checked={data.enabled}
                disabled={saving}
                onChange={(enabled) => void saveConfig({ enabled, allowWrite: data.allowWrite })}
              />
              <Toggle
                label="O‘zgartirishga ruxsat"
                hint="O‘chirilsa — AI faqat ko‘radi va tahlil qiladi"
                checked={data.allowWrite}
                disabled={saving || !data.enabled}
                onChange={(allowWrite) => void saveConfig({ enabled: data.enabled, allowWrite })}
              />
            </div>
          )}
          <ul className="mcp-facts">
            <li>
              <ShieldCheck size={15} aria-hidden /> AI faqat sizning rolingiz ({roleLabels[data.role]}) ko‘ra oladigan ma’lumotni ko‘radi.
            </li>
            <li>
              <KeyRound size={15} aria-hidden /> Parollar, kalitlar va kirish sozlamalari AI uchun yopiq.
            </li>
            <li>
              <ArrowLeftRight size={15} aria-hidden /> Har bir o‘zgartirish audit jurnalida «Ism (Claude · MCP)» bo‘lib yoziladi.
            </li>
          </ul>
        </section>
      </div>

      <section className="mcp-card">
        <div className="mcp-card-head">
          <h2>Faoliyat</h2>
          {data.stats.errors > 0 && <span className="mcp-muted">{data.stats.errors} ta xato · 7 kun</span>}
        </div>
        {data.activity.length ? (
          <div className="mcp-table-wrap">
            <table className="mcp-table">
              <thead>
                <tr>
                  <th>Vaqt</th>
                  <th>Ilova</th>
                  <th>Amal</th>
                  <th>Kim</th>
                  <th aria-label="Holat" />
                </tr>
              </thead>
              <tbody>
                {data.activity.map((a) => (
                  <tr key={a.id}>
                    <td className="num">{when(a.createdAt)}</td>
                    <td>{a.client || "—"}</td>
                    <td>
                      <code>{a.tool}</code>
                      {a.write && <span className="mcp-tag">o‘zgartirish</span>}
                    </td>
                    <td>{a.userName}</td>
                    <td title={a.error || "Bajarildi"}>
                      <i className={`mcp-dot ${a.ok ? "ok" : "bad"}`} aria-label={a.ok ? "Bajarildi" : "Xato"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mcp-empty">AI ilovalar so‘rov yuborganda shu yerda ko‘rinadi.</p>
        )}
      </section>

      {creating && (
        <CreateToken
          allowWrite={data.allowWrite}
          onClose={() => setCreating(false)}
          onCreated={async (result) => {
            setCreating(false);
            setCreated(result);
            await overview.reload(true);
          }}
        />
      )}
      {created && (
        <Modal title="Token tayyor" size="wide" onClose={() => setCreated(null)}>
          <div className="mcp-created">
            <p className="mcp-warn">
              <TriangleAlert size={15} aria-hidden /> Tokenni hozir nusxalang — u boshqa ko‘rsatilmaydi.
            </p>
            <div className="mcp-secret">
              <code>{created.token}</code>
              <CopyButton text={created.token} primary />
            </div>
            <Snippet label="Claude Code" code={claudeCodeToken(data.serverUrl, created.token)} wrap />
            <Snippet label="Cursor · ~/.cursor/mcp.json" code={cursorConfig(data.serverUrl, created.token)} />
          </div>
        </Modal>
      )}
      {revoking && (
        <Confirm
          title="Ulanish o‘chirilsinmi?"
          text={`«${revoking.kind === "OAUTH" ? revoking.lastClient || revoking.name : revoking.name}» Staffora’ga boshqa kira olmaydi. Qayta ulash uchun yangidan ruxsat berish kerak bo‘ladi.`}
          confirmLabel="O‘chirish"
          danger
          onConfirm={async () => {
            await del(`/mcp/tokens/${revoking.id}`);
            toast("Ulanish o‘chirildi");
            await overview.reload(true);
          }}
          onClose={() => setRevoking(null)}
        />
      )}
    </div>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className={`mcp-toggle ${disabled ? "disabled" : ""}`}>
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="mcp-switch" onClick={() => onChange(!checked)}>
        <i />
      </button>
    </div>
  );
}

function CreateToken({ allowWrite, onClose, onCreated }: { allowWrite: boolean; onClose: () => void; onCreated: (result: { token: string; item: Token }) => void | Promise<void> }) {
  const [name, setName] = useState("Claude Desktop");
  const [scope, setScope] = useState<"write" | "read">(allowWrite ? "write" : "read");
  const [days, setDays] = useState<"30" | "90" | "365" | "never">("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await post<{ token: string; item: Token }>("/mcp/tokens", { name: name.trim(), scope, expiresInDays: days === "never" ? null : Number(days) });
      await onCreated(result);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Yangi token" size="narrow" onClose={onClose}>
      <form className="mcp-form" onSubmit={(e) => void submit(e)}>
        <label className="mcp-field">
          <span>Qaysi ilova uchun</span>
          <input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Cursor" />
        </label>
        <div className="mcp-field">
          <span>Ruxsat</span>
          <Segmented
            value={scope}
            options={allowWrite ? [{ value: "write", label: "To‘liq" }, { value: "read", label: "Faqat o‘qish" }] : [{ value: "read", label: "Faqat o‘qish" }]}
            onChange={setScope}
          />
        </div>
        <label className="mcp-field">
          <span>Amal qilish muddati</span>
          <select className="input" value={days} onChange={(e) => setDays(e.target.value as typeof days)}>
            <option value="30">30 kun</option>
            <option value="90">90 kun</option>
            <option value="365">1 yil</option>
            <option value="never">Muddatsiz</option>
          </select>
        </label>
        {error && (
          <p className="mcp-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="mcp-form-foot">
          <button type="button" className="btn" onClick={onClose}>
            Bekor qilish
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim()}>
            {busy ? "Yaratilmoqda…" : "Yaratish"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------- rozilik sahifasi --- */

type ConsentInfo = {
  client: { name: string; clientUri?: string; redirectHost: string };
  user: { name: string; email: string; role: Role };
  company: { name: string };
  requested: "read" | "write";
  allowWrite: boolean;
  tools: Tool[];
};

export function ConnectPage() {
  const { search } = useLocation();
  const { user } = useAuth();
  const info = useApi<ConsentInfo>(`/mcp/oauth/request${search}`);
  const [access, setAccess] = useState<"write" | "read" | null>(null);
  const [busy, setBusy] = useState<"" | "approve" | "deny">("");
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState<"approved" | "denied" | null>(null);
  const data = info.data;
  const chosen = access || (data && data.allowWrite && data.requested === "write" ? "write" : "read");
  const params = useMemo(() => Object.fromEntries(new URLSearchParams(search)), [search]);

  async function decide(approve: boolean) {
    setBusy(approve ? "approve" : "deny");
    setError("");
    try {
      const result = await post<{ redirect: string }>("/mcp/oauth/decision", { ...params, approve, access: chosen });
      setLeaving(approve ? "approved" : "denied");
      window.location.assign(result.redirect);
    } catch (reason) {
      setError(errorText(reason));
      setBusy("");
    }
  }

  const sample = (data?.tools || []).filter((t) => t.available);
  const reads = sample.filter((t) => !t.write).slice(0, 4).map((t) => t.title.toLowerCase());
  const writes = sample.filter((t) => t.write).slice(0, 4).map((t) => t.title.toLowerCase());

  return (
    <main className="mcp-connect">
      <div className="mcp-connect-card">
        <div className="mcp-pair" aria-hidden>
          <span className="client">{(data?.client.name || "AI").slice(0, 1)}</span>
          <i />
          <img src={mark} alt="" />
        </div>

        {info.loading && !data ? (
          <div className="mcp-connect-body">
            <div className="mcp-skeleton small" aria-busy="true" />
          </div>
        ) : !data ? (
          <div className="mcp-connect-body">
            <h1>Ulanib bo‘lmadi</h1>
            <p className="mcp-connect-sub">{info.error || "So‘rov noto‘g‘ri yoki eskirgan."}</p>
            <a className="btn btn-primary mcp-wide" href="/settings/mcp">
              Panelga qaytish
            </a>
          </div>
        ) : leaving ? (
          <div className="mcp-connect-body">
            <h1>{leaving === "approved" ? `${data.client.name} ulandi` : "Ulanish rad etildi"}</h1>
            <p className="mcp-connect-sub">{data.client.name} oynasiga qaytishingiz mumkin. Bu sahifani yopsa bo‘ladi.</p>
          </div>
        ) : (
          <div className="mcp-connect-body">
            <h1>{data.client.name} Staffora’ga ulanmoqchi</h1>
            <p className="mcp-connect-sub">
              {data.company.name} · {user?.name || data.user.name}
            </p>

            <ul className="mcp-grants">
              <li>
                <i className="on" />
                <span>
                  <b>Ko‘rish va tahlil</b>
                  <small>{reads.length ? `${reads.join(", ")} va boshqalar` : "Davomat, xodimlar va hisobotlar"}</small>
                </span>
              </li>
              {data.allowWrite && writes.length > 0 && (
                <li className={chosen === "write" ? "" : "muted"}>
                  <i className={chosen === "write" ? "warn" : ""} />
                  <span>
                    <b>O‘zgartirish</b>
                    <small>{writes.join(", ")} va boshqalar</small>
                  </span>
                </li>
              )}
              <li>
                <i className="on" />
                <span>
                  <b>{roleLabels[data.user.role]} ruxsatlari doirasida</b>
                  <small>Parollar va kirish sozlamalari yopiq</small>
                </span>
              </li>
            </ul>

            {data.allowWrite && (
              <Segmented
                value={chosen}
                options={[
                  { value: "write", label: "To‘liq ruxsat" },
                  { value: "read", label: "Faqat ko‘rish" },
                ]}
                onChange={setAccess}
              />
            )}

            {error && (
              <p className="mcp-form-error" role="alert">
                {error}
              </p>
            )}

            <div className="mcp-connect-actions">
              <button type="button" className="btn btn-primary mcp-wide" disabled={Boolean(busy)} onClick={() => void decide(true)}>
                {busy === "approve" ? "Ulanmoqda…" : "Ruxsat berish"}
              </button>
              <button type="button" className="btn mcp-wide" disabled={Boolean(busy)} onClick={() => void decide(false)}>
                Bekor qilish
              </button>
            </div>
            <p className="mcp-connect-foot">
              Keyin {data.client.redirectHost} ga qaytasiz. Ulanishni istalgan vaqtda Sozlamalar → AI ulanishlar bo‘limida o‘chirasiz.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
