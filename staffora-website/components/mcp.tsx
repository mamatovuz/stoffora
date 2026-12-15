"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Banknote, CalendarDays, Check, Clock3, Copy, Eye, History, KeyRound, LayoutGrid, LockKeyhole, MessagesSquare, ShieldCheck, Unplug, Users, type LucideIcon } from "lucide-react";
import { mcpClients, mcpContent, mcpServerUrl, type McpTone } from "@/lib/mcp-content";
import { useLanguage } from "./language-provider";
import { Reveal, SlideIn, StaggerItem, StaggerReveal } from "./motion";
import { PageHero } from "./sections";
import { SectionHeading } from "./section-heading";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://app.staffora.uz";
const toneClass: Record<McpTone, string> = { read: "tone-green", write: "tone-amber" };
const capIcons: LucideIcon[] = [MessagesSquare, Users, Clock3, Banknote, CalendarDays, LayoutGrid];
const securityIcons: LucideIcon[] = [KeyRound, Eye, ShieldCheck, History, Unplug, LockKeyhole];

function useMcp() {
  const { lang } = useLanguage();
  return mcpContent[lang];
}

function ToolCall({ name, tone }: { name: string; tone: McpTone }) {
  const t = useMcp();
  return (
    <span className={`mcp-tool ${toneClass[tone]}`}>
      <i aria-hidden="true" />
      <b>Staffora</b>
      <span>{name}</span>
      <em>{t.chat.tags[tone]}</em>
    </span>
  );
}

/** AI ilova oynasi: ikkita savol — biri ko‘rish, biri o‘zgartirish. Bir marta paydo bo‘ladi, cheksiz animatsiya yo‘q. */
function McpChat() {
  const { chat } = useMcp();
  return (
    <div className="mcp-window" role="img" aria-label={`${chat.q1} ${chat.a1} ${chat.q2} ${chat.a2}`}>
      <div className="mcp-window-bar" aria-hidden="true">
        <span className="mcp-lights"><i /><i /><i /></span>
        <span className="mcp-window-title"><i />{chat.window}</span>
      </div>
      <StaggerReveal className="mcp-thread" stagger={0.12}>
        <StaggerItem className="mcp-q"><p>{chat.q1}</p></StaggerItem>
        <StaggerItem><ToolCall name={chat.tool1} tone="read" /></StaggerItem>
        <StaggerItem className="mcp-a">
          <p>{chat.a1}</p>
          <table>
            <thead><tr>{chat.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{chat.rows.map((row) => <tr key={row[0]}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody>
          </table>
        </StaggerItem>
        <StaggerItem className="mcp-q"><p>{chat.q2}</p></StaggerItem>
        <StaggerItem><ToolCall name={chat.tool2} tone="write" /></StaggerItem>
        <StaggerItem className="mcp-a mcp-done"><span aria-hidden="true"><Check size={14} strokeWidth={2.6} /></span><p>{chat.a2}</p></StaggerItem>
      </StaggerReveal>
    </div>
  );
}

function Clients() {
  const t = useMcp();
  return (
    <div className="mcp-clients">
      <small>{t.clientsLabel}</small>
      <ul>{mcpClients.map((name) => <li key={name}>{name}</li>)}</ul>
      <p>{t.clientsMore}</p>
    </div>
  );
}

/** Bosh sahifadagi MCP bo‘limi (page — /mcp/ sahifasida sarlavhasiz va havolasiz). */
export function McpHighlight({ page = false }: { page?: boolean }) {
  const t = useMcp();
  return (
    <section id="mcp" className={`section mcp-section ${page ? "page-section" : ""}`}>
      <div className="container">
        {!page && <SectionHeading eyebrow={t.eyebrow} title={t.title} desc={t.desc} center />}
        <div className="mcp-grid">
          <SlideIn direction="left" className="mcp-chat-wrap"><McpChat /></SlideIn>
          <div className="mcp-how">
            <Reveal><h3 className="mcp-how-title">{t.stepsTitle}</h3></Reveal>
            <StaggerReveal className="mcp-steps" stagger={0.1}>
              {t.steps.map((step, i) => (
                <StaggerItem key={step.title} variant="right">
                  <article><span aria-hidden="true">{i + 1}</span><div><h4>{step.title}</h4><p>{step.desc}</p></div></article>
                </StaggerItem>
              ))}
            </StaggerReveal>
            <Reveal delay={0.1}>
              <Clients />
              {!page && <Link className="link-arrow mcp-more" href="/mcp">{t.more}<ArrowRight size={17} /></Link>}
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}

function CopyUrl() {
  const { page } = useMcp();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(mcpServerUrl);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="mcp-url">
      <div><small>{page.urlLabel}</small><code>{mcpServerUrl}</code></div>
      <button type="button" className="button button-primary" onClick={copy} aria-live="polite">
        <span className={`mcp-copy-icon ${copied ? "is-copied" : ""}`} aria-hidden="true"><Copy size={16} /><Check size={16} strokeWidth={2.6} /></span>
        {copied ? page.copied : page.copy}
      </button>
    </div>
  );
}

export function McpRoute() {
  const t = useMcp();
  const { page } = t;
  return (
    <main>
      <PageHero eyebrow={t.eyebrow} title={page.title} description={page.desc} />
      <McpHighlight page />

      <section className="section mcp-caps-section">
        <div className="container">
          <SectionHeading eyebrow={page.capsEyebrow} title={page.capsTitle} />
          <StaggerReveal className="mcp-caps" stagger={0.07}>
            {page.caps.map((cap, i) => {
              const Icon = capIcons[i];
              return (
                <StaggerItem key={cap.title}>
                  <article className={toneClass[cap.tone]}>
                    <span className="mcp-cap-icon"><Icon size={22} /></span>
                    <h3>{cap.title}</h3>
                    <p>{cap.desc}</p>
                    <small><i aria-hidden="true" />{t.chat.tags[cap.tone]}</small>
                  </article>
                </StaggerItem>
              );
            })}
          </StaggerReveal>
        </div>
      </section>

      <section className="section mcp-connect-section">
        <div className="container">
          <SectionHeading eyebrow={page.connectEyebrow} title={page.connectTitle} desc={page.connectDesc} center />
          <Reveal><CopyUrl /></Reveal>
          <StaggerReveal className="mcp-guides" stagger={0.08}>
            {page.guides.map((guide) => (
              <StaggerItem key={guide.name}>
                <article>
                  <h3>{guide.name}</h3>
                  <p>{guide.text}</p>
                  {guide.code && <pre><code>{guide.code}</code></pre>}
                </article>
              </StaggerItem>
            ))}
          </StaggerReveal>
        </div>
      </section>

      <section className="section mcp-security-section">
        <div className="container">
          <SectionHeading eyebrow={page.securityEyebrow} title={page.securityTitle} />
          <StaggerReveal className="mcp-security" stagger={0.07}>
            {page.security.map((item, i) => {
              const Icon = securityIcons[i];
              return (
                <StaggerItem key={item.title}>
                  <article><span><Icon size={22} /></span><div><h3>{item.title}</h3><p>{item.desc}</p></div></article>
                </StaggerItem>
              );
            })}
          </StaggerReveal>
        </div>
      </section>

      <section className="section mcp-cta">
        <Reveal className="container mcp-cta-inner">
          <h2>{page.ctaTitle}</h2>
          <p>{page.ctaDesc}</p>
          <div className="mcp-cta-actions">
            <a className="button button-primary button-large" href={appUrl}>{page.ctaButton}</a>
            <Link className="link-arrow" href="/support">{page.ctaSecondary}<ArrowRight size={17} /></Link>
          </div>
        </Reveal>
      </section>
    </main>
  );
}
