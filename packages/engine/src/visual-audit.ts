import type { Page } from "playwright";
import type { DeviceProfile } from "./devices.js";
import type { VisualDefect } from "./protocol.js";

export const CRUSHED_COLUMN_MIN_PX = 160;

export interface VisualAuditOptions {
  safeAreaTop: number;
  safeAreaBottom: number;
  crushedColumnMinPx?: number;
  maxDefects?: number;
}

/**
 * Runs inside the page. Must be self-contained (serialized by Playwright).
 */
function collectVisualDefectsInPage(opts: {
  safeAreaTop: number;
  safeAreaBottom: number;
  crushedColumnMinPx: number;
  maxDefects: number;
}): VisualDefect[] {
  const defects: VisualDefect[] = [];
  const push = (d: VisualDefect): void => {
    if (defects.length < opts.maxDefects) {
      defects.push(d);
    }
  };

  const selectorOf = (el: Element): string => {
    const segs: string[] = [];
    let cur: Element | null = el;
    while (cur && cur.nodeType === 1 && segs.length < 4) {
      const tag = cur.tagName.toLowerCase();
      if (cur.id) {
        segs.unshift(`${tag}#${cur.id}`);
        break;
      }
      const cls = Array.from(cur.classList)
        .slice(0, 2)
        .map((c) => `.${c}`)
        .join("");
      segs.unshift(`${tag}${cls}`);
      if (tag === "body") {
        break;
      }
      cur = cur.parentElement;
    }
    return segs.join(" > ") || el.tagName.toLowerCase();
  };

  const rectOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      bottom: Math.round(r.bottom),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
  };

  const isVisible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity) === 0
    ) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const all = Array.from(document.body.querySelectorAll("*")).filter(isVisible);

  // 1. Overlapping sibling text / interactive elements
  const isTextOrInteractive = (el: Element): boolean => {
    const tag = el.tagName.toLowerCase();
    if (["a", "button", "input", "select", "textarea"].includes(tag)) {
      return true;
    }
    return Array.from(el.childNodes).some(
      (n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 0,
    );
  };
  const positionedAbs = (el: Element): boolean => {
    const p = getComputedStyle(el).position;
    return p === "absolute" || p === "fixed";
  };
  const parents = new Set<Element>();
  for (const el of all) {
    if (el.parentElement) {
      parents.add(el.parentElement);
    }
  }
  for (const parent of parents) {
    const kids = Array.from(parent.children).filter(
      (c) => isVisible(c) && isTextOrInteractive(c),
    );
    for (let i = 0; i < kids.length; i += 1) {
      for (let j = i + 1; j < kids.length; j += 1) {
        const a = kids[i];
        const b = kids[j];
        if (!a || !b) {
          continue;
        }
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ix > 4 && iy > 4) {
          const smaller = Math.min(ra.width * ra.height, rb.width * rb.height);
          if (smaller > 0 && (ix * iy) / smaller > 0.2) {
            push({
              type: "overlap",
              selector: selectorOf(a),
              message: `Overlaps sibling ${selectorOf(b)} by ${Math.round(ix)}x${Math.round(iy)}px`,
              severity: "high",
              rect: rectOf(a),
            });
          }
        }
      }
    }
  }
  void positionedAbs;

  // 2. Text clipping / truncation
  for (const el of all) {
    const style = getComputedStyle(el);
    const clips =
      style.overflow !== "visible" ||
      style.overflowX !== "visible" ||
      style.overflowY !== "visible";
    if (!clips || !isTextOrInteractive(el)) {
      continue;
    }
    if (["auto", "scroll"].includes(style.overflowY)) {
      continue;
    }
    const vClipped = el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0;
    const hClipped =
      !["auto", "scroll"].includes(style.overflowX) &&
      el.scrollWidth > el.clientWidth + 2 &&
      el.clientWidth > 0;
    if (vClipped || hClipped) {
      push({
        type: "text-clipped",
        selector: selectorOf(el),
        message: vClipped
          ? `Content clipped vertically (scrollHeight ${el.scrollHeight} > clientHeight ${el.clientHeight})`
          : `Content truncated horizontally (scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth})`,
        severity: "medium",
        rect: rectOf(el),
      });
    }
  }

  // 3. Crushed flex/grid columns
  for (const el of all) {
    const display = getComputedStyle(el).display;
    if (!display.includes("flex") && !display.includes("grid")) {
      continue;
    }
    const visibleChildren = Array.from(el.children).filter(isVisible);
    const isNavOrTablist =
      el.matches('nav, [role="tablist"], .nav-tabs') ||
      el.closest('nav, [role="tablist"]') !== null;

    // Count how many children share the first row to detect intentional multi-column grids
    const firstTop = visibleChildren[0]?.getBoundingClientRect().top ?? 0;
    const itemsInFirstRow = visibleChildren.filter(
      (c) => Math.abs(c.getBoundingClientRect().top - firstTop) <= 8,
    ).length;
    const isMultiColumnRow = itemsInFirstRow >= 2;

    for (const child of visibleChildren) {
      const r = child.getBoundingClientRect();
      const text = (child.textContent ?? "").trim();
      if (
        r.width >= opts.crushedColumnMinPx ||
        text.length <= 12 ||
        r.height <= 0
      ) {
        continue;
      }

      const childStyle = getComputedStyle(child);
      const fontSize = parseFloat(childStyle.fontSize) || 14;
      const lineHeight = parseFloat(childStyle.lineHeight);
      const lh = Number.isFinite(lineHeight) ? lineHeight : fontSize * 1.2;
      const wrapsThreePlusLines = r.height > fontSize * 3.6;
      const overflowsHorizontally = child.scrollWidth > child.clientWidth + 2;
      const isCompactControl =
        isNavOrTablist ||
        child.matches('button, a, [role="tab"], .nav-tab');

      if (
        (isCompactControl || isMultiColumnRow) &&
        !overflowsHorizontally &&
        !wrapsThreePlusLines
      ) {
        continue;
      }

      if (lh > 0 && r.height / lh >= 3.5 && r.width / text.length < 6) {
        push({
          type: "crushed-column",
          selector: selectorOf(child),
          message: `Column only ${Math.round(r.width)}px wide (< ${opts.crushedColumnMinPx}px) forcing vertical word-wrap`,
          severity: "high",
          rect: rectOf(child),
        });
      }
    }
  }

  // 4. Broken images
  for (const img of Array.from(document.images)) {
    if (img.complete && img.naturalWidth === 0) {
      push({
        type: "broken-image",
        selector: selectorOf(img),
        message: `Image failed to load (${img.currentSrc || img.src || "no src"})`,
        severity: "high",
        rect: rectOf(img),
      });
    }
  }

  // 5. Safe-area occlusion by fixed/sticky elements
  const vh = window.innerHeight;
  for (const el of all) {
    const pos = getComputedStyle(el).position;
    if (pos !== "fixed" && pos !== "sticky") {
      continue;
    }
    if (!isTextOrInteractive(el) && el.querySelector("a,button,input") === null) {
      const hasText = (el.textContent ?? "").trim().length > 0;
      if (!hasText) {
        continue;
      }
    }
    const r = el.getBoundingClientRect();
    if (opts.safeAreaTop > 0 && r.top < opts.safeAreaTop && r.bottom > 0) {
      if (r.top < opts.safeAreaTop - 1 && r.top <= 2) {
        push({
          type: "safe-area-occlusion",
          selector: selectorOf(el),
          message: `${pos} element starts at y=${Math.round(r.top)}px, under the top safe area (${opts.safeAreaTop}px: notch / Dynamic Island)`,
          severity: "high",
          rect: rectOf(el),
        });
        continue;
      }
    }
    if (
      opts.safeAreaBottom > 0 &&
      r.bottom > vh - opts.safeAreaBottom &&
      r.top < vh &&
      r.bottom >= vh - 2
    ) {
      push({
        type: "safe-area-occlusion",
        selector: selectorOf(el),
        message: `${pos} element reaches y=${Math.round(r.bottom)}px, under the bottom safe area (${opts.safeAreaBottom}px: home indicator)`,
        severity: "medium",
        rect: rectOf(el),
      });
    }
  }

  return defects;
}

export async function evaluateVisualDefects(
  page: Page,
  profile: Pick<DeviceProfile, "safeArea">,
  options: Partial<VisualAuditOptions> = {},
): Promise<VisualDefect[]> {
  const raw = await page.evaluate(collectVisualDefectsInPage, {
    safeAreaTop: options.safeAreaTop ?? profile.safeArea.top,
    safeAreaBottom: options.safeAreaBottom ?? profile.safeArea.bottom,
    crushedColumnMinPx: options.crushedColumnMinPx ?? CRUSHED_COLUMN_MIN_PX,
    maxDefects: options.maxDefects ?? 25,
  });
  return raw;
}
