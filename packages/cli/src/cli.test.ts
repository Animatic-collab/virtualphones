import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { getDeviceById } from "@virtualphones/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  resolveBundledSkillPath,
  resolveFilteredDevices,
  runAuditCommand,
  runInitCommand,
  runStudioCommand,
} from "./index.js";

describe("@virtualphones/cli", () => {
  let tempDir: string;
  let httpServer: http.Server;
  let fixtureUrl: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "virtualphones-cli-test-"));

    httpServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 16px; font-family: sans-serif; }
      .overflow-box { width: 520px; padding: 12px; background: #1e293b; color: #fff; }
      .cta { min-width: 120px; min-height: 48px; }
    </style>
  </head>
  <body>
    <div class="overflow-box">CLI Audit Fixture</div>
    <button class="cta" type="button">OK</button>
  </body>
</html>`);
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    fixtureUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      httpServer.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(tempDir, { recursive: true, force: true });
  });

  it("initializes .mcp.json (preserving existing entries) and copies SKILL.md via init", async () => {
    const projectDir = path.join(tempDir, "sample-project");
    await mkdtemp(tempDir);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(projectDir, { recursive: true });

    // Pre-existing .mcp.json to verify non-destructive merge
    await writeFile(
      path.join(projectDir, ".mcp.json"),
      JSON.stringify(
        {
          mcpServers: {
            otherTool: { command: "echo", args: ["hi"] },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const homeDir = path.join(tempDir, "fake-home");

    const result = await runInitCommand({
      projectDir,
      homeDir,
      targetUrl: "http://localhost:5173",
    });

    const mcpConfig = JSON.parse(
      await readFile(result.mcpConfigPath, "utf8"),
    ) as {
      mcpServers: {
        otherTool: { command: string };
        virtualphones: {
          command: string;
          args: string[];
          env: { VIRTUALPHONES_URL: string; VIRTUALPHONES_WS_URL: string };
        };
      };
    };

    expect(mcpConfig.mcpServers.otherTool.command).toBe("echo");
    expect(mcpConfig.mcpServers.virtualphones.command).toBe("node");
    expect(mcpConfig.mcpServers.virtualphones.args[1]).toBe("mcp");
    expect(mcpConfig.mcpServers.virtualphones.env.VIRTUALPHONES_URL).toBe(
      "http://localhost:5173",
    );

    const copiedSkill = await readFile(result.skillPath, "utf8");
    const sourceSkill = await readFile(resolveBundledSkillPath(), "utf8");
    expect(copiedSkill).toBe(sourceSkill);
    expect(copiedSkill).toContain("name: virtualphones");

    // Global Antigravity skills (~/.agents/skills & ~/.gemini/antigravity/skills)
    expect(result.globalSkillPaths).toHaveLength(2);
    for (const globalSkillPath of result.globalSkillPaths) {
      const globalContent = await readFile(globalSkillPath, "utf8");
      expect(globalContent).toBe(sourceSkill);
    }
  });

  it(
    "runs audit command and writes phones-wall.png, tablets-wall.png, and monitors-wall.png with summary output",
    async () => {
      const outputDir = path.join(tempDir, "audit-out");
      const lines: string[] = [];

      const result = await runAuditCommand({
        url: fixtureUrl,
        outputDir,
        devices: [
          getDeviceById("iphone-se")!,
          getDeviceById("ipad-mini")!,
          getDeviceById("macbook-air-13")!,
        ],
        concurrency: 3,
        log: (line) => lines.push(line),
      });

      expect(result.results).toHaveLength(3);
      expect(lines.some((l) => l.includes("[FAIL] iPhone SE"))).toBe(true);
      expect(lines.some((l) => l.includes("[PASS] iPad Mini"))).toBe(true);
      expect(lines.some((l) => l.includes("[PASS] 13\" MacBook Air"))).toBe(
        true,
      );

      for (const file of [
        result.walls.phones,
        result.walls.tablets,
        result.walls.monitors,
      ]) {
        expect(file).toBeDefined();
        const st = await stat(file!);
        expect(st.size).toBeGreaterThan(0);
      }
    },
    45_000,
  );

  it(
    "serves prebuilt Studio static bundle alongside LiveWallSessionServer without Vite",
    async () => {
      const session = await runStudioCommand({
        targetUrl: fixtureUrl,
        studioPort: 0,
        wsPort: 0,
        devices: [getDeviceById("iphone-16-pro")!],
      });

      try {
        const res = await fetch(session.studioUrl);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/html");
        const html = await res.text();
        expect(html).toContain("virtualphones Studio");

        // Verify WebSocket session is active and streaming
        const stateMsg = await new Promise<{
          activeDeviceIds: string[];
          devices: unknown[];
        }>((resolve, reject) => {
          const ws = new WebSocket(session.wsUrl);
          const timer = setTimeout(() => {
            ws.close();
            reject(new Error("WS state timeout"));
          }, 10_000);
          ws.on("message", (raw) => {
            const msg = JSON.parse(raw.toString("utf8")) as {
              type: string;
              state?: { activeDeviceIds: string[]; devices: unknown[] };
            };
            if (msg.type === "session:state" && msg.state) {
              clearTimeout(timer);
              ws.close();
              resolve(msg.state);
            }
          });
          ws.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
          });
        });

        expect(stateMsg.activeDeviceIds).toEqual(["iphone-16-pro"]);
        expect(stateMsg.devices).toHaveLength(15);
      } finally {
        await session.close();
      }
    },
    30_000,
  );

  it("parses and validates --devices and --category flags against DEVICE_REGISTRY", () => {
    // Default (no flags) -> all 15 devices
    expect(resolveFilteredDevices({})).toHaveLength(15);

    // Single category
    const phones = resolveFilteredDevices({ categoryFlag: "phone" });
    expect(phones).toHaveLength(5);
    expect(phones.every((d) => d.category === "phone")).toBe(true);

    // Comma-separated categories
    const mobileDevices = resolveFilteredDevices({
      categoryFlag: "phone,tablet",
    });
    expect(mobileDevices).toHaveLength(10);

    // Explicit --devices list
    const explicit = resolveFilteredDevices({
      devicesFlag: "iphone-16-pro, budget-windows-laptop-15",
    });
    expect(explicit.map((d) => d.id)).toEqual([
      "iphone-16-pro",
      "budget-windows-laptop-15",
    ]);

    // Combined intersection
    const combined = resolveFilteredDevices({
      categoryFlag: "monitor",
      devicesFlag: "iphone-16-pro,budget-windows-laptop-15",
    });
    expect(combined.map((d) => d.id)).toEqual(["budget-windows-laptop-15"]);

    // Invalid category throws clear error
    expect(() =>
      resolveFilteredDevices({ categoryFlag: "smartwatch" }),
    ).toThrow(/Unknown category/);

    // Unknown device ID throws clear error
    expect(() =>
      resolveFilteredDevices({ devicesFlag: "non-existent-phone" }),
    ).toThrow(/Unknown device ID/);

    // Empty intersection throws clear error
    expect(() =>
      resolveFilteredDevices({
        categoryFlag: "tablet",
        devicesFlag: "iphone-16-pro",
      }),
    ).toThrow(/No devices matched/);
  });
});
