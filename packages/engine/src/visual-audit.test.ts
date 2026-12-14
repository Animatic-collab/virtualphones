import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDeviceById } from "./devices.js";
import { applySafeAreaEmulationOnPage, buildSafeAreaCss } from "./safe-area-emulation.js";
import { evaluateVisualDefects } from "./visual-audit.js";

describe("evaluateVisualDefects", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      if (req.url === "/ugly") {
        res.end(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { margin: 0; font-family: sans-serif; }
      header.fixed-top {
        position: fixed; top: 0; left: 0; right: 0; height: 48px; background: #111; color: #fff;
      }
      .overlap-wrap { position: relative; margin-top: 80px; height: 60px; }
      .overlap-wrap a, .overlap-wrap button {
        position: absolute; top: 0; left: 10px; width: 140px; height: 40px;
      }
      .clipped-box {
        width: 140px; height: 20px; overflow: hidden; font-size: 16px; line-height: 20px;
      }
      .crushed-grid {
        display: grid; grid-template-columns: 70px 1fr; width: 320px;
      }
      .crushed-col { font-size: 16px; line-height: 20px; }
    </style>
  </head>
  <body>
    <header class="fixed-top">Top bar occluded by Dynamic Island</header>
    <div class="overlap-wrap">
      <a href="#a">Primary Action Link</a>
      <button type="button">Overlapping Button</button>
    </div>
    <p class="clipped-box">Line 1<br/>Line 2 clipped vertically<br/>Line 3</p>
    <div class="crushed-grid">
      <div class="crushed-col">Narrow card text that wraps vertically across many short lines</div>
      <div>Normal column</div>
    </div>
    <img id="broken" src="/missing-image-404.png" width="40" height="40" alt="broken" />
  </body>
</html>`);
        return;
      }
      if (req.url === "/clean-grid-and-tabs") {
        res.end(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { margin: 0; font-family: sans-serif; font-size: 14px; }
      nav { display: flex; gap: 8px; padding: 8px; }
      .nav-tab { padding: 6px 10px; white-space: nowrap; }
      .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; width: 300px; }
      .stat-card { padding: 8px; background: #eee; }
    </style>
  </head>
  <body>
    <nav role="tablist">
      <button class="nav-tab" role="tab">Overview Tab</button>
      <button class="nav-tab" role="tab">Analytics Tab</button>
      <button class="nav-tab" role="tab">Settings Tab</button>
    </nav>
    <div class="grid-2">
      <div class="stat-card">Active Users: 1,240</div>
      <div class="stat-card">Conversion: 4.8%</div>
    </div>
  </body>
</html>`);
        return;
      }
      res.end("<html><body><p>Clean</p></body></html>");
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("detects overlap, text-clipped, crushed-column, broken-image, and safe-area-occlusion on iPhone 16 Pro WebKit", async () => {
    const profile = getDeviceById("iphone-16-pro")!;
    const browser = await webkit.launch({ headless: true });
    try {
      const context = await browser.newContext({
        viewport: profile.viewport,
        deviceScaleFactor: profile.viewport.deviceScaleFactor,
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/ugly`, { waitUntil: "load" });
      await applySafeAreaEmulationOnPage(page, profile, buildSafeAreaCss(profile));
      await page.waitForTimeout(100);

      const defects = await evaluateVisualDefects(page, profile);
      const types = new Set(defects.map((d) => d.type));
      expect(types.has("overlap")).toBe(true);
      expect(types.has("text-clipped")).toBe(true);
      expect(types.has("crushed-column")).toBe(true);
      expect(types.has("broken-image")).toBe(true);
      expect(types.has("safe-area-occlusion")).toBe(true);
    } finally {
      await browser.close();
    }
  }, 30_000);

  it("does not flag intentional 2-column grids or compact nav tabs as crushed-column", async () => {
    const profile = getDeviceById("galaxy-s24-ultra")!;
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: profile.viewport });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/clean-grid-and-tabs`, { waitUntil: "load" });
      const defects = await evaluateVisualDefects(page, profile);
      expect(defects.filter((d) => d.type === "crushed-column")).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 30_000);

  it("returns zero defects on clean responsive markup", async () => {
    const profile = getDeviceById("galaxy-s24-ultra")!;
    const browser = await chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: profile.viewport });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/clean`, { waitUntil: "load" });
      const defects = await evaluateVisualDefects(page, profile);
      expect(defects).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 30_000);
});
