import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { ActivityIndicator, Animated, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Text } from "@/components/T";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { elevation, ios, radius, squircle, typo, useTheme } from "@/lib/theme";
import { TAB_BAR_SPACE } from "./FloatingTabBar";

export type IconName = ComponentProps<typeof Ionicons>["name"];
export const Icon = ({ name, size = 20, color, style }: { name: IconName; size?: number; color?: string; style?: StyleProp<TextStyle> }) => {
  const { c } = useTheme();
  return <Ionicons name={name} size={size} color={color || c.ink} style={style} />;
};

export const haptic = {
  tap: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined),
  medium: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined),
  select: () => void Haptics.selectionAsync().catch(() => undefined),
  success: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined),
  warning: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined),
  error: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined),
};

/** Sahifa: iOS’da katta sarlavha, Android’da ixcham; pastga tortib yangilash. */
export function Screen({
  title,
  subtitle,
  right,
  children,
  refreshing,
  onRefresh,
  scroll = true,
  padded = true,
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  scroll?: boolean;
  padded?: boolean;
}) {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  /*
   * iOS «Large Title»: sahifa aylantirilib katta sarlavha yuqoriga ketganda tepada ixcham (17pt) sarlavha
   * shisha (blur) fonda paydo bo‘ladi. Shaffoflik native driver’da — JS oqimi band bo‘lmaydi, silliq.
   */
  const [scrollY] = useState(() => new Animated.Value(0));
  const onScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }), [scrollY]);
  const [headHeight, setHeadHeight] = useState(0);
  const barHeight = insets.top + 44;
  const collapseAt = Math.max(1, headHeight - barHeight);
  const barOpacity = scrollY.interpolate({ inputRange: [collapseAt - 6, collapseAt + 6], outputRange: [0, 1], extrapolate: "clamp" });
  const head = title ? (
    <View style={[s.head, { paddingTop: insets.top + 10 }]} onLayout={(e) => setHeadHeight(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
      <View style={{ flex: 1 }}>
        <Text style={[s.title, { color: c.ink }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? <Text style={[s.subtitle, { color: c.muted }]}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  ) : (
    <View style={{ height: insets.top + 8 }} />
  );
  if (!scroll)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        {head}
        <View style={[{ flex: 1 }, padded && s.pad]}>{children}</View>
      </View>
    );
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[padded && s.pad, { paddingBottom: insets.bottom + TAB_BAR_SPACE + 12, gap: 12 }]}
        contentInsetAdjustmentBehavior="never"
        scrollEventThrottle={16}
        onScroll={title ? onScroll : undefined}
        refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={c.muted} colors={[c.accent]} /> : undefined}
      >
        {head}
        {children}
      </Animated.ScrollView>
      {title ? (
        <Animated.View style={[s.bar, { height: barHeight, paddingTop: insets.top, opacity: barOpacity, borderBottomColor: c.line }]}>
          {ios ? (
            <BlurView tint={dark ? "systemChromeMaterialDark" : "systemChromeMaterialLight"} intensity={100} style={StyleSheet.absoluteFill} />
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]} />
          )}
          <Text style={[s.barTitle, { color: c.ink }]} numberOfLines={1}>
            {title}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const { c } = useTheme();
  const base = [s.card, elevation, { backgroundColor: c.card }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      onPress={() => {
        haptic.select();
        onPress();
      }}
      style={({ pressed }) => [base, pressed && { opacity: 0.8, transform: [{ scale: 0.985 }] }]}
      android_ripple={{ color: c.tint }}
    >
      {children}
    </Pressable>
  );
}

/** Guruh sarlavhasi (iOS «inset grouped» bo‘lim nomi: kichik kulrang bosh harflar, qator matni bilan bir chiziqda). */
export function GroupTitle({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return (
    <Text style={[s.groupTitle, { color: c.muted }]} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** iOS «Settings» qatori: belgi, matn, o‘ngda qiymat va «›». */
export function Row({
  icon,
  iconColor,
  label,
  value,
  onPress,
  last,
  danger,
  right,
  sub,
}: {
  icon?: IconName;
  iconColor?: string;
  label: string;
  value?: string;
  onPress?: () => void;
  last?: boolean;
  danger?: boolean;
  right?: ReactNode;
  sub?: string;
}) {
  const { c } = useTheme();
  // Minimal: ro‘yxatdagi barcha ikonkalar bitta rangda (rang-barang kvadratlar chalg‘itardi).
  // iconColor qabul qilinadi (eski chaqiruvlar buzilmasin), lekin faqat "danger" ajratiladi.
  const tint = danger || iconColor === c.danger ? c.danger : c.accent;
  return (
    <Pressable
      disabled={!onPress}
      onPress={() => {
        haptic.select();
        onPress?.();
      }}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: c.press }]}
      android_ripple={{ color: c.tint }}
    >
      {icon ? (
        <View style={s.rowIcon}>
          <Icon name={icon} size={22} color={tint} />
        </View>
      ) : null}
      <View style={[s.rowBody, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line }]}>
        <View style={{ flex: 1 }}>
          <Text style={[s.rowLabel, { color: danger ? c.danger : c.ink }]} numberOfLines={1}>
            {label}
          </Text>
          {sub ? (
            <Text style={{ color: c.muted, fontSize: 13, lineHeight: 18, marginTop: 1 }} numberOfLines={2}>
              {sub}
            </Text>
          ) : null}
        </View>
        {value ? (
          <Text style={[s.rowValue, { color: c.muted }]} numberOfLines={1}>
            {value}
          </Text>
        ) : null}
        {right}
        {onPress && !right ? <Icon name="chevron-forward" size={17} color={c.faint} /> : null}
      </View>
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  icon,
  tone = "primary",
  busy,
  disabled,
  style,
  big,
}: {
  title: string;
  onPress: () => void;
  icon?: IconName;
  tone?: "primary" | "danger" | "ghost" | "soft" | "success";
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  big?: boolean;
}) {
  const { c } = useTheme();
  // Apple tugmalari: to‘ldirilgan (primary), «tinted» (soft/danger — rangning yengil foni) va
  // kulrang (ghost — tizim to‘ldirish rangi). Shakl — kapsula (iOS 26), bosilganda yengil xiralashadi.
  const bg = tone === "primary" ? c.accent : tone === "success" ? c.success : tone === "danger" ? `${c.danger}1F` : tone === "soft" ? `${c.accent}1F` : c.tint;
  const fg = tone === "primary" || tone === "success" ? c.accentInk : tone === "danger" ? c.danger : c.accent;
  const height = big ? 56 : 50;
  return (
    <Pressable
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: bg, height, borderRadius: height / 2 },
        (disabled || busy) && { opacity: 0.45 },
        pressed && { transform: [{ scale: 0.97 }], opacity: 0.75 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={19} color={fg} /> : null}
      <Text style={[s.buttonText, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Hint({ icon = "information-circle", tone = "info", children, onPress }: { icon?: IconName; tone?: "info" | "warn" | "ok" | "rest" | "bad"; children: ReactNode; onPress?: () => void }) {
  const { c } = useTheme();
  const color = tone === "warn" ? c.warn : tone === "ok" ? c.success : tone === "rest" ? c.violet : tone === "bad" ? c.danger : c.accent;
  // Minimal: rangli fon emas — oq karta, ma’no faqat ikonka rangida.
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={[s.hint, { backgroundColor: c.card }]}>
      <Icon name={icon} size={18} color={color} />
      <Text style={{ flex: 1, color: c.ink, fontSize: 14, lineHeight: 20 }}>{children}</Text>
      {onPress ? <Icon name="chevron-forward" size={16} color={c.muted} /> : null}
    </Pressable>
  );
}

export function Badge({ text, tone = "info" }: { text: string; tone?: "info" | "ok" | "warn" | "bad" | "muted" | "rest" }) {
  const { c } = useTheme();
  const color = tone === "ok" ? c.success : tone === "warn" ? c.warn : tone === "bad" ? c.danger : tone === "muted" ? c.muted : tone === "rest" ? c.violet : c.accent;
  // Holat — kichik rangli nuqta va yozuv (rangli «tabletka» o‘rniga).
  return (
    <View style={s.badge}>
      <View style={[s.badgeDot, { backgroundColor: color }]} />
      <Text style={{ color: tone === "muted" ? c.muted : c.ink, fontSize: 12.5, fontWeight: "500" }} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

export function Empty({ icon = "file-tray-outline", title, text, action }: { icon?: IconName; title: string; text?: string; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={s.empty}>
      <View style={[s.emptyIcon, { backgroundColor: c.tint }]}>
        <Icon name={icon} size={26} color={c.muted} />
      </View>
      <Text style={{ color: c.ink, fontSize: 17, fontWeight: "600", textAlign: "center" }}>{title}</Text>
      {text ? <Text style={{ color: c.muted, fontSize: 15, textAlign: "center", lineHeight: 20, maxWidth: 320 }}>{text}</Text> : null}
      {action}
    </View>
  );
}

export function Loading() {
  const { c } = useTheme();
  return (
    <View style={{ paddingVertical: 48, alignItems: "center" }}>
      <ActivityIndicator color={c.muted} />
    </View>
  );
}

/** Tarmoq xatosi matnlari (lib/api.ts) — ular uchun qizil «xato» emas, tinch «oflayn» belgisi. */
const NETWORK_TEXT = /^(Internet aloqasi yo‘q|Server javob bermadi|Server vaqtincha|Server bilan aloqa yo‘q)/;

export function ErrorBox({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const { c } = useTheme();
  const offline = NETWORK_TEXT.test(text);
  return (
    <View style={[s.hint, { backgroundColor: c.card, alignItems: "center" }]} accessibilityRole="alert">
      <Icon name={offline ? "cloud-offline-outline" : "alert-circle"} size={20} color={offline ? c.muted : c.danger} />
      <Text style={{ flex: 1, color: c.ink, fontSize: 15, lineHeight: 20 }}>{text}</Text>
      {onRetry ? (
        <Pressable
          onPress={() => {
            haptic.tap();
            onRetry();
          }}
          hitSlop={12}
          accessibilityRole="button"
          style={({ pressed }) => [s.retry, { backgroundColor: `${c.accent}1F` }, pressed && { opacity: 0.6 }]}
        >
          <Text style={{ color: c.accent, fontWeight: "600", fontSize: 15 }}>Qayta</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Pastdan chiquvchi oyna (iOS «sheet» / Android «bottom sheet»). Klaviatura ochilsa — oyna yuqoriga suriladi. */
export function Sheet({ visible, title, subtitle, onClose, children }: { visible: boolean; title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: c.overlay }]} onPress={onClose} accessibilityLabel="Yopish" />
      <KeyboardAvoidingView behavior={ios ? "padding" : undefined} style={s.sheetWrap}>
        <View style={[s.sheet, { backgroundColor: c.bg, paddingBottom: insets.bottom + 16 }]}>
          <View style={[s.grabber, { backgroundColor: c.faint }]} />
          <View style={s.sheetHead}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.ink, fontSize: 20, fontWeight: "700", letterSpacing: ios ? -0.2 : 0 }} accessibilityRole="header">
                {title}
              </Text>
              {subtitle ? <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>{subtitle}</Text> : null}
            </View>
            <Pressable onPress={onClose} hitSlop={12} style={({ pressed }) => [s.sheetClose, { backgroundColor: c.tint }, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel="Yopish">
              <Icon name="close" size={17} color={c.muted} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Segmentlangan tanlov (iOS UISegmentedControl ko‘rinishi). */
/**
 * Bo‘lim tanlagich. Asosiy ko‘rinish — kulrang yo‘lak ichida oq tanlangan bo‘lak (iOS segmented
 * control, ikkala platformada bir xil). 4 tagacha variant — teng kenglikda, ko‘prog‘i — suriladi.
 * `quiet` — ichki (ikkinchi darajali) tablar: fonsiz yozuv, tanlangani ostida ko‘k chiziq —
 * ikki qator bir xil «tabletka» ko‘rinmasin.
 */
export function Segmented<T extends string>({ value, options, onChange, quiet }: { value: T; options: [T, string, number?][]; onChange: (value: T) => void; quiet?: boolean }) {
  const { c, dark } = useTheme();
  const fit = options.length <= 4;
  const items = options.map(([key, label, count]) => {
    const on = key === value;
    return (
      <Pressable
        key={key}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        onPress={() => {
          if (on) return;
          haptic.select();
          onChange(key);
        }}
        style={({ pressed }) => [
          quiet ? s.segQuiet : s.segItem,
          fit && { flex: 1 },
          // iOS UISegmentedControl: tanlangan bo‘lak — oq (qorong‘ida #636366), yengil soya.
          !quiet && on && { backgroundColor: dark ? "#636366" : c.card, shadowColor: "#000", shadowOpacity: dark ? 0 : 0.1, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: dark ? 0 : 1 },
          quiet && { borderBottomColor: on ? c.accent : "transparent" },
          pressed && !on && { opacity: 0.55 },
        ]}
      >
        <Text style={{ color: on ? (quiet ? c.accent : c.ink) : quiet ? c.muted : c.ink, fontWeight: on ? "600" : "500", fontSize: 14, textAlign: "center", opacity: !on && !quiet ? 0.75 : 1 }} numberOfLines={1}>
          {label}
          {count ? ` · ${count}` : ""}
        </Text>
      </Pressable>
    );
  });
  const track = quiet ? [s.segQuietTrack, { borderBottomColor: c.line }] : [s.seg, { backgroundColor: c.tint }];
  if (fit) return <View style={[track, { flexDirection: "row" }]}>{items}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={track}>
      {items}
    </ScrollView>
  );
}

export const s = StyleSheet.create({
  pad: { paddingHorizontal: 16 },
  head: { flexDirection: "row", alignItems: "flex-end", gap: 12, paddingBottom: 6 },
  /* Aylantirilganda paydo bo‘ladigan ixcham sarlavha paneli (iOS navigation bar). */
  bar: { position: "absolute", top: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center", borderBottomWidth: StyleSheet.hairlineWidth, overflow: "hidden", pointerEvents: "none" },
  barTitle: { fontSize: 17, fontWeight: "600", letterSpacing: -0.4, paddingHorizontal: 56 },
  /** iOS Large Title (34, qalin). */
  title: { fontSize: 34, fontWeight: "700", letterSpacing: ios ? 0.2 : -0.4 },
  subtitle: { fontSize: 15, marginTop: 2 },
  card: { borderRadius: radius.card, padding: 16, overflow: "hidden", ...squircle },
  groupTitle: { fontSize: 13, fontWeight: "400", textTransform: "uppercase", letterSpacing: ios ? -0.08 : 0.2, marginTop: 18, marginBottom: -6, marginLeft: 16 },
  row: { flexDirection: "row", alignItems: "center", paddingLeft: 16, minHeight: 50 },
  rowIcon: { width: 26, height: 26, alignItems: "center", justifyContent: "center", marginRight: 14 },
  rowBody: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "stretch", paddingRight: 14, paddingVertical: 11 },
  /** iOS «Settings» qatori — Body 17. */
  rowLabel: { fontSize: 17, letterSpacing: ios ? -0.4 : 0 },
  rowValue: { fontSize: 17, letterSpacing: ios ? -0.4 : 0, maxWidth: "50%" },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 22, ...squircle },
  buttonText: { fontSize: 17, fontWeight: "600", letterSpacing: ios ? -0.4 : 0 },
  hint: { flexDirection: "row", gap: 12, padding: 14, borderRadius: radius.card, alignItems: "flex-start", ...squircle },
  retry: { paddingHorizontal: 14, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  badge: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 2, alignSelf: "flex-start", flexShrink: 1 },
  badgeDot: { width: 7, height: 7, borderRadius: 4 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 44, paddingHorizontal: 24 },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  sheetWrap: { flex: 1, justifyContent: "flex-end", pointerEvents: "box-none" },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingHorizontal: 16, paddingTop: 6, ...squircle },
  grabber: { alignSelf: "center", width: 36, height: 5, borderRadius: 3, marginBottom: 12 },
  sheetHead: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 16 },
  sheetClose: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  /** iOS segment: yo‘lak 9 px burchak, ichki bo‘lak 7 px (konsentrik: 7 + 2 = 9). */
  seg: { flexDirection: "row", padding: 2, borderRadius: 9, ...squircle },
  segItem: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 7, alignItems: "center", justifyContent: "center", ...squircle },
  segQuietTrack: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  segQuiet: { paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 2, marginBottom: -StyleSheet.hairlineWidth, alignItems: "center" },
});

/**
 * Statistika qatori: katta raqam va ostida yozuv, orasida ingichka chiziq. Bosilsa — filtr/ochish.
 * Rahbar panelidagi barcha raqamli kartalar shu bitta ko‘rinishda (bir xil o‘lcham va ranglar).
 */
export function Stats({
  items,
  title,
  style,
}: {
  items: { value: string | number; label: string; color?: string; onPress?: () => void }[];
  title?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  return (
    <Card style={[{ paddingVertical: 14, paddingHorizontal: 6, gap: 10 }, style]}>
      {title ? <Text style={[typo.sub, { color: c.muted, fontWeight: "600", paddingHorizontal: 10 }]}>{title}</Text> : null}
      <View style={{ flexDirection: "row" }}>
        {items.map((item, i) => (
          <Pressable
            key={item.label}
            disabled={!item.onPress}
            onPress={() => {
              haptic.select();
              item.onPress?.();
            }}
            style={({ pressed }) => [
              { flex: 1, alignItems: "center", gap: 2, paddingHorizontal: 2 },
              i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.line },
              pressed && { opacity: 0.55 },
            ]}
          >
            <Text style={[typo.stat, { color: item.color || c.ink }]} numberOfLines={1} adjustsFontSizeToFit>
              {item.value}
            </Text>
            <Text style={[typo.caption, { color: c.muted }]} numberOfLines={1}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </Card>
  );
}

/** Kartada guruhlangan qatorlar (iOS inset grouped). */
export function Group({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  return <View style={[{ backgroundColor: c.card, borderRadius: radius.card, overflow: "hidden", ...squircle }, elevation]}>{children}</View>;
}
