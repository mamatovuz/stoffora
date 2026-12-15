import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { jsonLd, ogImage, siteJsonLd, siteName, siteUrl, verification } from "@/lib/seo";
import "./globals.css";

const geist = Geist({ subsets: ["latin", "cyrillic"], variable: "--font-geist", display: "swap" });

const description =
  "Staffora — xodimlar, davomat (Face ID, GPS, QR), ish haqi, ta’til va hisobotlarni yagona joyda boshqaradigan HRM platformasi. Ko‘p filial, Telegram va mobil ilova.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  applicationName: siteName,
  title: { default: "Staffora — xodimlar, davomat va ish haqi boshqaruvi", template: "%s | Staffora" },
  description,
  keywords: [
    "HRM tizimi",
    "xodimlarni boshqarish tizimi",
    "davomat nazorati",
    "Face ID davomat",
    "ish haqi hisoblash",
    "tabel",
    "korxona boshqaruvi",
    "учет рабочего времени",
    "HRM система Узбекистан",
    "контроль посещаемости",
    "Staffora",
  ],
  alternates: { canonical: "/" },
  category: "business",
  creator: siteName,
  publisher: siteName,
  formatDetection: { telephone: false, email: false, address: false },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 } },
  verification: verification(),
  openGraph: {
    type: "website",
    locale: "uz_UZ",
    alternateLocale: ["ru_RU", "en_US"],
    url: "/",
    siteName,
    title: "Staffora — butun jamoa bir qarashda",
    description,
    images: [ogImage],
  },
  twitter: { card: "summary_large_image", title: "Staffora — butun jamoa bir qarashda", description, images: [ogImage.url] },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="uz" className={geist.variable}>
      <body>
        {/* JS o‘chiq bo‘lsa (yoki skript yuklanmasa) animatsiya kutayotgan bloklar yashirin qolmasin. */}
        <noscript>
          <style>{".motion-reveal{opacity:1!important;transform:none!important}"}</style>
        </noscript>
        {children}
        <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(siteJsonLd())} />
      </body>
    </html>
  );
}
