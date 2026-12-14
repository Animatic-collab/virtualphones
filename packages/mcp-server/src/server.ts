import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import {
  DEFAULT_ENGINE_WS_PORT,
  DEVICE_REGISTRY,
  DeviceWallManager,
  LiveWallSessionServer,
  getDeviceById,
  parseEngineServerMessage,
  serializeStudioClientMessage,
  type AgenticAuditResult,
  type DeviceProfile,
  type PinBatch,
  type EngineServerMessage,
  type InteractDeviceResult,
  type StudioClientMessage,
  type SyncAuthResult,
  type UserPin,
} from "@virtualphones/engine";
import { WebSocket } from "ws";
import {
  AgenticVisualAuditInputSchema,
  GetUserPinsInputSchema,
  InspectWallInputSchema,
  InteractDeviceInputSchema,
  SyncAuthInputSchema,
  validateSyncAuthInput,
  type AgenticVisualAuditInput,
  type GetUserPinsInput,
  type InspectWallInput,
  type InteractDeviceInput,
  type SyncAuthInput,
} from "./schemas.js";

export interface VirtualPhonesMcpServerOptions {
  sessionServer?: LiveWallSessionServer;
  engineWsUrl?: string;
  probeExternalWs?: boolean;
  defaultTargetUrl?: string;
  defaultOutputDir?: string;
  autoLaunchDevices?: readonly DeviceProfile[];
  autoLaunchWsPort?: number;
}

async function callExternalWsRpc<T extends EngineServerMessage["type"]>(params: {
  wsUrl: string;
  request: StudioClientMessage;
  expectedType: T;
  requestId: string;
  connectTimeoutMs?: number;
  responseTimeoutMs?: number;
}): Promise<Extract<EngineServerMessage, { type: T }> | null> {
  const {
    wsUrl,
    request,
    expectedType,
    requestId,
    connectTimeoutMs = 900,
    responseTimeoutMs = 30_000,
  } = params;

  return new Promise((resolve, reject) => {
    let settled = false;
    let opened = false;
    const socket = new WebSocket(wsUrl);

    const connectTimer = setTimeout(() => {
      if (!opened && !settled) {
        settled = true;
        socket.terminate();
        resolve(null);
      }
    }, connectTimeoutMs);

    let responseTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      clearTimeout(connectTimer);
      if (responseTimer) {
        clearTimeout(responseTimer);
      }
      socket.close();
    };

    socket.once("open", () => {
      opened = true;
      clearTimeout(connectTimer);

      responseTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(
            new Error(
              `Timed out waiting for "${expectedType}" response from ${wsUrl}`,
            ),
          );
        }
      }, responseTimeoutMs);

      socket.send(serializeStudioClientMessage(request));
    });

    socket.on("message", (raw) => {
      if (settled) {
        return;
      }
      try {
        const msg = parseEngineServerMessage(raw.toString("utf8"));
        if (msg.type === "mcp:error" && msg.requestId === requestId) {
          settled = true;
          cleanup();
          reject(new Error(msg.message));
          return;
        }
        if (
          msg.type === expectedType &&
          "requestId" in msg &&
          msg.requestId === requestId
        ) {
          settled = true;
          cleanup();
          resolve(msg as Extract<EngineServerMessage, { type: T }>);
        }
      } catch {
        // Ignore unrelated broadcast frames while waiting for RPC reply
      }
    });

    socket.once("error", () => {
      if (!opened && !settled) {
        settled = true;
        clearTimeout(connectTimer);
        resolve(null);
      } else if (!settled) {
        settled = true;
        cleanup();
        reject(new Error(`WebSocket connection error talking to ${wsUrl}`));
      }
    });

    socket.once("close", () => {
      if (!settled) {
        settled = true;
        clearTimeout(connectTimer);
        if (responseTimer) {
          clearTimeout(responseTimer);
        }
        resolve(null);
      }
    });
  });
}

export class VirtualPhonesMcpController {
  private readonly injectedSession?: LiveWallSessionServer;
  private managedSession?: LiveWallSessionServer;
  private readonly engineWsUrl: string;
  private readonly probeExternalWs: boolean;
  private readonly defaultTargetUrl: string;
  private readonly defaultOutputDir?: string;
  private readonly autoLaunchDevices: readonly DeviceProfile[];
  private readonly autoLaunchWsPort: number;

  constructor(options: VirtualPhonesMcpServerOptions = {}) {
    this.injectedSession = options.sessionServer;
    this.engineWsUrl =
      options.engineWsUrl ??
      process.env.VIRTUALPHONES_WS_URL ??
      `ws://127.0.0.1:${DEFAULT_ENGINE_WS_PORT}`;
    this.probeExternalWs =
      options.probeExternalWs ?? options.sessionServer === undefined;
    this.defaultTargetUrl =
      options.defaultTargetUrl ??
      process.env.VIRTUALPHONES_URL ??
      "http://localhost:3000";
    this.defaultOutputDir =
      options.defaultOutputDir ?? process.env.VIRTUALPHONES_OUTPUT_DIR;
    this.autoLaunchDevices = options.autoLaunchDevices ?? DEVICE_REGISTRY;
    this.autoLaunchWsPort = options.autoLaunchWsPort ?? 0;
  }

  public getActiveLocalSession(): LiveWallSessionServer | undefined {
    return this.injectedSession ?? this.managedSession;
  }

  public async resolveActiveTargetUrl(): Promise<string | undefined> {
    const local = this.getActiveLocalSession();
    if (local) {
      return local.getTargetUrl();
    }

    if (this.probeExternalWs && this.engineWsUrl) {
      const requestId = randomUUID();
      const remote = await callExternalWsRpc({
        wsUrl: this.engineWsUrl,
        request: { type: "mcp:get_pins", requestId },
        expectedType: "mcp:pins_result",
        requestId,
      });
      if (remote) {
        return remote.targetUrl;
      }
    }

    return undefined;
  }

  public async inspectWall(input: InspectWallInput) {
    const parsed = InspectWallInputSchema.parse(input);
    const resolvedUrl = parsed.url ?? (await this.resolveActiveTargetUrl());
    if (!resolvedUrl) {
      throw new Error(
        'inspect_wall requires a "url" argument when no live session is active.',
      );
    }

    const outputDir =
      parsed.outputDir ??
      this.defaultOutputDir ??
      path.join(os.tmpdir(), `virtualphones-wall-${Date.now()}`);

    let selectedDevices: readonly DeviceProfile[] = DEVICE_REGISTRY;
    if (parsed.deviceIds && parsed.deviceIds.length > 0) {
      selectedDevices = parsed.deviceIds.map((id) => {
        const found = getDeviceById(id);
        if (!found) {
          throw new Error(`Unknown device ID "${id}" in deviceIds`);
        }
        return found;
      });
    }

    const manager = new DeviceWallManager({
      concurrency: parsed.concurrency ?? 5,
    });
    const wallResult = await manager.inspectWall({
      url: resolvedUrl,
      outputDir,
      devices: selectedDevices,
      concurrency: parsed.concurrency,
    });

    const passedCount = wallResult.results.filter((r) => r.audit.passed).length;
    const failedCount = wallResult.results.length - passedCount;

    return {
      url: wallResult.url,
      outputDir: wallResult.outputDir,
      walls: wallResult.walls,
      summary: {
        totalDevices: wallResult.results.length,
        passedCount,
        failedCount,
      },
      devices: wallResult.results.map((item) => ({
        id: item.device.id,
        name: item.device.name,
        category: item.device.category,
        browser: item.device.browser,
        viewport: item.device.viewport,
        durationMs: item.durationMs,
        audit: item.audit,
      })),
    };
  }

  public async interactDevice(
    input: InteractDeviceInput,
  ): Promise<InteractDeviceResult> {
    const parsed = InteractDeviceInputSchema.parse(input);
    const local = this.getActiveLocalSession();
    if (local) {
      return local.interactDevice(parsed);
    }

    if (this.probeExternalWs && this.engineWsUrl) {
      const requestId = randomUUID();
      const remote = await callExternalWsRpc({
        wsUrl: this.engineWsUrl,
        request: {
          type: "mcp:interact_device",
          requestId,
          ...parsed,
        },
        expectedType: "mcp:interact_result",
        requestId,
      });
      if (remote) {
        return remote.result;
      }
    }

    // Auto-launch an embedded LiveWallSessionServer on demand
    const initialUrl = parsed.url ?? this.defaultTargetUrl;
    const autoSession = new LiveWallSessionServer({
      targetUrl: initialUrl,
      port: this.autoLaunchWsPort,
      devices: this.autoLaunchDevices,
      allowInitialNavigationFailure: parsed.action === "navigate",
    });
    await autoSession.start();
    this.managedSession = autoSession;

    return autoSession.interactDevice(parsed);
  }

  public async getUserPins(input: GetUserPinsInput = {}): Promise<{
    activeSession: boolean;
    targetUrl?: string;
    count: number;
    pins: UserPin[];
    batches: PinBatch[];
  }> {
    const parsed = GetUserPinsInputSchema.parse(input);
    const local = this.getActiveLocalSession();

    if (local) {
      let pins = local.getSubmittedPins(parsed.includeDrafts ?? false);
      if (parsed.deviceId) {
        pins = pins.filter((p) => p.deviceId === parsed.deviceId);
      }
      if (parsed.clearAfterRead) {
        if (parsed.deviceId) {
          for (const pin of pins) {
            local.removePin(pin.id);
          }
        } else {
          local.clearPins();
        }
      }
      return {
        activeSession: true,
        targetUrl: local.getTargetUrl(),
        count: pins.length,
        pins,
        batches: local.getBatches(),
      };
    }

    if (this.probeExternalWs && this.engineWsUrl) {
      const requestId = randomUUID();
      const remote = await callExternalWsRpc({
        wsUrl: this.engineWsUrl,
        request: {
          type: "mcp:get_pins",
          requestId,
          includeDrafts: parsed.includeDrafts,
        },
        expectedType: "mcp:pins_result",
        requestId,
      });

      if (remote) {
        let pins = remote.pins;
        if (parsed.deviceId) {
          pins = pins.filter((p) => p.deviceId === parsed.deviceId);
        }
        if (parsed.clearAfterRead && pins.length > 0) {
          await this.clearRemotePins(
            parsed.deviceId ? pins.map((p) => p.id) : undefined,
          );
        }
        return {
          activeSession: true,
          targetUrl: remote.targetUrl,
          count: pins.length,
          pins,
          batches: remote.batches ?? [],
        };
      }
    }

    return {
      activeSession: false,
      count: 0,
      pins: [],
      batches: [],
    };
  }

  public async agenticVisualAudit(
    input: AgenticVisualAuditInput = {},
  ): Promise<AgenticAuditResult> {
    const parsed = AgenticVisualAuditInputSchema.parse(input);
    const local = this.getActiveLocalSession();
    if (local) {
      if (parsed.url && parsed.url !== local.getTargetUrl()) {
        await local.handleNavigate({ url: parsed.url });
      }
      return local.runAgenticAudit(parsed.deviceIds);
    }

    if (this.probeExternalWs && this.engineWsUrl) {
      const requestId = randomUUID();
      const remote = await callExternalWsRpc({
        wsUrl: this.engineWsUrl,
        request: {
          type: "mcp:agentic_audit",
          requestId,
          deviceIds: parsed.deviceIds,
        },
        expectedType: "mcp:agentic_audit_result",
        requestId,
        responseTimeoutMs: 180_000,
      });
      if (remote) {
        return remote.result;
      }
    }

    const autoSession = new LiveWallSessionServer({
      targetUrl: parsed.url ?? this.defaultTargetUrl,
      port: this.autoLaunchWsPort,
      devices: this.autoLaunchDevices,
    });
    await autoSession.start();
    this.managedSession = autoSession;
    return autoSession.runAgenticAudit(parsed.deviceIds);
  }

  public async syncAuth(input: SyncAuthInput): Promise<SyncAuthResult> {
    const parsed = validateSyncAuthInput(input);
    const local = this.getActiveLocalSession();

    if (local) {
      return local.syncAuth({
        sourceDeviceId: parsed.sourceDeviceId,
        storageStatePath: parsed.storageStatePath,
        reloadPages: parsed.reloadPages,
      });
    }

    if (this.probeExternalWs && this.engineWsUrl) {
      const requestId = randomUUID();
      const remote = await callExternalWsRpc({
        wsUrl: this.engineWsUrl,
        request: {
          type: "mcp:sync_auth",
          requestId,
          sourceDeviceId: parsed.sourceDeviceId,
          storageStatePath: parsed.storageStatePath,
          reloadPages: parsed.reloadPages,
        },
        expectedType: "mcp:sync_auth_result",
        requestId,
      });
      if (remote) {
        return remote.result;
      }
    }

    throw new Error(
      "No active LiveWallSessionServer found for sync_auth. Start Studio or call interact_device first.",
    );
  }

  public async close(): Promise<void> {
    if (this.managedSession) {
      const session = this.managedSession;
      this.managedSession = undefined;
      await session.close();
    }
  }

  private async clearRemotePins(pinIds?: readonly string[]): Promise<void> {
    await new Promise<void>((resolve) => {
      const socket = new WebSocket(this.engineWsUrl);
      socket.once("open", () => {
        if (!pinIds) {
          socket.send(serializeStudioClientMessage({ type: "pin:clear" }));
        } else {
          for (const pinId of pinIds) {
            socket.send(
              serializeStudioClientMessage({ type: "pin:remove", pinId }),
            );
          }
        }
        setTimeout(() => {
          socket.close();
          resolve();
        }, 60);
      });
      socket.once("error", () => resolve());
    });
  }
}

export function createVirtualPhonesMcpServer(
  options: VirtualPhonesMcpServerOptions = {},
): {
  mcpServer: McpServer;
  controller: VirtualPhonesMcpController;
  close: () => Promise<void>;
} {
  const controller = new VirtualPhonesMcpController(options);
  const mcpServer = new McpServer({
    name: "virtualphones",
    version: "0.1.0",
  });

  mcpServer.registerTool(
    "inspect_wall",
    {
      title: "Inspect Responsive Device Wall",
      description:
        "Runs DeviceWallManager across responsive phone, tablet, and monitor profiles, stitches labeled sharp contact sheets (phones-wall.png, tablets-wall.png, monitors-wall.png), and returns structured DOM layout audit results.",
      inputSchema: InspectWallInputSchema,
    },
    async (args) => {
      try {
        const report = await controller.inspectWall(args);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(report, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text:
                error instanceof Error ? error.message : "inspect_wall failed",
            },
          ],
        };
      }
    },
  );

  mcpServer.registerTool(
    "interact_device",
    {
      title: "Interact With Live Device",
      description:
        "Updates the animated AI ghost cursor in Studio, executes click, scroll, type, or navigate on a target device in the live wall session (launching one if needed), and returns a fresh PNG screenshot and DOM layout audit.",
      inputSchema: InteractDeviceInputSchema,
    },
    async (args) => {
      try {
        const result = await controller.interactDevice(args);
        const summary = {
          deviceId: result.deviceId,
          deviceName: result.deviceName,
          action: result.action,
          url: result.url,
          cursor: result.cursor,
          audit: result.audit,
        };
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(summary, null, 2),
            },
            {
              type: "image" as const,
              data: result.screenshotBase64,
              mimeType: "image/png",
            },
          ],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text:
                error instanceof Error
                  ? error.message
                  : "interact_device failed",
            },
          ],
        };
      }
    },
  );

  mcpServer.registerTool(
    "get_user_pins",
    {
      title: "Get User-Pinned Studio Comments",
      description:
        "Retrieves annotations (pins, region boxes, arrows, screenshot notes) the user SUBMITTED via 'Confirm & Send Batch' in Studio, plus AI-detected defects, with batch metadata and cropped region screenshots as image blocks. Unsent drafts are never returned.",
      inputSchema: GetUserPinsInputSchema,
    },
    async (args) => {
      try {
        const result = await controller.getUserPins(args);
        const images = result.pins
          .filter((p) => p.screenshotBase64)
          .map((p) => ({
            type: "image" as const,
            data: p.screenshotBase64 as string,
            mimeType: "image/png",
          }));
        const textResult = {
          ...result,
          pins: result.pins.map(({ screenshotBase64, ...rest }) => ({
            ...rest,
            ...(screenshotBase64 ? { hasRegionScreenshot: true } : {}),
          })),
        };
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(textResult, null, 2),
            },
            ...images,
          ],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text:
                error instanceof Error ? error.message : "get_user_pins failed",
            },
          ],
        };
      }
    },
  );

  mcpServer.registerTool(
    "sync_auth",
    {
      title: "Sync Authentication Across Device Wall",
      description:
        "Captures Playwright storageState (cookies and localStorage) from a source device or storageState JSON file and propagates it across all active device contexts in the wall.",
      inputSchema: SyncAuthInputSchema,
    },
    async (args) => {
      try {
        const result = await controller.syncAuth(args);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: error instanceof Error ? error.message : "sync_auth failed",
            },
          ],
        };
      }
    },
  );

  mcpServer.registerTool(
    "agentic_visual_audit",
    {
      title: "Agentic Multi-Device Visual Audit",
      description:
        "Autonomously audits every active device for overlapping text/controls, clipped text, crushed columns, broken images and safe-area (notch / Dynamic Island / home indicator) occlusion with zero human input. Auto-places numbered AI annotations on the live Studio wall and returns structured findings plus a PNG image block for each failing device.",
      inputSchema: AgenticVisualAuditInputSchema,
    },
    async (args) => {
      try {
        const result = await controller.agenticVisualAudit(args);
        const summary = {
          targetUrl: result.targetUrl,
          totalDefects: result.totalDefects,
          devices: result.devices.map((d) => ({
            deviceId: d.deviceId,
            deviceName: d.deviceName,
            passed: d.passed,
            defects: d.defects,
          })),
        };
        const images = result.devices
          .filter((d) => d.screenshotBase64)
          .map((d) => ({
            type: "image" as const,
            data: d.screenshotBase64 as string,
            mimeType: "image/png",
          }));
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(summary, null, 2),
            },
            ...images,
          ],
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text:
                error instanceof Error
                  ? error.message
                  : "agentic_visual_audit failed",
            },
          ],
        };
      }
    },
  );

  const close = async () => {
    await mcpServer.close().catch(() => undefined);
    await controller.close();
  };

  return { mcpServer, controller, close };
}
