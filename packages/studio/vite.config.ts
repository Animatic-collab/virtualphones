import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const protocolPath = new URL("../engine/src/protocol.ts", import.meta.url)
  .pathname;
const devicesPath = new URL("../engine/src/devices.ts", import.meta.url)
  .pathname;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@virtualphones/engine/protocol": protocolPath,
      "@virtualphones/engine/devices": devicesPath,
    },
  },
  server: {
    host: "127.0.0.1",
    port: 4444,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4444,
    strictPort: true,
  },
});
