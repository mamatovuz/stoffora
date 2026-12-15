"use client";

import Image from "next/image";
import Link from "next/link";
import { BarChart3, BriefcaseBusiness, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, FileText, Headphones, Mail, MapPinned, Phone, Plus, Send, ShieldCheck, UsersRound, WalletCards } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { motion, useMotionValueEvent, useScroll } from "framer-motion";
import { groupNumber } from "@/lib/format";
import { useLanguage } from "./language-provider";
import { CountUp, easeOut, Reveal, ScrollWords, StaggerItem, StaggerReveal, useReducedMotionSafe } from "./motion";
import { SectionHeading } from "./section-heading";
import { Hero } from "./hero";
import { ScrollStory } from "./story";
import { AiHighlight, PayrollHighlight } from "./highlights";
import { McpHighlight } from "./mcp";

export { Hero } from "./hero";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://app.staffora.uz";
const featureIcons = [Clock3, UsersRound, MapPinned, BriefcaseBusiness, CalendarDays, FileText, BarChart3, WalletCards, ShieldCheck];
const screenshots = [
  { image: "dashboard", path: "dashboard" },
  { image: "payroll", path: "finance/payroll" },
  { image: "payroll-rates", path: "finance/payroll · stavkalar" },
  { image: "ai", path: "dashboard · Staffora AI" },
  { image: "attendance", path: "attendance" },
  { image: "employees", path: "employees" },
  { image: "calendar", path: "attendance/calendar" },
  { image: "reports", path: "reports" },
];

type PublicPlan = {
  key: string;
  name: string;
  description: string;
  price: number | null;
  currency: string;
  period: "MONTH" | "YEAR";
  limits: { employees?: number | null; branches?: number | null; managers?: number | null };
  modules: string[] | "all";
  trialDays: number;
};

const planWords = {
  uz: { free: "Bepul", month: "/ oy", year: "/ yil", employees: "xodim", branches: "filial", managers: "rahbar", unlimited: "Cheklanmagan", allModules: "Barcha modullar", modules: "ta modul", trial: "kunlik bepul sinov", fallback: "Biznesingiz uchun mos imkoniyatlar" },
  ru: { free: "Бесплатно", month: "/ мес.", year: "/ год", employees: "сотрудников", branches: "филиалов", managers: "руководителей", unlimited: "Без ограничений", allModules: "Все модули", modules: "модулей", trial: "дней бесплатного периода", fallback: "Возможности для вашего бизнеса" },
  en: { free: "Free", month: "/ month", year: "/ year", employees: "employees", branches: "branches", managers: "managers", unlimited: "Unlimited", allModules: "All modules", modules: "modules", trial: "day free trial", fallback: "Capabilities for your business" },
} as const;

const pad2 = (n: number) => String(n).padStart(2, "0");

/* ------------------------------------------------------------------ */
/*  Imkoniyatlar — 3×3 plitkalar                                       */
/* ------------------------------------------------------------------ */

export function Features({ condensed = false }: { condensed?: boolean }) {
  const { t } = useLanguage();
  return (
    <section id="features" className="section features-section">
      <div className="container">
        <SectionHeading eyebrow={t.features.eyebrow} title={t.features.title} desc={t.features.desc} center />
        <StaggerReveal className="feature-grid" stagger={0.06}>
          {t.features.items.map((item, i) => {
            const Icon = featureIcons[i];
            return (
              <StaggerItem key={item.title}>
                <article className="feature-tile">
                  <Icon size={30} strokeWidth={1.7} aria-hidden="true" />
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                </article>
              </StaggerItem>
            );
          })}
        </StaggerReveal>
        {!condensed && <Reveal className="section-link"><Link className="link-arrow" href="/features">{t.common.learn}<ChevronRight size={18} aria-hidden="true" /></Link></Reveal>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Galereya — gorizontal aylanuvchi mahsulot kartalari                */
/* ------------------------------------------------------------------ */

export function Gallery() {
  const { t } = useLanguage();
  const reduced = useReducedMotionSafe();
  const trackRef = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft <= 2;
      const end = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
      setEdge((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);

  const page = (direction: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>(".gallery-card");
    const step = card ? card.offsetWidth + 20 : el.clientWidth * 0.8;
    el.scrollBy({ left: direction * step, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <section id="gallery" className="section gallery-section">
      <div className="container">
        <SectionHeading eyebrow={t.showcase.eyebrow} title={t.showcase.title} desc={t.showcase.desc} />
      </div>
      <Reveal>
        <ul ref={trackRef} className="gallery-track" tabIndex={0} aria-label={t.showcase.title}>
          {t.showcase.tabs.map((tab, i) => {
            const shot = screenshots[i] || screenshots[0];
            return (
              <li className="gallery-card" key={tab}>
                <div className="gallery-copy">
                  <h3>{tab}</h3>
                  <p>{t.showcase.details[i]}</p>
                </div>
                <div className="gallery-media">
                  <div className="gallery-bar" aria-hidden="true"><i /><i /><i /><span>app.staffora.uz/{shot.path}</span></div>
                  <div className="gallery-shot">
                    <Image src={`/screenshots/${shot.image}.png`} width={1440} height={900} sizes="(min-width: 700px) 720px, 160vw" alt={`Staffora — ${tab}: ${t.showcase.details[i]}`} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </Reveal>
      <div className="container gallery-controls">
        <button type="button" className="paddle" onClick={() => page(-1)} disabled={edge.start} aria-label={t.gallery.prev}><ChevronLeft size={20} aria-hidden="true" /></button>
        <button type="button" className="paddle" onClick={() => page(1)} disabled={edge.end} aria-label={t.gallery.next}><ChevronRight size={20} aria-hidden="true" /></button>
      </div>
    </section>
  );
}

/** Eski nom: ichki sahifalar (`/features`) shu nom bilan chaqiradi. */
export const Showcase = Gallery;

/* ------------------------------------------------------------------ */
/*  Bayonot — scroll bilan so‘zma-so‘z yonadigan katta matn            */
/* ------------------------------------------------------------------ */

export function Statement() {
  const { t } = useLanguage();
  return (
    <section className="statement-section" aria-label="Staffora">
      <div className="container">
        <ScrollWords text={t.statement} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Qanday ishlaydi                                                     */
/* ------------------------------------------------------------------ */

export function HowItWorks() {
  const { t } = useLanguage();
  const reduced = useReducedMotionSafe();
  const lineRef = useRef<HTMLDivElement>(null);
  const [reached, setReached] = useState(0);
  const total = t.steps.items.length;
  const { scrollYProgress } = useScroll({ target: lineRef, offset: ["start 85%", "end 55%"] });
  useMotionValueEvent(scrollYProgress, "change", (value) => {
    const next = value <= 0.01 ? 0 : Math.min(total, Math.floor(value * (total - 1) + 1.0001));
    setReached((current) => (current === next ? current : next));
  });
  const shownReached = reduced ? total : reached;
  return (
    <section className="section steps-section">
      <div className="container">
        <SectionHeading eyebrow={t.steps.eyebrow} title={t.steps.title} center />
        <div className="steps-wrap" ref={lineRef}>
          <div className="steps-progress" aria-hidden="true"><motion.span style={{ scaleX: reduced ? 1 : scrollYProgress }} /></div>
          <StaggerReveal className="steps-line" stagger={0.1}>
            {t.steps.items.map((item, i) => (
              <StaggerItem key={item.title} variant="lift">
                <article className={`step-card ${i < shownReached ? "is-reached" : ""}`}>
                  <span>{i + 1}</span>
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                </article>
              </StaggerItem>
            ))}
          </StaggerReveal>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Tariflar — Super Admin sozlamalaridan jonli                        */
/* ------------------------------------------------------------------ */

export function Pricing({ page = false }: { page?: boolean }) {
  const { t, lang } = useLanguage();
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/public/plans", { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<PublicPlan[]>) : Promise.reject(new Error("plans"))))
      .then((rows) => { if (Array.isArray(rows) && rows.length) setPlans(rows); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  const words = planWords[lang];
  const fallbackPlans: PublicPlan[] = t.pricing.plans.map((plan, index) => ({ key: plan.name.toLowerCase(), name: plan.name, description: plan.note, price: index === 0 ? 0 : null, currency: "UZS", period: "MONTH", limits: {}, modules: index === 0 ? ["attendance", "workspace"] : "all", trialDays: 0 }));
  const visiblePlans = plans.length ? plans : fallbackPlans;
  const featuredIndex = Math.max(0, visiblePlans.findIndex((plan) => plan.key.toLowerCase() === "pro"));
  const format = (value: number) => groupNumber(value, lang);
  const price = (plan: PublicPlan) => {
    if (plan.price === null) return <strong>{t.pricing.custom}</strong>;
    if (plan.price === 0) return <strong>{words.free}</strong>;
    return <strong>{format(plan.price)} <em>{plan.currency}</em><small>{plan.period === "YEAR" ? words.year : words.month}</small></strong>;
  };
  const features = (plan: PublicPlan, index: number) => {
    const rows: string[] = [];
    const limit = (value: number | null | undefined, label: string) => rows.push(value ? `${format(value)} ${label}` : `${words.unlimited} ${label}`);
    if (Object.keys(plan.limits || {}).length) {
      limit(plan.limits.employees, words.employees);
      limit(plan.limits.branches, words.branches);
      limit(plan.limits.managers, words.managers);
      rows.push(plan.modules === "all" ? words.allModules : `${plan.modules.length} ${words.modules}`);
      if (plan.trialDays > 0) rows.push(`${plan.trialDays} ${words.trial}`);
    }
    return rows.length ? rows : t.pricing.plans[Math.min(index, t.pricing.plans.length - 1)].features;
  };
  return (
    <section id="pricing" className={`section pricing-section ${page ? "page-section" : ""}`}>
      <div className="container">
        <SectionHeading eyebrow={t.pricing.eyebrow} title={t.pricing.title} desc={t.pricing.desc} center />
        <StaggerReveal className="pricing-grid" stagger={0.08}>
          {visiblePlans.map((plan, i) => {
            const featured = i === featuredIndex;
            const contact = plan.price === null;
            return (
              <StaggerItem key={plan.key} variant="lift">
                <article className={`pricing-card ${featured ? "featured" : ""}`}>
                  <p className="plan-flag">{featured ? t.pricing.popular : " "}</p>
                  <div className="plan-top">
                    <h3>{plan.name}</h3>
                    <p>{plan.description || words.fallback}</p>
                    {price(plan)}
                  </div>
                  <ul>{features(plan, i).map((feature) => <li key={feature}><Check size={16} strokeWidth={2.2} aria-hidden="true" />{feature}</li>)}</ul>
                  <a className={`button ${featured ? "button-primary" : "button-ghost"}`} href={contact ? "#contact" : appUrl}>{contact ? t.pricing.contact : t.pricing.start}</a>
                </article>
              </StaggerItem>
            );
          })}
        </StaggerReveal>
        <Reveal><p className="pricing-live"><span aria-hidden="true" />{t.pricing.live}</p></Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Raqamlar                                                            */
/* ------------------------------------------------------------------ */

export function Statistics() {
  const { t, lang } = useLanguage();
  const format = (value: number) => groupNumber(value, lang);
  return (
    <section className="section stats-section">
      <div className="container stats-wrap">
        <SectionHeading eyebrow={t.stats.eyebrow} title={t.stats.title} />
        <StaggerReveal className="stats-grid" stagger={0.1}>
          {t.stats.items.map((item, i) => {
            const number = Number(item.value.replace(/\D/g, ""));
            return (
              <StaggerItem key={item.label}>
                <article>
                  <strong><CountUp value={number} suffix={item.value.includes("+") ? "+" : ""} format={format} delay={i * 0.12} /></strong>
                  <p>{item.label}</p>
                </article>
              </StaggerItem>
            );
          })}
        </StaggerReveal>
        <Reveal delay={0.15}><small className="stats-note">{t.stats.note}</small></Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Biz haqimizda                                                       */
/* ------------------------------------------------------------------ */

export function About({ page = false }: { page?: boolean }) {
  const { t } = useLanguage();
  return (
    <section id="about" className={`section about-section ${page ? "page-section" : ""}`}>
      <div className="container about-grid">
        <div className="about-copy">
          <SectionHeading eyebrow={t.about.eyebrow} title={t.about.title} />
          <StaggerReveal stagger={0.08}>
            <StaggerItem><p className="about-lead">{t.about.p1}</p></StaggerItem>
            <StaggerItem><p>{t.about.p2}</p></StaggerItem>
          </StaggerReveal>
        </div>
        <StaggerReveal className="value-stack" stagger={0.08}>
          {t.about.values.map((value, i) => (
            <StaggerItem key={value.title}>
              <article><span>{pad2(i + 1)}</span><div><h3>{value.title}</h3><p>{value.desc}</p></div></article>
            </StaggerItem>
          ))}
        </StaggerReveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Savol-javob                                                         */
/* ------------------------------------------------------------------ */

export function Faq() {
  const { t } = useLanguage();
  const [open, setOpen] = useState(0);
  return (
    <section className="section faq-section">
      <div className="container faq-grid">
        <SectionHeading eyebrow={t.faq.eyebrow} title={t.faq.title} />
        <StaggerReveal className="faq-list" stagger={0.05}>
          {t.faq.items.map((item, i) => (
            <StaggerItem key={item.q}>
              <article className={open === i ? "open" : ""}>
                <h3>
                  <button type="button" id={`faq-q-${i}`} aria-expanded={open === i} aria-controls={`faq-a-${i}`} onClick={() => setOpen(open === i ? -1 : i)}>
                    <span>{item.q}</span><Plus size={20} aria-hidden="true" />
                  </button>
                </h3>
                <div className="faq-answer" id={`faq-a-${i}`} role="region" aria-labelledby={`faq-q-${i}`}><p>{item.a}</p></div>
              </article>
            </StaggerItem>
          ))}
        </StaggerReveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Bog‘lanish — demo so‘rovi                                           */
/* ------------------------------------------------------------------ */

export function Contact({ page = false }: { page?: boolean }) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<"idle" | "sending" | "success" | "error">("idle");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    setStatus("sending");
    const payload = Object.fromEntries(new FormData(formElement).entries());
    try {
      const response = await fetch("/api/public/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!response.ok) throw new Error("request failed");
      formElement.reset();
      setStatus("success");
    } catch {
      setStatus("error");
    }
  };
  const telegram = process.env.NEXT_PUBLIC_TELEGRAM_URL || "https://t.me/staffora_support";
  const email = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@staffora.uz";
  const phone = process.env.NEXT_PUBLIC_SUPPORT_PHONE || "";
  return (
    <section id="contact" className={`section contact-section ${page ? "page-section" : ""}`}>
      <div className="container contact-shell">
        <div className="contact-copy">
          <SectionHeading eyebrow={t.contact.eyebrow} title={t.contact.title} desc={t.contact.desc} />
          <StaggerReveal className="contact-direct" stagger={0.06}>
            <StaggerItem><small>{t.contact.channels}</small></StaggerItem>
            <StaggerItem><a href={telegram}><Send size={18} aria-hidden="true" />Telegram</a></StaggerItem>
            <StaggerItem><a href={`mailto:${email}`}><Mail size={18} aria-hidden="true" />{email}</a></StaggerItem>
            {phone && <StaggerItem><a href={`tel:${phone.replace(/\s/g, "")}`}><Phone size={18} aria-hidden="true" />{phone}</a></StaggerItem>}
            <StaggerItem><Link href="/support"><Headphones size={18} aria-hidden="true" />Support center</Link></StaggerItem>
          </StaggerReveal>
        </div>
        <Reveal delay={0.08}>
          <form className="lead-form" onSubmit={submit}>
            <div className="form-row">
              <label><span>{t.contact.name}</span><input name="name" minLength={2} maxLength={80} required autoComplete="name" /></label>
              <label><span>{t.contact.phone}</span><input name="phone" type="tel" inputMode="tel" minLength={9} maxLength={30} required autoComplete="tel" /></label>
            </div>
            <label><span>{t.contact.company}</span><input name="company" minLength={2} maxLength={120} required autoComplete="organization" /></label>
            <label><span>{t.contact.message}</span><textarea name="message" maxLength={1000} rows={4} /></label>
            <input name="website" tabIndex={-1} autoComplete="off" className="honey" aria-hidden="true" />
            <button type="submit" className="button button-primary button-large" disabled={status === "sending"}>{status === "sending" ? t.contact.sending : t.contact.send}</button>
            {status === "success" && <p className="form-message success" role="status"><Check size={16} aria-hidden="true" />{t.contact.success}</p>}
            {status === "error" && <p className="form-message error" role="alert">{t.contact.error}</p>}
          </form>
        </Reveal>
      </div>
    </section>
  );
}

export function MarketingPage() {
  return (
    <main>
      <Hero />
      <Gallery />
      <Statement />
      <Features />
      <ScrollStory />
      <PayrollHighlight />
      <AiHighlight />
      <McpHighlight />
      <HowItWorks />
      <Pricing />
      <About />
      <Statistics />
      <Faq />
      <Contact />
    </main>
  );
}

function useEnter(delay: number, y = 20) {
  const reduced = useReducedMotionSafe();
  return {
    className: "motion-reveal",
    initial: { opacity: 0, y },
    animate: { opacity: 1, y: 0 },
    transition: reduced ? { duration: 0 } : { duration: 0.8, delay, ease: easeOut },
  };
}

export function PageHero({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  const badge = useEnter(0, 12);
  const heading = useEnter(0.08, 24);
  const text = useEnter(0.16, 22);
  return (
    <section className="subpage-hero">
      <div className="container">
        <motion.p {...badge} className="eyebrow motion-reveal">{eyebrow}</motion.p>
        <motion.h1 {...heading}>{title}</motion.h1>
        <motion.p {...text} className="lead motion-reveal">{description}</motion.p>
      </div>
    </section>
  );
}
