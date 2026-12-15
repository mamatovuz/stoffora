import type { Metadata } from "next";
import { content } from "@/lib/content";

/*
 * Landing SEO’sining yagona manbasi: kanonik manzil, Open Graph, Twitter va
 * schema.org (JSON-LD). Sahifalar faqat `pageMetadata()` ni chaqiradi — og:url va
 * canonical har doim o‘sha sahifaning o‘ziga ishora qiladi (trailingSlash: true).
 */

export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://staffora.uz").replace(/\/+$/, "");
export const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://app.staffora.uz").replace(/\/+$/, "");
export const siteName = "Staffora";

/** Sahifa yo‘li → to‘liq kanonik URL (`/features` → `https://staffora.uz/features/`). */
export const absoluteUrl = (path = "") => `${siteUrl}${path && path !== "/" ? `/${path.replace(/^\/+|\/+$/g, "")}/` : "/"}`;

/** Google va Yandex Search Console tasdiqlash kodlari — build vaqtida muhit o‘zgaruvchilaridan. */
export function verification(): Metadata["verification"] {
  const google = process.env.GOOGLE_SITE_VERIFICATION?.trim();
  const yandex = process.env.YANDEX_VERIFICATION?.trim();
  if (!google && !yandex) return undefined;
  return { ...(google ? { google } : {}), ...(yandex ? { yandex } : {}) };
}

export const ogImage = { url: "/opengraph-image.png", width: 1200, height: 630, alt: "Staffora — xodimlar, davomat va ish haqi boshqaruvi" };

export function pageMetadata({ path, title, description, keywords }: { path: string; title: string; description: string; keywords?: string[] }): Metadata {
  const url = absoluteUrl(path);
  return {
    title,
    description,
    ...(keywords ? { keywords } : {}),
    alternates: { canonical: url },
    openGraph: { type: "website", locale: "uz_UZ", alternateLocale: ["ru_RU", "en_US"], url, siteName, title: `${title} | ${siteName}`, description, images: [ogImage] },
    twitter: { card: "summary_large_image", title: `${title} | ${siteName}`, description, images: [ogImage.url] },
  };
}

/** Butun sayt uchun: tashkilot, veb-sayt va dastur (har sahifada bir xil). */
export function siteJsonLd() {
  const org = `${siteUrl}/#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": org,
        name: siteName,
        url: absoluteUrl(),
        logo: { "@type": "ImageObject", url: `${siteUrl}/icon.png`, width: 512, height: 512 },
        email: "support@staffora.uz",
        areaServed: { "@type": "Country", name: "Uzbekistan" },
        sameAs: ["https://t.me/staffora_support"],
        contactPoint: [{ "@type": "ContactPoint", contactType: "customer support", email: "support@staffora.uz", availableLanguage: ["uz", "ru", "en"], url: absoluteUrl("support") }],
      },
      {
        "@type": "WebSite",
        "@id": `${siteUrl}/#website`,
        url: absoluteUrl(),
        name: siteName,
        inLanguage: ["uz", "ru", "en"],
        publisher: { "@id": org },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${siteUrl}/#app`,
        name: siteName,
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "HRM, davomat va ish haqi",
        operatingSystem: "Web, iOS, Android, Telegram",
        url: appUrl,
        image: `${siteUrl}/screenshots/dashboard.png`,
        screenshot: ["dashboard", "attendance", "payroll", "ai"].map((name) => `${siteUrl}/screenshots/${name}.png`),
        description: "Korxonalar uchun xodimlar, davomat (Face ID, GPS, QR), ish haqi, ta’til va hisobotlarni yagona joyda boshqaradigan HRM platformasi. Staffora AI va MCP orqali Claude, ChatGPT bilan ishlaydi.",
        featureList: ["Face ID va GPS davomat", "Ish haqi hisob-kitobi", "Ta’til va arizalar", "Ko‘p filial", "Telegram Mini App", "Staffora AI", "MCP: Claude va ChatGPT ulanishi", "Excel va 1C eksport"],
        offers: { "@type": "Offer", price: "0", priceCurrency: "UZS", description: "FREE tarif — 10 tagacha xodim" },
        publisher: { "@id": org },
      },
    ],
  };
}

/** Bosh sahifadagi savol-javoblar (Yandex va Google uchun FAQPage). */
export function faqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: content.uz.faq.items.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };
}

/** JSON-LD’ni `<script>` ichiga xavfsiz joylash uchun. */
export const jsonLd = (value: unknown) => ({ __html: JSON.stringify(value).replace(/</g, "\\u003c") });
