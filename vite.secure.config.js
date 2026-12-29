// Separate build only; the normal Vite development server and test mode stay unchanged.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ command }) => {
  if (command !== "build") {
    throw new Error("Build Secure DEV with npm run build:secure, then serve it from the secure GEM API.");
  }
  return {
    plugins: [react()],
    base: "/secure/",
    publicDir: false,
    build: {
      outDir: "dist-secure",
      rolldownOptions: { input: "secure-dev.html" },
    },
  };
});
