import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ContactRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/contact", title: "Bog‘lanish", description: "Staffora demo so‘rovi, joriy etish va hamkorlik bo‘yicha biz bilan bog‘laning — ariza formasi, Telegram yoki support@staffora.uz orqali." });
export default function Page() { return <SiteShell><ContactRoute /></SiteShell>; }
