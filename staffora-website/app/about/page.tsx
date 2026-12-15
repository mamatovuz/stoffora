import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { AboutRoute } from "@/components/route-pages";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/about", title: "Biz haqimizda", description: "Staffora jamoasi va missiyasi: O‘zbekiston korxonalari uchun xodimlar, davomat va ish haqini boshqarishni oddiy, shaffof va xavfsiz qilish." });
export default function Page() { return <SiteShell><AboutRoute /></SiteShell>; }
