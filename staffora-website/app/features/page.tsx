import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { FeaturesRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/features", title: "Imkoniyatlar", description: "Staffora imkoniyatlari: Face ID, GPS va QR davomat, xodimlar bazasi, ish haqi va avanslar, ta’til arizalari, jonli xarita, hisobotlar, Telegram bot va Staffora AI." });
export default function Page() { return <SiteShell><FeaturesRoute /></SiteShell>; }
