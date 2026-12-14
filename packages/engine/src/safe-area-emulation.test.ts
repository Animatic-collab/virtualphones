import { webkit } from "playwright";
import { describe, expect, it } from "vitest";
import { getDeviceById } from "./devices.js";
import {
  applySafeAreaEmulationOnPage,
  buildSafeAreaCss,
} from "./safe-area-emulation.js";

describe("WebKit env(safe-area-inset-*) emulation", () => {
  it(
    "resolves env(safe-area-inset-top) and env(safe-area-inset-bottom) on iPhone 16 Pro so fixed headers/footers clear Dynamic Island and Home Indicator",
    async () => {
      const iphone16Pro = getDeviceById("iphone-16-pro")!;
      const browser = await webkit.launch({ headless: true });

      try {
        const context = await browser.newContext({
          viewport: {
            width: iphone16Pro.viewport.width,
            height: iphone16Pro.viewport.height,
          },
          deviceScaleFactor: iphone16Pro.viewport.deviceScaleFactor,
          isMobile: iphone16Pro.viewport.isMobile,
          hasTouch: iphone16Pro.viewport.hasTouch,
        });

        const page = await context.newPage();
        await page.setContent(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { margin: 0; }
      header { position: fixed; top: 0; left: 0; right: 0; padding-top: env(safe-area-inset-top); }
      footer { position: fixed; bottom: 0; left: 0; right: 0; padding-bottom: env(safe-area-inset-bottom, 0px); }
    </style>
  </head>
  <body>
    <header id="hdr">Top Nav</header>
    <footer id="ftr">Bottom Bar</footer>
  </body>
</html>`);

        await applySafeAreaEmulationOnPage(
          page,
          iphone16Pro,
          buildSafeAreaCss(iphone16Pro),
        );

        const metrics = await page.evaluate(() => {
          const hdr = document.getElementById("hdr")!;
          const ftr = document.getElementById("ftr")!;
          const vp = document
            .querySelector('meta[name="viewport"]')!
            .getAttribute("content");
          return {
            headerPaddingTop: window.getComputedStyle(hdr).paddingTop,
            footerPaddingBottom: window.getComputedStyle(ftr).paddingBottom,
            viewportMeta: vp,
          };
        });

        expect(metrics.headerPaddingTop).toBe("59px");
        expect(metrics.footerPaddingBottom).toBe("34px");
        expect(metrics.viewportMeta).toContain("viewport-fit=cover");

        await context.close();
      } finally {
        await browser.close();
      }
    },
    30_000,
  );
});
