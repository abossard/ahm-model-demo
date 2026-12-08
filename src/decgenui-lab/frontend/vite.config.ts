import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:5081",
      "/healthz": "http://127.0.0.1:5081",
    },
  },
  test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
});
