import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/terms", title: "Foydalanish shartlari", description: "Staffora platformasidan foydalanish shartlari: hisob va xavfsizlik, maqbul foydalanish, tariflar va xizmat mavjudligi." });
export default function Page() { return <SiteShell><LegalRoute kind="terms" /></SiteShell>; }
