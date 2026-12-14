import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import {
  chromium,
  webkit,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright";
import { WebSocket, WebSocketServer } from "ws";
import {
  DEVICE_REGISTRY,
  type BrowserEngine,
  type DeviceProfile,
  type NetworkPreset,
} from "./devices.js";
import {
  AiCursorStateSchema,
  DEFAULT_ENGINE_WS_PORT,
  InteractDeviceResultSchema,
  LiveSessionSnapshotSchema,
  PlaywrightStorageStateSchema,
  SyncAuthResultSchema,
  UserPinSchema,
  parseStudioClientMessage,
  serializeEngineServerMessage,
  type AgenticAuditDeviceResult,
  type AgenticAuditResult,
  type AiCursorAction,
  type AnnotationKind,
  type AnnotationStatus,
  type PinBatch,
  type ScreenshotMode,
  type AiCursorState,
  type EngineServerMessage,
  type InteractDeviceAction,
  type InteractDeviceResult,
  type LiveSessionSnapshot,
  type PlaywrightStorageState,
  type StudioClientMessage,
  type SyncAuthResult,
  type UserPin,
} from "./protocol.js";
import { evaluatePageLayoutAudit } from "./wall-manager.js";
import { evaluateVisualDefects } from "./visual-audit.js";
import { applySafeAreaEmulationOnPage } from "./safe-area-emulation.js";

const NETWORK_PRESET_CDP: Record<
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

export interface LiveWallSessionOptions {
  targetUrl: string;
  port?: number;
  host?: string;
  devices?: readonly DeviceProfile[];
  launchConcurrency?: number;
  webkitPollIntervalMs?: number;
  screencastQuality?: number;
  headless?: boolean;
  syncInput?: boolean;
  navigationTimeoutMs?: number;
  allowInitialNavigationFailure?: boolean;
  initialDeviceIds?: readonly string[];
}

export interface InteractDeviceParams {
  deviceId: string;
  action: InteractDeviceAction;
  x?: number;
  y?: number;
  selector?: string;
  deltaX?: number;
  deltaY?: number;
  text?: string;
  key?: string;
  url?: string;
  label?: string;
}

export interface SyncAuthParams {
  sourceDeviceId?: string;
  storageStatePath?: string;
  storageState?: PlaywrightStorageState;
  reloadPages?: boolean;
}

interface CachedFrame {
  mimeType: "image/jpeg" | "image/png";
  dataBase64: string;
  width: number;
  height: number;
  timestamp: number;
}

interface ActiveDeviceContext {
  profile: DeviceProfile;
  context: BrowserContext;
  page: Page;
  cdpSession?: CDPSession;
  emulationCss: string;
  latestFrame?: CachedFrame;
  pollTimer?: ReturnType<typeof setTimeout>;
  isPollingFrame: boolean;
}

function buildLiveEmulationCss(profile: DeviceProfile): string {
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

async function mapWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  let index = 0;

  async function next(): Promise<void> {
    while (index < items.length) {
      const current = index;
      index += 1;
      await worker(items[current]);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => next()));
}

function clampCoordinate(value: number, maxExclusive: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(maxExclusive - 1, Math.round(value)));
}

export class LiveWallSessionServer {
  private targetUrl: string;
  private readonly requestedPort: number;
  private readonly host: string;
  private readonly catalog: readonly DeviceProfile[];
  private readonly startupDevices: readonly DeviceProfile[];
  private readonly launchConcurrency: number;
  private readonly webkitPollIntervalMs: number;
  private readonly screencastQuality: number;
  private readonly headless: boolean;
  private readonly navigationTimeoutMs: number;
  private readonly allowInitialNavigationFailure: boolean;
  private readonly initialDeviceIds?: readonly string[];

  private syncInput: boolean;
  private wss?: WebSocketServer;
  private readonly browsers = new Map<BrowserEngine, Promise<Browser>>();
  private readonly deviceSessions = new Map<string, ActiveDeviceContext>();
  private readonly pins: UserPin[] = [];
  private readonly batches: PinBatch[] = [];
  private readonly aiCursors = new Map<string, AiCursorState>();
  private isClosing = false;
  private isStarted = false;

  constructor(options: LiveWallSessionOptions) {
    this.targetUrl = options.targetUrl;
    this.requestedPort = options.port ?? DEFAULT_ENGINE_WS_PORT;
    this.host = options.host ?? "127.0.0.1";
    this.catalog = DEVICE_REGISTRY;
    this.startupDevices = options.devices ?? DEVICE_REGISTRY;
    this.launchConcurrency = options.launchConcurrency ?? 5;
    this.webkitPollIntervalMs = options.webkitPollIntervalMs ?? 280;
    this.screencastQuality = options.screencastQuality ?? 70;
    this.headless = options.headless ?? true;
    this.syncInput = options.syncInput ?? false;
    this.navigationTimeoutMs = options.navigationTimeoutMs ?? 30_000;
    this.allowInitialNavigationFailure =
      options.allowInitialNavigationFailure ?? false;
    this.initialDeviceIds = options.initialDeviceIds;
  }

  public getTargetUrl(): string {
    return this.targetUrl;
  }

  public async start(): Promise<{ port: number; wsUrl: string }> {
    if (this.isStarted) {
      const port = this.getPort();
      return { port, wsUrl: `ws://${this.host}:${port}` };
    }

    this.isClosing = false;

    this.wss = new WebSocketServer({
      host: this.host,
      port: this.requestedPort,
    });

    await new Promise<void>((resolve, reject) => {
      this.wss!.once("listening", () => resolve());
      this.wss!.once("error", (err) => reject(err));
    });

    this.wss.on("connection", (socket) => {
      this.handleClientConnection(socket);
    });

    const initialSet = this.initialDeviceIds
      ? new Set(this.initialDeviceIds)
      : null;
    const startupDevices = initialSet
      ? this.catalog.filter((d) => initialSet.has(d.id))
      : this.startupDevices;

    try {
      await mapWithConcurrency(
        startupDevices,
        this.launchConcurrency,
        async (profile) => {
          await this.launchPersistentDevice(profile);
        },
      );
      this.isStarted = true;
      this.broadcastState();

      const port = this.getPort();
      return { port, wsUrl: `ws://${this.host}:${port}` };
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  public getPort(): number {
    const address = this.wss?.address();
    if (!address || typeof address === "string") {
      return this.requestedPort;
    }
    return (address as AddressInfo).port;
  }

  public getWsUrl(): string {
    return `ws://${this.host}:${this.getPort()}`;
  }

  public getSnapshot(): LiveSessionSnapshot {
    const activeDeviceIds = this.catalog
      .filter((device) => this.deviceSessions.has(device.id))
      .map((device) => device.id);

    return LiveSessionSnapshotSchema.parse({
      targetUrl: this.targetUrl,
      syncInput: this.syncInput,
      devices: [...this.catalog],
      activeDeviceIds,
      pins: [...this.pins],
      aiCursors: Array.from(this.aiCursors.values()),
    });
  }

  public getActiveDeviceIds(): string[] {
    return this.catalog
      .filter((device) => this.deviceSessions.has(device.id))
      .map((device) => device.id);
  }

  public async setActiveDevices(
    deviceIds: readonly string[],
  ): Promise<string[]> {
    const targetSet = new Set(deviceIds);
    for (const id of targetSet) {
      if (!this.catalog.some((d) => d.id === id)) {
        throw new Error(`Unknown device "${id}"`);
      }
    }

    const toStop = Array.from(this.deviceSessions.keys()).filter(
      (id) => !targetSet.has(id),
    );
    await Promise.all(toStop.map((id) => this.stopSingleDevice(id)));

    const toStart = this.catalog.filter(
      (d) => targetSet.has(d.id) && !this.deviceSessions.has(d.id),
    );
    if (toStart.length > 0) {
      await mapWithConcurrency(
        toStart,
        this.launchConcurrency,
        async (profile) => {
          await this.launchPersistentDevice(profile);
        },
      );
    }

    const activeDeviceIds = this.getActiveDeviceIds();
    this.broadcast({
      type: "session:devices_changed",
      activeDeviceIds,
    });
    return activeDeviceIds;
  }

  public async toggleDevice(
    deviceId: string,
    enabled: boolean,
  ): Promise<string[]> {
    const profile = this.catalog.find((d) => d.id === deviceId);
    if (!profile) {
      throw new Error(`Unknown device "${deviceId}"`);
    }

    if (enabled && !this.deviceSessions.has(deviceId)) {
      await this.launchPersistentDevice(profile);
    } else if (!enabled && this.deviceSessions.has(deviceId)) {
      await this.stopSingleDevice(deviceId);
    }

    const activeDeviceIds = this.getActiveDeviceIds();
    this.broadcast({
      type: "session:devices_changed",
      activeDeviceIds,
    });
    return activeDeviceIds;
  }

  private async stopSingleDevice(deviceId: string): Promise<void> {
    const session = this.deviceSessions.get(deviceId);
    if (!session) {
      return;
    }
    this.deviceSessions.delete(deviceId);

    if (session.pollTimer) {
      clearTimeout(session.pollTimer);
      session.pollTimer = undefined;
    }
    if (session.cdpSession) {
      await session.cdpSession
        .send("Page.stopScreencast")
        .catch(() => undefined);
      await session.cdpSession.detach().catch(() => undefined);
    }
    await session.context.close().catch(() => undefined);
  }

  public getPins(): UserPin[] {
    return [...this.pins];
  }

  public getAiCursors(): AiCursorState[] {
    return Array.from(this.aiCursors.values());
  }

  public getSyncInput(): boolean {
    return this.syncInput;
  }

  public setSyncInput(enabled: boolean): void {
    this.syncInput = enabled;
    this.broadcast({
      type: "session:sync_input_changed",
      enabled,
    });
  }

  public updateAiCursor(input: {
    deviceId: string;
    x: number;
    y: number;
    action?: AiCursorAction;
    label?: string;
    visible?: boolean;
    updatedAt?: number;
  }): AiCursorState {
    const cursor = AiCursorStateSchema.parse({
      deviceId: input.deviceId,
      x: input.x,
      y: input.y,
      action: input.action ?? "move",
      label: input.label,
      visible: input.visible ?? true,
      updatedAt: input.updatedAt ?? Date.now(),
    });

    this.aiCursors.set(cursor.deviceId, cursor);
    this.broadcast({
      type: "ai:cursor_updated",
      cursor,
    });
    return cursor;
  }

  public async inspectElementAt(
    deviceId: string,
    x: number,
    y: number,
  ): Promise<{
    selector: string;
    tagName?: string;
    textPreview?: string;
  }> {
    const session = this.deviceSessions.get(deviceId);
    if (!session) {
      throw new Error(`Unknown or inactive device "${deviceId}"`);
    }

    const clampedX = clampCoordinate(x, session.profile.viewport.width);
    const clampedY = clampCoordinate(y, session.profile.viewport.height);

    return session.page.evaluate(
      ({ px, py }: { px: number; py: number }) => {
        const el = document.elementFromPoint(px, py);
        if (!el) {
          return { selector: "body", tagName: "body", textPreview: "" };
        }

        const cssEscape = (ident: string): string => {
          if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
            return CSS.escape(ident);
          }
          return ident.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
        };

        const buildSelector = (target: Element): string => {
          if (target.id) {
            return `${target.tagName.toLowerCase()}#${cssEscape(target.id)}`;
          }

          const segments: string[] = [];
          let current: Element | null = target;

          while (
            current &&
            current.nodeType === 1 &&
            current.tagName.toLowerCase() !== "html"
          ) {
            const tag = current.tagName.toLowerCase();
            if (current.id) {
              segments.unshift(`${tag}#${cssEscape(current.id)}`);
              break;
            }

            const classList = Array.from(current.classList)
              .filter((c) => c.length > 0 && !c.startsWith("__"))
              .slice(0, 2)
              .map((c) => `.${cssEscape(c)}`)
              .join("");

            const parentEl: Element | null = current.parentElement;
            if (!parentEl) {
              segments.unshift(`${tag}${classList}`);
              break;
            }

            const sameTagSiblings = Array.from(parentEl.children).filter(
              (sibling) => sibling.tagName === current!.tagName,
            );

            if (sameTagSiblings.length > 1) {
              const index = sameTagSiblings.indexOf(current) + 1;
              segments.unshift(`${tag}${classList}:nth-of-type(${index})`);
            } else {
              segments.unshift(`${tag}${classList}`);
            }

            if (segments.length >= 4) {
              break;
            }
            current = parentEl;
          }

          return segments.join(" > ") || target.tagName.toLowerCase();
        };

        const rawText = (el.textContent ?? "").replace(/\s+/g, " ").trim();

        return {
          selector: buildSelector(el),
          tagName: el.tagName.toLowerCase(),
          textPreview: rawText.slice(0, 80),
        };
      },
      { px: clampedX, py: clampedY },
    );
  }

  public async addPin(input: {
    deviceId: string;
    x: number;
    y: number;
    note: string;
    selector?: string;
    kind?: AnnotationKind;
    width?: number;
    height?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
    status?: AnnotationStatus;
    source?: "human" | "ai";
    defectType?: string;
    severity?: "low" | "medium" | "high";
  }): Promise<UserPin> {
    const kind: AnnotationKind = input.kind ?? "pin";
    let resolvedSelector = input.selector?.trim();
    if (!resolvedSelector) {
      if (this.deviceSessions.has(input.deviceId)) {
        const inspected = await this.inspectElementAt(
          input.deviceId,
          input.x,
          input.y,
        );
        resolvedSelector = inspected.selector;
      } else {
        resolvedSelector = "body";
      }
    }

    let screenshotBase64: string | undefined;
    const live = this.deviceSessions.get(input.deviceId);
    if (
      kind === "screenshot" &&
      live &&
      input.width !== undefined &&
      input.height !== undefined &&
      input.width > 1 &&
      input.height > 1
    ) {
      const vp = live.profile.viewport;
      const cx = clampCoordinate(input.x, vp.width);
      const cy = clampCoordinate(input.y, vp.height);
      const clip = {
        x: cx,
        y: cy,
        width: Math.max(1, Math.min(input.width, vp.width - cx)),
        height: Math.max(1, Math.min(input.height, vp.height - cy)),
      };
      const buf = await live.page.screenshot({ type: "png", clip });
      screenshotBase64 = buf.toString("base64");
    }

    const source = input.source ?? "human";
    const pin = UserPinSchema.parse({
      id: randomUUID(),
      deviceId: input.deviceId,
      selector: resolvedSelector,
      x: Math.round(input.x),
      y: Math.round(input.y),
      note: input.note.trim(),
      timestamp: Date.now(),
      kind,
      status: input.status ?? (source === "ai" ? "ai-detected" : "draft"),
      source,
      width: input.width,
      height: input.height,
      x1: input.x1,
      y1: input.y1,
      x2: input.x2,
      y2: input.y2,
      screenshotBase64,
      defectType: input.defectType,
      severity: input.severity,
      number: this.pins.length + 1,
    });

    this.pins.push(pin);
    this.broadcast({
      type: "pin:added",
      pin,
    });
    return pin;
  }

  public getSubmittedPins(includeDrafts = false): UserPin[] {
    return this.pins.filter(
      (p) => includeDrafts || p.status === "submitted" || p.status === "ai-detected",
    );
  }

  public getBatches(): PinBatch[] {
    return [...this.batches];
  }

  public submitPinBatch(pinIds?: string[]): PinBatch | null {
    const wanted = pinIds ? new Set(pinIds) : null;
    const drafts = this.pins.filter(
      (p) => p.status === "draft" && (!wanted || wanted.has(p.id)),
    );
    if (drafts.length === 0) {
      return null;
    }
    const batchId = randomUUID();
    const submitted: UserPin[] = [];
    for (const pin of drafts) {
      pin.status = "submitted";
      pin.batchId = batchId;
      submitted.push(pin);
    }
    const batch: PinBatch = {
      batchId,
      submittedAt: Date.now(),
      pinIds: submitted.map((p) => p.id),
      deviceIds: [...new Set(submitted.map((p) => p.deviceId))],
      count: submitted.length,
    };
    this.batches.push(batch);
    this.broadcast({ type: "pin:batch_submitted", batch, pins: submitted });
    this.broadcast({ type: "pin:list", pins: [...this.pins] });
    return batch;
  }

  public async captureScreenshot(
    deviceId: string,
    mode: ScreenshotMode,
  ): Promise<string> {
    const session = this.deviceSessions.get(deviceId);
    if (!session) {
      throw new Error(`Unknown or inactive device "${deviceId}"`);
    }
    const buf = await session.page.screenshot({
      type: "png",
      fullPage: mode === "fullPage",
    });
    return buf.toString("base64");
  }

  public async runAgenticAudit(
    deviceIds?: string[],
  ): Promise<AgenticAuditResult> {
    const targets = [...this.deviceSessions.values()].filter(
      (sess) => !deviceIds || deviceIds.includes(sess.profile.id),
    );
    // Clear previous AI annotations so reruns stay clean.
    const stale = this.pins.filter((p) => p.source === "ai");
    for (const p of stale) {
      this.removePin(p.id);
    }
    const devices: AgenticAuditDeviceResult[] = [];
    const annotations: UserPin[] = [];
    let counter = 0;
    for (const sess of targets) {
      const defects = await evaluateVisualDefects(sess.page, sess.profile);
      let screenshotBase64: string | undefined;
      if (defects.length > 0) {
        const buf = await sess.page.screenshot({ type: "png" });
        screenshotBase64 = buf.toString("base64");
      }
      for (const d of defects) {
        counter += 1;
        const pin = await this.addPin({
          deviceId: sess.profile.id,
          x: Math.max(0, d.rect.left),
          y: Math.max(0, d.rect.top),
          width: d.rect.width,
          height: d.rect.height,
          kind: "region",
          note: `#${counter} [${d.type}] ${d.message}`,
          selector: d.selector,
          source: "ai",
          status: "ai-detected",
          defectType: d.type,
          severity: d.severity,
        });
        annotations.push(pin);
      }
      devices.push({
        deviceId: sess.profile.id,
        deviceName: sess.profile.name,
        passed: defects.length === 0,
        defects,
        ...(screenshotBase64
          ? { screenshotBase64, mimeType: "image/png" as const }
          : {}),
      });
    }
    return {
      targetUrl: this.targetUrl,
      devices,
      totalDefects: counter,
      annotations,
    };
  }

  public removePin(pinId: string): boolean {
    const index = this.pins.findIndex((p) => p.id === pinId);
    if (index === -1) {
      return false;
    }
    this.pins.splice(index, 1);
    this.broadcast({
      type: "pin:removed",
      pinId,
    });
    return true;
  }

  public clearPins(): void {
    this.pins.length = 0;
    this.broadcast({
      type: "pin:list",
      pins: [],
    });
  }

  public async handleClick(params: {
    deviceId: string;
    x: number;
    y: number;
    button?: "left" | "right" | "middle";
  }): Promise<void> {
    const origin = this.deviceSessions.get(params.deviceId);
    if (!origin) {
      throw new Error(`Unknown or inactive device "${params.deviceId}"`);
    }

    const originX = clampCoordinate(params.x, origin.profile.viewport.width);
    const originY = clampCoordinate(params.y, origin.profile.viewport.height);
    const button = params.button ?? "left";

    if (!this.syncInput) {
      await origin.page.mouse.click(originX, originY, { button });
      await this.captureAndBroadcastFrame(origin);
      return;
    }

    // Resolve selector on origin before clicking so responsive synced devices hit the same element
    const inspected = await this.inspectElementAt(
      params.deviceId,
      originX,
      originY,
    ).catch(() => ({ selector: "" }));

    const xRatio = originX / origin.profile.viewport.width;
    const yRatio = originY / origin.profile.viewport.height;

    await Promise.allSettled(
      Array.from(this.deviceSessions.values()).map(async (target) => {
        if (target.profile.id === origin.profile.id) {
          await target.page.mouse.click(originX, originY, { button });
          await this.captureAndBroadcastFrame(target);
          return;
        }

        let clickedBySelector = false;
        if (
          inspected.selector &&
          inspected.selector !== "body" &&
          inspected.selector !== "html"
        ) {
          const locator = target.page.locator(inspected.selector).first();
          const box = await locator.boundingBox().catch(() => null);
          if (box && box.width > 0 && box.height > 0) {
            const cx = clampCoordinate(
              box.x + box.width / 2,
              target.profile.viewport.width,
            );
            const cy = clampCoordinate(
              box.y + box.height / 2,
              target.profile.viewport.height,
            );
            await target.page.mouse.click(cx, cy, { button });
            clickedBySelector = true;
          }
        }

        if (!clickedBySelector) {
          const fallbackX = clampCoordinate(
            xRatio * target.profile.viewport.width,
            target.profile.viewport.width,
          );
          const fallbackY = clampCoordinate(
            yRatio * target.profile.viewport.height,
            target.profile.viewport.height,
          );
          await target.page.mouse.click(fallbackX, fallbackY, { button });
        }

        await this.captureAndBroadcastFrame(target);
      }),
    );
  }

  public async handleScroll(params: {
    deviceId: string;
    deltaX: number;
    deltaY: number;
    x?: number;
    y?: number;
  }): Promise<void> {
    const origin = this.deviceSessions.get(params.deviceId);
    if (!origin) {
      throw new Error(`Unknown or inactive device "${params.deviceId}"`);
    }

    const targets = this.syncInput
      ? Array.from(this.deviceSessions.values())
      : [origin];

    await Promise.allSettled(
      targets.map(async (session) => {
        const px = clampCoordinate(
          params.x ?? session.profile.viewport.width / 2,
          session.profile.viewport.width,
        );
        const py = clampCoordinate(
          params.y ?? session.profile.viewport.height / 2,
          session.profile.viewport.height,
        );

        const useDomScrollFallback =
          session.profile.browser === "webkit" &&
          session.profile.viewport.isMobile;

        if (!useDomScrollFallback) {
          try {
            await session.page.mouse.move(px, py);
            await session.page.mouse.wheel(params.deltaX, params.deltaY);
            await this.captureAndBroadcastFrame(session);
            return;
          } catch {
            // Fall through to DOM scroll fallback
          }
        }

        await session.page.evaluate(
          ({ dx, dy }: { dx: number; dy: number }) => {
            window.scrollBy({ left: dx, top: dy, behavior: "instant" });
          },
          { dx: params.deltaX, dy: params.deltaY },
        );
        await this.captureAndBroadcastFrame(session);
      }),
    );
  }

  public async handleType(params: {
    deviceId: string;
    text?: string;
    key?: string;
  }): Promise<void> {
    const origin = this.deviceSessions.get(params.deviceId);
    if (!origin) {
      throw new Error(`Unknown or inactive device "${params.deviceId}"`);
    }

    const targets = this.syncInput
      ? Array.from(this.deviceSessions.values())
      : [origin];

    await Promise.allSettled(
      targets.map(async (session) => {
        if (params.text) {
          await session.page.keyboard.type(params.text);
        }
        if (params.key) {
          await session.page.keyboard.press(params.key);
        }
        await this.captureAndBroadcastFrame(session);
      }),
    );
  }

  public async handleNavigate(params: {
    url: string;
    deviceId?: string;
  }): Promise<void> {
    const navigateAll = this.syncInput || !params.deviceId;

    if (!navigateAll && params.deviceId) {
      const target = this.deviceSessions.get(params.deviceId);
      if (!target) {
        throw new Error(`Unknown or inactive device "${params.deviceId}"`);
      }
      await this.navigateDeviceSession(target, params.url);
      this.broadcast({
        type: "session:url_changed",
        url: params.url,
        deviceIds: [target.profile.id],
      });
      return;
    }

    this.targetUrl = params.url;
    const allTargets = Array.from(this.deviceSessions.values());
    await Promise.allSettled(
      allTargets.map(async (session) => {
        await this.navigateDeviceSession(session, params.url);
      }),
    );

    this.broadcast({
      type: "session:url_changed",
      url: params.url,
      deviceIds: allTargets.map((s) => s.profile.id),
    });
  }

  public async getDeviceStorageState(
    deviceId: string,
  ): Promise<PlaywrightStorageState> {
    const session = this.deviceSessions.get(deviceId);
    if (!session) {
      throw new Error(`Unknown or inactive device "${deviceId}"`);
    }
    const rawState = await session.context.storageState();
    return PlaywrightStorageStateSchema.parse(rawState);
  }

  public async interactDevice(
    params: InteractDeviceParams,
  ): Promise<InteractDeviceResult> {
    const session = this.deviceSessions.get(params.deviceId);
    if (!session) {
      throw new Error(`Unknown or inactive device "${params.deviceId}"`);
    }

    const { width, height } = session.profile.viewport;
    let cursorX = clampCoordinate(params.x ?? width / 2, width);
    let cursorY = clampCoordinate(params.y ?? height / 2, height);

    if (params.selector) {
      const locator = session.page.locator(params.selector).first();
      const box = await locator.boundingBox().catch(() => null);
      if (box && box.width > 0 && box.height > 0) {
        cursorX = clampCoordinate(box.x + box.width / 2, width);
        cursorY = clampCoordinate(box.y + box.height / 2, height);
      } else if (
        params.action === "click" &&
        params.x === undefined &&
        params.y === undefined
      ) {
        throw new Error(
          `Element matching selector "${params.selector}" not found or not visible on "${params.deviceId}"`,
        );
      }
    }

    const cursorAction: AiCursorAction =
      params.action === "navigate" ? "move" : params.action;
    const cursor = this.updateAiCursor({
      deviceId: params.deviceId,
      x: cursorX,
      y: cursorY,
      action: cursorAction,
      label: params.label ?? `AI • ${params.action}`,
      visible: true,
    });

    switch (params.action) {
      case "click": {
        await session.page.mouse.click(cursorX, cursorY);
        break;
      }
      case "scroll": {
        const dx = params.deltaX ?? 0;
        const dy = params.deltaY ?? 300;
        const useDomFallback =
          session.profile.browser === "webkit" &&
          session.profile.viewport.isMobile;
        if (!useDomFallback) {
          try {
            await session.page.mouse.move(cursorX, cursorY);
            await session.page.mouse.wheel(dx, dy);
          } catch {
            await session.page.evaluate(
              ({ scrollX, scrollY }: { scrollX: number; scrollY: number }) => {
                window.scrollBy({
                  left: scrollX,
                  top: scrollY,
                  behavior: "instant",
                });
              },
              { scrollX: dx, scrollY: dy },
            );
          }
        } else {
          await session.page.evaluate(
            ({ scrollX, scrollY }: { scrollX: number; scrollY: number }) => {
              window.scrollBy({
                left: scrollX,
                top: scrollY,
                behavior: "instant",
              });
            },
            { scrollX: dx, scrollY: dy },
          );
        }
        break;
      }
      case "type": {
        if (
          params.selector ||
          (params.x !== undefined && params.y !== undefined)
        ) {
          await session.page.mouse.click(cursorX, cursorY);
        }
        if (params.text) {
          await session.page.keyboard.type(params.text);
        }
        if (params.key) {
          await session.page.keyboard.press(params.key);
        }
        break;
      }
      case "navigate": {
        if (!params.url) {
          throw new Error(
            `interact_device with action "navigate" requires a valid "url"`,
          );
        }
        await this.navigateDeviceSession(session, params.url);
        this.broadcast({
          type: "session:url_changed",
          url: params.url,
          deviceIds: [session.profile.id],
        });
        break;
      }
    }

    await this.captureAndBroadcastFrame(session);

    const audit = await evaluatePageLayoutAudit(session.page, session.profile);
    const pngBuffer = await session.page.screenshot({
      type: "png",
      fullPage: false,
    });

    return InteractDeviceResultSchema.parse({
      deviceId: session.profile.id,
      deviceName: session.profile.name,
      action: params.action,
      url: session.page.url(),
      cursor,
      screenshotBase64: pngBuffer.toString("base64"),
      mimeType: "image/png",
      audit,
    });
  }

  public async syncAuth(params: SyncAuthParams): Promise<SyncAuthResult> {
    let storageState: PlaywrightStorageState;
    let sourceLabel: string;

    if (params.storageState) {
      storageState = PlaywrightStorageStateSchema.parse(params.storageState);
      sourceLabel = "inline-storage-state";
    } else if (params.storageStatePath) {
      const rawJson = await readFile(params.storageStatePath, "utf8");
      storageState = PlaywrightStorageStateSchema.parse(JSON.parse(rawJson));
      sourceLabel = params.storageStatePath;
    } else if (params.sourceDeviceId) {
      storageState = await this.getDeviceStorageState(params.sourceDeviceId);
      sourceLabel = params.sourceDeviceId;
    } else {
      throw new Error(
        `sync_auth requires either "sourceDeviceId", "storageStatePath", or "storageState"`,
      );
    }

    const shouldReload = params.reloadPages ?? true;
    const allSessions = Array.from(this.deviceSessions.values());

    await Promise.all(
      allSessions.map(async (target) => {
        if (storageState.cookies.length > 0) {
          await target.context.addCookies(storageState.cookies);
        }

        if (storageState.origins.length > 0) {
          await target.context.addInitScript(
            (origins: PlaywrightStorageState["origins"]) => {
              for (const entry of origins) {
                if (window.location.origin === entry.origin) {
                  for (const item of entry.localStorage) {
                    window.localStorage.setItem(item.name, item.value);
                  }
                }
              }
            },
            storageState.origins,
          );

          let currentOrigin = "";
          try {
            currentOrigin = new URL(target.page.url()).origin;
          } catch {
            currentOrigin = "";
          }

          for (const originState of storageState.origins) {
            if (currentOrigin === originState.origin) {
              await target.page
                .evaluate(
                  (entries: Array<{ name: string; value: string }>) => {
                    for (const entry of entries) {
                      window.localStorage.setItem(entry.name, entry.value);
                    }
                  },
                  originState.localStorage,
                )
                .catch(() => undefined);
            }
          }
        }

        if (
          shouldReload &&
          target.profile.id !== params.sourceDeviceId &&
          /^https?:\/\//i.test(target.page.url())
        ) {
          await target.page
            .reload({
              timeout: this.navigationTimeoutMs,
              waitUntil: "domcontentloaded",
            })
            .catch(() => undefined);

          await target.page
            .evaluate((cssText: string) => {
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
            }, target.emulationCss)
            .catch(() => undefined);
        }

        await this.captureAndBroadcastFrame(target);
      }),
    );

    const localStorageEntryCount = storageState.origins.reduce(
      (sum, o) => sum + o.localStorage.length,
      0,
    );

    const syncedDeviceIds = this.catalog
      .filter((device) => this.deviceSessions.has(device.id))
      .map((device) => device.id);

    return SyncAuthResultSchema.parse({
      source: sourceLabel,
      syncedDeviceIds,
      cookieCount: storageState.cookies.length,
      originCount: storageState.origins.length,
      localStorageEntryCount,
    });
  }

  public async close(): Promise<void> {
    this.isClosing = true;
    this.isStarted = false;

    const sessions = Array.from(this.deviceSessions.values());
    this.deviceSessions.clear();

    for (const session of sessions) {
      if (session.pollTimer) {
        clearTimeout(session.pollTimer);
        session.pollTimer = undefined;
      }
    }

    await Promise.allSettled(
      sessions.map(async (session) => {
        if (session.cdpSession) {
          await session.cdpSession
            .send("Page.stopScreencast")
            .catch(() => undefined);
          await session.cdpSession.detach().catch(() => undefined);
        }
        await session.context.close().catch(() => undefined);
      }),
    );

    if (this.wss) {
      const server = this.wss;
      this.wss = undefined;
      for (const client of server.clients) {
        client.close();
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }

    const browserPromises = Array.from(this.browsers.values());
    this.browsers.clear();
    await Promise.allSettled(
      browserPromises.map(async (p) => {
        const browser = await p;
        await browser.close();
      }),
    );
  }

  private getBrowser(engine: BrowserEngine): Promise<Browser> {
    const existing = this.browsers.get(engine);
    if (existing) {
      return existing;
    }

    const launched =
      engine === "chromium"
        ? chromium.launch({
            headless: this.headless,
            ignoreDefaultArgs: ["--hide-scrollbars"],
          })
        : webkit.launch({
            headless: this.headless,
          });

    this.browsers.set(engine, launched);
    return launched;
  }

  private async launchPersistentDevice(profile: DeviceProfile): Promise<void> {
    const browser = await this.getBrowser(profile.browser);
    const context = await browser.newContext({
      viewport: {
        width: profile.viewport.width,
        height: profile.viewport.height,
      },
      deviceScaleFactor: profile.viewport.deviceScaleFactor,
      isMobile: profile.viewport.isMobile,
      hasTouch: profile.viewport.hasTouch,
    });

    const emulationCss = buildLiveEmulationCss(profile);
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

        const inject = () => {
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
          inject();
        } else {
          document.addEventListener("DOMContentLoaded", inject, { once: true });
        }
      },
      { cssText: emulationCss, safeArea: profile.safeArea },
    );

    const page = await context.newPage();
    let cdpSession: CDPSession | undefined;

    const deviceSession: ActiveDeviceContext = {
      profile,
      context,
      page,
      emulationCss,
      isPollingFrame: false,
    };

    if (profile.browser === "chromium") {
      cdpSession = await context.newCDPSession(page);
      deviceSession.cdpSession = cdpSession;

      if (profile.emulation.cpuThrottleMultiplier > 1) {
        await cdpSession.send("Emulation.setCPUThrottlingRate", {
          rate: profile.emulation.cpuThrottleMultiplier,
        });
      }

      if (profile.emulation.networkPreset !== "none") {
        await cdpSession.send("Network.enable");
        await cdpSession.send(
          "Network.emulateNetworkConditions",
          NETWORK_PRESET_CDP[profile.emulation.networkPreset],
        );
      }

      cdpSession.on("Page.screencastFrame", (event) => {
        if (this.isClosing) {
          return;
        }
        void cdpSession!
          .send("Page.screencastFrameAck", { sessionId: event.sessionId })
          .catch(() => undefined);

        const frame: CachedFrame = {
          mimeType: "image/jpeg",
          dataBase64: event.data,
          width: profile.viewport.width,
          height: profile.viewport.height,
          timestamp: Date.now(),
        };
        deviceSession.latestFrame = frame;
        this.broadcast({
          type: "device:frame",
          deviceId: profile.id,
          ...frame,
        });
      });
    }

    try {
      await this.navigateDeviceSession(deviceSession, this.targetUrl);
    } catch (error) {
      if (!this.allowInitialNavigationFailure) {
        throw error;
      }
      await page
        .setContent(
          `<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0e131d;color:#94a3b8;font-family:sans-serif;text-align:center;padding:24px;"><div><strong style="color:#f1f5f9">virtualphones Ready</strong><p style="font-size:13px;margin-top:8px;">Start your app at ${this.targetUrl} or enter any URL in Studio.</p></div></body></html>`,
        )
        .catch(() => undefined);
      await this.captureAndBroadcastFrame(deviceSession);
    }

    if (cdpSession) {
      await cdpSession
        .send("Page.startScreencast", {
          format: "jpeg",
          quality: this.screencastQuality,
          maxWidth: profile.viewport.width,
          maxHeight: profile.viewport.height,
          everyNthFrame: 1,
        })
        .catch(() => undefined);
    } else {
      this.scheduleWebkitPoll(deviceSession);
    }

    this.deviceSessions.set(profile.id, deviceSession);
  }

  private async navigateDeviceSession(
    session: ActiveDeviceContext,
    url: string,
  ): Promise<void> {
    await session.page.goto(url, {
      timeout: this.navigationTimeoutMs,
      waitUntil: "domcontentloaded",
    });

    await applySafeAreaEmulationOnPage(
      session.page,
      session.profile,
      session.emulationCss,
    );

    await this.captureAndBroadcastFrame(session);
  }

  private scheduleWebkitPoll(session: ActiveDeviceContext): void {
    if (this.isClosing) {
      return;
    }

    session.pollTimer = setTimeout(async () => {
      if (this.isClosing) {
        return;
      }
      if (this.hasConnectedClients()) {
        await this.captureAndBroadcastFrame(session);
      }
      this.scheduleWebkitPoll(session);
    }, this.webkitPollIntervalMs);
  }

  private async captureAndBroadcastFrame(
    session: ActiveDeviceContext,
  ): Promise<void> {
    if (this.isClosing || session.isPollingFrame) {
      return;
    }

    session.isPollingFrame = true;
    try {
      const buffer = await session.page.screenshot({
        type: "jpeg",
        quality: this.screencastQuality,
        fullPage: false,
      });

      const frame: CachedFrame = {
        mimeType: "image/jpeg",
        dataBase64: buffer.toString("base64"),
        width: session.profile.viewport.width,
        height: session.profile.viewport.height,
        timestamp: Date.now(),
      };
      session.latestFrame = frame;
      this.broadcast({
        type: "device:frame",
        deviceId: session.profile.id,
        ...frame,
      });
    } catch {
      // Ignore transient frame capture errors during navigation or teardown
    } finally {
      session.isPollingFrame = false;
    }
  }

  private hasConnectedClients(): boolean {
    if (!this.wss) {
      return false;
    }
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        return true;
      }
    }
    return false;
  }

  private handleClientConnection(socket: WebSocket): void {
    this.sendToClient(socket, {
      type: "session:state",
      state: this.getSnapshot(),
    });

    for (const session of this.deviceSessions.values()) {
      if (session.latestFrame) {
        this.sendToClient(socket, {
          type: "device:frame",
          deviceId: session.profile.id,
          ...session.latestFrame,
        });
      }
    }

    let messageQueue: Promise<void> = Promise.resolve();
    socket.on("message", (rawData) => {
      const text =
        typeof rawData === "string" ? rawData : rawData.toString("utf8");
      messageQueue = messageQueue
        .then(() => this.handleClientMessage(socket, text))
        .catch(() => undefined);
    });
  }

  private async handleClientMessage(
    socket: WebSocket,
    rawText: string,
  ): Promise<void> {
    let message: StudioClientMessage;
    try {
      message = parseStudioClientMessage(rawText);
    } catch (error) {
      this.sendToClient(socket, {
        type: "session:error",
        code: "INVALID_MESSAGE",
        message:
          error instanceof Error ? error.message : "Invalid client message",
      });
      return;
    }

    try {
      switch (message.type) {
        case "session:hello": {
          this.sendToClient(socket, {
            type: "session:state",
            state: this.getSnapshot(),
          });
          for (const session of this.deviceSessions.values()) {
            if (session.latestFrame) {
              this.sendToClient(socket, {
                type: "device:frame",
                deviceId: session.profile.id,
                ...session.latestFrame,
              });
            }
          }
          break;
        }

        case "session:set_sync_input": {
          this.setSyncInput(message.enabled);
          break;
        }

        case "session:set_devices": {
          await this.setActiveDevices(message.deviceIds);
          break;
        }

        case "session:toggle_device": {
          await this.toggleDevice(message.deviceId, message.enabled);
          break;
        }

        case "input:click": {
          await this.handleClick({
            deviceId: message.deviceId,
            x: message.x,
            y: message.y,
            button: message.button,
          });
          break;
        }

        case "input:scroll": {
          await this.handleScroll({
            deviceId: message.deviceId,
            deltaX: message.deltaX,
            deltaY: message.deltaY,
            x: message.x,
            y: message.y,
          });
          break;
        }

        case "input:type": {
          await this.handleType({
            deviceId: message.deviceId,
            text: message.text,
            key: message.key,
          });
          break;
        }

        case "input:navigate": {
          await this.handleNavigate({
            url: message.url,
            deviceId: message.deviceId,
          });
          break;
        }

        case "pin:inspect": {
          const inspected = await this.inspectElementAt(
            message.deviceId,
            message.x,
            message.y,
          );
          this.sendToClient(socket, {
            type: "pin:inspected",
            requestId: message.requestId,
            deviceId: message.deviceId,
            x: message.x,
            y: message.y,
            selector: inspected.selector,
            tagName: inspected.tagName,
            textPreview: inspected.textPreview,
          });
          break;
        }

        case "pin:add": {
          await this.addPin({
            deviceId: message.deviceId,
            x: message.x,
            y: message.y,
            note: message.note,
            selector: message.selector,
            kind: message.kind,
            width: message.width,
            height: message.height,
            x1: message.x1,
            y1: message.y1,
            x2: message.x2,
            y2: message.y2,
          });
          break;
        }

        case "pin:remove": {
          this.removePin(message.pinId);
          break;
        }

        case "pin:clear": {
          this.clearPins();
          break;
        }

        case "ai:cursor": {
          this.updateAiCursor(message.cursor);
          break;
        }

        case "mcp:get_pins": {
          const snapshot = this.getSnapshot();
          this.sendToClient(socket, {
            type: "mcp:pins_result",
            requestId: message.requestId,
            pins: this.getSubmittedPins(message.includeDrafts ?? false),
            targetUrl: snapshot.targetUrl,
            activeDeviceIds: snapshot.activeDeviceIds,
            batches: this.getBatches(),
          });
          break;
        }

        case "session:capture_screenshot": {
          const dataBase64 = await this.captureScreenshot(
            message.deviceId,
            message.mode,
          );
          this.sendToClient(socket, {
            type: "session:screenshot_captured",
            requestId: message.requestId,
            deviceId: message.deviceId,
            mode: message.mode,
            mimeType: "image/png",
            dataBase64,
          });
          break;
        }

        case "session:submit_pin_batch": {
          this.submitPinBatch(message.pinIds);
          break;
        }

        case "session:run_agentic_audit": {
          this.broadcast({ type: "session:agentic_audit_started" });
          const result = await this.runAgenticAudit(message.deviceIds);
          this.broadcast({ type: "session:agentic_audit_result", result });
          break;
        }

        case "mcp:agentic_audit": {
          try {
            this.broadcast({ type: "session:agentic_audit_started" });
            const result = await this.runAgenticAudit(message.deviceIds);
            this.broadcast({ type: "session:agentic_audit_result", result });
            this.sendToClient(socket, {
              type: "mcp:agentic_audit_result",
              requestId: message.requestId,
              result,
            });
          } catch (err) {
            this.sendToClient(socket, {
              type: "mcp:error",
              requestId: message.requestId,
              message:
                err instanceof Error ? err.message : "agentic audit failed",
            });
          }
          break;
        }

        case "mcp:interact_device": {
          try {
            const result = await this.interactDevice({
              deviceId: message.deviceId,
              action: message.action,
              x: message.x,
              y: message.y,
              selector: message.selector,
              deltaX: message.deltaX,
              deltaY: message.deltaY,
              text: message.text,
              key: message.key,
              url: message.url,
              label: message.label,
            });
            this.sendToClient(socket, {
              type: "mcp:interact_result",
              requestId: message.requestId,
              result,
            });
          } catch (err) {
            this.sendToClient(socket, {
              type: "mcp:error",
              requestId: message.requestId,
              message:
                err instanceof Error ? err.message : "interact_device failed",
            });
          }
          break;
        }

        case "mcp:sync_auth": {
          try {
            const result = await this.syncAuth({
              sourceDeviceId: message.sourceDeviceId,
              storageStatePath: message.storageStatePath,
              storageState: message.storageState,
              reloadPages: message.reloadPages,
            });
            this.sendToClient(socket, {
              type: "mcp:sync_auth_result",
              requestId: message.requestId,
              result,
            });
          } catch (err) {
            this.sendToClient(socket, {
              type: "mcp:error",
              requestId: message.requestId,
              message: err instanceof Error ? err.message : "sync_auth failed",
            });
          }
          break;
        }

        case "ping": {
          this.sendToClient(socket, {
            type: "pong",
            timestamp: message.timestamp ?? Date.now(),
          });
          break;
        }
      }
    } catch (error) {
      this.sendToClient(socket, {
        type: "session:error",
        code: "ACTION_FAILED",
        message: error instanceof Error ? error.message : "Action failed",
      });
    }
  }

  private broadcastState(): void {
    this.broadcast({
      type: "session:state",
      state: this.getSnapshot(),
    });
  }

  private broadcast(message: EngineServerMessage): void {
    if (!this.wss) {
      return;
    }
    const payload = serializeEngineServerMessage(message);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  private sendToClient(socket: WebSocket, message: EngineServerMessage): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(serializeEngineServerMessage(message));
    }
  }
}
