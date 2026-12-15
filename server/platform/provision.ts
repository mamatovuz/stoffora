import { audit, updateDb } from "../../lib/store";
import type { Company, User } from "../../lib/types";
import { createCompany, createUser } from "../../lib/seed";
import { MODULE_PRESETS, presetState } from "../../lib/modules";
import { applySubscriptionAction } from "../../lib/platform/subscriptions";
import { httpError } from "./context";
import { ensurePlans, syncCompanyPlan, tempPassword } from "./shared";

/*
 * Kompaniya + egasi (COMPANY_OWNER) yaratish — bitta joyda:
 * super admin formasi (POST /super-admin/companies) va Telegram support AI (sinov kabinet) shu funksiyani ishlatadi.
 */

export type ProvisionInput = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  /** Bo‘sh bo‘lsa — vaqtinchalik parol yaratiladi va qaytariladi. */
  ownerPassword?: string;
  /** +998XXXXXXXXX — panelga login sifatida ham ishlaydi. */
  ownerPhone?: string;
  planId?: string;
  status: "ACTIVE" | "TRIAL";
  timezone?: string;
  preset?: string;
  internal?: boolean;
  /** Sinov muddati (kun) — berilmasa platforma sozlamasi. */
  trialDays?: number;
  actorName: string;
};

export async function provisionCompany(input: ProvisionInput): Promise<{ company: Company; owner: User; password: string; generated: boolean }> {
  const password = input.ownerPassword || tempPassword(10);
  const owner = await createUser({ name: input.ownerName, email: input.ownerEmail, password, role: "COMPANY_OWNER" });
  if (input.ownerPhone) owner.phone = input.ownerPhone;
  const company = await updateDb((db) => {
    if (db.users.some((u) => u.email === owner.email)) throw httpError("Bu email bilan foydalanuvchi mavjud.", 409);
    if (owner.phone && db.users.some((u) => u.phone === owner.phone)) throw httpError("Bu telefon raqam bilan kabinet allaqachon ochilgan.", 409);
    ensurePlans(db);
    const row = createCompany({ name: input.name, ownerName: input.ownerName, status: input.status });
    if (db.companies.some((c) => c.slug === row.slug)) row.slug = `${row.slug}-${Date.now().toString(36)}`;
    if (input.timezone) row.timezone = input.timezone;
    if (input.internal) row.internal = true;
    const planId = input.planId || db.subscriptionPlans.find((p) => p.key === (input.status === "TRIAL" ? "pro" : "free") && p.status === "ACTIVE")?.id;
    if (planId) {
      row.subscription = applySubscriptionAction(undefined, db.subscriptionPlans, { action: "change_plan", planId }, input.actorName);
      const trialDays = input.trialDays || db.platformSettings?.trialDays;
      if (input.status === "TRIAL" && trialDays && row.subscription.status === "TRIAL") row.subscription.trialEndsAt = new Date(Date.now() + trialDays * 86_400_000).toISOString();
      if (input.status === "ACTIVE") {
        row.subscription.status = "ACTIVE";
        row.subscription.trialEndsAt = undefined;
      }
      syncCompanyPlan(db, row);
    }
    const preset = MODULE_PRESETS.find((p) => p.key === input.preset);
    if (preset && preset.enabled !== "all") {
      const state = presetState(preset);
      const off = Object.fromEntries(Object.entries(state).filter(([, on]) => !on).map(([k]) => [k, false]));
      row.modules = Object.keys(off).length ? off : undefined;
    } else {
      // Global katalogda «yangi kompaniyalarda o‘chiq» deb belgilangan modullar.
      const defaults = Object.entries(db.platformSettings?.modules || {}).filter(([, v]) => v?.defaultEnabled === false).map(([k]) => [k, false]);
      if (defaults.length) row.modules = Object.fromEntries(defaults);
    }
    owner.companyId = row.id;
    db.companies.push(row);
    db.users.push(owner);
    db.auditLogs.unshift(audit(row.id, input.actorName, "Platforma: kompaniya yaratildi", "company", row.id));
    return row;
  });
  return { company, owner, password, generated: !input.ownerPassword };
}
