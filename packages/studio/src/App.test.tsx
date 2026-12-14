import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  App,
  STUDIO_PORT,
  parseStudioClientMessage,
  serializeEngineServerMessage,
  type EngineServerMessage,
  type SocketLike,
  type StudioClientMessage,
} from "./index.js";

class MockStudioWebSocket implements SocketLike {
  public readyState = 0;
  public onopen: ((ev: Event) => void) | null = null;
  public onmessage: ((ev: MessageEvent<string>) => void) | null = null;
  public onclose: ((ev: CloseEvent) => void) | null = null;
  public onerror: ((ev: Event) => void) | null = null;
  public readonly sentMessages: StudioClientMessage[] = [];

  public open(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  public emitServerMessage(message: EngineServerMessage): void {
    const raw = serializeEngineServerMessage(message);
    this.onmessage?.(new MessageEvent("message", { data: raw }));
  }

  public send(data: string): void {
    this.sentMessages.push(parseStudioClientMessage(data));
  }

  public close(): void {
    this.readyState = 3;
  }
}

afterEach(() => {
  cleanup();
});

describe("virtualphones Studio UI", () => {
  it("exports port 4444, defaults to fast 3-device preset with safe areas off, and expands to all 15 devices on click", () => {
    expect(STUDIO_PORT).toBe(4444);

    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    expect(
      screen.getByRole("heading", { name: "virtualphones Studio" }),
    ).toBeDefined();

    // Fast 3-device default preset is active on first load
    expect(screen.getByTestId("device-card-iphone-16-pro")).toBeDefined();
    expect(screen.getByTestId("device-card-galaxy-s24-ultra")).toBeDefined();
    expect(screen.getByTestId("device-card-macbook-air-13")).toBeDefined();
    expect(screen.queryByTestId("device-card-iphone-se")).toBeNull();

    // Safe areas are hidden by default for a clean 1:1 preview
    expect(
      screen.queryByTestId("safe-area-guide-iphone-16-pro"),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Safe Areas" }));
    expect(screen.getByTestId("safe-area-guide-iphone-16-pro")).toBeDefined();

    // Clicking All (15) activates all 15 devices
    fireEvent.click(screen.getByTestId("filter-all"));
    expect(screen.getByRole("heading", { name: "Phones" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Tablets" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Monitors" })).toBeDefined();
    expect(screen.getByTestId("device-card-iphone-se")).toBeDefined();
    expect(screen.getByTestId("device-card-ipad-pro-13-landscape")).toBeDefined();
    expect(screen.getByTestId("device-card-ultrawide-34")).toBeDefined();
  });

  it("forwards viewport clicks, synced input toggle, pin comments, and renders live AI cursor overlays", () => {
    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    act(() => {
      mockSocket.open();
    });

    expect(mockSocket.sentMessages[0]).toEqual({ type: "session:hello" });

    // Toggle Sync Input
    fireEvent.click(screen.getByTestId("toggle-sync-input"));
    expect(mockSocket.sentMessages).toContainEqual({
      type: "session:set_sync_input",
      enabled: true,
    });

    // Click inside iPhone 16 Pro viewport -> forwards input:click
    const iphoneViewport = screen.getByTestId("device-viewport-iphone-16-pro");
    fireEvent.click(iphoneViewport, { clientX: 120, clientY: 200 });
    expect(mockSocket.sentMessages).toContainEqual({
      type: "input:click",
      deviceId: "iphone-16-pro",
      x: 120,
      y: 200,
    });

    // Enable Pin Comment mode, click viewport -> sends pin:inspect, receives pin:inspected, saves pin
    fireEvent.click(screen.getByTestId("toggle-pin-mode"));
    fireEvent.click(iphoneViewport, { clientX: 90, clientY: 160 });

    const inspectMsg = mockSocket.sentMessages.find(
      (m): m is Extract<StudioClientMessage, { type: "pin:inspect" }> =>
        m.type === "pin:inspect",
    );
    expect(inspectMsg).toBeDefined();

    act(() => {
      mockSocket.emitServerMessage({
        type: "pin:inspected",
        requestId: inspectMsg!.requestId,
        deviceId: "iphone-16-pro",
        x: 90,
        y: 160,
        selector: "button#hero-cta.primary",
        tagName: "button",
        textPreview: "Start Trial",
      });
    });

    const composer = screen.getByTestId("pin-composer-iphone-16-pro");
    const noteInput = within(composer).getByLabelText("Issue Note");
    fireEvent.change(noteInput, {
      target: { value: "Hero CTA clips on narrow screens" },
    });
    fireEvent.submit(composer);

    expect(mockSocket.sentMessages).toContainEqual({
      type: "pin:add",
      deviceId: "iphone-16-pro",
      x: 90,
      y: 160,
      selector: "button#hero-cta.primary",
      note: "Hero CTA clips on narrow screens",
    });

    // Server broadcasts pin:added + ai:cursor_updated
    act(() => {
      mockSocket.emitServerMessage({
        type: "pin:added",
        pin: {
          id: "pin-abc",
          deviceId: "iphone-16-pro",
          selector: "button#hero-cta.primary",
          x: 90,
          y: 160,
          note: "Hero CTA clips on narrow screens",
          timestamp: 1730000001000,
          kind: "pin",
          status: "draft",
          source: "human",
        },
      });

      mockSocket.emitServerMessage({
        type: "ai:cursor_updated",
        cursor: {
          deviceId: "iphone-16-pro",
          x: 200,
          y: 350,
          action: "click",
          label: "AI • Testing CTA",
          visible: true,
          updatedAt: 1730000002000,
        },
      });
    });

    expect(screen.getByTestId("pin-marker-pin-abc")).toBeDefined();
    expect(screen.getByTestId("drawer-pin-pin-abc")).toBeDefined();

    const aiCursorOverlay = screen.getByTestId("ai-cursor-iphone-16-pro");
    expect(aiCursorOverlay.textContent).toContain("AI • Testing CTA");
  });

  it("toggles presets, categories, and individual devices via WebSocket session messages", () => {
    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    act(() => {
      mockSocket.open();
    });

    // Mobile Pair (2) preset sends session:set_devices
    fireEvent.click(screen.getByTestId("preset-mobile-pair"));
    expect(mockSocket.sentMessages).toContainEqual({
      type: "session:set_devices",
      deviceIds: ["iphone-16-pro", "galaxy-s24-ultra"],
    });
    expect(screen.queryByTestId("device-card-macbook-air-13")).toBeNull();

    // Open Pick Devices popover and toggle on iPhone SE
    fireEvent.click(screen.getByTestId("toggle-device-picker"));
    expect(screen.getByTestId("device-picker-popover")).toBeDefined();

    fireEvent.click(screen.getByTestId("device-toggle-iphone-se"));
    expect(mockSocket.sentMessages).toContainEqual({
      type: "session:toggle_device",
      deviceId: "iphone-se",
      enabled: true,
    });
    expect(screen.getByTestId("device-card-iphone-se")).toBeDefined();

    // Toggle Phones category OFF -> all phones removed
    fireEvent.click(screen.getByTestId("filter-phone"));
    expect(screen.queryByTestId("device-card-iphone-16-pro")).toBeNull();
    expect(screen.queryByTestId("device-card-iphone-se")).toBeNull();
  });

  it("renders 1:1 iOS status bar & Safari bar on iPhone 16 Pro and classic full-width Safari bar on iPhone SE", () => {
    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    act(() => {
      mockSocket.open();
    });

    // Enable All so both iPhone 16 Pro and iPhone SE are rendered
    fireEvent.click(screen.getByTestId("filter-all"));

    const ip16Status = screen.getByTestId("ios-status-bar-iphone-16-pro");
    const ipSeStatus = screen.getByTestId("ios-status-bar-iphone-se");
    expect(ip16Status.textContent).toContain("9:41");
    expect(ipSeStatus.textContent).toContain("9:41");

    const ip16Safari = screen.getByTestId("ios-safari-bar-iphone-16-pro");
    const ipSeSafari = screen.getByTestId("ios-safari-bar-iphone-se");
    expect(ip16Safari.getAttribute("data-collapsed")).toBe("false");
    expect(ipSeSafari.getAttribute("data-collapsed")).toBe("false");
    // iPhone SE uses classic full-width bar (width: 100%, no floating capsule)
    expect(ipSeSafari.style.width).toBe("100%");
    expect(ipSeSafari.className).toContain("inset-x-0");

    // Clicking Dynamic Island toggles Quick-Inspect card without triggering a viewport click
    const clicksBefore = mockSocket.sentMessages.filter(
      (m) => m.type === "input:click",
    ).length;
    const dynamicIsland = screen.getByTestId("dynamic-island-iphone-16-pro");
    fireEvent.click(dynamicIsland);

    const inspectCard = screen.getByTestId(
      "dynamic-island-inspect-iphone-16-pro",
    );
    expect(inspectCard.textContent).toContain("402×874");
    expect(inspectCard.textContent).toContain("DPR 3x");
    expect(inspectCard.textContent).toContain("safe-area-inset-top: 59px");
    expect(inspectCard.textContent).toContain("bottom: 34px");
    expect(inspectCard.textContent).toContain("webkit");

    const clicksAfter = mockSocket.sentMessages.filter(
      (m) => m.type === "input:click",
    ).length;
    expect(clicksAfter).toBe(clicksBefore);

    // Close Quick-Inspect and emit AI cursor activity -> Dynamic Island shows Live Activity pill
    fireEvent.click(dynamicIsland);
    expect(
      screen.queryByTestId("dynamic-island-inspect-iphone-16-pro"),
    ).toBeNull();

    act(() => {
      mockSocket.emitServerMessage({
        type: "ai:cursor_updated",
        cursor: {
          deviceId: "iphone-16-pro",
          x: 150,
          y: 300,
          action: "click",
          label: "AI • Tapping Checkout",
          visible: true,
          updatedAt: Date.now(),
        },
      });
    });

    const aiPill = screen.getByTestId("dynamic-island-ai-iphone-16-pro");
    expect(aiPill.textContent).toContain("AI • Tapping Checkout");

    // Scroll down collapses Safari bar; scroll up restores it
    const ip16Viewport = screen.getByTestId("device-viewport-iphone-16-pro");
    fireEvent.wheel(ip16Viewport, { deltaY: 120 });
    expect(ip16Safari.getAttribute("data-collapsed")).toBe("true");

    fireEvent.wheel(ip16Viewport, { deltaY: -120 });
    expect(ip16Safari.getAttribute("data-collapsed")).toBe("false");
  });

  it("supports Focus Mode, multi-tool annotation geometry, batched Confirm & Send, and Agentic AI mode", () => {
    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    act(() => {
      mockSocket.open();
    });

    // 1. Focus Mode: enter, switch device, capture screenshot, exit on Escape
    fireEvent.click(screen.getByTestId("focus-device-iphone-16-pro"));
    expect(screen.getByTestId("focus-mode-view")).toBeDefined();

    fireEvent.click(screen.getByTestId("capture-viewport-png"));
    expect(
      mockSocket.sentMessages.some(
        (m) =>
          m.type === "session:capture_screenshot" &&
          m.deviceId === "iphone-16-pro" &&
          m.mode === "viewport",
      ),
    ).toBe(true);

    fireEvent.click(screen.getByTestId("focus-switch-galaxy-s24-ultra"));
    expect(
      screen.getByTestId("device-viewport-galaxy-s24-ultra"),
    ).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("focus-mode-view")).toBeNull();

    // 2. Multi-tool annotation (Region Box drag) -> stages as draft -> Confirm & Send Batch
    fireEvent.click(screen.getByTestId("toggle-pin-mode"));
    expect(screen.getByTestId("annotation-tool-palette")).toBeDefined();
    fireEvent.click(screen.getByTestId("tool-region"));

    const vp = screen.getByTestId("device-viewport-iphone-16-pro");
    fireEvent.mouseDown(vp, { clientX: 20, clientY: 30 });
    fireEvent.mouseMove(vp, { clientX: 120, clientY: 110 });
    fireEvent.mouseUp(vp, { clientX: 120, clientY: 110 });

    const shapeForm = screen.getByTestId("shape-composer-iphone-16-pro");
    fireEvent.change(within(shapeForm).getByLabelText("Annotation Note"), {
      target: { value: "Crushed card layout" },
    });
    fireEvent.submit(shapeForm);

    const addRegionMsg = mockSocket.sentMessages.find(
      (m) => m.type === "pin:add" && m.kind === "region",
    );
    expect(addRegionMsg).toBeDefined();

    act(() => {
      mockSocket.emitServerMessage({
        type: "pin:added",
        pin: {
          id: "pin-region-1",
          deviceId: "iphone-16-pro",
          selector: "div.card",
          x: 20,
          y: 30,
          width: 100,
          height: 80,
          kind: "region",
          status: "draft",
          source: "human",
          note: "Crushed card layout",
          timestamp: Date.now(),
        },
      });
    });

    fireEvent.click(screen.getByTestId("confirm-send-batch-btn"));
    expect(screen.getByTestId("batch-confirm-summary").textContent).toContain(
      "1 annotation across 1 screen",
    );
    fireEvent.click(screen.getByTestId("confirm-send-batch-execute"));
    expect(mockSocket.sentMessages).toContainEqual({
      type: "session:submit_pin_batch",
    });

    // 3. Agentic AI mode switcher triggers session:run_agentic_audit, Overlays toggle hides markers, Clear AI removes only AI pins
    fireEvent.click(screen.getByTestId("mode-agentic"));
    expect(mockSocket.sentMessages).toContainEqual({
      type: "session:run_agentic_audit",
    });

    act(() => {
      mockSocket.emitServerMessage({
        type: "pin:added",
        pin: {
          id: "ai-pin-1",
          deviceId: "iphone-16-pro",
          selector: "header",
          x: 0,
          y: 0,
          width: 300,
          height: 44,
          kind: "region",
          status: "ai-detected",
          source: "ai",
          note: "#1 [safe-area-occlusion] Occluded",
          timestamp: Date.now(),
        },
      });
    });
    expect(screen.getByTestId("pin-marker-ai-pin-1")).toBeDefined();

    // Toggle Overlays OFF -> markers hidden on canvas while Review Queue keeps them
    fireEvent.click(screen.getByTestId("toggle-overlays"));
    expect(screen.queryByTestId("pin-marker-ai-pin-1")).toBeNull();
    expect(screen.getByTestId("drawer-pin-ai-pin-1")).toBeDefined();

    // Toggle Overlays ON -> marker visible again
    fireEvent.click(screen.getByTestId("toggle-overlays"));
    expect(screen.getByTestId("pin-marker-ai-pin-1")).toBeDefined();

    // Clear AI removes AI pin but keeps human pin
    fireEvent.click(screen.getByTestId("clear-ai-pins-btn"));
    expect(screen.queryByTestId("drawer-pin-ai-pin-1")).toBeNull();
    expect(screen.getByTestId("drawer-pin-pin-region-1")).toBeDefined();

    // DeviceFrame card header quick-actions (Shot + Reload)
    fireEvent.click(screen.getByTestId("screenshot-device-iphone-16-pro"));
    expect(
      mockSocket.sentMessages.some(
        (m) =>
          m.type === "session:capture_screenshot" &&
          m.deviceId === "iphone-16-pro",
      ),
    ).toBe(true);
    fireEvent.click(screen.getByTestId("reload-device-iphone-16-pro"));
    expect(
      mockSocket.sentMessages.some(
        (m) => m.type === "input:navigate" && m.deviceId === "iphone-16-pro",
      ),
    ).toBe(true);
  });

});
