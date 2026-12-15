"use client";

import Image from "next/image";
import { ChevronRight } from "lucide-react";
import { motion, useScroll, useTransform } from "framer-motion";
import { groupNumber } from "@/lib/format";
import { useLanguage } from "./language-provider";
import { CountUp, easeOut, useReducedMotionSafe } from "./motion";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://app.staffora.uz";

function useEnter(delay: number, y = 20) {
  const reduced = useReducedMotionSafe();
  return {
    className: "motion-reveal",
    initial: { opacity: 0, y },
    animate: { opacity: 1, y: 0 },
    transition: reduced ? { duration: 0 } : { duration: 0.9, delay, ease: easeOut },
  };
}

export function Hero() {
  const { t, lang } = useLanguage();
  const reduced = useReducedMotionSafe();
  const kicker = useEnter(0, 12);
  const title = useEnter(0.06, 28);
  const desc = useEnter(0.14, 20);
  const actions = useEnter(0.22, 16);
  const stage = useEnter(0.32, 64);

  // Scroll bilan: noutbuk ekrani yotiq holatdan to‘g‘rilanib kattalashadi, bildirishnomalar turli tezlikda suzadi.
  const { scrollY } = useScroll();
  const rotateX = useTransform(scrollY, [0, 640], [18, 0], { clamp: true });
  const scale = useTransform(scrollY, [0, 640], [0.9, 1], { clamp: true });
  const phoneY = useTransform(scrollY, [0, 900], [0, -90]);
  const noteFast = useTransform(scrollY, [0, 900], [0, -130]);
  const noteSlow = useTransform(scrollY, [0, 900], [0, -60]);
  const noteDepth = [noteFast, noteSlow, noteFast];
  const fmt = (value: number) => groupNumber(value, lang);

  return (
    <section id="home" className="hero">
      <div className="container hero-copy">
        <motion.p {...kicker} className="hero-kicker motion-reveal">{t.hero.badge}</motion.p>
        <motion.h1 {...title}>{t.hero.line1} <span>{t.hero.accent}</span></motion.h1>
        <motion.p {...desc} className="hero-sub motion-reveal">{t.hero.desc}</motion.p>
        <motion.div {...actions} className="hero-actions motion-reveal">
          <a className="button button-primary button-large" href={appUrl}>{t.hero.start}</a>
          <a className="link-arrow" href="#product">{t.hero.explore}<ChevronRight size={18} aria-hidden="true" /></a>
        </motion.div>
      </div>

      <motion.div {...stage} className="container hero-stage motion-reveal">
        <motion.div className="device-laptop" style={reduced ? undefined : { rotateX, scale, transformPerspective: 2200, transformOrigin: "50% 100%" }}>
          <div className="device-screen">
            <Image src="/screenshots/dashboard.png" width={1440} height={900} priority alt="Staffora boshqaruv paneli: bugungi davomat, kechikkanlar va arizalar bir ekranda" />
          </div>
          <div className="device-base" aria-hidden="true" />
        </motion.div>

        <motion.div className="device-phone hero-phone" style={reduced ? undefined : { y: phoneY }}>
          <Image src="/screenshots/dashboard-mobile.png" width={780} height={1688} alt="Staffora boshqaruv paneli telefonda: bugungi davomat kartalari" />
        </motion.div>

        <div className="hero-notes" aria-hidden="true">
          {t.hero.floats.map((note, i) => (
            <motion.div key={note.title} className={`notif-slot notif-slot-${i + 1}`} style={reduced ? undefined : { y: noteDepth[i] }}>
              <motion.div
                className="notif motion-reveal"
                initial={{ opacity: 0, y: 18, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={reduced ? { duration: 0 } : { duration: 0.7, delay: 1 + i * 0.35, ease: easeOut }}
              >
                <Image className="notif-icon" src="/favicon.svg" width={36} height={36} alt="" />
                <div className="notif-body">
                  <div className="notif-head"><b>Staffora</b><span>{t.hero.now}</span></div>
                  <strong>{note.title}</strong>
                  <small>
                    {typeof note.value === "number" && <b><CountUp value={note.value} duration={1.6} delay={1.2 + i * 0.35} format={fmt} /></b>}
                    {typeof note.value === "number" ? " " : ""}{note.meta}
                  </small>
                </div>
              </motion.div>
            </motion.div>
          ))}
        </div>
      </motion.div>
    </section>
  );
}
