import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/privacy", title: "Maxfiylik siyosati", description: "Staffora shaxsga doir ma’lumotlarni qanday yig‘adi, ishlatadi, saqlaydi va himoya qiladi — maxfiylik siyosati." });
export default function Page() { return <SiteShell><LegalRoute kind="privacy" /></SiteShell>; }
