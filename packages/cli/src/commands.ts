import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ENGINE_WS_PORT,
  DEFAULT_STUDIO_DEVICE_IDS,
  DEVICE_REGISTRY,
  DeviceCategorySchema,
  DeviceWallManager,
  LiveWallSessionServer,
  STUDIO_PORT,
  getDeviceById,
  type DeviceCategory,
  type DeviceProfile,
  type WallRunResult,
} from "@virtualphones/engine";
import { startMcpStdioServer } from "@virtualphones/mcp-server";
import { z } from "zod";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

export function resolvePackageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../..");
}

export function resolveStudioDistDir(rootDir = resolvePackageRoot()): string {
  return path.join(rootDir, "packages/studio/dist");
}

export function resolveBundledSkillPath(rootDir = resolvePackageRoot()): string {
  return path.join(rootDir, "skills/virtualphones/SKILL.md");
}

export function resolveCliEntryPath(rootDir = resolvePackageRoot()): string {
  return path.join(rootDir, "packages/cli/dist/index.js");
}

export const DeviceSelectionInputSchema = z
  .object({
    devicesFlag: z.string().min(1).optional(),
    categoryFlag: z.string().min(1).optional(),
  })
  .strict();

export function resolveFilteredDevices(input: {
  devicesFlag?: string;
  categoryFlag?: string;
}): readonly DeviceProfile[] {
  const parsed = DeviceSelectionInputSchema.parse(input);
  let selected: readonly DeviceProfile[] = DEVICE_REGISTRY;

  if (parsed.categoryFlag) {
    const rawCategories = parsed.categoryFlag
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (rawCategories.length === 0) {
      throw new Error(
        'Invalid --category value: expected "phone", "tablet", or "monitor".',
      );
    }

    const categories = new Set<DeviceCategory>();
    for (const raw of rawCategories) {
      const catResult = DeviceCategorySchema.safeParse(raw);
      if (!catResult.success) {
        throw new Error(
          `Unknown category "${raw}". Valid categories: phone, tablet, monitor.`,
        );
      }
      categories.add(catResult.data);
    }

    selected = selected.filter((device) => categories.has(device.category));
  }

  if (parsed.devicesFlag) {
    const rawIds = parsed.devicesFlag
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (rawIds.length === 0) {
      throw new Error(
        "Invalid --devices value: provide one or more comma-separated device IDs.",
      );
    }

    const requestedIds = new Set<string>();
    for (const id of rawIds) {
      if (!getDeviceById(id)) {
        const validIds = DEVICE_REGISTRY.map((d) => d.id).join(", ");
        throw new Error(
          `Unknown device ID "${id}". Valid device IDs: ${validIds}`,
        );
      }
      requestedIds.add(id);
    }

    selected = selected.filter((device) => requestedIds.has(device.id));
  }

  if (selected.length === 0) {
    throw new Error(
      "No devices matched the combined --category and --devices filters.",
    );
  }

  return selected;
}

export const AuditCommandOptionsSchema = z
  .object({
    url: z.string().url(),
    outputDir: z.string().min(1).default("./virtualphones-out"),
    concurrency: z.number().int().min(1).max(15).optional(),
  })
  .strict();

export type AuditCommandOptions = {
  url: string;
  outputDir?: string;
  concurrency?: number;
  devices?: readonly DeviceProfile[];
  log?: (line: string) => void;
};

export async function runAuditCommand(
  options: AuditCommandOptions,
): Promise<WallRunResult> {
  const parsed = AuditCommandOptionsSchema.parse({
    url: options.url,
    outputDir: options.outputDir ?? "./virtualphones-out",
    concurrency: options.concurrency,
  });

  const log = options.log ?? ((line: string) => console.log(line));
  const manager = new DeviceWallManager({
    concurrency: parsed.concurrency ?? 5,
  });

  const result = await manager.inspectWall({
    url: parsed.url,
    outputDir: path.resolve(parsed.outputDir),
    devices: options.devices ?? DEVICE_REGISTRY,
    concurrency: parsed.concurrency,
  });

  const passedCount = result.results.filter((r) => r.audit.passed).length;
  const failedCount = result.results.length - passedCount;

  log(`virtualphones audit: ${result.url}`);
  log(`Results: ${passedCount}/${result.results.length} passed (${failedCount} with issues)`);

  for (const item of result.results) {
    const status = item.audit.passed ? "PASS" : "FAIL";
    const details: string[] = [];
    if (item.audit.horizontalOverflow.hasOverflow) {
      details.push(`overflow +${item.audit.horizontalOverflow.overflowPx}px`);
    }
    if (item.audit.offscreenElements.length > 0) {
      details.push(`${item.audit.offscreenElements.length} clipped`);
    }
    if (item.audit.smallTouchTargets.length > 0) {
      details.push(`${item.audit.smallTouchTargets.length} touch<44px`);
    }
    const suffix = details.length > 0 ? ` (${details.join(", ")})` : "";
    log(
      `  [${status}] ${item.device.name} [${item.device.viewport.width}x${item.device.viewport.height}]${suffix}`,
    );
  }

  log("Contact sheets:");
  if (result.walls.phones) {
    log(`  phones:   ${result.walls.phones}`);
  }
  if (result.walls.tablets) {
    log(`  tablets:  ${result.walls.tablets}`);
  }
  if (result.walls.monitors) {
    log(`  monitors: ${result.walls.monitors}`);
  }

  return result;
}

export interface StudioCommandOptions {
  targetUrl?: string;
  studioPort?: number;
  wsPort?: number;
  host?: string;
  studioDistDir?: string;
  devices?: readonly DeviceProfile[];
  initialDeviceIds?: readonly string[];
}

export interface RunningStudioSession {
  studioUrl: string;
  wsUrl: string;
  studioPort: number;
  wsPort: number;
  close: () => Promise<void>;
}

export async function runStudioCommand(
  options: StudioCommandOptions = {},
): Promise<RunningStudioSession> {
  const host = options.host ?? "127.0.0.1";
  const requestedStudioPort = options.studioPort ?? STUDIO_PORT;
  const requestedWsPort = options.wsPort ?? DEFAULT_ENGINE_WS_PORT;
  const targetUrl =
    options.targetUrl ??
    process.env.VIRTUALPHONES_URL ??
    "http://localhost:3000";
  const studioDistDir = path.resolve(
    options.studioDistDir ?? resolveStudioDistDir(),
  );

  // Ensure prebuilt Studio static bundle exists
  const indexHtmlPath = path.join(studioDistDir, "index.html");
  await stat(indexHtmlPath).catch(() => {
    throw new Error(
      `Prebuilt Studio bundle not found at ${indexHtmlPath}. Run "npm run build" first.`,
    );
  });

  const sessionServer = new LiveWallSessionServer({
    targetUrl,
    port: requestedWsPort,
    host,
    devices: options.devices ?? DEVICE_REGISTRY,
    initialDeviceIds: options.initialDeviceIds,
    allowInitialNavigationFailure: true,
  });

  const { port: actualWsPort, wsUrl } = await sessionServer.start();

  const staticServer = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? "/", `http://${host}`);
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === "/" || relPath === "") {
        relPath = "/index.html";
      }

      const resolvedFile = path.resolve(studioDistDir, `.${relPath}`);
      if (
        resolvedFile !== studioDistDir &&
        !resolvedFile.startsWith(`${studioDistDir}${path.sep}`)
      ) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }

      let targetFile = resolvedFile;
      try {
        const fileStat = await stat(targetFile);
        if (fileStat.isDirectory()) {
          targetFile = indexHtmlPath;
        }
      } catch {
        targetFile = indexHtmlPath;
      }

      const ext = path.extname(targetFile).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
      const body = await readFile(targetFile);
      res.writeHead(200, { "Content-Type": contentType });
      res.end(body);
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(error instanceof Error ? error.message : "Internal Server Error");
    }
  });

  try {
    await new Promise<void>((resolve, reject) => {
      staticServer.once("error", (err) => reject(err));
      staticServer.listen(requestedStudioPort, host, () => resolve());
    });
  } catch (error) {
    await sessionServer.close().catch(() => undefined);
    throw error;
  }

  const actualStudioPort = (staticServer.address() as AddressInfo).port;
  const studioUrl = `http://${host}:${actualStudioPort}`;

  const close = async () => {
    await new Promise<void>((resolve) => {
      staticServer.close(() => resolve());
    });
    await sessionServer.close().catch(() => undefined);
  };

  return {
    studioUrl,
    wsUrl,
    studioPort: actualStudioPort,
    wsPort: actualWsPort,
    close,
  };
}

export async function runMcpCommand(): Promise<{ close: () => Promise<void> }> {
  return startMcpStdioServer();
}

export interface InitCommandOptions {
  projectDir?: string;
  rootDir?: string;
  homeDir?: string;
  targetUrl?: string;
  wsPort?: number;
}

export interface InitCommandResult {
  mcpConfigPath: string;
  skillPath: string;
  globalSkillPaths: string[];
  cliEntryPath: string;
}

export async function runInitCommand(
  options: InitCommandOptions = {},
): Promise<InitCommandResult> {
  const projectDir = path.resolve(options.projectDir ?? process.cwd());
  const rootDir = path.resolve(options.rootDir ?? resolvePackageRoot());
  const homeDir = path.resolve(options.homeDir ?? os.homedir());
  const targetUrl = options.targetUrl ?? "http://localhost:3000";
  const wsPort = options.wsPort ?? DEFAULT_ENGINE_WS_PORT;

  const cliEntryPath = resolveCliEntryPath(rootDir);
  const bundledSkillPath = resolveBundledSkillPath(rootDir);

  const mcpConfigPath = path.join(projectDir, ".mcp.json");
  let existingConfig: Record<string, unknown> = {};

  try {
    const raw = await readFile(mcpConfigPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      existingConfig = parsed as Record<string, unknown>;
    }
  } catch {
    // No existing .mcp.json
  }

  const existingServers =
    existingConfig.mcpServers &&
    typeof existingConfig.mcpServers === "object" &&
    !Array.isArray(existingConfig.mcpServers)
      ? (existingConfig.mcpServers as Record<string, unknown>)
      : {};

  const updatedConfig = {
    ...existingConfig,
    mcpServers: {
      ...existingServers,
      virtualphones: {
        command: "node",
        args: [cliEntryPath, "mcp"],
        env: {
          VIRTUALPHONES_URL: targetUrl,
          VIRTUALPHONES_WS_URL: `ws://127.0.0.1:${wsPort}`,
        },
      },
    },
  };

  await writeFile(
    mcpConfigPath,
    `${JSON.stringify(updatedConfig, null, 2)}\n`,
    "utf8",
  );

  // Local project skill
  const skillDir = path.join(projectDir, ".agents/skills/virtualphones");
  const skillPath = path.join(skillDir, "SKILL.md");
  await mkdir(skillDir, { recursive: true });
  await copyFile(bundledSkillPath, skillPath);

  // Global Antigravity skills (~/.agents/skills & ~/.gemini/antigravity/skills)
  const globalTargets = [
    path.join(homeDir, ".agents/skills/virtualphones/SKILL.md"),
    path.join(homeDir, ".gemini/antigravity/skills/virtualphones/SKILL.md"),
  ];
  for (const globalSkillPath of globalTargets) {
    await mkdir(path.dirname(globalSkillPath), { recursive: true });
    await copyFile(bundledSkillPath, globalSkillPath);
  }

  return {
    mcpConfigPath,
    skillPath,
    globalSkillPaths: globalTargets,
    cliEntryPath,
  };
}

export { DEFAULT_STUDIO_DEVICE_IDS };
