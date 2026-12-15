import { siteUrl } from "@/lib/seo";

/*
 * robots.txt — Google va Yandex uchun. Next’ning `robots.ts` formati Yandex’ning
 * `Clean-param` qoidasini bera olmaydi, shuning uchun matn to‘g‘ridan-to‘g‘ri yoziladi.
 * Yandex o‘ziga atalgan guruh bo‘lsa faqat uni o‘qiydi — qoidalar shu sabab takrorlanadi.
 * `Host` direktivasi ishlatilmaydi: Yandex uni 2018-yildan beri e’tiborsiz qoldiradi
 * (asosiy domen 301/308 yo‘naltirish orqali aniqlanadi).
 */
export const dynamic = "force-static";

const closed = ["/api/", "/404/", "/404.html", "/_not-found/"];
const trackingParams = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "yclid", "gclid", "fbclid", "_openstat", "from", "ref"];

function robotsTxt(base: string) {
  const group = (agent: string, extra: string[] = []) => [`User-agent: ${agent}`, "Allow: /", ...closed.map((path) => `Disallow: ${path}`), ...extra, ""];
  return [
    "# Staffora — https://staffora.uz",
    ...group("*"),
    ...group("Yandex", [`Clean-param: ${trackingParams.join("&")}`]),
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

export function GET() {
  return new Response(robotsTxt(siteUrl), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
