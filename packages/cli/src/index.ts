#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import {
  DEFAULT_STUDIO_DEVICE_IDS,
  resolveFilteredDevices,
  runAuditCommand,
  runInitCommand,
  runMcpCommand,
  runStudioCommand,
} from "./commands.js";

export {
  AuditCommandOptionsSchema,
  DeviceSelectionInputSchema,
  resolveBundledSkillPath,
  resolveCliEntryPath,
  resolveFilteredDevices,
  resolvePackageRoot,
  resolveStudioDistDir,
  runAuditCommand,
  runInitCommand,
  runMcpCommand,
  runStudioCommand,
} from "./commands.js";

export type {
  AuditCommandOptions,
  InitCommandOptions,
  InitCommandResult,
  RunningStudioSession,
  StudioCommandOptions,
} from "./commands.js";

function printUsage(): void {
  console.log(`virtualphones v0.1.0 — 15-device responsive wall & MCP bridge

Usage:
  virtualphones <url> [options]                 Serve Studio UI (localhost:4444) + live device wall
  virtualphones audit <url> [options]           Run layout audit & stitch phones/tablets/monitors PNG walls
  virtualphones mcp                             Start the stdio MCP server
  virtualphones init                            Write .mcp.json and install .agents/skills/virtualphones/SKILL.md
  virtualphones --help                          Show this help message

Options:
  --devices <id1,id2,...>                       Filter to specific device IDs from DEVICE_REGISTRY
  --category <phone|tablet|monitor>             Filter to a device category (or comma-separated list)
  --out <dir>                                   Output directory for audit contact sheets (default: ./virtualphones-out)
  --port <port>                                 Studio HTTP port (default: 4444)
  --ws-port <port>                              Engine WebSocket port (default: 4445)`);
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index !== -1 && index + 1 < args.length) {
    return args[index + 1];
  }
  const withEquals = args.find((arg) => arg.startsWith(`${flag}=`));
  return withEquals ? withEquals.slice(flag.length + 1) : undefined;
}

const VALUE_FLAGS = new Set([
  "--devices",
  "--category",
  "--out",
  "--port",
  "--ws-port",
  "--dir",
  "--url",
]);

function findPositionalArg(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && VALUE_FLAGS.has(arg)) {
        i += 1;
      }
      continue;
    }
    return arg;
  }
  return undefined;
}

export async function runCli(argv: readonly string[]): Promise<void> {
  const [subcommand, ...rest] = argv;

  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    printUsage();
    return;
  }

  if (subcommand === "--version" || subcommand === "-v") {
    console.log("0.1.0");
    return;
  }

  if (subcommand === "mcp") {
    const { close } = await runMcpCommand();
    const shutdown = async () => {
      await close();
      process.exit(0);
    };
    process.on("SIGINT", () => void shutdown());
    process.on("SIGTERM", () => void shutdown());
    return;
  }

  if (subcommand === "init") {
    const projectDir = getFlagValue(rest, "--dir");
    const targetUrl = getFlagValue(rest, "--url");
    const result = await runInitCommand({ projectDir, targetUrl });
    console.log("Initialized virtualphones in current project:");
    console.log(`  MCP config: ${result.mcpConfigPath}`);
    console.log(`  Skill file: ${result.skillPath}`);
    return;
  }

  const devicesFlag = getFlagValue(argv, "--devices");
  const categoryFlag = getFlagValue(argv, "--category");
  const filteredDevices = resolveFilteredDevices({
    devicesFlag,
    categoryFlag,
  });

  if (subcommand === "audit") {
    const url = findPositionalArg(rest);
    if (!url) {
      throw new Error(
        "Usage: virtualphones audit <url> [--out ./virtualphones-out] [--devices id1,id2] [--category phone|tablet|monitor]",
      );
    }
    const outputDir = getFlagValue(rest, "--out") ?? "./virtualphones-out";
    await runAuditCommand({
      url,
      outputDir,
      devices: filteredDevices,
    });
    return;
  }

  // Default: `virtualphones <url>` or `virtualphones studio <url>`
  const targetUrl =
    subcommand === "studio"
      ? findPositionalArg(rest)
      : findPositionalArg(argv);

  const studioPortRaw = getFlagValue(argv, "--port");
  const wsPortRaw = getFlagValue(argv, "--ws-port");
  const initialDeviceIds =
    devicesFlag || categoryFlag
      ? filteredDevices.map((d) => d.id)
      : [...DEFAULT_STUDIO_DEVICE_IDS];
  const session = await runStudioCommand({
    targetUrl,
    studioPort: studioPortRaw ? Number(studioPortRaw) : undefined,
    wsPort: wsPortRaw ? Number(wsPortRaw) : undefined,
    initialDeviceIds,
  });

  console.error(
    `[virtualphones] Studio UI:  ${session.studioUrl} (with live WebSocket at ${session.wsUrl})`,
  );
  console.error(
    `[virtualphones] Devices:    ${initialDeviceIds.length} active (${initialDeviceIds.join(", ")}) — 15 total in Studio catalog`,
  );
  console.error(
    `[virtualphones] Target URL: ${targetUrl ?? "http://localhost:3000"}`,
  );

  const shutdown = async () => {
    await session.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  (import.meta.url === pathToFileURL(process.argv[1]).href ||
    process.argv[1].endsWith("/virtualphones"));

if (isDirectExecution) {
  void runCli(process.argv.slice(2)).catch((error) => {
    console.error(
      "[virtualphones]",
      error instanceof Error ? error.message : String(error),
    );
    process.exit(1);
  });
}
