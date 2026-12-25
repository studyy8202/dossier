import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "./",
  build: { target: "esnext" }, // MuPDF needs top-level await
  worker: { format: "es" },
  optimizeDeps: { exclude: ["mupdf"] },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      workbox: { globPatterns: ["**/*.{js,css,html,wasm,ttf,woff2,svg,png}"], maximumFileSizeToCacheInBytes: 16 * 1024 * 1024 },
      manifest: {
        id: "./", name: "Dossier PDF", short_name: "Dossier", start_url: "./", display: "standalone",
        description: "Trim, redact, merge, split and sign PDFs on your own device.",
        background_color: "#1a1a1a", theme_color: "#1a1a1a",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
});
