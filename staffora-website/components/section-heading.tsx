"use client";

import { Reveal } from "./motion";

/** Bo‘lim sarlavhasi: kichik rangli yozuv, katta sarlavha va izoh — bitta blok bo‘lib ohista ko‘tariladi. */
export function SectionHeading({ eyebrow, title, desc, center = false, className = "" }: { eyebrow: string; title: string; desc?: string; center?: boolean; className?: string }) {
  return (
    <Reveal className={`section-heading ${center ? "center" : ""} ${className}`}>
      <p className="eyebrow">{eyebrow}</p>
      <h2>{title}</h2>
      {desc && <p className="section-desc">{desc}</p>}
    </Reveal>
  );
}
