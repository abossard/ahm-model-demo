import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const apiTarget = process.env.VITE_API_TARGET ?? "http://127.0.0.1:5081";
const uiPort = Number(process.env.VITE_PORT ?? "5173");

export default defineConfig({
  plugins: [react()],
  server: {
    host: "localhost",
    port: uiPort,
    strictPort: true,
    proxy: {
      "/api": apiTarget,
      "/healthz": apiTarget,
    },
  },
  test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
});
