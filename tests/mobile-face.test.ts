import { describe, expect, it } from "vitest";
import { placement, visibleArea } from "../mobile/src/lib/facePlacement";

/*
 * Mobil Face ID joylashuv tekshiruvi (mobile/src/lib/facePlacement.ts → placement).
 * Kundalik tekshiruvda ramka yuzni kuzatadi — ko‘rinmas qotirilgan markaz talab qilinmasligi kerak
 * (avval yuz kadr pastrog‘ida bo‘lsa, ramka yuzda tursa ham «markazga olib keling» deyilardi).
 */

const face = (box: { x: number; y: number; width: number; height: number }, extra: Partial<{ yaw: number; roll: number; light: number }> = {}) => ({
  box,
  yaw: 0,
  roll: 0,
  light: 120,
  score: 0.95,
  ...extra,
});

describe("visibleArea", () => {
  it("3:4 maydonda butun kadr ko‘rinadi", () => {
    expect(visibleArea(3, 4)).toEqual({ x0: 0, x1: 1, y0: 0, y1: 1 });
  });

  it("baland maydonda kadr yonlardan kesiladi, pastki panel hisobga olinadi", () => {
    const v = visibleArea(390, 600, 30);
    // 600/4 = 150 → kadr eni 450, 60 px yonlardan kesiladi.
    expect(v.x0).toBeCloseTo(30 / 450, 5);
    expect(v.x1).toBeCloseTo(420 / 450, 5);
    expect(v.y0).toBe(0);
    expect(v.y1).toBeCloseTo(570 / 600, 5);
  });
});

describe("placement — kundalik tekshiruv (ramka yuzni kuzatadi)", () => {
  const full = visibleArea(3, 4);
  // Foydalanuvchi skrinshotidagi holat: yuz markazi kadr balandligining ~67% ida, eni ~0.4.
  const lowFace = face({ x: 0.36, y: 0.52, width: 0.4, height: 0.3 });

  it("yuz to‘liq ko‘rinsa — markazda bo‘lmasa ham «ok»", () => {
    expect(placement(lowFace, full)).toBe("ok");
    expect(placement(face({ x: 0.05, y: 0.1, width: 0.38, height: 0.3 }), full)).toBe("ok");
  });

  it("sozlash rejimida (oval) xuddi shu yuz markazga olib kelinadi", () => {
    expect(placement(lowFace)).toBe("offcenter");
    expect(placement(face({ x: 0.3, y: 0.3, width: 0.4, height: 0.3 }))).toBe("ok");
  });

  it("yuz kadrdan chiqib qolsa — «edge»", () => {
    expect(placement(face({ x: 0.3, y: 0.78, width: 0.4, height: 0.3 }), full)).toBe("edge");
    expect(placement(face({ x: -0.1, y: 0.3, width: 0.4, height: 0.3 }), full)).toBe("edge");
    // Pastki panel ostiga tushgan yuz ham ko‘rinmaydi.
    expect(placement(face({ x: 0.3, y: 0.62, width: 0.4, height: 0.3 }), { x0: 0, x1: 1, y0: 0, y1: 0.85 })).toBe("edge");
  });

  it("o‘lcham, qiyalik va yorug‘lik baribir tekshiriladi", () => {
    expect(placement(null, full)).toBe("none");
    expect(placement(face({ x: 0.45, y: 0.4, width: 0.12, height: 0.1 }), full)).toBe("far");
    expect(placement(face({ x: 0.1, y: 0.1, width: 0.8, height: 0.7 }), full)).toBe("near");
    expect(placement({ ...lowFace, yaw: 0.4 }, full)).toBe("tilted");
    expect(placement({ ...lowFace, light: 20 }, full)).toBe("dark");
  });
});
