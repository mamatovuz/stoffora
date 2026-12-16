import { BlockList, isIP } from "node:net";
import type { NextFunction, Request, Response } from "express";

/*
 * Haqiqiy mijoz IP manzili. Zanjir: telefon → Cloudflare → Railway edge → Node.
 * `trust proxy = 1` bilan `req.ip` — Railway edge’ga ulangan manzil, ya’ni Cloudflare serveri.
 * Natijada butun shahar (hamma kompaniya, hamma telefon) bir nechta Cloudflare IP’si ostida
 * ko‘rinadi va IP bo‘yicha limitlar (login, token yangilash) hammaga umumiy bo‘lib qoladi —
 * ertalab ko‘p xodim bir vaqtda kirganda bir-birini bloklaydi.
 *
 * Yechim: ulangan manzil haqiqatan Cloudflare tarmog‘ida bo‘lsa — Cloudflare qo‘ygan
 * `CF-Connecting-IP` sarlavhasi olinadi. Boshqa holatda (Cloudflare’siz to‘g‘ridan-to‘g‘ri kirish)
 * sarlavhaga ishonilmaydi: aks holda har kim o‘zini istalgan IP deb ko‘rsatib limitlarni chetlab o‘tardi.
 *
 * Manba: https://www.cloudflare.com/ips-v4 va /ips-v6 (2026-12). Yangi diapazon qo‘shilsa —
 * CLOUDFLARE_EXTRA_RANGES="1.2.3.0/24,2a06::/32" bilan kodni o‘zgartirmasdan qo‘shish mumkin.
 */
const CLOUDFLARE_RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

function buildList(ranges: string[]) {
  const list = new BlockList();
  for (const cidr of ranges) {
    const [network = "", bits] = cidr.trim().split("/");
    const family = isIP(network);
    const prefix = Number(bits);
    if (!family || !Number.isInteger(prefix)) continue;
    list.addSubnet(network, prefix, family === 4 ? "ipv4" : "ipv6");
  }
  return list;
}
const cloudflare = buildList([...CLOUDFLARE_RANGES, ...(process.env.CLOUDFLARE_EXTRA_RANGES || "").split(",").filter(Boolean)]);

/** IPv4-mapped IPv6 (::ffff:1.2.3.4) → 1.2.3.4. */
const unmap = (ip: string) => (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip);

export function isCloudflareIp(ip: string | undefined) {
  if (!ip) return false;
  const value = unmap(ip);
  const family = isIP(value);
  return family ? cloudflare.check(value, family === 4 ? "ipv4" : "ipv6") : false;
}

/** So‘rovning haqiqiy manbasi (Cloudflare ortida bo‘lsa — CF-Connecting-IP). */
export function clientIpOf(req: Pick<Request, "ip" | "headers">): string | undefined {
  const peer = req.ip;
  if (!peer || !isCloudflareIp(peer)) return peer;
  const header = req.headers["cf-connecting-ip"];
  const value = typeof header === "string" ? header.trim() : "";
  return value && isIP(value) ? unmap(value) : peer;
}

/**
 * `req.ip` ni haqiqiy mijoz manziliga almashtiradi — rate-limit, audit va xavfsizlik jurnallari
 * o‘zgartirishsiz to‘g‘ri manzilni ko‘radi. Barcha limitlardan oldin ulanadi.
 */
export function clientIpMiddleware() {
  return (req: Request, _res: Response, next: NextFunction) => {
    const ip = clientIpOf(req);
    if (ip && ip !== req.ip) Object.defineProperty(req, "ip", { value: ip, configurable: true, enumerable: true, writable: true });
    next();
  };
}
