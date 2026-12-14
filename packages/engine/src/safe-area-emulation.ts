import type { Page } from "playwright";
import type { DeviceProfile } from "./devices.js";

export function buildSafeAreaCss(profile: DeviceProfile): string {
  const { safeArea, emulation } = profile;
  const rules: string[] = [
    `:root {`,
    `  --safe-area-inset-top: ${safeArea.top}px;`,
    `  --safe-area-inset-right: ${safeArea.right}px;`,
    `  --safe-area-inset-bottom: ${safeArea.bottom}px;`,
    `  --safe-area-inset-left: ${safeArea.left}px;`,
    `  --vp-safe-area-top: ${safeArea.top}px;`,
    `  --vp-safe-area-right: ${safeArea.right}px;`,
    `  --vp-safe-area-bottom: ${safeArea.bottom}px;`,
    `  --vp-safe-area-left: ${safeArea.left}px;`,
    `}`,
  ];

  if (emulation.scrollbarWidthPx > 0) {
    const px = emulation.scrollbarWidthPx;
    rules.push(
      `html { overflow-y: scroll !important; }`,
      `::-webkit-scrollbar { width: ${px}px !important; height: ${px}px !important; }`,
      `::-webkit-scrollbar-track { background: #f1f1f1 !important; }`,
      `::-webkit-scrollbar-thumb { background: #c1c1c1 !important; }`,
    );
  } else if (profile.browser === "chromium") {
    rules.push(
      `::-webkit-scrollbar { width: 0px !important; height: 0px !important; }`,
    );
  }

  return rules.join("\n");
}

/**
 * Applies safe-area CSS custom properties, ensures `viewport-fit=cover` on mobile
 * safe-area devices, and rewrites `env(safe-area-inset-*)` references in page
 * `<style>` blocks and inline `style` attributes so fixed headers/footers on
 * WebKit iPhone pages visually clear the Dynamic Island and Home Indicator.
 */
export async function applySafeAreaEmulationOnPage(
  page: Page,
  profile: DeviceProfile,
  cssText: string,
): Promise<void> {
  await page
    .evaluate(
      ({
        css,
        safeArea,
      }: {
        css: string;
        safeArea: DeviceProfile["safeArea"];
      }) => {
        const root = document.head ?? document.documentElement;
        if (!root) {
          return;
        }

        let styleEl = document.getElementById(
          "__virtualphones-emulation-style",
        ) as HTMLStyleElement | null;
        if (!styleEl) {
          styleEl = document.createElement("style");
          styleEl.id = "__virtualphones-emulation-style";
          root.appendChild(styleEl);
        }
        if (styleEl.textContent !== css) {
          styleEl.textContent = css;
        }

        const hasSafeArea =
          safeArea.top > 0 ||
          safeArea.right > 0 ||
          safeArea.bottom > 0 ||
          safeArea.left > 0;

        if (!hasSafeArea) {
          return;
        }

        // Ensure viewport-fit=cover is present on mobile safe-area devices
        const viewportMeta = document.querySelector(
          'meta[name="viewport"]',
        ) as HTMLMetaElement | null;
        if (viewportMeta) {
          const content = viewportMeta.getAttribute("content") ?? "";
          if (!/viewport-fit\s*=\s*cover/i.test(content)) {
            viewportMeta.setAttribute(
              "content",
              content ? `${content}, viewport-fit=cover` : "width=device-width, initial-scale=1, viewport-fit=cover",
            );
          }
        }

        const replaceEnvSafeArea = (input: string): string =>
          input
            .replace(
              /env\(\s*safe-area-inset-top(?:\s*,[^)]+)?\)/gi,
              `${safeArea.top}px`,
            )
            .replace(
              /env\(\s*safe-area-inset-right(?:\s*,[^)]+)?\)/gi,
              `${safeArea.right}px`,
            )
            .replace(
              /env\(\s*safe-area-inset-bottom(?:\s*,[^)]+)?\)/gi,
              `${safeArea.bottom}px`,
            )
            .replace(
              /env\(\s*safe-area-inset-left(?:\s*,[^)]+)?\)/gi,
              `${safeArea.left}px`,
            );

        // Rewrite <style> elements containing env(safe-area-inset-*)
        const styleTags = Array.from(document.querySelectorAll("style"));
        for (const tag of styleTags) {
          if (tag.id === "__virtualphones-emulation-style") {
            continue;
          }
          const text = tag.textContent ?? "";
          if (/safe-area-inset-/i.test(text)) {
            const rewritten = replaceEnvSafeArea(text);
            if (rewritten !== text) {
              tag.textContent = rewritten;
            }
          }
        }

        // Rewrite inline style="..." attributes containing env(safe-area-inset-*)
        const styledElements = Array.from(
          document.querySelectorAll("[style*='safe-area-inset-']"),
        );
        for (const el of styledElements) {
          const rawStyle = el.getAttribute("style");
          if (rawStyle) {
            const rewritten = replaceEnvSafeArea(rawStyle);
            if (rewritten !== rawStyle) {
              el.setAttribute("style", rewritten);
            }
          }
        }
      },
      { css: cssText, safeArea: profile.safeArea },
    )
    .catch(() => undefined);
}
