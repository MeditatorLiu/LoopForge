// Development-only preview server for the report views with synthetic data.
// Not used by `vite build`; the production config is vite.config.js.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "/chatbot/",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 18771,
    strictPort: true,
    open: false,
    fs: { allow: [".."] },
  },
  build: { outDir: "dist-fixtures-never-shipped", target: "es2022" },
  esbuild: { target: "es2022" },
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
});
