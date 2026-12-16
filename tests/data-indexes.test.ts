import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attendance, Database } from "../lib/types";

/*
 * dataIndexes: har yozuvdan keyin faqat o‘zgargan davomat qatorlari qayta indekslanadi.
 * Natija har doim noldan qurilgan indeks bilan bir xil bo‘lishi kerak (qo‘shish, o‘chirish, orqaga qaytish).
 */
let dir: string;
const freshStore = async () => {
  vi.resetModules();
  return import("../lib/store");
};
const record = (employeeId: string, date: string, extra: Partial<Attendance> = {}) =>
  ({ id: crypto.randomUUID(), companyId: "c1", employeeId, date, checkIn: "09:00", status: "PRESENT", lateMinutes: 0, workedMinutes: 0, updatedAt: new Date().toISOString(), ...extra }) as unknown as Attendance;

/** Noldan qurilgan namuna — eski (to‘liq qurish) mantiqi bilan bir xil. */
function reference(db: Database) {
  const byKey = new Map<string, string>();
  const byEmployee = new Map<string, string[]>();
  for (const a of db.attendance) {
    byKey.set(`${a.employeeId}|${a.date}`, a.id);
    byEmployee.set(a.employeeId, [...(byEmployee.get(a.employeeId) || []), a.id]);
  }
  return { byKey, byEmployee };
}
function snapshot(index: { attendanceByKey: Map<string, Attendance>; attendanceByEmployee: Map<string, Attendance[]> }) {
  return {
    byKey: new Map([...index.attendanceByKey].map(([k, v]) => [k, v.id])),
    byEmployee: new Map([...index.attendanceByEmployee].map(([k, v]) => [k, v.map((a) => a.id)])),
  };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "staffora-idx-"));
  process.env.SQLITE_PATH = path.join(dir, "test.sqlite");
  delete process.env.BOOTSTRAP_COMPANY_NAME;
  delete process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL;
});
afterEach(async () => {
  (await import("../lib/store")).closeDb().catch(() => undefined);
  delete process.env.SQLITE_PATH;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows fayl qulfi */
  }
});

describe("dataIndexes (o‘sib boruvchi)", () => {
  it("qo‘shish, o‘chirish va joyida o‘zgartirishdan keyin to‘liq qurilgan indeks bilan bir xil", async () => {
    const store = await freshStore();
    await store.updateDb((db) => {
      for (const e of ["e1", "e2", "e3"]) for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) db.attendance.push(record(e, d));
    });
    let db = await store.readDb();
    expect(snapshot(store.dataIndexes(db))).toEqual(reference(db));

    // Yangi qator (push) va joyida o‘zgarish (ketish vaqti)
    const held = store.dataIndexes(db).attendanceByEmployee.get("e1")!;
    await store.updateDb((d) => {
      d.attendance.push(record("e1", "2026-12-04"));
      d.attendance[0].checkOut = "18:00";
    });
    db = await store.readDb();
    const after = store.dataIndexes(db);
    expect(snapshot(after)).toEqual(reference(db));
    expect(after.attendanceByKey.get("e1|2026-12-01")?.checkOut).toBe("18:00");
    // Oldin olingan ro‘yxat o‘zgarmaydi (copy-on-write)
    expect(held).toHaveLength(3);

    // O‘chirish (filter) — butun xodim ham
    await store.updateDb((d) => {
      d.attendance = d.attendance.filter((a) => a.employeeId !== "e2" && !(a.employeeId === "e3" && a.date === "2026-12-02"));
    });
    db = await store.readDb();
    expect(snapshot(store.dataIndexes(db))).toEqual(reference(db));
    expect(store.dataIndexes(db).attendanceByEmployee.has("e2")).toBe(false);

    // Xato bergan amal — orqaga qaytish (rollback) yangi obyektlar bilan
    await expect(
      store.updateDb((d) => {
        d.attendance.push(record("e9", "2026-12-05"));
        d.attendance[1].date = "2026-12-09";
        throw new Error("rad");
      }),
    ).rejects.toThrow("rad");
    db = await store.readDb();
    const restored = store.dataIndexes(db);
    expect(snapshot(restored)).toEqual(reference(db));
    expect(restored.attendanceByEmployee.has("e9")).toBe(false);

    // Sanasi joyida o‘zgargan qator — to‘liq qayta quriladi
    await store.updateDb((d) => {
      d.attendance[0].date = "2026-11-30";
    });
    db = await store.readDb();
    expect(snapshot(store.dataIndexes(db))).toEqual(reference(db));
  });

  it("tasdiqlangan ta’til joyida o‘zgarsa ham ko‘rinadi", async () => {
    const store = await freshStore();
    await store.updateDb((db) => {
      db.attendance.push(record("e1", "2026-12-01"));
      db.leaveRequests.push({ id: "l1", companyId: "c1", employeeId: "e1", type: "VACATION", startDate: "2026-12-10", endDate: "2026-12-12", status: "PENDING" } as unknown as Database["leaveRequests"][number]);
    });
    let db = await store.readDb();
    expect(store.dataIndexes(db).approvedLeaveByEmployee.has("e1")).toBe(false);
    await store.updateDb((d) => {
      d.leaveRequests[0].status = "APPROVED";
    });
    db = await store.readDb();
    expect(store.dataIndexes(db).approvedLeaveByEmployee.get("e1")?.map((l) => l.id)).toEqual(["l1"]);
  });
});
