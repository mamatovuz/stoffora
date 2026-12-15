import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { McpRoute } from "@/components/mcp";
import { SiteShell } from "@/components/site-chrome";
export const metadata: Metadata = pageMetadata({ path: "/mcp", title: "AI ulanishlar (MCP)", description: "Staffora MCP serveri: Claude, ChatGPT, Cursor va boshqa AI ilovalarni Staffora paneliga ulang — davomat, xodimlar, ish haqi va grafiklar bilan oddiy tilda ishlang. OAuth 2.1, faqat ko‘rish rejimi va audit.", keywords: ["Staffora MCP", "MCP server", "Claude connector", "ChatGPT connector", "AI HR", "Model Context Protocol"] });
export default function Page() { return <SiteShell><McpRoute /></SiteShell>; }
