import { describe, expect, it } from "vitest";
import { clientIpOf, isCloudflareIp } from "../server/client-ip";

/* Cloudflare ortida haqiqiy mijoz IP’si: faqat Cloudflare’dan kelgan so‘rovda CF-Connecting-IP olinadi. */
const req = (ip: string | undefined, cf?: string) => ({ ip, headers: cf ? { "cf-connecting-ip": cf } : {} }) as Parameters<typeof clientIpOf>[0];

describe("clientIpOf", () => {
  it("Cloudflare tarmog‘i tanilgan (IPv4, IPv6, ::ffff:)", () => {
    expect(isCloudflareIp("104.21.20.122")).toBe(true);
    expect(isCloudflareIp("172.67.192.217")).toBe(true);
    expect(isCloudflareIp("::ffff:162.158.1.2")).toBe(true);
    expect(isCloudflareIp("2606:4700:3037::6815:147a")).toBe(true);
    expect(isCloudflareIp("213.230.64.10")).toBe(false);
    expect(isCloudflareIp(undefined)).toBe(false);
  });

  it("Cloudflare’dan kelgan so‘rov — haqiqiy mijoz manzili", () => {
    expect(clientIpOf(req("162.158.10.20", "213.230.64.10"))).toBe("213.230.64.10");
    expect(clientIpOf(req("2a06:98c1::1", "2001:db8::5"))).toBe("2001:db8::5");
  });

  it("Cloudflare’siz kelgan so‘rovda sarlavhaga ishonilmaydi (limitni chetlab o‘tib bo‘lmaydi)", () => {
    expect(clientIpOf(req("213.230.64.10", "1.2.3.4"))).toBe("213.230.64.10");
  });

  it("yaroqsiz sarlavha — Cloudflare manzili qoladi", () => {
    expect(clientIpOf(req("104.16.1.1", "not-an-ip"))).toBe("104.16.1.1");
    expect(clientIpOf(req("104.16.1.1"))).toBe("104.16.1.1");
  });
});
