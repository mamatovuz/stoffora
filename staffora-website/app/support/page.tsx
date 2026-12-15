import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { SupportRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/support", title: "Yordam markazi", description: "Staffora yordam markazi: tez-tez beriladigan savollar, akkaunt va davomat bo‘yicha yo‘riqnomalar hamda texnik yordamga murojaat." });
export default function Page() { return <SiteShell><SupportRoute /></SiteShell>; }
