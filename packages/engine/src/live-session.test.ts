import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  EngineServerMessageSchema,
  LiveWallSessionServer,
  StudioClientMessageSchema,
  UserPinSchema,
  getDeviceById,
  parseEngineServerMessage,
  parseStudioClientMessage,
  serializeStudioClientMessage,
  type EngineServerMessage,
} from "./index.js";

const INTERACTIVE_FIXTURE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Live Session Fixture</title>
    <style>
      body { margin: 0; padding: 20px; font-family: sans-serif; }
      #action-btn {
        width: 180px;
        height: 56px;
        font-size: 16px;
        background: #0f172a;
        color: #fff;
        border: none;
        border-radius: 8px;
      }
    </style>
  </head>
  <body>
    <button id="action-btn" type="button" onclick="window.__clicks = (window.__clicks || 0) + 1; this.textContent = 'Clicks: ' + window.__clicks;">
      Clicks: 0
    </button>
  </body>
</html>`;

describe("WebSocket protocol schemas & strict Studio boundary", () => {
  it("validates client and server WebSocket messages strictly with zod", () => {
    const clickRaw = serializeStudioClientMessage({
      type: "input:click",
      deviceId: "iphone-16-pro",
      x: 120,
      y: 240,
    });
    const parsedClick = parseStudioClientMessage(clickRaw);
    expect(parsedClick.type).toBe("input:click");

    // Rejects unknown properties
    expect(
      StudioClientMessageSchema.safeParse({
        type: "input:click",
        deviceId: "iphone-16-pro",
        x: 10,
        y: 20,
        extra: true,
      }).success,
    ).toBe(false);

    // Validates UserPinSchema & server message round-trip
    const validPin = UserPinSchema.parse({
      id: "pin-1",
      deviceId: "iphone-16-pro",
      selector: "button#action-btn",
      x: 80,
      y: 45,
      note: "Increase horizontal padding on mobile",
      timestamp: 1730000000000,
    });
    expect(
      EngineServerMessageSchema.safeParse({
        type: "pin:added",
        pin: validPin,
      }).success,
    ).toBe(true);
  });

  it("enforces that packages/studio never imports playwright, sharp, fs, or child_process", async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const studioRoot = path.resolve(here, "../../studio");

    async function collectSourceFiles(dir: string): Promise<string[]> {
      const entries = await readdir(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        if (entry.name === "node_modules" || entry.name === "dist") {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...(await collectSourceFiles(full)));
        } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    }

    const files = await collectSourceFiles(studioRoot);
    expect(files.length).toBeGreaterThan(0);

    const forbiddenPattern =
      /from\s+["'](playwright|sharp|node:fs|fs|fs\/promises|node:fs\/promises|node:child_process|child_process)["']|require\(\s*["'](playwright|sharp|node:fs|fs|node:child_process|child_process)["']\s*\)/;

    for (const file of files) {
      const source = await readFile(file, "utf8");
      expect(
        forbiddenPattern.test(source),
        `Forbidden Node/Playwright import found in ${file}`,
      ).toBe(false);
    }
  });
});

describe("LiveWallSessionServer streaming, synced input, pins, and AI cursor", () => {
  let httpServer: http.Server;
  let fixtureUrl: string;
  let sessionServer: LiveWallSessionServer;

  beforeAll(async () => {
    httpServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(INTERACTIVE_FIXTURE_HTML);
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (httpServer.address() as AddressInfo).port;
    fixtureUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (sessionServer) {
      await sessionServer.close();
    }
    await new Promise<void>((resolve, reject) => {
      httpServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it(
    "streams frames from Chromium and WebKit, forwards synced clicks, inspects/stores pins, and broadcasts AI cursor state",
    async () => {
      const iphone16 = getDeviceById("iphone-16-pro")!;
      const s24Ultra = getDeviceById("galaxy-s24-ultra")!;

      sessionServer = new LiveWallSessionServer({
        targetUrl: fixtureUrl,
        port: 0,
        devices: [iphone16, s24Ultra],
        webkitPollIntervalMs: 200,
      });

      const { wsUrl } = await sessionServer.start();
      const received: EngineServerMessage[] = [];

      const client = new WebSocket(wsUrl);
      client.on("message", (data) => {
        const msg = parseEngineServerMessage(data.toString("utf8"));
        received.push(msg);
      });

      await new Promise<void>((resolve, reject) => {
        client.once("open", () => resolve());
        client.once("error", (err) => reject(err));
      });

      const waitForMessage = async <T extends EngineServerMessage["type"]>(
        predicate: (msg: EngineServerMessage) => msg is Extract<EngineServerMessage, { type: T }>,
        timeoutMs = 10_000,
      ): Promise<Extract<EngineServerMessage, { type: T }>> => {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const match = received.find(predicate);
          if (match) {
            return match;
          }
          await new Promise((r) => setTimeout(r, 40));
        }
        throw new Error(`Timed out waiting for WebSocket message`);
      };

      // Initial state + frames for both WebKit and Chromium devices
      const stateMsg = await waitForMessage<"session:state">(
        (m): m is Extract<EngineServerMessage, { type: "session:state" }> =>
          m.type === "session:state",
      );
      expect(stateMsg.state.activeDeviceIds).toEqual([
        "iphone-16-pro",
        "galaxy-s24-ultra",
      ]);

      await waitForMessage<"device:frame">(
        (m): m is Extract<EngineServerMessage, { type: "device:frame" }> =>
          m.type === "device:frame" && m.deviceId === "iphone-16-pro",
      );
      await waitForMessage<"device:frame">(
        (m): m is Extract<EngineServerMessage, { type: "device:frame" }> =>
          m.type === "device:frame" && m.deviceId === "galaxy-s24-ultra",
      );

      // Enable Sync Input and click button at (60, 45)
      client.send(
        serializeStudioClientMessage({
          type: "session:set_sync_input",
          enabled: true,
        }),
      );
      await waitForMessage<"session:sync_input_changed">(
        (m): m is Extract<
          EngineServerMessage,
          { type: "session:sync_input_changed" }
        > => m.type === "session:sync_input_changed" && m.enabled === true,
      );

      client.send(
        serializeStudioClientMessage({
          type: "input:click",
          deviceId: "iphone-16-pro",
          x: 60,
          y: 45,
        }),
      );

      // Inspect element selector at (60, 45) via pin:inspect
      client.send(
        serializeStudioClientMessage({
          type: "pin:inspect",
          requestId: "req-1",
          deviceId: "galaxy-s24-ultra",
          x: 60,
          y: 45,
        }),
      );

      const inspectedMsg = await waitForMessage<"pin:inspected">(
        (m): m is Extract<EngineServerMessage, { type: "pin:inspected" }> =>
          m.type === "pin:inspected" && m.requestId === "req-1",
      );
      expect(inspectedMsg.selector).toBe("button#action-btn");
      expect(inspectedMsg.textPreview).toContain("Clicks: 1");

      // Add pin over WebSocket and verify session pin storage
      client.send(
        serializeStudioClientMessage({
          type: "pin:add",
          deviceId: "iphone-16-pro",
          x: 60,
          y: 45,
          note: "Button label spacing check",
        }),
      );

      const pinAddedMsg = await waitForMessage<"pin:added">(
        (m): m is Extract<EngineServerMessage, { type: "pin:added" }> =>
          m.type === "pin:added",
      );
      expect(pinAddedMsg.pin.selector).toBe("button#action-btn");
      expect(pinAddedMsg.pin.note).toBe("Button label spacing check");
      expect(sessionServer.getPins()).toHaveLength(1);

      // Broadcast AI Ghost Cursor update
      sessionServer.updateAiCursor({
        deviceId: "iphone-16-pro",
        x: 100,
        y: 220,
        action: "click",
        label: "AI • Inspect CTA",
        visible: true,
      });

      const cursorMsg = await waitForMessage<"ai:cursor_updated">(
        (m): m is Extract<EngineServerMessage, { type: "ai:cursor_updated" }> =>
          m.type === "ai:cursor_updated",
      );
      expect(cursorMsg.cursor.deviceId).toBe("iphone-16-pro");
      expect(cursorMsg.cursor.label).toBe("AI • Inspect CTA");
      expect(sessionServer.getAiCursors()).toHaveLength(1);

      // Dynamically disable iphone-16-pro via session:toggle_device -> only galaxy-s24-ultra remains active
      client.send(
        serializeStudioClientMessage({
          type: "session:toggle_device",
          deviceId: "iphone-16-pro",
          enabled: false,
        }),
      );
      const shrunkMsg = await waitForMessage<"session:devices_changed">(
        (m): m is Extract<
          EngineServerMessage,
          { type: "session:devices_changed" }
        > =>
          m.type === "session:devices_changed" &&
          m.activeDeviceIds.length === 1,
      );
      expect(shrunkMsg.activeDeviceIds).toEqual(["galaxy-s24-ultra"]);
      expect(sessionServer.getActiveDeviceIds()).toEqual(["galaxy-s24-ultra"]);

      // Re-enable both via session:set_devices
      client.send(
        serializeStudioClientMessage({
          type: "session:set_devices",
          deviceIds: ["iphone-16-pro", "galaxy-s24-ultra"],
        }),
      );
      const restoredMsg = await waitForMessage<"session:devices_changed">(
        (m): m is Extract<
          EngineServerMessage,
          { type: "session:devices_changed" }
        > =>
          m.type === "session:devices_changed" &&
          m.activeDeviceIds.length === 2,
      );
      expect(restoredMsg.activeDeviceIds).toEqual([
        "iphone-16-pro",
        "galaxy-s24-ultra",
      ]);

      // Draft-vs-submitted batching: draft pins are hidden from mcp:get_pins until session:submit_pin_batch
      client.send(
        serializeStudioClientMessage({
          type: "pin:add",
          deviceId: "iphone-16-pro",
          x: 20,
          y: 30,
          width: 80,
          height: 40,
          kind: "region",
          selector: "main",
          note: "Header region overlaps card",
        }),
      );
      const addedDraft = await waitForMessage(
        (m): m is Extract<EngineServerMessage, { type: "pin:added" }> =>
          m.type === "pin:added" && m.pin.note === "Header region overlaps card",
      );
      expect(addedDraft.pin.status).toBe("draft");
      expect(addedDraft.pin.kind).toBe("region");
      expect(addedDraft.pin.width).toBe(80);

      client.send(
        serializeStudioClientMessage({
          type: "mcp:get_pins",
          requestId: "req-before-batch",
        }),
      );
      const beforeBatch = await waitForMessage(
        (m): m is Extract<EngineServerMessage, { type: "mcp:pins_result" }> =>
          m.type === "mcp:pins_result" && m.requestId === "req-before-batch",
      );
      expect(
        beforeBatch.pins.some((p) => p.note === "Header region overlaps card"),
      ).toBe(false);

      client.send(
        serializeStudioClientMessage({
          type: "session:submit_pin_batch",
        }),
      );
      const batchMsg = await waitForMessage(
        (m): m is Extract<EngineServerMessage, { type: "pin:batch_submitted" }> =>
          m.type === "pin:batch_submitted",
      );
      expect(batchMsg.batch.count).toBeGreaterThanOrEqual(1);

      client.send(
        serializeStudioClientMessage({
          type: "mcp:get_pins",
          requestId: "req-after-batch",
        }),
      );
      const afterBatch = await waitForMessage(
        (m): m is Extract<EngineServerMessage, { type: "mcp:pins_result" }> =>
          m.type === "mcp:pins_result" && m.requestId === "req-after-batch",
      );
      expect(
        afterBatch.pins.some(
          (p) => p.note === "Header region overlaps card" && p.status === "submitted",
        ),
      ).toBe(true);

      // Capture screenshot returns valid PNG
      client.send(
        serializeStudioClientMessage({
          type: "session:capture_screenshot",
          requestId: "shot-1",
          deviceId: "iphone-16-pro",
          mode: "viewport",
        }),
      );
      const shotMsg = await waitForMessage(
        (m): m is Extract<EngineServerMessage, { type: "session:screenshot_captured" }> =>
          m.type === "session:screenshot_captured" && m.requestId === "shot-1",
      );
      expect(shotMsg.dataBase64.length).toBeGreaterThan(100);

      // Agentic audit creates ai-detected annotations
      const auditRes = await sessionServer.runAgenticAudit(["iphone-16-pro"]);
      expect(auditRes.devices).toHaveLength(1);
      expect(Array.isArray(auditRes.annotations)).toBe(true);

      client.close();
      await sessionServer.close();
    },
    60_000,
  );
});
