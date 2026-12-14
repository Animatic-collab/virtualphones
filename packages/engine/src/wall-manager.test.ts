import { mkdtemp, rm, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEVICE_REGISTRY,
  DeviceWallManager,
  getDeviceById,
} from "./index.js";

const OVERFLOW_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Overflow Layout Audit Fixture</title>
    <style>
      * {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        padding: 0;
        font-family: sans-serif;
        background: #f8fafc;
        color: #0f172a;
      }
      .page-shell {
        width: 100%;
        padding: 16px;
      }
      /* Intentional fixed-width banner causing overflow on viewports < 552px */
      .fixed-banner {
        width: 520px;
        padding: 20px;
        border-radius: 12px;
        background: #2563eb;
        color: #ffffff;
        font-weight: 600;
      }
      .cta-btn {
        margin-top: 16px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 120px;
        min-height: 48px;
        padding: 12px 20px;
        border: none;
        border-radius: 8px;
        background: #0f172a;
        color: #ffffff;
        font-size: 16px;
      }
    </style>
  </head>
  <body>
    <main class="page-shell">
      <div class="fixed-banner">
        Intentional 520px fixed-width card that overflows narrow phone screens
      </div>
      <button class="cta-btn" type="button">Continue</button>
    </main>
  </body>
</html>`;

const SMALL_TOUCH_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Touch Target Fixture</title>
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 16px; font-family: sans-serif; }
      .tiny-icon-btn {
        width: 24px;
        height: 24px;
        padding: 0;
        border: 1px solid #64748b;
        background: #e2e8f0;
      }
    </style>
  </head>
  <body>
    <button id="close-chip" class="tiny-icon-btn" type="button">x</button>
  </body>
</html>`;

describe("DeviceWallManager integration", () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "virtualphones-wall-test-"));

    server = http.createServer((req, res) => {
      if (req.url === "/small-touch") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(SMALL_TOUCH_HTML);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(OVERFLOW_HTML);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(tempDir, { recursive: true, force: true });
  });

  it(
    "detects narrow-screen overflow, passes wider viewports, applies hardware emulation, and stitches category wall PNGs",
    async () => {
      const outputDir = path.join(tempDir, "full-wall");
      const manager = new DeviceWallManager({ concurrency: 5 });

      const wallResult = await manager.inspectWall({
        url: `${baseUrl}/overflow`,
        outputDir,
      });

      // Bounded concurrency and zero leaked contexts
      expect(manager.getMaxObservedConcurrency()).toBeLessThanOrEqual(5);
      expect(manager.getMaxObservedConcurrency()).toBeGreaterThan(1);
      expect(manager.getActiveContextCount()).toBe(0);
      expect(wallResult.results).toHaveLength(DEVICE_REGISTRY.length);

      // Narrow viewports (< 552px: 520px banner + 32px horizontal padding) must detect overflow
      const narrowResults = wallResult.results.filter(
        (r) => r.device.viewport.width < 552,
      );
      const wideResults = wallResult.results.filter(
        (r) => r.device.viewport.width >= 552,
      );

      expect(narrowResults.length).toBe(4); // iPhone SE, iPhone 16 Pro, Galaxy S24 Ultra, Budget Moto G
      expect(wideResults.length).toBe(11); // Z Fold Unfolded + 5 tablets + 5 monitors

      for (const item of narrowResults) {
        expect(
          item.audit.horizontalOverflow.hasOverflow,
          `Expected overflow on ${item.device.id}`,
        ).toBe(true);
        expect(item.audit.horizontalOverflow.scrollWidth).toBeGreaterThan(
          item.audit.horizontalOverflow.innerWidth,
        );
        expect(item.audit.offscreenElements.length).toBeGreaterThan(0);
        expect(item.audit.passed).toBe(false);
      }

      for (const item of wideResults) {
        expect(
          item.audit.horizontalOverflow.hasOverflow,
          `Expected no overflow on ${item.device.id}`,
        ).toBe(false);
        expect(item.audit.offscreenElements).toHaveLength(0);
        expect(item.audit.smallTouchTargets).toHaveLength(0);
        expect(item.audit.passed).toBe(true);
      }

      // Verify hardware emulation specifics
      const iphone16Result = wallResult.results.find(
        (r) => r.device.id === "iphone-16-pro",
      );
      expect(iphone16Result?.audit.emulation.safeAreaCssVars.top).toBe("59px");
      expect(iphone16Result?.audit.emulation.safeAreaCssVars.bottom).toBe(
        "34px",
      );

      const motoGResult = wallResult.results.find(
        (r) => r.device.id === "budget-moto-g",
      );
      expect(motoGResult?.audit.emulation.cpuThrottleApplied).toBe(true);
      expect(motoGResult?.audit.emulation.networkPresetApplied).toBe("3g");

      const windowsLaptopResult = wallResult.results.find(
        (r) => r.device.id === "budget-windows-laptop-15",
      );
      expect(
        windowsLaptopResult?.audit.emulation.measuredScrollbarWidthPx,
      ).toBe(17);

      // Confirm all three stitched PNG walls are written and valid PNGs
      const expectedWalls = [
        { key: "phones" as const, filename: "phones-wall.png" },
        { key: "tablets" as const, filename: "tablets-wall.png" },
        { key: "monitors" as const, filename: "monitors-wall.png" },
      ];

      for (const { key, filename } of expectedWalls) {
        const wallPath = wallResult.walls[key];
        expect(wallPath).toBe(path.join(outputDir, filename));

        const fileStats = await stat(wallPath!);
        expect(fileStats.size).toBeGreaterThan(0);

        const metadata = await sharp(wallPath!).metadata();
        expect(metadata.format).toBe("png");
        expect(metadata.width).toBeGreaterThan(300);
        expect(metadata.height).toBeGreaterThan(200);
      }
    },
    90_000,
  );

  it(
    "flags < 44px touch targets on touch devices while ignoring non-touch desktop monitors",
    async () => {
      const iphoneSe = getDeviceById("iphone-se")!;
      const macbookAir = getDeviceById("macbook-air-13")!;
      const outputDir = path.join(tempDir, "touch-audit");

      const manager = new DeviceWallManager({ concurrency: 2 });
      const result = await manager.inspectWall({
        url: `${baseUrl}/small-touch`,
        outputDir,
        devices: [iphoneSe, macbookAir],
      });

      expect(manager.getActiveContextCount()).toBe(0);

      const phoneAudit = result.results.find(
        (r) => r.device.id === "iphone-se",
      )!.audit;
      expect(phoneAudit.smallTouchTargets).toHaveLength(1);
      expect(phoneAudit.smallTouchTargets[0]?.selector).toContain(
        "button#close-chip",
      );
      expect(phoneAudit.smallTouchTargets[0]?.width).toBeLessThan(44);
      expect(phoneAudit.passed).toBe(false);

      const monitorAudit = result.results.find(
        (r) => r.device.id === "macbook-air-13",
      )!.audit;
      expect(monitorAudit.smallTouchTargets).toHaveLength(0);
      expect(monitorAudit.passed).toBe(true);
    },
    30_000,
  );
});
