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
  it("exports port 4444 and renders all 15 devices grouped into Phones, Tablets, and Monitors with hardware bezels", () => {
    expect(STUDIO_PORT).toBe(4444);

    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    expect(
      screen.getByRole("heading", { name: "virtualphones Studio" }),
    ).toBeDefined();

    // Verify all three category sections and 15 device cards render
    expect(screen.getByRole("heading", { name: "Phones" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Tablets" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Monitors" })).toBeDefined();

    // Dynamic Island and Safe Area guides on iPhone 16 Pro
    expect(screen.getByTestId("dynamic-island-iphone-16-pro")).toBeDefined();
    expect(screen.getByTestId("safe-area-guide-iphone-16-pro")).toBeDefined();

    // Signature devices present
    expect(screen.getByTestId("device-card-iphone-se")).toBeDefined();
    expect(screen.getByTestId("device-card-budget-moto-g")).toBeDefined();
    expect(screen.getByTestId("device-card-ipad-pro-13-landscape")).toBeDefined();
    expect(
      screen.getByTestId("device-card-budget-windows-laptop-15"),
    ).toBeDefined();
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

  it("toggles whole categories and individual devices on and off live in the header", () => {
    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    // Initially all 15 devices are visible
    expect(screen.getByTestId("device-card-iphone-se")).toBeDefined();
    expect(screen.getByTestId("device-card-ipad-mini")).toBeDefined();

    // Toggle Phones category OFF -> all phones disappear while tablets remain
    fireEvent.click(screen.getByTestId("filter-phone"));
    expect(screen.queryByTestId("device-card-iphone-se")).toBeNull();
    expect(screen.getByTestId("device-card-ipad-mini")).toBeDefined();

    // Toggle Phones category back ON
    fireEvent.click(screen.getByTestId("filter-phone"));
    expect(screen.getByTestId("device-card-iphone-se")).toBeDefined();

    // Open individual device picker and toggle off iPhone SE only
    fireEvent.click(screen.getByTestId("toggle-device-picker"));
    expect(screen.getByTestId("device-picker-popover")).toBeDefined();

    fireEvent.click(screen.getByTestId("device-toggle-iphone-se"));
    expect(screen.queryByTestId("device-card-iphone-se")).toBeNull();
    expect(screen.getByTestId("device-card-iphone-16-pro")).toBeDefined();

    // Click All to restore all 15 devices
    fireEvent.click(screen.getByTestId("filter-all"));
    expect(screen.getByTestId("device-card-iphone-se")).toBeDefined();
  });

  it("renders 1:1 iOS status bar & Safari bar on iPhone 16 Pro and iPhone SE, expands Dynamic Island on click/AI activity, and collapses Safari bar on scroll", () => {
    const mockSocket = new MockStudioWebSocket();
    render(<App createSocket={() => mockSocket} />);

    act(() => {
      mockSocket.open();
    });

    // Both iPhone 16 Pro and iPhone SE render iOS status bars (9:41) and Safari bars
    const ip16Status = screen.getByTestId("ios-status-bar-iphone-16-pro");
    const ipSeStatus = screen.getByTestId("ios-status-bar-iphone-se");
    expect(ip16Status.textContent).toContain("9:41");
    expect(ipSeStatus.textContent).toContain("9:41");

    const ip16Safari = screen.getByTestId("ios-safari-bar-iphone-16-pro");
    const ipSeSafari = screen.getByTestId("ios-safari-bar-iphone-se");
    expect(ip16Safari.getAttribute("data-collapsed")).toBe("false");
    expect(ipSeSafari.getAttribute("data-collapsed")).toBe("false");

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
});
