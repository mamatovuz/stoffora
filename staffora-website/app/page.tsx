import { MarketingPage } from "@/components/sections";
import { SiteShell } from "@/components/site-chrome";
import { faqJsonLd, jsonLd } from "@/lib/seo";

export default function Home() {
  return (
    <>
      <SiteShell><MarketingPage /></SiteShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(faqJsonLd())} />
    </>
  );
}
