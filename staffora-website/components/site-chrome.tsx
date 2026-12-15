"use client";

import Image from "next/image";
import Link from "next/link";
import { Camera, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { navHref, type Lang } from "@/lib/content";
import { mcpContent } from "@/lib/mcp-content";
import { LanguageProvider, useLanguage } from "./language-provider";
import { easeOut, useReducedMotionSafe } from "./motion";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://app.staffora.uz";
const langs: Lang[] = ["uz", "ru", "en"];

function Mark() {
  return <Image className="brand-mark" src="/favicon.svg" width={26} height={26} alt="" aria-hidden="true" />;
}

function LanguageSwitch({ className = "" }: { className?: string }) {
  const { lang, setLang } = useLanguage();
  return (
    <div className={`language-switch ${className}`} role="group" aria-label="Til / Язык / Language">
      {langs.map((value) => (
        <button key={value} type="button" onClick={() => setLang(value)} className={lang === value ? "active" : ""} aria-pressed={lang === value}>
          {value.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

export function Navbar() {
  const { t } = useLanguage();
  const reduced = useReducedMotionSafe();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    const onResize = () => { if (window.innerWidth > 960) setOpen(false); };
    const frame = window.requestAnimationFrame(onScroll);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // Menyu ochiq: sahifa aylanmaydi, Escape yopadi.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.documentElement.classList.add("menu-open");
    window.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.classList.remove("menu-open");
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);
  return (
    <>
      <header className={`site-nav-wrap ${scrolled ? "is-scrolled" : ""} ${open ? "is-open" : ""}`}>
        <nav className="site-nav container" aria-label="Asosiy navigatsiya">
          <Link className="brand" href="/#home" aria-label="Staffora bosh sahifa" onClick={close}><Mark /><b>Staffora</b></Link>
          <div className="nav-links desktop-nav">
            {t.nav.map((label, i) => <Link href={navHref[i]} key={label}>{label}</Link>)}
          </div>
          <div className="nav-actions">
            <LanguageSwitch className="desktop-only" />
            <a className="button button-primary button-small desktop-only" href={appUrl}>{t.login}</a>
            <button type="button" className="menu-button" onClick={() => setOpen((value) => !value)} aria-label={t.menu} aria-expanded={open} aria-controls="mobile-menu">
              <span /><span />
            </button>
          </div>
        </nav>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div
            id="mobile-menu"
            className="mobile-menu"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.25, ease: easeOut }}
          >
            <div className="container">
              <nav aria-label={t.menu}>
                {t.nav.map((label, i) => (
                  <motion.div key={label} initial={{ opacity: 0, y: reduced ? 0 : -10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : 0.4, delay: reduced ? 0 : 0.05 + i * 0.04, ease: easeOut }}>
                    <Link href={navHref[i]} onClick={close}>{label}</Link>
                  </motion.div>
                ))}
              </nav>
              <div className="mobile-menu-foot">
                <LanguageSwitch />
                <a className="button button-primary button-large" href={appUrl}>{t.login}</a>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function Footer() {
  const { lang, t } = useLanguage();
  const telegram = process.env.NEXT_PUBLIC_TELEGRAM_URL || "https://t.me/staffora_support";
  const instagram = process.env.NEXT_PUBLIC_INSTAGRAM_URL || "https://instagram.com/staffora.uz";
  const groups = [
    { title: t.footer.product, links: [[t.footer.links[0], "/features"], [mcpContent[lang].nav, "/mcp"], [t.footer.links[1], "/pricing"], [t.login, appUrl]] },
    { title: t.footer.company, links: [[t.footer.links[2], "/about"], [t.footer.links[3], "/contact"]] },
    { title: t.footer.legal, links: [[t.footer.links[4], "/privacy"], [t.footer.links[5], "/terms"], [t.footer.links[6], "/support"]] },
  ];
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-top">
          <Link className="brand" href="/"><Mark /><b>Staffora</b></Link>
          <p>{t.footer.desc}</p>
        </div>
        <div className="footer-grid">
          {groups.map((group) => (
            <div className="footer-column" key={group.title}>
              <b>{group.title}</b>
              {group.links.map(([label, href]) => <Link href={href} key={`${label}-${href}`}>{label}</Link>)}
            </div>
          ))}
        </div>
        <div className="footer-bottom">
          <span>© 2026 Staffora. {t.footer.rights}</span>
          <div className="socials">
            <a href={telegram} aria-label="Telegram"><Send size={17} /></a>
            <a href={instagram} aria-label="Instagram"><Camera size={17} /></a>
          </div>
        </div>
      </div>
    </footer>
  );
}

export function SiteShell({ children }: { children: React.ReactNode }) {
  return <LanguageProvider><Navbar />{children}<Footer /></LanguageProvider>;
}
