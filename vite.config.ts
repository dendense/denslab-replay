import path from "node:path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const API_PORT = Number(process.env.API_PORT ?? 5179)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  server: {
    port: Number(process.env.WEB_PORT ?? 5178),
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${API_PORT}` },
  },
  build: { chunkSizeWarningLimit: 900 },
  test: {
    include: ["test/**/*.test.ts"],
  },
})
