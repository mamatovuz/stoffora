import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { mediaUri } from "@/lib/config";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Image, Pressable, StyleSheet, Switch, View } from "react-native";
import { Text, TextInput } from "@/components/T";
import { BranchMap } from "@/components/BranchMap";
import { TimesheetGrid } from "@/components/TimesheetGrid";
import { FineSheet, MoneyView } from "@/components/MoneyTools";
import { DevicesView } from "@/components/DevicesView";
import { AttendanceOverview } from "@/components/AttendanceOverview";
import { DeskView } from "@/components/DeskView";
import { BranchChips, Briefing, LiveFeed, TrendsList, type BriefTarget, type TrendRow } from "@/components/ManagerExtras";
import { AdminBack, AdminMenu, AdminScreen, ADMIN_ITEMS, adminItemsFor, type AdminKey } from "@/components/AdminViews";
import { Badge, Button, Card, Empty, ErrorBox, Group, GroupTitle, Hint, Icon, Loading, Screen, Segmented, Sheet, haptic, type IconName } from "@/components/ui";
import { ApiError, errorText, isNetworkError, isUnchanged } from "@/lib/api";
import { dateUz, dayTitle, duration, tashkentClock, tashkentIsoDate, timeAgo } from "@/lib/format";
import { can, managerAuth, mcall, type ManagerAuth } from "@/lib/manager";
import { typo, useTheme } from "@/lib/theme";
import type { HomeData } from "@/lib/types";
import { readCached, useData, writeCached } from "@/lib/useData";
import { useSession } from "@/lib/session";

type MView = "desk" | "today" | "requests" | "map" | "grid" | "week" | "money" | "devices" | "admin";
type Emp = { id: string; firstName: string; lastName: string; photoDataUrl?: string; branchId: string };
type RosterRow = {
  employee: Emp;
  record?: { id: string; checkIn?: string; checkOut?: string; lateMinutes: number; flags?: string[]; latitude?: number; longitude?: number };
  state: "PRACTICE" | "IN" | "LEFT" | "ABSENT" | "ON_LEAVE" | "DAY_OFF" | "NOT_YET" | "UPCOMING";
  late: boolean;
  scheduledStart?: string;
  /** Bugungi filial (keldi qilgan joy) va boshqa filialda bo‘lsa — asosiy filiali. */
  branchId?: string;
  branch?: string;
  homeBranch?: string;
};
type Day = { date: string; rows: RosterRow[] };
type Branch = { id: string; name: string; latitude: number; longitude: number; radiusMeters: number };
type DecideSpec = { method: "POST" | "PATCH"; path: string; rejectPath?: string; approve: Record<string, unknown>; reject: Record<string, unknown> };
type InboxItem = {
  kind: "correction" | "leave" | "swap" | "dayoff" | "advance" | "fine" | "overtime" | "device" | "registration";
  id: string;
  label: string;
  title: string;
  sub: string;
  detail?: string;
  urgent: boolean;
  stage?: string;
  employeeId?: string;
  photoDataUrl?: string;
  decide: DecideSpec;
  meta?: { date?: string; time?: string; markKind?: "IN" | "OUT"; branch?: string };
};
type Pending = { spec: DecideSpec; urgent?: boolean; kind: "leave" | "swap" | "dayoff" | "advance" | "overtime" | "mark" | "fine" | "device" | "registration"; id: string; title: string; sub: string; extra?: string; date?: string; employeeId?: string; markKind?: "IN" | "OUT"; time?: string; branch?: string; photo?: string };
type LateNotice = { id: string; employeeName: string; minutes: number; reason: string; createdAt: string };
type Analytics = {
  current: { attendanceRate: number; punctuality: number; lateMinutes: number; absent: number; score: number | null };
  previous: { attendanceRate: number; punctuality: number; lateMinutes: number; absent: number; score: number | null };
  punctual: { id: string; name: string; present: number }[];
  latecomers: { id: string; name: string; lateMinutes: number; late: number }[];
  branches: { id: string; name: string; employees: number; attendanceRate: number; punctuality: number; score: number | null }[];
};
type Filter = "ALL" | "IN" | "LATE" | "ABSENT" | "NOT_YET" | "ON_LEAVE" | "FLAGGED";
const FILTERS: Filter[] = ["ALL", "IN", "LATE", "ABSENT", "NOT_YET", "ON_LEAVE", "FLAGGED"];
const asFilter = (value?: string): Filter | undefined => (value && (FILTERS as string[]).includes(value) ? (value as Filter) : undefined);
const name = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`;
/** «Boshqaruv» katalogidagi qo‘shimcha (AdminViews’dan tashqari) bo‘limlar va tezkor amallar. */
type ExtraKey = "ai" | "week" | "money" | "devices" | "announce" | "fine" | "scan";

/** Rahbar paneli — Mini App’dagi «Rahbar» bilan bir xil: bugungi holat, so‘rovlar, filial xaritasi, haftalik xulosa. */
/*
 * Oxirgi ko‘rinish telefonda saqlanadi (lib/useData disk keshi, hisobga bog‘langan): ilova qayta ochilganda
 * panel darhol oxirgi holat bilan chiqadi, yangisi fonda keladi. Token saqlanmaydi — faqat ko‘rsatiladigan ma’lumot.
 */
const SNAPSHOT_KEY = "manager:snapshot";
type Snapshot = {
  auth: Omit<ManagerAuth, "token">;
  date: string;
  day: Day | null;
  pending: Pending[];
  notices: LateNotice[];
  branches: Branch[];
  analytics: Analytics | null;
  trends: TrendRow[] | null;
  expiring: { id: string; title: string; expiresAt: string; status: string; employeeId: string; employeeName: string; branchName: string }[];
  updatedAt: string;
};

export default function Manager() {
  const { c } = useTheme();
  const { mode } = useSession();
  // Bugungi kunga tegishli saqlangan ko‘rinish (kecha saqlangani bugungi holat sifatida ko‘rsatilmaydi).
  const [snap] = useState(() => {
    const saved = readCached<Snapshot>(SNAPSHOT_KEY);
    return saved && saved.date === tashkentIsoDate() ? saved : undefined;
  });
  const [auth, setAuth] = useState<ManagerAuth | null>(snap ? { ...snap.auth, token: "" } : null);
  const params = useLocalSearchParams<{ view?: MView; t?: string; filter?: string }>();
  const [picked, setView] = useState<MView>(params.view || "desk");
  // «Boshqaruv» ichidagi bo‘lim (xodimlar, ish haqi, grafiklar…).
  const [adminScreen, setAdminScreen] = useState<AdminKey | null>(null);
  const [filter, setFilter] = useState<Filter>(asFilter(params.filter) || "ALL");
  // Push/havola (masalan «Kelmadi 3: …» yoki «Shubhali belgi») — shu bo‘lim va filtr bilan; effekt’siz, shu render’da.
  const [seen, setSeen] = useState({ view: params.view, t: params.t, filter: params.filter });
  if (seen.view !== params.view || seen.t !== params.t || seen.filter !== params.filter) {
    setSeen({ view: params.view, t: params.t, filter: params.filter });
    if (params.view) setView(params.view);
    const f = asFilter(params.filter);
    if (f) setFilter(f);
  }
  const [day, setDay] = useState<Day | null>(snap?.day ?? null);
  // Boshqa kun (‹ ›) — alohida yuklanadi; bugun — umumiy yangilanish bilan.
  const [dayDate, setDayDate] = useState(tashkentIsoDate());
  const [other, setOther] = useState<{ date: string; day: Day } | null>(null);
  useEffect(() => {
    if (dayDate === tashkentIsoDate()) return;
    let live = true;
    void mcall<Day>(`/attendance/day?date=${dayDate}`)
      .then((d) => live && setOther({ date: dayDate, day: d }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [dayDate]);
  const otherDay = other?.date === dayDate ? other.day : null;
  // Qo‘shimcha ish to‘lanmasa (kompaniya sozlamasi) — tasdiqlash so‘rovlari ham ko‘rsatilmaydi (server ham suzadi).
  const home = useData<HomeData>(mode === "employee" ? "/mini/home" : null, { refetchOnFocus: false });
  const [overtimeOff, setOvertimeOff] = useState<boolean | null>(null);
  const noOvertime = home.data?.features?.overtime === false || overtimeOff === true;
  const [allPending, setPending] = useState<Pending[]>(snap?.pending ?? []);
  const pending = useMemo(() => (noOvertime ? allPending.filter((p) => p.kind !== "overtime") : allPending), [allPending, noOvertime]);
  const overtimeChecked = useRef(false);
  const [notices, setNotices] = useState<LateNotice[]>(snap?.notices ?? []);
  const [branches, setBranches] = useState<Branch[]>(snap?.branches ?? []);
  const [analytics, setAnalytics] = useState<Analytics | null>(snap?.analytics ?? null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [branch, setBranch] = useState("");
  const [trends, setTrends] = useState<TrendRow[] | null>(snap?.trends ?? null);
  // Ommaviy tasdiqlash (Mini App’dagidek): belgilab, bir bosishda tasdiqlash.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [announcing, setAnnouncing] = useState(false);
  const [fining, setFining] = useState(false);
  const [expiring, setExpiring] = useState<Snapshot["expiring"]>(snap?.expiring ?? []);
  const [moneyKey, setMoneyKey] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(snap?.updatedAt ?? "");
  // Server javobidan keyin (updatedAt yangilanadi) — ko‘rinish keyingi ochilish uchun saqlanadi.
  const fresh = useRef(false);
  useEffect(() => {
    if (!fresh.current || !auth) return;
    const { token: _token, ...shown } = auth;
    writeCached(SNAPSHOT_KEY, { auth: shown, date: tashkentIsoDate(), day, pending: allPending, notices, branches, analytics, trends, expiring, updatedAt } satisfies Snapshot);
  }, [auth, day, allPending, notices, branches, analytics, trends, expiring, updatedAt]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Qo‘shimchalar (analitika, trendlar, hujjatlar) oxirgi marta qachon so‘ralgan. */
  const extrasAt = useRef(0);

  /** `background === true` — fokus va har daqiqalik yangilash (foydalanuvchi bosmagan). */
  const load = useCallback(async (background?: boolean) => {
    // Fondagi yangilash (fokus, har daqiqa) ekranda ma’lumot bo‘lsa spinner ko‘rsatmaydi: avval har daqiqada
    // tepada yangilash belgisi chiqib, ro‘yxat sakrab turardi.
    if (background !== true || !(fresh.current || snap)) setLoading(true);
    try {
      const a = await managerAuth();
      // Bir xil sessiya — eski obyekt qoladi (har daqiqada butun panel qayta chizilmasin).
      setAuth((prev) => (prev && prev.token === a.token && prev.user === a.user && prev.company === a.company ? prev : a));
      const role = a.user.role;
      const canAtt = can(role, "attendance.view");
      const month = tashkentIsoDate().slice(0, 7);
      const safe = <T,>(p: Promise<T>, fallback: T) => p.catch((e) => (e instanceof ApiError && e.status === 403 ? fallback : Promise.reject(e)));
      const dayRequest = canAtt ? safe(mcall<Day>(`/attendance/day?date=${tashkentIsoDate()}`), null) : Promise.resolve(null);
      // Davomat kelishi bilan ko‘rsatiladi — Inbox va filiallarni kutmaydi (sekin tarmoqda ekran tezroq ochiladi).
      void dayRequest.then((d) => d && !isUnchanged(d) && setDay(d), () => undefined);
      // Yagona Inbox: barcha tasdiqlashlar (rol va filial chegarasi serverda).
      const [d, inbox, n, b] = await Promise.all([
        dayRequest,
        mcall<InboxItem[]>("/workspace/inbox").catch(() => [] as InboxItem[]),
        canAtt ? mcall<LateNotice[]>("/late-notices").catch(() => []) : [],
        canAtt ? mcall<Branch[]>("/branches").catch(() => []) : [],
      ]);
      const list: Pending[] = inbox.map((i) => ({
        kind: i.kind === "correction" ? ("mark" as const) : i.kind,
        id: i.id,
        title: i.kind === "correction" ? i.title : `${i.label}: ${i.title}`,
        sub: i.stage ? `${i.sub} · ${i.stage}` : i.sub,
        extra: i.detail,
        urgent: i.urgent,
        date: i.meta?.date,
        employeeId: i.employeeId,
        markKind: i.meta?.markKind,
        time: i.meta?.time,
        branch: i.meta?.branch,
        photo: i.photoDataUrl,
        spec: i.decide,
      }));
      // Direktor: qo‘shimcha ish so‘rovi kelsa — kompaniyada u to‘lanadimi, bir marta tekshiriladi.
      if (!overtimeChecked.current && list.some((p) => p.kind === "overtime") && (can(role, "attendance.edit") || can(role, "payroll.edit"))) {
        overtimeChecked.current = true;
        void mcall<{ disabled?: boolean }>(`/overtime?month=${month}&summary=1`)
          .then((r) => setOvertimeOff(Boolean(r.disabled)))
          .catch(() => undefined);
      }
      // Fondagi har daqiqalik yangilash: server «o‘zgarmadi» (304) degan qism qayta chizilmaydi —
      // katta ro‘yxat har daqiqada qayta render bo‘lib, ekran qotib turmasin.
      if (!isUnchanged(d)) setDay(d);
      if (!isUnchanged(inbox)) setPending(list);
      if (!isUnchanged(n)) setNotices(n);
      if (!isUnchanged(b)) setBranches(b);
      setError("");
      fresh.current = true;
      // Vaqt yorlig‘i ma’lumot o‘zgarganda (yoki qo‘lda yangilanganda) yangilanadi — bo‘sh qayta chizish yo‘q.
      if (background !== true || ![d, inbox, n, b].every(isUnchanged)) setUpdatedAt(tashkentClock());
      // Sekin o‘zgaradigan qo‘shimchalar (hujjatlar, oylik analitika, trendlar) — har daqiqada emas:
      // fondagi yangilashda 10 daqiqada bir marta; foydalanuvchi o‘zi yangilasa — darhol.
      if (background !== true || Date.now() - extrasAt.current > 10 * 60_000) {
        extrasAt.current = Date.now();
        if (can(role, "employees.view") || can(role, "attendance.view")) void mcall<typeof expiring>("/documents/expiring").then(setExpiring).catch(() => setExpiring([]));
        if (can(role, "dashboard.view")) void mcall<Analytics>(`/analytics?month=${month}`).then(setAnalytics).catch(() => undefined);
        if (canAtt) void mcall<TrendRow[]>("/trends").then(setTrends).catch(() => setTrends([]));
      }
    } catch (e) {
      // Fondagi yangilashda internet bir zum uzilsa — ekrandagi (oxirgi) ma’lumot qoladi, xato chiqmaydi;
      // keyingi daqiqada yana uriniladi. Foydalanuvchi o‘zi yangilasa — xato ko‘rsatiladi.
      if (background === true && isNetworkError(e) && (fresh.current || snap)) return;
      setError(e instanceof ApiError && e.code === "NOT_MANAGER" ? "Rahbar huquqi topilmadi." : errorText(e));
    } finally {
      setLoading(false);
    }
  }, [snap]);

  useFocusEffect(
    useCallback(() => {
      void load(true);
      timer.current = setInterval(() => void load(true), 60_000);
      return () => {
        if (timer.current) clearInterval(timer.current);
      };
    }, [load]),
  );

  const decide = async (item: Pending, approve: boolean) => {
    if (!approve) {
      const ok = await new Promise<boolean>((r) =>
        Alert.alert("Rad etish", `${item.title} — rad etilsinmi?`, [
          { text: "Yo‘q", style: "cancel", onPress: () => r(false) },
          { text: "Rad etish", style: "destructive", onPress: () => r(true) },
        ]),
      );
      if (!ok) return;
    }
    setBusy(item.id);
    try {
      await mcall(!approve && item.spec.rejectPath ? item.spec.rejectPath : item.spec.path, approve ? item.spec.approve : item.spec.reject, item.spec.method);
      haptic.success();
      setPending((list) => list.filter((p) => p.id !== item.id));
    } catch (e) {
      Alert.alert("Xatolik", errorText(e));
    } finally {
      setBusy(null);
    }
  };

  /** «Hali kelmadingiz — qachon kelasiz?» — ish boshlangan, lekin kelmaganlarga (Telegram + push). */
  const nudge = () => {
    const ids = late.map((r) => r.employee.id);
    Alert.alert("Kelmaganlarga eslatma", `${ids.length} kishiga «Hali kelmadingiz — qachon kelasiz?» xabari boradi (Telegram va ilova). Bir xodimga soatiga bir marta.`, [
      { text: "Bekor qilish", style: "cancel" },
      {
        text: "Yuborish",
        onPress: async () => {
          setBusy("nudge");
          try {
            const r = await mcall<{ sent: number; skipped: number }>("/attendance/nudge", { employeeIds: ids });
            haptic.success();
            Alert.alert("Yuborildi", `${r.sent} kishiga yuborildi.${r.skipped ? ` ${r.skipped} kishi o‘tkazib yuborildi (yaqinda eslatilgan yoki allaqachon kelgan).` : ""}`);
          } catch (e) {
            Alert.alert("Xatolik", errorText(e));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  };

  const bulkApprove = async () => {
    const items = pending.filter((p) => selected.includes(p.id));
    if (!items.length) return;
    const ok = await new Promise<boolean>((r) =>
      Alert.alert("Tasdiqlash", `${items.length} ta so‘rov tasdiqlansinmi?`, [
        { text: "Yo‘q", style: "cancel", onPress: () => r(false) },
        { text: "Tasdiqlash", onPress: () => r(true) },
      ]),
    );
    if (!ok) return;
    setBusy("bulk");
    let done = 0;
    for (const item of items)
      try {
        await mcall(item.spec.path, item.spec.approve, item.spec.method);
        done += 1;
      } catch {
        /* qolganlari davom etadi — natija oxirida aytiladi */
      }
    setBusy(null);
    setSelected([]);
    setSelecting(false);
    if (done) haptic.success();
    Alert.alert(done === items.length ? "Tayyor" : "Qisman bajarildi", done === items.length ? `${done} ta so‘rov tasdiqlandi.` : `${done} / ${items.length} ta tasdiqlandi.`);
    void load();
  };

  const shownDay = dayDate === tashkentIsoDate() ? day : otherDay;
  const allRows = shownDay?.rows || [];
  const branchNames = [...new Set(allRows.map((r) => r.branch).filter(Boolean))] as string[];
  const rows = branch ? allRows.filter((r) => r.branch === branch) : allRows;
  const stats = useMemo(() => {
    const expected = rows.filter((r) => !["ON_LEAVE", "DAY_OFF", "UPCOMING"].includes(r.state)).length;
    return {
      expected,
      in: rows.filter((r) => r.state === "IN" || r.state === "LEFT").length,
      late: rows.filter((r) => r.late).length,
      absent: rows.filter((r) => r.state === "ABSENT").length,
      notYet: rows.filter((r) => r.state === "NOT_YET").length,
      leave: rows.filter((r) => r.state === "ON_LEAVE").length,
      flagged: rows.filter((r) => r.record?.flags?.length).length,
    };
  }, [rows]);
  // Qidiruv maydoni har harfda darhol javob beradi; uzun ro‘yxat esa bir oz keyin (fon rejimida) suziladi.
  const search = useDeferredValue(query).trim().toLowerCase();
  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          (filter === "ALL" ||
            (filter === "IN" ? r.state === "IN" || r.state === "LEFT" : filter === "LATE" ? r.late : filter === "FLAGGED" ? Boolean(r.record?.flags?.length) : r.state === filter)) &&
          (!search || name(r.employee).toLowerCase().includes(search)),
      ),
    [rows, filter, search],
  );
  // Ish boshlangan, lekin hali kelmaganlar (eslatma uchun).
  const nowClock = tashkentClock();
  const late = rows.filter((r) => r.state === "ABSENT" || (r.state === "NOT_YET" && r.scheduledStart && r.scheduledStart <= nowClock));
  const role = auth?.user.role || "";
  const fineDirectRole = can(role, "employees.edit") || can(role, "payroll.edit");
  const canFine = fineDirectRole || role === "BRANCH_MANAGER";
  // «Moliya» — faqat moliya va direktor (HR moliyani ko‘rmaydi).
  const canMoneyAdvances = can(role, "payroll.edit");
  const canMoney = canMoneyAdvances;
  // Qurilmalar — IT va HR (direktor ham).
  const canDevices = can(role, "devices.manage") || can(role, "employees.edit");
  const canAttendanceView = can(role, "attendance.view");
  // So‘rovlar: davomat/ta’til/avans/jarima bilan ishlaydiganlar (IT — yo‘q).
  const canRequests = canAttendanceView || can(role, "leave.approve") || can(role, "payroll.edit") || can(role, "employees.edit");
  // Davomatni ko‘rmaydigan rol (moliya) — darhol «Moliya».
  const noAttendance = Boolean(auth) && !can(role, "attendance.view");
  // Davomatni ko‘rmaydigan rol davomat bo‘limiga tushsa — o‘ziga mos bo‘lim (effekt’siz, hisoblab).
  const view: MView =
    noAttendance && (picked === "today" || picked === "map" || picked === "grid") ? (canMoney ? "money" : canDevices && !canRequests ? "devices" : "requests") : picked;
  const canAnnounce = can(role, "announcements.create") || role === "BRANCH_MANAGER";
  const canDashboard = can(role, "dashboard.view");
  const adminExtra = useMemo<{ key: ExtraKey; label: string; hint: string; icon: IconName; group?: "quick" }[]>(() => [
    // Tezkor amallar — avval «Umumiy»da edi, endi «Boshqaruv» katalogida.
    { key: "ai", label: "Staffora AI", hint: "", icon: "sparkles-outline", group: "quick" },
    ...(canAnnounce ? [{ key: "announce" as const, label: "Tezkor e’lon", hint: "", icon: "megaphone-outline" as const, group: "quick" as const }] : []),
    ...(canFine ? [{ key: "fine" as const, label: "Jarima", hint: "", icon: "hammer-outline" as const, group: "quick" as const }] : []),
    { key: "scan", label: "ID tekshirish", hint: "", icon: "qr-code-outline", group: "quick" },
    ...(canDashboard ? [{ key: "week" as const, label: "Xulosa va trendlar", hint: "davomat reytingi, diqqat talab qilganlar", icon: "stats-chart-outline" as const }] : []),
    ...(canMoney ? [{ key: "money" as const, label: "Moliya va avans", hint: "oy xulosasi, avans to‘lash", icon: "wallet-outline" as const }] : []),
    ...(canDevices ? [{ key: "devices" as const, label: "Telefonlar", hint: "ulash, almashtirish, o‘chirish", icon: "phone-portrait-outline" as const }] : []),
  ], [canAnnounce, canFine, canDashboard, canMoney, canDevices]);
  const hasAdmin = adminExtra.length > 0 || adminItemsFor(role).length > 0;
  const openAdmin = useCallback((key: string) => {
    if (key === "ai") return router.push("/ai");
    if (key === "announce") return setAnnouncing(true);
    if (key === "fine") return setFining(true);
    if (key === "scan") return router.push("/badge-scan");
    if (ADMIN_ITEMS.some((i) => i.key === key)) setAdminScreen(key as AdminKey);
    else setView(key as MView);
  }, []);
  const tabOf = (v: MView): MView => (v === "map" || v === "grid" ? "today" : v === "week" || v === "money" || v === "devices" ? "admin" : v);
  const marks = pending.filter((p) => p.kind === "mark");
  const others = pending.filter((p) => p.kind !== "mark");
  const markDays = [...new Set(marks.map((p) => p.date!))].sort((a, b) => b.localeCompare(a));

  if (!auth && loading)
    return (
      <Screen title="Rahbar">
        <Loading />
      </Screen>
    );
  if (!auth)
    return (
      <Screen title="Rahbar" onRefresh={load}>
        <ErrorBox text={error || "Rahbar rejimi ochilmadi"} onRetry={load} />
      </Screen>
    );

  return (
    <Screen
      title="Rahbar"
      subtitle={`${auth.company.name}${updatedAt ? ` · ${updatedAt}` : ""}`}
      right={
        <Pressable accessibilityLabel="Staffora AI" hitSlop={10} onPress={() => router.push("/ai")} style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.violet + "1F" }}>
          <Icon name="sparkles" size={20} color={c.violet} />
        </Pressable>
      }
      refreshing={loading}
      onRefresh={load}
    >
      <Segmented<MView>
        value={tabOf(view)}
        onChange={(v) => {
          setView(v);
          if (v === "admin") setAdminScreen(null);
        }}
        options={[
          // Ixcham 4 ta tab: Umumiy · Davomat (ro‘yxat/xarita) · So‘rovlar · Boshqaruv (qolgan hammasi).
          ["desk", "Umumiy"],
          ...(canAttendanceView ? ([["today", "Davomat"]] as [MView, string][]) : []),
          ...(canRequests ? ([["requests", "So‘rovlar", pending.length]] as [MView, string, number][]) : []),
          ...(hasAdmin ? ([["admin", "Boshqaruv"]] as [MView, string][]) : []),
        ]}
      />
      {(view === "today" || view === "map" || view === "grid") && canAttendanceView ? (
        <Segmented<MView>
          quiet
          value={view}
          onChange={setView}
          options={[
            ["today", "Ro‘yxat"],
            ["map", "Xarita"],
            ["grid", "Tabel"],
          ]}
        />
      ) : null}
      {tabOf(view) === "admin" && (view !== "admin" || adminScreen) ? (
        <AdminBack
          title={(adminScreen ? ADMIN_ITEMS.find((i) => i.key === adminScreen)?.label : adminExtra.find((i) => i.key === view)?.label) || ""}
          onBack={() => {
            setView("admin");
            setAdminScreen(null);
          }}
        />
      ) : null}
      {view === "admin" && auth ? (
        adminScreen ? (
          <AdminScreen screen={adminScreen} role={auth.user.role} />
        ) : (
          <AdminMenu
            role={auth.user.role}
            extra={adminExtra}
            onOpen={openAdmin}
          />
        )
      ) : null}
      {error ? <ErrorBox text={error} onRetry={load} /> : null}

      {view === "today" ? (
        !day ? (
          <Empty icon="people-outline" title="Davomatni ko‘rish huquqi yo‘q" />
        ) : (
          <>
            {dayDate === tashkentIsoDate() && auth ? (
              <Briefing
                name={auth.user.name}
                stats={stats}
                notices={notices.length}
                pending={pending.length}
                trends={trends?.length || 0}
                onOpen={(target: BriefTarget) => {
                  if (target === "requests") setView("requests");
                  else if (target === "trends") setView("week");
                  else setFilter(target);
                }}
              />
            ) : null}
            <BranchChips value={branch} options={branchNames} onChange={setBranch} />
            {dayDate === tashkentIsoDate() && late.length ? (
              <Card style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 }}>
                <Icon name="alarm-outline" size={22} color={c.warn} />
                <View style={{ flex: 1 }}>
                  <Text style={[typo.bodyStrong, { color: c.ink }]}>{late.length} kishi hali kelmadi</Text>
                  <Text style={[typo.sub, { color: c.muted }]} numberOfLines={1}>
                    {late
                      .slice(0, 3)
                      .map((r) => r.employee.firstName)
                      .join(", ")}
                    {late.length > 3 ? ` +${late.length - 3}` : ""}
                  </Text>
                </View>
                <Button title="Eslatma" icon="notifications-outline" tone="soft" busy={busy === "nudge"} onPress={() => nudge()} style={{ height: 40, paddingHorizontal: 14 }} />
              </Card>
            ) : null}
            {dayDate === tashkentIsoDate() ? <LiveFeed rows={rows} /> : null}
            {stats.flagged ? (
              <Pressable onPress={() => setFilter(filter === "FLAGGED" ? "ALL" : "FLAGGED")}>
                <Hint tone="warn" icon="flag-outline">
                  {stats.flagged} ta shubhali belgi (GPS / qurilma / internetsiz) — {filter === "FLAGGED" ? "hammasini ko‘rsatish" : "ko‘rish uchun bosing"}.
                </Hint>
              </Pressable>
            ) : null}
            {notices.length ? (
              <>
                <GroupTitle>Kechikish ogohlantirishlari</GroupTitle>
                <Group>
                  {notices.slice(0, 5).map((n, i) => (
                    <View key={n.id} style={[st.row, i < Math.min(5, notices.length) - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}>
                      <Icon name="hourglass-outline" size={18} color={c.warn} />
                      <View style={{ flex: 1 }}>
                        <Text style={[typo.bodyStrong, { color: c.ink }]}>
                          {n.employeeName} · ~{duration(n.minutes)}
                        </Text>
                        <Text style={[typo.sub, { color: c.muted }]}>
                          «{n.reason}» · {timeAgo(n.createdAt)}
                        </Text>
                      </View>
                    </View>
                  ))}
                </Group>
              </>
            ) : null}
            <View style={[st.search, { backgroundColor: c.card }]}>
              <Icon name="search" size={17} color={c.muted} />
              <TextInput value={query} onChangeText={setQuery} placeholder="Xodimni qidirish" placeholderTextColor={c.muted} style={[typo.body, { flex: 1, color: c.ink }]} />
            </View>
            {filter !== "ALL" ? (
              <Pressable onPress={() => setFilter("ALL")} style={{ alignSelf: "flex-start" }}>
                <Text style={{ color: c.accent, fontWeight: "600", marginLeft: 4 }}>× Filtrni olib tashlash</Text>
              </Pressable>
            ) : null}
            {query.trim() || filter !== "ALL" ? (
              !visible.length ? (
                <Empty icon="people-outline" title="Hech kim yo‘q" />
              ) : (
                <Group>
                  {visible.map((r, i) => (
                    <RosterLine key={r.employee.id} row={r} last={i === visible.length - 1} />
                  ))}
                </Group>
              )
            ) : (
              <AttendanceOverview rows={rows} date={dayDate} onDate={setDayDate} render={(r, last) => <RosterLine key={r.employee.id} row={r} last={last} />} />
            )}
          </>
        )
      ) : null}

      {view === "requests" && expiring.length ? (
        <>
          <GroupTitle>Hujjat muddatlari · {expiring.length}</GroupTitle>
          <Group>
            {expiring.slice(0, 6).map((d, i, list) => (
              <Pressable
                key={d.id}
                onPress={() => router.push({ pathname: "/employee/[id]", params: { id: d.employeeId } })}
                style={[st.row, i < list.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}
              >
                <Icon name="document-text-outline" size={18} color={d.status === "EXPIRED" ? c.danger : c.warn} />
                <View style={{ flex: 1 }}>
                  <Text style={[typo.bodyStrong, { color: c.ink }]} numberOfLines={1}>
                    {d.employeeName}
                  </Text>
                  <Text style={[typo.sub, { color: c.muted }]} numberOfLines={1}>
                    {d.title} · {d.branchName}
                  </Text>
                </View>
                <Badge text={d.status === "EXPIRED" ? "O‘tgan" : `${dateUz(d.expiresAt)} gacha`} tone={d.status === "EXPIRED" ? "bad" : "warn"} />
              </Pressable>
            ))}
          </Group>
        </>
      ) : null}
      {view === "requests" && pending.length > 1 ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 }}>
          <Text style={[typo.sub, { color: c.muted }]}>{pending.length} ta so‘rov kutmoqda</Text>
          <Pressable
            onPress={() => {
              haptic.select();
              setSelecting(!selecting);
              setSelected([]);
            }}
            style={[st.quick, { backgroundColor: c.card, height: 34 }]}
          >
            <Icon name={selecting ? "close" : "checkbox-outline"} size={16} color={c.accent} />
            <Text style={[st.quickText, { color: c.ink }]}>{selecting ? "Bekor" : "Tanlash"}</Text>
          </Pressable>
        </View>
      ) : null}
      {view === "requests" && selecting ? (
        <>
          <Group>
            {pending.map((p, i) => {
              const on = selected.includes(p.id);
              return (
                <Pressable
                  key={`${p.kind}-${p.id}`}
                  onPress={() => {
                    haptic.select();
                    setSelected((list) => (on ? list.filter((x) => x !== p.id) : [...list, p.id]));
                  }}
                  style={[st.row, i < pending.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}
                >
                  <Icon name={on ? "checkbox" : "square-outline"} size={22} color={on ? c.accent : c.muted} />
                  <View style={{ flex: 1 }}>
                    <Text style={[typo.bodyStrong, { color: c.ink }]} numberOfLines={2}>
                      {p.title}
                    </Text>
                    <Text style={[typo.sub, { color: c.muted }]} numberOfLines={1}>
                      {p.sub}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </Group>
          <Button title={selected.length ? `Tasdiqlash (${selected.length})` : "So‘rovlarni belgilang"} icon="checkmark-done" busy={busy === "bulk"} disabled={!selected.length} onPress={() => void bulkApprove()} />
        </>
      ) : null}
      {view === "requests" && !selecting ? (
        !pending.length ? (
          <Empty icon="checkmark-done-outline" title="Kutilayotgan so‘rov yo‘q" text="Belgilash, ta’til, smena, dam kuni, avans va qo‘shimcha ish so‘rovlari shu yerda paydo bo‘ladi." />
        ) : (
          <>
            {marks.length ? <GroupTitle>Belgilash so‘rovlari</GroupTitle> : null}
            {markDays.map((date) => (
              <View key={date} style={{ gap: 8 }}>
                <Text style={[typo.sub, { color: c.muted, fontWeight: "600", marginLeft: 4 }]}>{dayTitle(date)}</Text>
                {marks
                  .filter((p) => p.date === date)
                  .map((p) => (
                    <MarkCard key={p.id} item={p} busy={busy === p.id} onDecide={(ok) => void decide(p, ok)} />
                  ))}
              </View>
            ))}
            {others.length && marks.length ? <GroupTitle>Boshqa so‘rovlar</GroupTitle> : null}
            {others.map((p) => (
              <Card key={`${p.kind}-${p.id}`} style={{ gap: 6 }}>
                <Text style={[typo.bodyStrong, { color: c.ink }]}>{p.title}</Text>
                <Text style={[typo.sub, { color: c.muted }]}>{p.sub}</Text>
                {p.extra ? <Text style={[typo.body, { color: c.ink, marginTop: 2 }]}>«{p.extra}»</Text> : null}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
                  <Button title="Rad etish" icon="close" tone="danger" disabled={busy === p.id} onPress={() => void decide(p, false)} style={{ flex: 1, height: 44 }} />
                  <Button title="Tasdiqlash" icon="checkmark" busy={busy === p.id} onPress={() => void decide(p, true)} style={{ flex: 1, height: 44 }} />
                </View>
              </Card>
            ))}
          </>
        )
      ) : null}

      {view === "map" ? <BranchMap rows={rows} branches={branches} /> : null}
      {view === "grid" && auth ? <TimesheetGrid role={auth.user.role} /> : null}

      {view === "week" && canAttendanceView ? (
        <>
          <GroupTitle>Diqqat talab (oxirgi 4 hafta)</GroupTitle>
          <TrendsList rows={trends} />
        </>
      ) : null}
      {view === "week" ? (
        !analytics ? (
          <Empty icon="stats-chart-outline" title="Xulosa mavjud emas" text="Bu bo‘lim uchun boshqaruv paneli huquqi kerak." />
        ) : (
          <>
            <Card style={{ flexDirection: "row", paddingVertical: 14 }}>
              {(
                [
                  ["Davomat", analytics.current.attendanceRate, analytics.previous.attendanceRate, "%"],
                  ["Vaqtida", analytics.current.punctuality, analytics.previous.punctuality, "%"],
                  ["Kelmagan", analytics.current.absent, analytics.previous.absent, ""],
                ] as const
              ).map(([label, now, prev, unit], i) => {
                const delta = now - prev;
                const good = label === "Kelmagan" ? delta <= 0 : delta >= 0;
                return (
                  <View key={label} style={[{ flex: 1, alignItems: "center", gap: 2 }, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.line }]}>
                    <Text style={[typo.stat, { color: c.ink }]}>
                      {now}
                      {unit}
                    </Text>
                    <Text style={[typo.caption, { color: c.muted }]}>{label}</Text>
                    {delta ? <Text style={[typo.caption, { color: good ? c.success : c.danger, fontWeight: "600" }]}>{`${delta > 0 ? "▲" : "▼"} ${Math.abs(delta)}`}</Text> : null}
                  </View>
                );
              })}
            </Card>
            {analytics.punctual.length ? (
              <>
                <GroupTitle>Eng intizomlilar</GroupTitle>
                <Group>
                  {analytics.punctual.slice(0, 5).map((p, i) => (
                    <View key={p.id} style={[st.row, i < Math.min(5, analytics.punctual.length) - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}>
                      <Icon name="medal" size={18} color={["#F5B301", "#A8B0BA", "#C97A40"][i] || c.muted} />
                      <Text style={[typo.body, { flex: 1, color: c.ink }]}>{p.name}</Text>
                      <Text style={[typo.sub, { color: c.muted }]}>{p.present} kun</Text>
                    </View>
                  ))}
                </Group>
              </>
            ) : null}
            {analytics.latecomers.length ? (
              <>
                <GroupTitle>Ko‘p kechikkanlar</GroupTitle>
                <Group>
                  {analytics.latecomers.slice(0, 5).map((p, i) => (
                    <View key={p.id} style={[st.row, i < Math.min(5, analytics.latecomers.length) - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}>
                      <Icon name="alarm-outline" size={18} color={c.warn} />
                      <Text style={[typo.body, { flex: 1, color: c.ink }]}>{p.name}</Text>
                      <Text style={[typo.sub, { color: c.warn }]}>
                        {p.late} marta · {duration(p.lateMinutes)}
                      </Text>
                    </View>
                  ))}
                </Group>
              </>
            ) : null}
            {analytics.branches.length > 1 ? (
              <>
                <GroupTitle>Filiallar</GroupTitle>
                <Group>
                  {analytics.branches.map((b, i) => (
                    <View key={b.id} style={[st.row, i < analytics.branches.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}>
                      <Text style={[typo.body, { flex: 1, color: c.ink }]}>{b.name}</Text>
                      <Text style={[typo.sub, { color: c.muted }]}>
                        {b.attendanceRate}% · {b.punctuality}% vaqtida
                      </Text>
                    </View>
                  ))}
                </Group>
              </>
            ) : null}
          </>
        )
      ) : null}

      {view === "desk" && auth ? (
        <DeskView
          role={auth.user.role}
          rows={day?.rows}
          reloadKey={moneyKey + allPending.length}
          onOpen={(v) => {
            // «today:LATE» — davomat ro‘yxati shu filtr bilan ochiladi.
            const [next, f] = v.split(":");
            setView(next as MView);
            if (f) setFilter(f as Filter);
          }}
          onAdmin={() => {
            setView("admin");
            setAdminScreen(null);
          }}
        />
      ) : null}
      {view === "devices" && canDevices ? <DevicesView /> : null}
      {view === "money" && canMoney ? <MoneyView canAdvances={canMoneyAdvances} canFines={canMoneyAdvances} reloadKey={moneyKey} /> : null}
      <FineSheet
        visible={fining}
        direct={fineDirectRole}
        onClose={() => setFining(false)}
        onDone={(text) => {
          setFining(false);
          Alert.alert("Tayyor", text);
          setMoneyKey((k) => k + 1);
          void load();
        }}
      />
      <AnnounceSheet visible={announcing} branches={branches} onClose={() => setAnnouncing(false)} />
    </Screen>
  );
}

/** Xodim qatori — o‘zgarmagan qatorlar qidiruv/yangilanishda qayta chizilmaydi. */
const RosterLine = memo(function RosterLine({ row, last }: { row: RosterRow; last: boolean }) {
  const { c } = useTheme();
  const r = row;
  const state: Record<RosterRow["state"], [string, "ok" | "warn" | "bad" | "muted" | "info" | "rest"]> = {
    IN: [r.late ? `${r.record?.checkIn} · ${duration(r.record?.lateMinutes)} kech` : `${r.record?.checkIn} · ishda`, r.late ? "warn" : "ok"],
    LEFT: [`${r.record?.checkIn}–${r.record?.checkOut}`, "muted"],
    ABSENT: ["Kelmadi", "bad"],
    NOT_YET: [r.scheduledStart ? `${r.scheduledStart} da` : "Hali yo‘q", "info"],
    ON_LEAVE: ["Ta’tilda", "rest"],
    DAY_OFF: ["Dam olish", "muted"],
    UPCOMING: ["Keyinroq", "muted"],
    PRACTICE: ["Mashq davri", "info"],
  };
  const [label, tone] = state[r.state];
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/employee/[id]", params: { id: r.employee.id } })}
      style={({ pressed }) => [st.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }, pressed && { opacity: 0.6 }]}
    >
      {r.employee.photoDataUrl ? (
        <Image source={{ uri: mediaUri(r.employee.photoDataUrl) }} style={st.avatar} />
      ) : (
        <View style={[st.avatar, { backgroundColor: `${c.accent}1A`, alignItems: "center", justifyContent: "center" }]}>
          <Text style={{ color: c.accent, fontWeight: "700", fontSize: 12 }}>
            {r.employee.firstName[0]}
            {r.employee.lastName[0]}
          </Text>
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={[typo.bodyStrong, { color: c.ink }]} numberOfLines={1}>
          {name(r.employee)}
          {r.record?.flags?.length ? " ⚑" : ""}
        </Text>
        {r.branch ? (
          <Text style={[typo.sub, { color: c.muted }]} numberOfLines={1}>
            {r.branch}
            {r.homeBranch ? ` (asosiy: ${r.homeBranch})` : ""}
          </Text>
        ) : null}
      </View>
      <Badge text={label} tone={tone} />
      <Icon name="chevron-forward" size={16} color={c.muted} />
    </Pressable>
  );
});

/** Belgilash so‘rovi kartasi: xodim, Kirish/Chiqish, vaqt, filial, izoh — Rad etish / Qabul qilish. */
function MarkCard({ item, busy, onDecide }: { item: Pending; busy: boolean; onDecide: (approve: boolean) => void }) {
  const { c } = useTheme();
  const tone = item.markKind === "IN" ? c.success : c.danger;
  return (
    <Card style={{ gap: 10 }}>
      <Pressable onPress={() => item.employeeId && router.push({ pathname: "/employee/[id]", params: { id: item.employeeId } })} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {item.photo ? (
          <Image source={{ uri: mediaUri(item.photo) }} style={st.avatar} />
        ) : (
          <View style={[st.avatar, { backgroundColor: `${c.accent}1A`, alignItems: "center", justifyContent: "center" }]}>
            <Icon name="person" size={18} color={c.accent} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={[typo.bodyStrong, { color: c.ink }]} numberOfLines={2}>
            {item.title}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="business-outline" size={13} color={c.muted} />
            <Text style={[typo.sub, { color: c.muted }]} numberOfLines={1}>
              {item.branch}
            </Text>
          </View>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={[typo.caption, { color: tone, fontWeight: "700" }]}>{item.markKind === "IN" ? "Kirish" : "Chiqish"}</Text>
          <Text style={[typo.time, { color: c.ink }]}>{item.time}</Text>
        </View>
      </Pressable>
      {item.extra ? <Text style={[typo.body, { color: c.ink, lineHeight: 21 }]}>«{item.extra}»</Text> : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title="Rad etish" icon="close" tone="danger" disabled={busy} onPress={() => onDecide(false)} style={{ flex: 1, height: 44 }} />
        <Button title="Qabul qilish" icon="checkmark" busy={busy} onPress={() => onDecide(true)} style={{ flex: 1, height: 44 }} />
      </View>
    </Card>
  );
}

function AnnounceSheet({ visible, branches, onClose }: { visible: boolean; branches: Branch[]; onClose: () => void }) {
  const { c } = useTheme();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const [all, setAll] = useState(true);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await mcall<{ recipients: number; delivered: number }>("/quick-announce", { title: title.trim(), message: message.trim(), branchIds: all ? [] : targets });
      haptic.success();
      Alert.alert("Yuborildi", `${r.recipients} xodimga yuborildi.`);
      setTitle("");
      setMessage("");
      onClose();
    } catch (e) {
      Alert.alert("Xatolik", errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} title="Tezkor e’lon" subtitle="Xodimlarga ilova va Telegram orqali" onClose={onClose}>
      <TextInput value={title} onChangeText={setTitle} placeholder="Sarlavha" placeholderTextColor={c.muted} maxLength={120} style={[st.input, { color: c.ink, borderColor: c.line, backgroundColor: c.card }]} />
      <TextInput value={message} onChangeText={setMessage} placeholder="Xabar matni" placeholderTextColor={c.muted} multiline maxLength={1500} style={[st.input, { color: c.ink, borderColor: c.line, backgroundColor: c.card, minHeight: 100, textAlignVertical: "top" }]} />
      {branches.length > 1 ? (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Switch value={all} onValueChange={setAll} />
            <Text style={{ color: c.ink }}>Barcha filiallarga</Text>
          </View>
          {!all ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {branches.map((b) => {
                const on = targets.includes(b.id);
                return (
                  <Pressable key={b.id} onPress={() => setTargets((t) => (on ? t.filter((x) => x !== b.id) : [...t, b.id]))} style={[st.chip, { borderColor: on ? c.accent : c.line, backgroundColor: on ? `${c.accent}18` : c.card }]}>
                    <Text style={{ color: on ? c.accent : c.ink }}>{b.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </>
      ) : null}
      <Button title="Yuborish" icon="send" busy={busy} disabled={title.trim().length < 3 || message.trim().length < 3 || (!all && !targets.length)} onPress={() => void send()} />
    </Sheet>
  );
}

const st = StyleSheet.create({
  quick: { flexDirection: "row", alignItems: "center", gap: 7, height: 38, paddingHorizontal: 14, borderRadius: 12 },
  quickText: { fontSize: 13, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, minHeight: 56 },
  avatar: { width: 40, height: 40, borderRadius: 20 },
  search: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, height: 44, borderRadius: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15.5 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 99, borderWidth: 1 },
});
