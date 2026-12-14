import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  chromium,
  webkit,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright";
import sharp, { type OverlayOptions } from "sharp";
import { z } from "zod";
import {
  DEVICE_REGISTRY,
  DeviceProfileSchema,
  type BrowserEngine,
  type DeviceCategory,
  type DeviceProfile,
  type NetworkPreset,
} from "./devices.js";

export const TOUCH_TARGET_MIN_PX = 44;
export const DEFAULT_WALL_CONCURRENCY = 5;
export const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;

export const WallRunOptionsSchema = z.object({
  url: z.string().url(),
  outputDir: z.string().min(1),
  devices: z.array(DeviceProfileSchema).min(1).optional(),
  concurrency: z.number().int().positive().optional(),
  navigationTimeoutMs: z.number().int().positive().optional(),
  waitUntil: z
    .enum(["load", "domcontentloaded", "networkidle", "commit"])
    .optional(),
});

export type WallRunOptions = {
  url: string;
  outputDir: string;
  devices?: readonly DeviceProfile[];
  concurrency?: number;
  navigationTimeoutMs?: number;
  waitUntil?: "load" | "domcontentloaded" | "networkidle" | "commit";
};

export interface DeviceWallManagerOptions {
  concurrency?: number;
  headless?: boolean;
  navigationTimeoutMs?: number;
  keepBrowsersAlive?: boolean;
}

export interface BoundingRectSnapshot {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface HorizontalOverflowAudit {
  hasOverflow: boolean;
  scrollWidth: number;
  innerWidth: number;
  clientWidth: number;
  scrollbarWidthPx: number;
  overflowPx: number;
}

export interface OffscreenElementIssue {
  selector: string;
  tagName: string;
  reason: "extends-right" | "extends-left" | "clipped-content";
  rect: BoundingRectSnapshot;
}

export interface SmallTouchTargetIssue {
  selector: string;
  tagName: string;
  width: number;
  height: number;
  minRequiredPx: number;
  rect: BoundingRectSnapshot;
}

export interface EmulationAuditSnapshot {
  safeAreaCssVars: {
    top: string;
    right: string;
    bottom: string;
    left: string;
  };
  measuredScrollbarWidthPx: number;
  cpuThrottleApplied: boolean;
  networkPresetApplied: NetworkPreset;
}

export interface DeviceLayoutAudit {
  passed: boolean;
  horizontalOverflow: HorizontalOverflowAudit;
  offscreenElements: OffscreenElementIssue[];
  smallTouchTargets: SmallTouchTargetIssue[];
  emulation: EmulationAuditSnapshot;
}

export interface DeviceWallItemResult {
  device: DeviceProfile;
  url: string;
  durationMs: number;
  screenshotBuffer: Buffer;
  audit: DeviceLayoutAudit;
}

export interface WallSheetOutputs {
  phones?: string;
  tablets?: string;
  monitors?: string;
}

export interface WallRunResult {
  url: string;
  outputDir: string;
  results: DeviceWallItemResult[];
  walls: WallSheetOutputs;
}

const NETWORK_PRESET_CDP_CONFIG: Record<
  Exclude<NetworkPreset, "none">,
  {
    offline: boolean;
    latency: number;
    downloadThroughput: number;
    uploadThroughput: number;
    connectionType: "cellular3g" | "cellular4g";
  }
> = {
  "3g": {
    offline: false,
    latency: 100,
    downloadThroughput: Math.floor((1.6 * 1024 * 1024) / 8),
    uploadThroughput: Math.floor((750 * 1024) / 8),
    connectionType: "cellular3g",
  },
  "4g": {
    offline: false,
    latency: 20,
    downloadThroughput: Math.floor((9 * 1024 * 1024) / 8),
    uploadThroughput: Math.floor((1.5 * 1024 * 1024) / 8),
    connectionType: "cellular4g",
  },
};

const CATEGORY_WALL_FILENAME: Record<DeviceCategory, keyof WallSheetOutputs> = {
  phone: "phones",
  tablet: "tablets",
  monitor: "monitors",
};

const WALL_FILE_BY_KEY: Record<keyof WallSheetOutputs, string> = {
  phones: "phones-wall.png",
  tablets: "tablets-wall.png",
  monitors: "monitors-wall.png",
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildEmulationCss(profile: DeviceProfile): string {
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

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const current = nextIndex;
      if (current >= items.length) {
        return;
      }
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  }

  const workers = Array.from({ length: limit }, () => runWorker());
  await Promise.all(workers);
  return results;
}

export class DeviceWallManager {
  private readonly defaultConcurrency: number;
  private readonly headless: boolean;
  private readonly defaultNavigationTimeoutMs: number;
  private readonly keepBrowsersAlive: boolean;
  private readonly browsers = new Map<BrowserEngine, Promise<Browser>>();
  private activeContextCount = 0;
  private maxObservedConcurrency = 0;

  constructor(options: DeviceWallManagerOptions = {}) {
    const concurrency = options.concurrency ?? DEFAULT_WALL_CONCURRENCY;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new Error(
        `Invalid concurrency "${String(concurrency)}": expected positive integer`,
      );
    }
    this.defaultConcurrency = concurrency;
    this.headless = options.headless ?? true;
    this.defaultNavigationTimeoutMs =
      options.navigationTimeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS;
    this.keepBrowsersAlive = options.keepBrowsersAlive ?? false;
  }

  public getActiveContextCount(): number {
    return this.activeContextCount;
  }

  public getMaxObservedConcurrency(): number {
    return this.maxObservedConcurrency;
  }

  private getBrowser(engine: BrowserEngine): Promise<Browser> {
    const existing = this.browsers.get(engine);
    if (existing) {
      return existing;
    }

    const launchPromise =
      engine === "chromium"
        ? chromium.launch({
            headless: this.headless,
            ignoreDefaultArgs: ["--hide-scrollbars"],
          })
        : webkit.launch({
            headless: this.headless,
          });

    this.browsers.set(engine, launchPromise);
    return launchPromise;
  }

  public async close(): Promise<void> {
    const pendingBrowsers = Array.from(this.browsers.values());
    this.browsers.clear();

    await Promise.allSettled(
      pendingBrowsers.map(async (browserPromise) => {
        const browser = await browserPromise;
        await browser.close();
      }),
    );
  }

  public async inspectWall(options: WallRunOptions): Promise<WallRunResult> {
    const validated = WallRunOptionsSchema.parse({
      ...options,
      devices: options.devices ? [...options.devices] : undefined,
    });

    const devices: readonly DeviceProfile[] =
      validated.devices ?? DEVICE_REGISTRY;
    const concurrency = validated.concurrency ?? this.defaultConcurrency;
    const navigationTimeoutMs =
      validated.navigationTimeoutMs ?? this.defaultNavigationTimeoutMs;
    const waitUntil = validated.waitUntil ?? "load";

    this.maxObservedConcurrency = 0;

    try {
      await mkdir(validated.outputDir, { recursive: true });

      const results = await runWithConcurrency(
        devices,
        concurrency,
        async (profile) =>
          this.inspectSingleDevice({
            profile,
            url: validated.url,
            navigationTimeoutMs,
            waitUntil,
          }),
      );

      const walls = await this.stitchCategoryWalls({
        url: validated.url,
        outputDir: validated.outputDir,
        results,
      });

      return {
        url: validated.url,
        outputDir: validated.outputDir,
        results,
        walls,
      };
    } finally {
      if (!this.keepBrowsersAlive) {
        await this.close();
      }
    }
  }

  public async run(options: WallRunOptions): Promise<WallRunResult> {
    return this.inspectWall(options);
  }

  private async inspectSingleDevice(params: {
    profile: DeviceProfile;
    url: string;
    navigationTimeoutMs: number;
    waitUntil: "load" | "domcontentloaded" | "networkidle" | "commit";
  }): Promise<DeviceWallItemResult> {
    const { profile, url, navigationTimeoutMs, waitUntil } = params;
    const startedAt = Date.now();
    const browser = await this.getBrowser(profile.browser);

    let context: BrowserContext | undefined;
    let cdpSession: CDPSession | undefined;

    this.activeContextCount += 1;
    if (this.activeContextCount > this.maxObservedConcurrency) {
      this.maxObservedConcurrency = this.activeContextCount;
    }

    try {
      context = await browser.newContext({
        viewport: {
          width: profile.viewport.width,
          height: profile.viewport.height,
        },
        deviceScaleFactor: profile.viewport.deviceScaleFactor,
        isMobile: profile.viewport.isMobile,
        hasTouch: profile.viewport.hasTouch,
      });

      const emulationCss = buildEmulationCss(profile);
      await context.addInitScript(
        ({
          cssText,
          safeArea,
        }: {
          cssText: string;
          safeArea: DeviceProfile["safeArea"];
        }) => {
          (
            globalThis as unknown as {
              __VIRTUALPHONES_SAFE_AREA__?: DeviceProfile["safeArea"];
            }
          ).__VIRTUALPHONES_SAFE_AREA__ = safeArea;

          const injectStyle = () => {
            const root = document.head ?? document.documentElement;
            if (!root) {
              return;
            }
            if (!document.getElementById("__virtualphones-emulation-style")) {
              const style = document.createElement("style");
              style.id = "__virtualphones-emulation-style";
              style.textContent = cssText;
              root.appendChild(style);
            }
          };

          if (document.documentElement) {
            injectStyle();
          } else {
            document.addEventListener("DOMContentLoaded", injectStyle, {
              once: true,
            });
          }
        },
        { cssText: emulationCss, safeArea: profile.safeArea },
      );

      const page = await context.newPage();

      let cpuThrottleApplied = false;
      let networkPresetApplied: NetworkPreset = "none";

      if (profile.browser === "chromium") {
        cdpSession = await context.newCDPSession(page);

        if (profile.emulation.cpuThrottleMultiplier > 1) {
          await cdpSession.send("Emulation.setCPUThrottlingRate", {
            rate: profile.emulation.cpuThrottleMultiplier,
          });
          cpuThrottleApplied = true;
        }

        if (profile.emulation.networkPreset !== "none") {
          await cdpSession.send("Network.enable");
          await cdpSession.send(
            "Network.emulateNetworkConditions",
            NETWORK_PRESET_CDP_CONFIG[profile.emulation.networkPreset],
          );
          networkPresetApplied = profile.emulation.networkPreset;
        }
      }

      await page.goto(url, {
        timeout: navigationTimeoutMs,
        waitUntil,
      });

      // Ensure emulation stylesheet is attached even if document replaced <head>
      await this.ensureEmulationStyle(page, emulationCss);

      const audit = await this.evaluateLayoutAudit(page, profile, {
        cpuThrottleApplied,
        networkPresetApplied,
      });

      const screenshotBuffer = await page.screenshot({
        type: "png",
        fullPage: false,
      });

      return {
        device: profile,
        url,
        durationMs: Date.now() - startedAt,
        screenshotBuffer,
        audit,
      };
    } finally {
      this.activeContextCount -= 1;
      if (cdpSession) {
        await cdpSession.detach().catch(() => undefined);
      }
      if (context) {
        await context.close().catch(() => undefined);
      }
    }
  }

  private async ensureEmulationStyle(
    page: Page,
    emulationCss: string,
  ): Promise<void> {
    await page.evaluate((cssText: string) => {
      let style = document.getElementById(
        "__virtualphones-emulation-style",
      ) as HTMLStyleElement | null;
      if (!style) {
        style = document.createElement("style");
        style.id = "__virtualphones-emulation-style";
        (document.head ?? document.documentElement).appendChild(style);
      }
      if (style.textContent !== cssText) {
        style.textContent = cssText;
      }
    }, emulationCss);
  }

  private async evaluateLayoutAudit(
    page: Page,
    profile: DeviceProfile,
    cdpState: {
      cpuThrottleApplied: boolean;
      networkPresetApplied: NetworkPreset;
    },
  ): Promise<DeviceLayoutAudit> {
    return DeviceWallManager.evaluatePageLayoutAudit(page, profile, cdpState);
  }

  public static async evaluatePageLayoutAudit(
    page: Page,
    profile: DeviceProfile,
    cdpState: {
      cpuThrottleApplied: boolean;
      networkPresetApplied: NetworkPreset;
    } = {
      cpuThrottleApplied:
        profile.browser === "chromium" &&
        profile.emulation.cpuThrottleMultiplier > 1,
      networkPresetApplied:
        profile.browser === "chromium"
          ? profile.emulation.networkPreset
          : "none",
    },
  ): Promise<DeviceLayoutAudit> {
    const checkTouchTargets =
      profile.viewport.hasTouch || profile.viewport.isMobile;

    const rawAudit = await page.evaluate(
      ({
        auditTouchTargets,
        minTouchTargetPx,
        isMobileProfile,
      }: {
        auditTouchTargets: boolean;
        minTouchTargetPx: number;
        isMobileProfile: boolean;
      }) => {
        const docEl = document.documentElement;
        const body = document.body;

        const rawInnerWidth = window.innerWidth;
        const visualWidth = window.visualViewport
          ? Math.round(window.visualViewport.width)
          : rawInnerWidth;
        const innerWidth = isMobileProfile
          ? Math.min(rawInnerWidth, visualWidth)
          : rawInnerWidth;
        const clientWidth = docEl ? docEl.clientWidth : innerWidth;
        const scrollWidth = Math.max(
          docEl ? docEl.scrollWidth : 0,
          body ? body.scrollWidth : 0,
        );
        const scrollbarWidthPx = isMobileProfile
          ? 0
          : Math.max(0, innerWidth - clientWidth);
        const effectiveViewportWidth =
          clientWidth > 0 && clientWidth <= innerWidth
            ? clientWidth
            : innerWidth;

        // Horizontal overflow check: detects both scrollWidth > innerWidth
        // and classic scrollbar overflow (e.g. 100vw > clientWidth with 17px scrollbar).
        const hasHorizontalOverflow =
          scrollWidth > innerWidth || scrollWidth > effectiveViewportWidth;
        const overflowPx = Math.max(
          0,
          scrollWidth - Math.min(innerWidth, effectiveViewportWidth),
        );

        const describeElement = (el: Element): string => {
          const tag = el.tagName.toLowerCase();
          const id = el.id ? `#${el.id}` : "";
          const classAttr =
            typeof el.className === "string" ? el.className.trim() : "";
          const classes = classAttr
            ? "." + classAttr.split(/\s+/).slice(0, 2).join(".")
            : "";
          return `${tag}${id}${classes}`;
        };

        const round2 = (n: number): number => Math.round(n * 100) / 100;

        const toRectSnapshot = (rect: DOMRect) => ({
          left: round2(rect.left),
          top: round2(rect.top),
          right: round2(rect.right),
          bottom: round2(rect.bottom),
          width: round2(rect.width),
          height: round2(rect.height),
        });

        const SKIP_TAGS = new Set([
          "HTML",
          "HEAD",
          "META",
          "LINK",
          "STYLE",
          "SCRIPT",
          "NOSCRIPT",
          "TEMPLATE",
          "TITLE",
          "BR",
          "WBR",
        ]);

        const isVisuallyHiddenAssistive = (
          rect: DOMRect,
          style: CSSStyleDeclaration,
        ): boolean => {
          if (rect.width <= 1 && rect.height <= 1) {
            if (
              style.overflow === "hidden" ||
              style.clip !== "auto" ||
              style.clipPath !== "none"
            ) {
              return true;
            }
          }
          return false;
        };

        const isElementVisible = (
          el: Element,
          rect: DOMRect,
          style: CSSStyleDeclaration,
        ): boolean => {
          if (el.hasAttribute("hidden")) {
            return false;
          }
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            style.visibility === "collapse" ||
            Number.parseFloat(style.opacity) === 0
          ) {
            return false;
          }
          if (rect.width <= 0 || rect.height <= 0) {
            return false;
          }
          if (isVisuallyHiddenAssistive(rect, style)) {
            return false;
          }
          return true;
        };

        const hasHorizontalScrollAncestor = (el: Element): boolean => {
          let parent = el.parentElement;
          while (parent && parent !== body && parent !== docEl) {
            const pStyle = window.getComputedStyle(parent);
            if (
              (pStyle.overflowX === "auto" || pStyle.overflowX === "scroll") &&
              parent.scrollWidth > parent.clientWidth
            ) {
              return true;
            }
            parent = parent.parentElement;
          }
          return false;
        };

        const offscreenElements: Array<{
          selector: string;
          tagName: string;
          reason: "extends-right" | "extends-left" | "clipped-content";
          rect: {
            left: number;
            top: number;
            right: number;
            bottom: number;
            width: number;
            height: number;
          };
        }> = [];

        const allElements = body ? Array.from(body.querySelectorAll("*")) : [];
        for (const el of allElements) {
          if (offscreenElements.length >= 50) {
            break;
          }
          if (SKIP_TAGS.has(el.tagName)) {
            continue;
          }
          if (
            el instanceof SVGElement &&
            el.tagName.toLowerCase() !== "svg"
          ) {
            continue;
          }

          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          if (!isElementVisible(el, rect, style)) {
            continue;
          }
          if (hasHorizontalScrollAncestor(el)) {
            continue;
          }

          if (rect.right > effectiveViewportWidth + 1) {
            offscreenElements.push({
              selector: describeElement(el),
              tagName: el.tagName.toLowerCase(),
              reason: "extends-right",
              rect: toRectSnapshot(rect),
            });
            continue;
          }

          if (rect.left < -1) {
            offscreenElements.push({
              selector: describeElement(el),
              tagName: el.tagName.toLowerCase(),
              reason: "extends-left",
              rect: toRectSnapshot(rect),
            });
            continue;
          }

          if (
            (style.overflowX === "hidden" || style.overflowX === "clip") &&
            style.textOverflow !== "ellipsis" &&
            el.clientWidth > 0 &&
            el.scrollWidth > el.clientWidth + 1
          ) {
            offscreenElements.push({
              selector: describeElement(el),
              tagName: el.tagName.toLowerCase(),
              reason: "clipped-content",
              rect: toRectSnapshot(rect),
            });
          }
        }

        const smallTouchTargets: Array<{
          selector: string;
          tagName: string;
          width: number;
          height: number;
          minRequiredPx: number;
          rect: {
            left: number;
            top: number;
            right: number;
            bottom: number;
            width: number;
            height: number;
          };
        }> = [];

        if (auditTouchTargets && body) {
          const interactiveSelector = [
            "button",
            "a[href]",
            'input:not([type="hidden"])',
            "select",
            "textarea",
            "summary",
            '[role="button"]',
            '[role="link"]',
            '[role="checkbox"]',
            '[role="radio"]',
            '[role="switch"]',
            '[role="tab"]',
          ].join(", ");

          const interactiveElements = Array.from(
            body.querySelectorAll(interactiveSelector),
          );

          for (const el of interactiveElements) {
            if (smallTouchTargets.length >= 50) {
              break;
            }
            if (
              (el as HTMLButtonElement | HTMLInputElement).disabled ||
              el.getAttribute("aria-disabled") === "true"
            ) {
              continue;
            }
            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            if (!isElementVisible(el, rect, style)) {
              continue;
            }

            if (
              rect.width < minTouchTargetPx - 0.5 ||
              rect.height < minTouchTargetPx - 0.5
            ) {
              smallTouchTargets.push({
                selector: describeElement(el),
                tagName: el.tagName.toLowerCase(),
                width: round2(rect.width),
                height: round2(rect.height),
                minRequiredPx: minTouchTargetPx,
                rect: toRectSnapshot(rect),
              });
            }
          }
        }

        const rootStyle = window.getComputedStyle(docEl);
        const safeAreaCssVars = {
          top: rootStyle.getPropertyValue("--safe-area-inset-top").trim(),
          right: rootStyle.getPropertyValue("--safe-area-inset-right").trim(),
          bottom: rootStyle.getPropertyValue("--safe-area-inset-bottom").trim(),
          left: rootStyle.getPropertyValue("--safe-area-inset-left").trim(),
        };

        return {
          horizontalOverflow: {
            hasOverflow: hasHorizontalOverflow,
            scrollWidth,
            innerWidth,
            clientWidth,
            scrollbarWidthPx,
            overflowPx,
          },
          offscreenElements,
          smallTouchTargets,
          safeAreaCssVars,
          measuredScrollbarWidthPx: scrollbarWidthPx,
        };
      },
      {
        auditTouchTargets: checkTouchTargets,
        minTouchTargetPx: TOUCH_TARGET_MIN_PX,
        isMobileProfile: profile.viewport.isMobile,
      },
    );

    const passed =
      !rawAudit.horizontalOverflow.hasOverflow &&
      rawAudit.offscreenElements.length === 0 &&
      rawAudit.smallTouchTargets.length === 0;

    return {
      passed,
      horizontalOverflow: rawAudit.horizontalOverflow,
      offscreenElements: rawAudit.offscreenElements,
      smallTouchTargets: rawAudit.smallTouchTargets,
      emulation: {
        safeAreaCssVars: rawAudit.safeAreaCssVars,
        measuredScrollbarWidthPx: rawAudit.measuredScrollbarWidthPx,
        cpuThrottleApplied: cdpState.cpuThrottleApplied,
        networkPresetApplied: cdpState.networkPresetApplied,
      },
    };
  }

  private async stitchCategoryWalls(params: {
    url: string;
    outputDir: string;
    results: readonly DeviceWallItemResult[];
  }): Promise<WallSheetOutputs> {
    const { url, outputDir, results } = params;
    const grouped: Record<DeviceCategory, DeviceWallItemResult[]> = {
      phone: [],
      tablet: [],
      monitor: [],
    };

    for (const item of results) {
      grouped[item.device.category].push(item);
    }

    const walls: WallSheetOutputs = {};
    const categories: readonly DeviceCategory[] = [
      "phone",
      "tablet",
      "monitor",
    ];

    await Promise.all(
      categories.map(async (category) => {
        const items = grouped[category];
        if (items.length === 0) {
          return;
        }
        const key = CATEGORY_WALL_FILENAME[category];
        const outputPath = path.join(outputDir, WALL_FILE_BY_KEY[key]);
        await this.renderCategoryContactSheet({
          category,
          url,
          items,
          outputPath,
        });
        walls[key] = outputPath;
      }),
    );

    return walls;
  }

  private async renderCategoryContactSheet(params: {
    category: DeviceCategory;
    url: string;
    items: readonly DeviceWallItemResult[];
    outputPath: string;
  }): Promise<void> {
    const { category, url, items, outputPath } = params;

    const layoutConfig: Record<
      DeviceCategory,
      { maxCols: number; tileInnerWidth: number; title: string }
    > = {
      phone: { maxCols: 3, tileInnerWidth: 340, title: "Phones Wall" },
      tablet: { maxCols: 3, tileInnerWidth: 420, title: "Tablets Wall" },
      monitor: { maxCols: 2, tileInnerWidth: 580, title: "Monitors Wall" },
    };

    const { maxCols, tileInnerWidth, title } = layoutConfig[category];
    const cols = Math.min(maxCols, items.length);
    const outerPadding = 28;
    const gap = 24;
    const bannerHeight = 76;
    const cardBorder = 3;
    const cardHeaderHeight = 62;
    const cardWidth = tileInnerWidth + cardBorder * 2;

    const preparedCards = await Promise.all(
      items.map(async (item) => {
        const aspect =
          item.device.viewport.height / item.device.viewport.width;
        const shotHeight = Math.max(
          80,
          Math.round(tileInnerWidth * aspect),
        );
        const resizedShot = await sharp(item.screenshotBuffer)
          .resize(tileInnerWidth, shotHeight, { fit: "fill" })
          .png()
          .toBuffer();

        const cardHeight = cardHeaderHeight + shotHeight + cardBorder * 2;
        const passed = item.audit.passed;
        const borderColor = passed ? "#334155" : "#ef4444";
        const badgeBg = passed ? "#166534" : "#991b1b";
        const badgeText = passed ? "PASS" : "ISSUES";

        const issueDetails: string[] = [];
        if (item.audit.horizontalOverflow.hasOverflow) {
          issueDetails.push(
            `overflow +${item.audit.horizontalOverflow.overflowPx}px`,
          );
        }
        if (item.audit.offscreenElements.length > 0) {
          issueDetails.push(
            `${item.audit.offscreenElements.length} clipped`,
          );
        }
        if (item.audit.smallTouchTargets.length > 0) {
          issueDetails.push(
            `${item.audit.smallTouchTargets.length} touch<44px`,
          );
        }

        const vp = item.device.viewport;
        const metaParts = [
          `${vp.width}x${vp.height}`,
          item.device.browser,
          `${vp.deviceScaleFactor}x`,
        ];
        if (item.device.emulation.cpuThrottleMultiplier > 1) {
          metaParts.push(`${item.device.emulation.cpuThrottleMultiplier}x CPU`);
        }
        if (item.device.emulation.networkPreset !== "none") {
          metaParts.push(item.device.emulation.networkPreset.toUpperCase());
        }
        if (item.device.emulation.scrollbarWidthPx > 0) {
          metaParts.push(`${item.device.emulation.scrollbarWidthPx}px sb`);
        }
        if (issueDetails.length > 0) {
          metaParts.push(issueDetails.join(", "));
        }

        const subtitle = metaParts.join(" • ");
        const cardFrameSvg = Buffer.from(
          `<svg width="${cardWidth}" height="${cardHeight}" xmlns="http://www.w3.org/2000/svg">
            <rect x="0" y="0" width="${cardWidth}" height="${cardHeight}" rx="10" fill="${borderColor}"/>
            <rect x="${cardBorder}" y="${cardBorder}" width="${tileInnerWidth}" height="${cardHeaderHeight}" fill="#1e293b"/>
            <text x="${cardBorder + 12}" y="${cardBorder + 24}" fill="#f8fafc" font-family="sans-serif" font-size="15" font-weight="bold">${escapeXml(item.device.name)}</text>
            <rect x="${cardWidth - cardBorder - 70}" y="${cardBorder + 9}" width="58" height="20" rx="10" fill="${badgeBg}"/>
            <text x="${cardWidth - cardBorder - 41}" y="${cardBorder + 23}" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="11" font-weight="bold">${badgeText}</text>
            <text x="${cardBorder + 12}" y="${cardBorder + 46}" fill="${passed ? "#94a3b8" : "#fca5a5"}" font-family="sans-serif" font-size="11">${escapeXml(subtitle.slice(0, 62))}</text>
          </svg>`,
        );

        const cardFramePng = await sharp(cardFrameSvg).png().toBuffer();

        return {
          cardWidth,
          cardHeight,
          shotLeftOffset: cardBorder,
          shotTopOffset: cardBorder + cardHeaderHeight,
          cardFramePng,
          resizedShot,
        };
      }),
    );

    const rows = Math.ceil(preparedCards.length / cols);
    const rowHeights: number[] = [];
    for (let r = 0; r < rows; r += 1) {
      const slice = preparedCards.slice(r * cols, (r + 1) * cols);
      rowHeights.push(Math.max(...slice.map((c) => c.cardHeight)));
    }

    const canvasWidth =
      outerPadding * 2 + cols * cardWidth + Math.max(0, cols - 1) * gap;
    const totalRowsHeight =
      rowHeights.reduce((acc, h) => acc + h, 0) +
      Math.max(0, rows - 1) * gap;
    const canvasHeight = outerPadding * 2 + bannerHeight + gap + totalRowsHeight;

    const passedCount = items.filter((i) => i.audit.passed).length;
    const failedCount = items.length - passedCount;
    const summaryLine = `${url} • ${passedCount}/${items.length} passed${failedCount > 0 ? ` (${failedCount} with layout issues)` : ""}`;

    const bannerSvg = Buffer.from(
      `<svg width="${canvasWidth - outerPadding * 2}" height="${bannerHeight}" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="${canvasWidth - outerPadding * 2}" height="${bannerHeight}" rx="10" fill="#1e293b"/>
        <text x="20" y="32" fill="#f8fafc" font-family="sans-serif" font-size="20" font-weight="bold">${escapeXml(`virtualphones — ${title} (${items.length})`)}</text>
        <text x="20" y="56" fill="#94a3b8" font-family="sans-serif" font-size="13">${escapeXml(summaryLine.slice(0, 120))}</text>
      </svg>`,
    );
    const bannerPng = await sharp(bannerSvg).png().toBuffer();

    const composites: OverlayOptions[] = [
      {
        input: bannerPng,
        left: outerPadding,
        top: outerPadding,
      },
    ];

    let currentRowTop = outerPadding + bannerHeight + gap;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const index = r * cols + c;
        const card = preparedCards[index];
        if (!card) {
          continue;
        }
        const cardLeft = outerPadding + c * (cardWidth + gap);
        composites.push(
          {
            input: card.cardFramePng,
            left: cardLeft,
            top: currentRowTop,
          },
          {
            input: card.resizedShot,
            left: cardLeft + card.shotLeftOffset,
            top: currentRowTop + card.shotTopOffset,
          },
        );
      }
      currentRowTop += rowHeights[r] + gap;
    }

    await sharp({
      create: {
        width: canvasWidth,
        height: canvasHeight,
        channels: 4,
        background: { r: 15, g: 23, b: 42, alpha: 1 },
      },
    })
      .composite(composites)
      .png()
      .toFile(outputPath);
  }
}

export const evaluatePageLayoutAudit =
  DeviceWallManager.evaluatePageLayoutAudit;
