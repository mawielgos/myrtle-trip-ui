import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";

export default defineConfig(({ mode }) => {
  const e2e = mode === "e2e";
  const api = {
    target: e2e ? "http://127.0.0.1:8081" : "http://127.0.0.1:8082",
    // Preserve the exact browser-facing Host and Origin. Never forge a
    // same-origin request or accept an arbitrary target/forwarded host.
    changeOrigin: false,
    xfwd: false,
  };
  return {
    plugins: [react()],
    server: {
      host: "localhost",
      port: e2e ? 5174 : 5173,
      strictPort: true,
      cors: false,
      proxy: e2e ? { "/api": api } : {
        "/api": api,
        "/oauth2/authorization/cognito": api,
        "/logout": api,
      },
    },
    test: {
      exclude: [...configDefaults.exclude, "e2e/**"],
      environment: "jsdom",
      setupFiles: "./src/test/setup.js",
    },
  };
});
