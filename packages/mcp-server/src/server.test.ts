import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import {
  LiveWallSessionServer,
  getDeviceById,
  parseEngineServerMessage,
  type EngineServerMessage,
} from "@virtualphones/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  GetUserPinsInputSchema,
  InspectWallInputSchema,
  InteractDeviceInputSchema,
  MCP_TOOL_NAMES,
  SyncAuthInputSchema,
  createVirtualPhonesMcpServer,
  validateSyncAuthInput,
} from "./index.js";

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k) {
      out[k] = rest.join("=");
    }
  }
  return out;
}

describe("@virtualphones/mcp-server schemas", () => {
  it("validates all 4 MCP tool input schemas strictly with zod", () => {
    expect(MCP_TOOL_NAMES).toEqual([
      "inspect_wall",
      "interact_device",
      "get_user_pins",
      "sync_auth",
      "agentic_visual_audit",
    ]);

    expect(
      InspectWallInputSchema.safeParse({
        url: "http://127.0.0.1:3000",
        concurrency: 4,
      }).success,
    ).toBe(true);

    // Strict mode rejects unknown keys
    expect(
      InspectWallInputSchema.safeParse({
        url: "http://127.0.0.1:3000",
        unknownFlag: true,
      }).success,
    ).toBe(false);

    expect(
      InteractDeviceInputSchema.safeParse({
        deviceId: "iphone-16-pro",
        action: "click",
        selector: "#login-btn",
      }).success,
    ).toBe(true);

    expect(
      InteractDeviceInputSchema.safeParse({
        deviceId: "iphone-16-pro",
        action: "invalid-action",
      }).success,
    ).toBe(false);

    expect(
      GetUserPinsInputSchema.safeParse({
        deviceId: "iphone-se",
        clearAfterRead: false,
      }).success,
    ).toBe(true);

    expect(
      SyncAuthInputSchema.safeParse({
        sourceDeviceId: "galaxy-s24-ultra",
      }).success,
    ).toBe(true);

    expect(() => validateSyncAuthInput({})).toThrow(/sourceDeviceId/);
  });
});

describe("@virtualphones/mcp-server end-to-end tool execution", () => {
  let httpServer: http.Server;
  let baseUrl: string;
  let tempDir: string;
  let sessionServer: LiveWallSessionServer;
  let mcpClient: Client;
  let closeMcp: () => Promise<void>;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "virtualphones-mcp-test-"));

    httpServer = http.createServer((req, res) => {
      const cookies = parseCookies(req.headers.cookie);

      if (req.url === "/do-login") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Set-Cookie":
            "vp_session=auth-token-xyz; Path=/; HttpOnly; SameSite=Lax",
        });
        res.end(`<!doctype html>
<html>
  <head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
  <body>
    <script>localStorage.setItem("vp_account", "alice@virtualphones.dev");</script>
    <h1 id="status">Authenticated: alice</h1>
  </body>
</html>`);
        return;
      }

      if (req.url === "/overflow") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 16px; font-family: sans-serif; }
      .wide-banner { width: 520px; padding: 16px; background: #1e293b; color: #fff; }
      .ok-btn { min-width: 120px; min-height: 48px; }
    </style>
  </head>
  <body>
    <div class="wide-banner">Intentional 520px banner</div>
    <button class="ok-btn" type="button">OK</button>
  </body>
</html>`);
        return;
      }

      const isLoggedIn = cookies.vp_session === "auth-token-xyz";
      const fileTokenLoggedIn = cookies.vp_file_token === "from-json-999";

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 20px; font-family: sans-serif; }
      #login-link {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 160px;
        height: 52px;
        background: #0f766e;
        color: #fff;
        text-decoration: none;
        border-radius: 8px;
      }
    </style>
  </head>
  <body>
    <h1 id="auth-heading">${
      fileTokenLoggedIn
        ? "FileAuthActive"
        : isLoggedIn
          ? "CookieAuthActive"
          : "Guest"
    }</h1>
    <a id="login-link" href="/do-login">Sign In</a>
  </body>
</html>`);
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;

    const iphone16 = getDeviceById("iphone-16-pro")!;
    const s24Ultra = getDeviceById("galaxy-s24-ultra")!;

    sessionServer = new LiveWallSessionServer({
      targetUrl: `${baseUrl}/app`,
      port: 0,
      devices: [iphone16, s24Ultra],
    });
    const { wsUrl } = await sessionServer.start();

    // Connect MCP server to LiveWallSessionServer over WebSocket RPC (simulating separate Studio + Claude Code processes)
    const created = createVirtualPhonesMcpServer({
      engineWsUrl: wsUrl,
      probeExternalWs: true,
    });
    closeMcp = created.close;

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    mcpClient = new Client({
      name: "vitest-mcp-client",
      version: "0.1.0",
    });

    await Promise.all([
      created.mcpServer.connect(serverTransport),
      mcpClient.connect(clientTransport),
    ]);
  }, 60_000);

  afterAll(async () => {
    if (mcpClient) {
      await mcpClient.close().catch(() => undefined);
    }
    if (closeMcp) {
      await closeMcp().catch(() => undefined);
    }
    if (sessionServer) {
      await sessionServer.close().catch(() => undefined);
    }
    if (httpServer) {
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("lists all 5 required MCP tools over the MCP protocol", async () => {
    const listed = await mcpClient.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "agentic_visual_audit",
        "get_user_pins",
        "inspect_wall",
        "interact_device",
        "sync_auth",
      ].sort(),
    );
  });

  it(
    "executes inspect_wall and returns structured overflow audits plus stitched PNG paths",
    async () => {
      const outputDir = path.join(tempDir, "mcp-inspect-out");
      const result = await mcpClient.callTool({
        name: "inspect_wall",
        arguments: {
          url: `${baseUrl}/overflow`,
          outputDir,
          deviceIds: ["iphone-se", "ipad-mini", "macbook-air-13"],
          concurrency: 3,
        },
      });

      expect(result.isError).toBeFalsy();
      const content = result.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.type).toBe("text");

      const report = JSON.parse(content[0]!.text!) as {
        walls: { phones?: string; tablets?: string; monitors?: string };
        summary: { totalDevices: number; passedCount: number; failedCount: number };
        devices: Array<{ id: string; audit: { passed: boolean; horizontalOverflow: { hasOverflow: boolean } } }>;
      };

      expect(report.summary.totalDevices).toBe(3);
      expect(report.summary.failedCount).toBe(1);
      expect(report.summary.passedCount).toBe(2);

      const iphoneAudit = report.devices.find((d) => d.id === "iphone-se")!;
      expect(iphoneAudit.audit.horizontalOverflow.hasOverflow).toBe(true);
      expect(iphoneAudit.audit.passed).toBe(false);

      const ipadAudit = report.devices.find((d) => d.id === "ipad-mini")!;
      expect(ipadAudit.audit.passed).toBe(true);

      // Verify all three contact sheets exist on disk
      for (const wallPath of [
        report.walls.phones,
        report.walls.tablets,
        report.walls.monitors,
      ]) {
        expect(wallPath).toBeDefined();
        const st = await stat(wallPath!);
        expect(st.size).toBeGreaterThan(0);
      }
    },
    60_000,
  );

  it(
    "executes interact_device, broadcasts AI cursor updates to Studio, and returns screenshot + audit",
    async () => {
      // Attach a Studio WebSocket observer to confirm AI ghost cursor broadcast
      const studioMessages: EngineServerMessage[] = [];
      const studioSocket = new WebSocket(sessionServer.getWsUrl());
      studioSocket.on("message", (raw) => {
        studioMessages.push(parseEngineServerMessage(raw.toString("utf8")));
      });
      await new Promise<void>((resolve, reject) => {
        studioSocket.once("open", () => resolve());
        studioSocket.once("error", (err) => reject(err));
      });

      const callRes = await mcpClient.callTool({
        name: "interact_device",
        arguments: {
          deviceId: "galaxy-s24-ultra",
          action: "click",
          selector: "#login-link",
          label: "AI • Sign In Click",
        },
      });

      expect(callRes.isError).toBeFalsy();
      const blocks = callRes.content as Array<{
        type: string;
        text?: string;
        data?: string;
        mimeType?: string;
      }>;
      expect(blocks).toHaveLength(2);
      expect(blocks[0]?.type).toBe("text");
      expect(blocks[1]?.type).toBe("image");
      expect(blocks[1]?.mimeType).toBe("image/png");
      expect((blocks[1]?.data ?? "").length).toBeGreaterThan(100);

      const summary = JSON.parse(blocks[0]!.text!) as {
        deviceId: string;
        url: string;
        cursor: { label?: string; action: string };
        audit: { passed: boolean };
      };
      expect(summary.deviceId).toBe("galaxy-s24-ultra");
      expect(summary.url).toContain("/do-login");
      expect(summary.cursor.label).toBe("AI • Sign In Click");
      expect(summary.audit.passed).toBe(true);

      // Verify Studio WebSocket client observed the AI cursor movement
      const cursorBroadcast = studioMessages.find(
        (m): m is Extract<EngineServerMessage, { type: "ai:cursor_updated" }> =>
          m.type === "ai:cursor_updated" &&
          m.cursor.deviceId === "galaxy-s24-ultra",
      );
      expect(cursorBroadcast).toBeDefined();
      expect(cursorBroadcast?.cursor.label).toBe("AI • Sign In Click");

      studioSocket.close();
    },
    30_000,
  );

  it("ignores draft pins until submitPinBatch, then returns submitted pins + batch metadata via get_user_pins", async () => {
    await sessionServer.addPin({
      deviceId: "iphone-16-pro",
      x: 48,
      y: 40,
      selector: "a#login-link",
      note: "Make sign-in button full width on mobile",
    });

    const draftRes = await mcpClient.callTool({
      name: "get_user_pins",
      arguments: { deviceId: "iphone-16-pro" },
    });
    const draftPayload = JSON.parse(
      (draftRes.content as Array<{ text?: string }>)[0]!.text!,
    ) as { count: number };
    expect(draftPayload.count).toBe(0);

    const batch = sessionServer.submitPinBatch();
    expect(batch?.count).toBe(1);

    const res = await mcpClient.callTool({
      name: "get_user_pins",
      arguments: {
        deviceId: "iphone-16-pro",
      },
    });

    expect(res.isError).toBeFalsy();
    const blocks = res.content as Array<{ type: string; text?: string }>;
    const payload = JSON.parse(blocks[0]!.text!) as {
      activeSession: boolean;
      count: number;
      batches: Array<{ batchId: string; count: number }>;
      pins: Array<{
        id: string;
        deviceId: string;
        selector: string;
        note: string;
        status: string;
      }>;
    };

    expect(payload.activeSession).toBe(true);
    expect(payload.count).toBe(1);
    expect(payload.batches).toHaveLength(1);
    expect(payload.pins[0]?.status).toBe("submitted");
    expect(payload.pins[0]?.deviceId).toBe("iphone-16-pro");
    expect(payload.pins[0]?.selector).toBe("a#login-link");
    expect(payload.pins[0]?.note).toBe(
      "Make sign-in button full width on mobile",
    );
  });

  it("executes agentic_visual_audit and returns structured findings + PNG image blocks", async () => {
    const res = await mcpClient.callTool({
      name: "agentic_visual_audit",
      arguments: {
        deviceIds: ["iphone-16-pro"],
      },
    });
    expect(res.isError).toBeFalsy();
    const blocks = res.content as Array<{ type: string; text?: string; mimeType?: string }>;
    expect(blocks[0]?.type).toBe("text");
    const parsed = JSON.parse(blocks[0]!.text!) as {
      totalDefects: number;
      devices: Array<{ deviceId: string; passed: boolean }>;
    };
    expect(parsed.devices).toHaveLength(1);
    expect(parsed.devices[0]?.deviceId).toBe("iphone-16-pro");
  }, 30_000);

  it(
    "propagates cookies and localStorage across device contexts via sync_auth (from sourceDeviceId and storageStatePath)",
    async () => {
      // Before sync_auth, WebKit iPhone 16 Pro has no session cookies
      const beforeState =
        await sessionServer.getDeviceStorageState("iphone-16-pro");
      expect(beforeState.cookies).toHaveLength(0);

      // 1. Sync from logged-in Chromium Galaxy S24 Ultra -> WebKit iPhone 16 Pro
      const syncRes = await mcpClient.callTool({
        name: "sync_auth",
        arguments: {
          sourceDeviceId: "galaxy-s24-ultra",
          reloadPages: true,
        },
      });

      expect(syncRes.isError).toBeFalsy();
      const syncBlocks = syncRes.content as Array<{
        type: string;
        text?: string;
      }>;
      const syncPayload = JSON.parse(syncBlocks[0]!.text!) as {
        source: string;
        syncedDeviceIds: string[];
        cookieCount: number;
        localStorageEntryCount: number;
      };

      expect(syncPayload.source).toBe("galaxy-s24-ultra");
      expect(syncPayload.syncedDeviceIds).toEqual([
        "iphone-16-pro",
        "galaxy-s24-ultra",
      ]);
      expect(syncPayload.cookieCount).toBeGreaterThanOrEqual(1);
      expect(syncPayload.localStorageEntryCount).toBeGreaterThanOrEqual(1);

      const afterIphoneState =
        await sessionServer.getDeviceStorageState("iphone-16-pro");
      expect(
        afterIphoneState.cookies.some(
          (c) => c.name === "vp_session" && c.value === "auth-token-xyz",
        ),
      ).toBe(true);
      expect(
        afterIphoneState.origins.some((o) =>
          o.localStorage.some(
            (item) =>
              item.name === "vp_account" &&
              item.value === "alice@virtualphones.dev",
          ),
        ),
      ).toBe(true);

      // 2. Sync from a Playwright storageState JSON file on disk
      const parsedBase = new URL(baseUrl);
      const storageStateFile = path.join(tempDir, "custom-auth.json");
      await writeFile(
        storageStateFile,
        JSON.stringify(
          {
            cookies: [
              {
                name: "vp_file_token",
                value: "from-json-999",
                domain: parsedBase.hostname,
                path: "/",
                expires: -1,
                httpOnly: true,
                secure: false,
                sameSite: "Lax",
              },
            ],
            origins: [
              {
                origin: parsedBase.origin,
                localStorage: [{ name: "vp_role", value: "admin" }],
              },
            ],
          },
          null,
          2,
        ),
        "utf8",
      );

      const fileSyncRes = await mcpClient.callTool({
        name: "sync_auth",
        arguments: {
          storageStatePath: storageStateFile,
          reloadPages: true,
        },
      });
      expect(fileSyncRes.isError).toBeFalsy();

      const afterFileSyncIphone =
        await sessionServer.getDeviceStorageState("iphone-16-pro");
      expect(
        afterFileSyncIphone.cookies.some(
          (c) => c.name === "vp_file_token" && c.value === "from-json-999",
        ),
      ).toBe(true);
      expect(
        afterFileSyncIphone.origins.some((o) =>
          o.localStorage.some(
            (item) => item.name === "vp_role" && item.value === "admin",
          ),
        ),
      ).toBe(true);
    },
    30_000,
  );
});
