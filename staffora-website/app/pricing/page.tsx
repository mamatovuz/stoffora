import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PricingRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/pricing", title: "Tariflar", description: "Staffora tariflari: FREE (10 tagacha xodim), PRO va ENTERPRISE. Biznesingiz hajmiga mos tarifni tanlang va bepul boshlang." });
export default function Page() { return <SiteShell><PricingRoute /></SiteShell>; }
