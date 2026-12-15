import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
  server: {
    port: 3000,
    proxy: {
      "/api": "http://localhost:4000",
      // MCP va OAuth (Claude, ChatGPT ulanishi) — backend’da.
      "/mcp": "http://localhost:4000",
      "/oauth": "http://localhost:4000",
      "/.well-known": "http://localhost:4000",
    },
  },
  build: { outDir: "dist" },
});
