/*
 * Face ID: yuz kadrda qanday joylashgan — sof hisob (importsiz, testlanadi: tests/mobile-face.test.ts).
 * Koordinatalar rasmga nisbatan 0..1 (server /mobile/face/check qaytaradi).
 */

export type DetectedFace = { box: { x: number; y: number; width: number; height: number }; yaw: number; roll: number; light: number; score: number } | null;

/**
 * Qotirilgan kvadrat ramka rasm (3:4) koordinatalarida: kengligi rasmning 50%i, balandlik ulushi 0.5·(3/4).
 * Ekranda kamera «cover» bilan to‘ldirilgani uchun ramka shu joyga hisoblab chiziladi (face-check.tsx).
 */
export const FRAME = { cx: 0.5, cy: 0.45, w: 0.5, h: 0.375 };
export type Placement = "ok" | "none" | "far" | "near" | "offcenter" | "edge" | "tilted" | "dark";
/** Ekranda ko‘rinadigan qism — rasm koordinatalarida (0..1). */
export type Visible = { x0: number; x1: number; y0: number; y1: number };

/**
 * Yuz joylashuvi.
 *  • `visible` berilmasa — Face ID sozlash: ekranda qotirilgan oval bor, yuz o‘sha oval ichida bo‘lsin.
 *  • `visible` berilsa — kundalik tekshiruv: ramka yuzning o‘zini kuzatadi, ko‘rinmas «markaz» talab
 *    qilinmaydi. Yuz ekranda to‘liq ko‘rinsa bas (avval qotirilgan markazdan ±9% chetga chiqsa
 *    ramka yuzda tursa ham «markazga olib keling» deyilardi va tasdiqlab bo‘lmasdi).
 */
export function placement(face: DetectedFace, visible?: Visible): Placement {
  if (!face) return "none";
  const { box } = face;
  const size = Math.max(box.width, box.height * 0.75);
  if (size < FRAME.w * 0.4) return "far";
  if (size > FRAME.w * (visible ? 1.3 : 1.05)) return "near";
  if (visible) {
    const m = 0.03;
    if (box.x < visible.x0 - m || box.x + box.width > visible.x1 + m || box.y < visible.y0 - m || box.y + box.height > visible.y1 + m) return "edge";
  } else {
    const dx = (box.x + box.width / 2 - FRAME.cx) / FRAME.w;
    const dy = (box.y + box.height / 2 - FRAME.cy) / FRAME.h;
    if (Math.abs(dx) > 0.3 || Math.abs(dy) > 0.36) return "offcenter";
  }
  if (Math.abs(face.yaw) > 0.22 || Math.abs(face.roll) > 0.26) return "tilted";
  if (face.light < 50) return "dark";
  return "ok";
}

/** «cover» bilan chizilgan 3:4 kadrning `w×h` maydonda ko‘rinadigan qismi (pastdan `bottom` px yopiq). */
export function visibleArea(w: number, h: number, bottom = 0): Visible {
  const scale = Math.max(w / 3, h / 4);
  const iw = 3 * scale;
  const ih = 4 * scale;
  const ox = (w - iw) / 2;
  const oy = (h - ih) / 2;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return { x0: clamp(-ox / iw), x1: clamp((w - ox) / iw), y0: clamp(-oy / ih), y1: clamp((h - bottom - oy) / ih) };
}

export const PLACEMENT_TEXT: Record<Placement, string> = {
  ok: "Yuz ramkada",
  none: "Yuzingizni kameraga qarating",
  far: "Yaqinroq keling",
  near: "Biroz uzoqroq turing",
  offcenter: "Yuzingizni oval ichiga olib keling",
  edge: "Yuzingiz ekranga to‘liq tushsin",
  tilted: "Kameraga to‘g‘ri qarang",
  dark: "Juda qorong‘i — yorug‘likka yuzlaning",
};
