#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LiveWallSessionServer } from "./live-session.js";
import { DEFAULT_ENGINE_WS_PORT, STUDIO_PORT } from "./protocol.js";

async function main(): Promise<void> {
  const targetUrl =
    process.argv[2] ??
    process.env.VIRTUALPHONES_URL ??
    "http://localhost:3000";
  const wsPort = Number(
    process.env.VIRTUALPHONES_WS_PORT ?? DEFAULT_ENGINE_WS_PORT,
  );

  const sessionServer = new LiveWallSessionServer({
    targetUrl,
    port: wsPort,
    allowInitialNavigationFailure: true,
  });

  console.error(
    `[virtualphones] Launching 15-device engine wall session for ${targetUrl}...`,
  );
  const { wsUrl } = await sessionServer.start();
  console.error(`[virtualphones] Engine WebSocket listening at ${wsUrl}`);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "../../..");

  const viteProc = spawn(
    "npm",
    ["run", "dev", "-w", "@virtualphones/studio"],
    {
      cwd: repoRoot,
      stdio: "inherit",
    },
  );

  console.error(
    `[virtualphones] Studio UI available at http://127.0.0.1:${STUDIO_PORT}`,
  );

  let shuttingDown = false;
  const shutdown = async (exitCode = 0) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    viteProc.kill("SIGTERM");
    await sessionServer.close().catch(() => undefined);
    process.exit(exitCode);
  };

  process.on("SIGINT", () => {
    void shutdown(0);
  });
  process.on("SIGTERM", () => {
    void shutdown(0);
  });
  viteProc.on("exit", (code) => {
    void shutdown(code ?? 0);
  });
}

void main().catch((err) => {
  console.error(
    "[virtualphones] Failed to start Studio launcher:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
