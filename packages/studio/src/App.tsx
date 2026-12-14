import type { DeviceCategory, DeviceProfile } from "@virtualphones/engine/devices";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type WheelEvent,
} from "react";
import { DeviceFrame } from "./components/DeviceFrame.js";
import {
  useStudioSocket,
  type UseStudioSocketOptions,
} from "./hooks/useStudioSocket.js";

export type CategoryFilter = "all" | DeviceCategory;

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 1.75;
const ZOOM_STEP = 0.15;

export function App(socketOptions: UseStudioSocketOptions = {}) {
  const studio = useStudioSocket(socketOptions);

  const [urlInput, setUrlInput] = useState<string>(studio.targetUrl);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [pinMode, setPinMode] = useState<boolean>(false);
  const [showSafeAreas, setShowSafeAreas] = useState<boolean>(true);
  const [showPinsDrawer, setShowPinsDrawer] = useState<boolean>(true);
  const [focusedDeviceId, setFocusedDeviceId] = useState<string>("iphone-16-pro");
  const [quickTypeText, setQuickTypeText] = useState<string>("");

  // Canvas Zoom & Pan State
  const [zoom, setZoom] = useState<number>(0.85);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const isPanningRef = useRef<boolean>(false);
  const panOriginRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ startX: 0, startY: 0, originX: 0, originY: 0 });

  useEffect(() => {
    setUrlInput(studio.targetUrl);
  }, [studio.targetUrl]);

  const groupedDevices = useMemo(() => {
    const groups: Record<DeviceCategory, DeviceProfile[]> = {
      phone: [],
      tablet: [],
      monitor: [],
    };
    for (const device of studio.devices) {
      groups[device.category].push(device);
    }
    return groups;
  }, [studio.devices]);

  const pinsByDevice = useMemo(() => {
    const map: Record<string, typeof studio.pins> = {};
    for (const pin of studio.pins) {
      if (!map[pin.deviceId]) {
        map[pin.deviceId] = [];
      }
      map[pin.deviceId]!.push(pin);
    }
    return map;
  }, [studio.pins]);

  const handleNavigateSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) {
      return;
    }
    const normalized = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    setUrlInput(normalized);
    studio.navigate(normalized);
  };

  const handleQuickTypeSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!quickTypeText) {
      return;
    }
    studio.sendType(focusedDeviceId, { text: quickTypeText });
    setQuickTypeText("");
  };

  const clampZoom = (nextZoom: number): number =>
    Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom)) * 100) / 100;

  const handleCanvasWheel = (event: WheelEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.08 : -0.08;
      setZoom((z) => clampZoom(z + delta));
    }
  };

  const handleCanvasMouseDown = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (
      event.button !== 0 ||
      target.closest("article") ||
      target.closest("button") ||
      target.closest("input") ||
      target.closest("form")
    ) {
      return;
    }
    isPanningRef.current = true;
    panOriginRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
    };
  };

  const handleCanvasMouseMove = (event: MouseEvent<HTMLElement>) => {
    if (!isPanningRef.current) {
      return;
    }
    const dx = event.clientX - panOriginRef.current.startX;
    const dy = event.clientY - panOriginRef.current.startY;
    setPan({
      x: panOriginRef.current.originX + dx,
      y: panOriginRef.current.originY + dy,
    });
  };

  const stopCanvasPan = () => {
    isPanningRef.current = false;
  };

  const resetCanvasTransform = () => {
    setZoom(0.85);
    setPan({ x: 0, y: 0 });
  };

  const sections: Array<{
    category: DeviceCategory;
    title: string;
    subtitle: string;
    items: readonly DeviceProfile[];
  }> = [
    {
      category: "phone",
      title: "Phones",
      subtitle: "iOS WebKit & Android Chromium • Safe-area & throttled profiles",
      items: groupedDevices.phone,
    },
    {
      category: "tablet",
      title: "Tablets",
      subtitle: "Portrait & landscape touch slates • Hybrid desktop/mobile viewports",
      items: groupedDevices.tablet,
    },
    {
      category: "monitor",
      title: "Monitors",
      subtitle: "Laptops, 17px classic Windows scrollbar, 4K & 34\" ultrawide displays",
      items: groupedDevices.monitor,
    },
  ];

  const visibleSections = sections.filter(
    (s) => categoryFilter === "all" || s.category === categoryFilter,
  );

  const focusedDevice = studio.devices.find((d) => d.id === focusedDeviceId);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0b0e14] text-slate-100">
      {/* Top Studio Instrument Bar */}
      <header className="z-30 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#121721] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                studio.connectionStatus === "connected"
                  ? "bg-teal-400"
                  : studio.connectionStatus === "connecting"
                    ? "bg-amber-400"
                    : "bg-slate-500"
              }`}
              aria-hidden="true"
            />
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              virtualphones Studio
            </h1>
          </div>
          <span
            id="connection-status-badge"
            data-testid="connection-status"
            className="font-mono-code rounded border border-white/10 bg-[#0c1018] px-2 py-0.5 text-[11px] text-slate-400"
          >
            {studio.connectionStatus}
          </span>
        </div>

        {/* Target URL Omni-Bar */}
        <form
          id="studio-url-form"
          onSubmit={handleNavigateSubmit}
          className="flex min-w-[280px] max-w-md flex-1 items-center gap-1.5"
        >
          <input
            id="studio-url-input"
            type="text"
            aria-label="Target URL"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="http://localhost:3000"
            className="font-mono-code w-full rounded-md border border-white/10 bg-[#0b0e14] px-3 py-1.5 text-xs text-slate-100 outline-none transition focus:border-teal-500"
          />
          <button
            id="studio-navigate-btn"
            type="submit"
            className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700"
          >
            Go
          </button>
        </form>

        {/* Category Filter + Interactive Mode Toggles + Zoom */}
        <div className="flex flex-wrap items-center gap-2">
          <nav
            aria-label="Device category filter"
            className="flex items-center rounded-md border border-white/10 bg-[#0c1018] p-0.5 text-xs"
          >
            {(
              [
                { id: "all", label: `All (${studio.devices.length})` },
                { id: "phone", label: `Phones (${groupedDevices.phone.length})` },
                {
                  id: "tablet",
                  label: `Tablets (${groupedDevices.tablet.length})`,
                },
                {
                  id: "monitor",
                  label: `Monitors (${groupedDevices.monitor.length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                id={`filter-${tab.id}`}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  categoryFilter === tab.id
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Sync Input Toggle */}
          <button
            id="toggle-sync-input"
            data-testid="toggle-sync-input"
            type="button"
            aria-pressed={studio.syncInput}
            onClick={() => studio.setSyncInput(!studio.syncInput)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              studio.syncInput
                ? "border-teal-500/60 bg-teal-500/15 text-teal-200"
                : "border-white/10 bg-[#0c1018] text-slate-300 hover:bg-slate-800"
            }`}
          >
            Sync Input: {studio.syncInput ? "ON" : "OFF"}
          </button>

          {/* Pin Comment Mode Toggle */}
          <button
            id="toggle-pin-mode"
            data-testid="toggle-pin-mode"
            type="button"
            aria-pressed={pinMode}
            onClick={() => {
              const next = !pinMode;
              setPinMode(next);
              if (!next) {
                studio.cancelPinInspection();
              }
            }}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              pinMode
                ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                : "border-white/10 bg-[#0c1018] text-slate-300 hover:bg-slate-800"
            }`}
          >
            Pin Comment
          </button>

          {/* Safe-Area Guides Toggle */}
          <button
            id="toggle-safe-area"
            type="button"
            aria-pressed={showSafeAreas}
            onClick={() => setShowSafeAreas((prev) => !prev)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              showSafeAreas
                ? "border-white/20 bg-slate-800 text-slate-100"
                : "border-white/10 bg-[#0c1018] text-slate-400 hover:text-slate-200"
            }`}
          >
            Safe Areas
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center rounded-md border border-white/10 bg-[#0c1018] text-xs">
            <button
              id="zoom-out-btn"
              type="button"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
              className="px-2 py-1 text-slate-300 hover:text-white"
            >
              −
            </button>
            <button
              id="zoom-reset-btn"
              type="button"
              onClick={resetCanvasTransform}
              title="Reset zoom and pan"
              className="font-mono-code border-x border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              id="zoom-in-btn"
              type="button"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
              className="px-2 py-1 text-slate-300 hover:text-white"
            >
              +
            </button>
          </div>

          {/* Pins Drawer Toggle */}
          <button
            id="toggle-pins-drawer"
            type="button"
            onClick={() => setShowPinsDrawer((prev) => !prev)}
            className="rounded-md border border-white/10 bg-[#0c1018] px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Pins ({studio.pins.length})
          </button>
        </div>
      </header>

      {/* Main Workspace: Zoomable/Pannable Wall + Pins Drawer */}
      <div className="relative flex flex-1 overflow-hidden">
        <main
          id="studio-wall-canvas"
          data-testid="studio-wall-canvas"
          onWheel={handleCanvasWheel}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={stopCanvasPan}
          onMouseLeave={stopCanvasPan}
          className="studio-canvas-surface relative flex-1 overflow-auto p-8 cursor-grab active:cursor-grabbing"
        >
          {studio.lastError && (
            <div
              role="alert"
              className="mb-4 rounded-md border border-red-500/30 bg-red-950/50 px-3 py-2 text-xs text-red-200"
            >
              {studio.lastError}
            </div>
          )}

          <div
            data-testid="studio-canvas-transform"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "top left",
            }}
            className="space-y-14 pb-20"
          >
            {visibleSections.map((section) => (
              <section
                key={section.category}
                id={`wall-section-${section.category}`}
                aria-labelledby={`heading-${section.category}`}
              >
                <div className="mb-6 flex items-baseline justify-between border-b border-white/10 pb-2.5">
                  <div className="flex items-baseline gap-3">
                    <h2
                      id={`heading-${section.category}`}
                      className="text-base font-semibold tracking-tight text-slate-100"
                    >
                      {section.title}
                    </h2>
                    <span className="text-xs text-slate-400">
                      {section.subtitle}
                    </span>
                  </div>
                  <span className="font-mono-code text-xs text-slate-500">
                    {section.items.length} devices
                  </span>
                </div>

                <div className="flex flex-wrap items-end gap-10">
                  {section.items.map((device) => (
                    <DeviceFrame
                      key={device.id}
                      device={device}
                      frame={studio.frames[device.id]}
                      pins={pinsByDevice[device.id] ?? []}
                      aiCursor={studio.aiCursors[device.id]}
                      isFocused={focusedDeviceId === device.id}
                      pinMode={pinMode}
                      showSafeAreas={showSafeAreas}
                      pendingInspection={studio.pendingInspection}
                      onFocusDevice={setFocusedDeviceId}
                      onClickViewport={studio.sendClick}
                      onScrollViewport={studio.sendScroll}
                      onTypeViewport={studio.sendType}
                      onInspectPin={studio.inspectPinTarget}
                      onSubmitPin={studio.submitPin}
                      onCancelPin={studio.cancelPinInspection}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </main>

        {/* Pinned Comments Drawer */}
        {showPinsDrawer && (
          <aside
            id="studio-pins-drawer"
            aria-label="User pinned comments"
            className="flex w-80 shrink-0 flex-col border-l border-white/10 bg-[#121721]"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  User Pins ({studio.pins.length})
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Shared with MCP <code className="font-mono-code">get_user_pins</code>
                </p>
              </div>
              {studio.pins.length > 0 && (
                <button
                  id="clear-all-pins-btn"
                  type="button"
                  onClick={studio.clearPins}
                  className="text-[11px] text-slate-400 hover:text-red-300"
                >
                  Clear all
                </button>
              )}
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {studio.pins.length === 0 ? (
                <div className="rounded-md border border-white/5 bg-[#0d1118] p-4 text-center text-xs text-slate-400">
                  Enable <strong className="text-amber-300">Pin Comment</strong>{" "}
                  and click any element inside a device screen to capture its CSS
                  selector and attach a review note.
                </div>
              ) : (
                studio.pins.map((pin, idx) => (
                  <div
                    key={pin.id}
                    data-testid={`drawer-pin-${pin.id}`}
                    className="rounded-md border border-white/10 bg-[#0d1118] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-amber-300">
                        #{idx + 1} • {pin.deviceId}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove pin ${idx + 1}`}
                        onClick={() => studio.removePin(pin.id)}
                        className="text-[11px] text-slate-500 hover:text-red-300"
                      >
                        Remove
                      </button>
                    </div>
                    <div className="font-mono-code mt-1 break-all rounded bg-[#141a26] px-2 py-1 text-[10px] text-teal-300">
                      {pin.selector}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-200">{pin.note}</p>
                    <div className="font-mono-code mt-1 text-[10px] text-slate-500">
                      ({pin.x}, {pin.y})
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Quick Keyboard Input Bar for Focused Device */}
            <form
              id="quick-keyboard-form"
              onSubmit={handleQuickTypeSubmit}
              className="border-t border-white/10 bg-[#0e131c] p-3"
            >
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  Keyboard target:{" "}
                  <strong className="text-slate-200">
                    {focusedDevice?.name ?? focusedDeviceId}
                  </strong>
                </span>
                {studio.syncInput && (
                  <span className="text-[10px] font-medium text-teal-300">
                    Synced (all)
                  </span>
                )}
              </div>
              <div className="flex gap-1.5">
                <input
                  id="quick-type-input"
                  type="text"
                  aria-label="Send text to active device"
                  value={quickTypeText}
                  onChange={(e) => setQuickTypeText(e.target.value)}
                  placeholder="Type text to send..."
                  className="w-full rounded border border-white/10 bg-[#090c12] px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-teal-500"
                />
                <button
                  type="submit"
                  className="rounded bg-teal-600 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-teal-500"
                >
                  Send
                </button>
              </div>
            </form>
          </aside>
        )}
      </div>
    </div>
  );
}
