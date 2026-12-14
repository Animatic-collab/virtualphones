#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import {
  runAuditCommand,
  runInitCommand,
  runMcpCommand,
  runStudioCommand,
} from "./commands.js";

export {
  AuditCommandOptionsSchema,
  resolveBundledSkillPath,
  resolveCliEntryPath,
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
  virtualphones <url>                           Serve Studio UI (localhost:4444) + live 15-device wall
  virtualphones audit <url> [--out <dir>]       Run layout audit & stitch phones/tablets/monitors PNG walls
  virtualphones mcp                             Start the stdio MCP server
  virtualphones init                            Write .mcp.json and install .agents/skills/virtualphones/SKILL.md
  virtualphones --help                          Show this help message`);
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index !== -1 && index + 1 < args.length) {
    return args[index + 1];
  }
  const withEquals = args.find((arg) => arg.startsWith(`${flag}=`));
  return withEquals ? withEquals.slice(flag.length + 1) : undefined;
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

  if (subcommand === "audit") {
    const url = rest.find((arg) => !arg.startsWith("-"));
    if (!url) {
      throw new Error("Usage: virtualphones audit <url> [--out ./virtualphones-out]");
    }
    const outputDir = getFlagValue(rest, "--out") ?? "./virtualphones-out";
    await runAuditCommand({ url, outputDir });
    return;
  }

  // Default: `virtualphones <url>` or `virtualphones studio <url>`
  const targetUrl =
    subcommand === "studio"
      ? rest.find((arg) => !arg.startsWith("-"))
      : subcommand;

  const studioPortRaw = getFlagValue(argv, "--port");
  const wsPortRaw = getFlagValue(argv, "--ws-port");
  const session = await runStudioCommand({
    targetUrl,
    studioPort: studioPortRaw ? Number(studioPortRaw) : undefined,
    wsPort: wsPortRaw ? Number(wsPortRaw) : undefined,
  });

  console.error(
    `[virtualphones] Studio UI:  ${session.studioUrl} (with live WebSocket at ${session.wsUrl})`,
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
