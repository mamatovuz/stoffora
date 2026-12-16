import { Platform, useColorScheme, type TextStyle } from "react-native";

/*
 * Staffora mobil dizayn tokenlari — Apple (iOS Human Interface Guidelines) uslubida: tizim ranglari
 * (systemBlue, systemGroupedBackground…), oq «inset grouped» kartalar kulrang fonda, soyasiz,
 * uzluksiz (squircle) burchaklar, SF shrift shkalasi. Qorong‘i rejimda — iOS’dagidek qora fon va
 * #1C1C1E kartalar. Holat ranglari (yashil · to‘q sariq · qizil · binafsha) faqat nuqta, ikonka yoki
 * qisqa yozuvda; yozuvda o‘qilishi uchun yorug‘ rejimda Apple’ning to‘qroq (accessible) variantlari.
 */

export const ios = Platform.OS === "ios";

const light = {
  /** systemGroupedBackground */
  bg: "#F2F2F7",
  /** secondarySystemGroupedBackground */
  card: "#FFFFFF",
  /** label */
  ink: "#1C1C1E",
  /** secondaryLabel (oq fonda o‘qiladigan darajada) */
  muted: "#6E6E73",
  /** separator */
  line: "rgba(60,60,67,0.18)",
  /** tertiarySystemFill — yumshoq kulrang yuza (segment yo‘lagi, ikonka foni) */
  tint: "rgba(118,118,128,0.12)",
  /** Bosilgan qator foni (systemGray5) */
  press: "#E5E5EA",
  /** Chevron «›», grabber — eng och kulrang (tertiaryLabel) */
  faint: "#C4C4C7",
  accent: "#007AFF",
  accentInk: "#FFFFFF",
  success: "#248A3D",
  warn: "#C26A00",
  danger: "#FF3B30",
  violet: "#AF52DE",
  overlay: "rgba(0,0,0,0.32)",
};
const dark: typeof light = {
  bg: "#000000",
  card: "#1C1C1E",
  ink: "#FFFFFF",
  muted: "#98989F",
  line: "rgba(84,84,88,0.6)",
  tint: "rgba(118,118,128,0.24)",
  press: "#2C2C2E",
  faint: "#48484A",
  accent: "#0A84FF",
  accentInk: "#FFFFFF",
  success: "#30D158",
  warn: "#FF9F0A",
  danger: "#FF453A",
  violet: "#BF5AF2",
  overlay: "rgba(0,0,0,0.6)",
};
export type Colors = typeof light;

export function useTheme() {
  const scheme = useColorScheme();
  const c = scheme === "dark" ? dark : light;
  return { c, dark: scheme === "dark" };
}

/** Bir xil burchaklar: karta → tugma → katak → pastki oyna. */
export const radius = { card: 22, button: 14, tile: 18, sheet: 28 };
/** iOS’dagi uzluksiz («squircle») burchak — Apple ilovalari va ikonkalaridagi kabi silliq egri. */
export const squircle = { borderCurve: "continuous" } as const;

/**
 * Yagona shrift shkalasi (Apple Dynamic Type: headline 17 · callout 16 · footnote 13 · caption 12) —
 * rahbar paneli va ro‘yxatlar shu o‘lchamlardan foydalanadi.
 */
export const typo: Record<"title" | "body" | "bodyStrong" | "sub" | "caption" | "stat" | "time", TextStyle> = {
  /** Karta sarlavhasi (Headline) */
  title: { fontSize: 17, fontWeight: "600", letterSpacing: ios ? -0.2 : 0 },
  /** Asosiy matn, qator nomi */
  body: { fontSize: 15 },
  bodyStrong: { fontSize: 15, fontWeight: "600" },
  /** Ikkinchi darajali matn (kulrang) */
  sub: { fontSize: 13 },
  /** Raqam ostidagi yozuv, kichik belgi */
  caption: { fontSize: 12, fontWeight: "500" },
  /** Katta raqam (statistika) */
  stat: { fontSize: 24, fontWeight: "700", letterSpacing: -0.5, fontVariant: ["tabular-nums"] },
  /** Vaqt (09:12) */
  time: { fontSize: 20, fontWeight: "700", letterSpacing: -0.3, fontVariant: ["tabular-nums"] },
};
export const font = {
  family: ios ? undefined : "sans-serif",
  title: 30,
};
/** Kartalar soyasiz (minimal): oq karta kulrang fonda o‘zi ajralib turadi. Eski chaqiruvlar uchun qoldirilgan. */
export const elevation = {};
