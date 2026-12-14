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
  const [showDevicePicker, setShowDevicePicker] = useState<boolean>(false);
  const [pinMode, setPinMode] = useState<boolean>(false);
  const [showSafeAreas, setShowSafeAreas] = useState<boolean>(false);
  const [showPinsDrawer, setShowPinsDrawer] = useState<boolean>(true);
  const [focusedDeviceId, setFocusedDeviceId] = useState<string>("iphone-16-pro");
  const [quickTypeText, setQuickTypeText] = useState<string>("");

  const enabledDeviceIds = studio.activeDeviceIds;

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

  const toggleCategory = (category: DeviceCategory) => {
    const idsInCategory = groupedDevices[category].map((d) => d.id);
    if (idsInCategory.length === 0) {
      return;
    }
    const next = new Set(enabledDeviceIds);
    const anyEnabled = idsInCategory.some((id) => next.has(id));
    for (const id of idsInCategory) {
      if (anyEnabled) {
        next.delete(id);
      } else {
        next.add(id);
      }
    }
    studio.setActiveDevices(Array.from(next));
  };

  const toggleSingleDevice = (deviceId: string) => {
    const nextEnabled = !enabledDeviceIds.has(deviceId);
    studio.toggleDevice(deviceId, nextEnabled);
  };

  const applyPreset = (deviceIds: readonly string[]) => {
    const validIds = deviceIds.filter((id) =>
      studio.devices.some((d) => d.id === id),
    );
    studio.setActiveDevices(validIds);
  };

  const enableAllDevices = () => {
    studio.setActiveDevices(studio.devices.map((d) => d.id));
  };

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

  const visibleSections = sections
    .map((s) => ({
      ...s,
      items: s.items.filter((d) => enabledDeviceIds.has(d.id)),
    }))
    .filter((s) => s.items.length > 0);

  const visibleDeviceCount = visibleSections.reduce(
    (sum, s) => sum + s.items.length,
    0,
  );
  const allDevicesEnabled =
    studio.devices.length > 0 && visibleDeviceCount === studio.devices.length;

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

        {/* Target URL Omni-Bar + Prominent Pick Devices & Presets */}
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <form
            id="studio-url-form"
            onSubmit={handleNavigateSubmit}
            className="flex min-w-[240px] max-w-sm flex-1 items-center gap-1.5"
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

          {/* Prominent Pick Devices Button + Popover */}
          <div className="relative">
            <button
              id="toggle-device-picker"
              data-testid="toggle-device-picker"
              type="button"
              aria-expanded={showDevicePicker}
              onClick={() => setShowDevicePicker((prev) => !prev)}
              className="rounded-md border border-teal-500/50 bg-teal-500/15 px-3 py-1.5 text-xs font-semibold text-teal-200 transition hover:bg-teal-500/25"
            >
              Pick Devices ({visibleDeviceCount}/{studio.devices.length})
            </button>

            {showDevicePicker && (
              <div
                id="device-picker-popover"
                data-testid="device-picker-popover"
                className="absolute left-0 top-10 z-40 w-80 rounded-lg border border-white/15 bg-[#121721] p-3 shadow-2xl"
              >
                <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Active Devices ({visibleDeviceCount}/{studio.devices.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset([
                          "iphone-16-pro",
                          "galaxy-s24-ultra",
                          "macbook-air-13",
                        ])
                      }
                      className="text-[11px] text-slate-400 hover:text-slate-200"
                    >
                      Fast 3
                    </button>
                    <button
                      type="button"
                      onClick={enableAllDevices}
                      className="text-[11px] text-teal-300 hover:text-teal-200"
                    >
                      Select all
                    </button>
                  </div>
                </div>
                <div className="studio-scrollbar max-h-72 space-y-3 overflow-y-auto pr-1">
                  {sections.map(
                    (sec) =>
                      sec.items.length > 0 && (
                        <div key={sec.category}>
                          <div className="mb-1 flex items-center justify-between">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              {sec.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleCategory(sec.category)}
                              className="text-[10px] text-slate-400 hover:text-teal-300"
                            >
                              Toggle {sec.title}
                            </button>
                          </div>
                          <div className="space-y-1">
                            {sec.items.map((dev) => {
                              const checked = enabledDeviceIds.has(dev.id);
                              return (
                                <label
                                  key={dev.id}
                                  className="flex cursor-pointer items-center justify-between rounded px-1.5 py-1 text-xs hover:bg-white/5"
                                >
                                  <span className="flex items-center gap-2 truncate text-slate-200">
                                    <input
                                      type="checkbox"
                                      data-testid={`device-toggle-${dev.id}`}
                                      checked={checked}
                                      onChange={() =>
                                        toggleSingleDevice(dev.id)
                                      }
                                      className="accent-teal-500"
                                    />
                                    <span className="truncate">{dev.name}</span>
                                  </span>
                                  <span className="font-mono-code text-[10px] text-slate-500">
                                    {dev.viewport.width}×{dev.viewport.height}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      ),
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Quick Preset Pills */}
          <div
            aria-label="Quick device presets"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#0c1018] p-0.5 text-[11px]"
          >
            <button
              id="preset-mobile-pair"
              data-testid="preset-mobile-pair"
              type="button"
              onClick={() =>
                applyPreset(["iphone-16-pro", "galaxy-s24-ultra"])
              }
              className="rounded px-2 py-1 font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              Mobile Pair (2)
            </button>
            <button
              id="preset-phones"
              data-testid="preset-phones"
              type="button"
              onClick={() =>
                applyPreset(groupedDevices.phone.map((d) => d.id))
              }
              className="rounded px-2 py-1 font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              Phones ({groupedDevices.phone.length})
            </button>
            <button
              id="filter-all"
              data-testid="filter-all"
              type="button"
              aria-pressed={allDevicesEnabled}
              onClick={enableAllDevices}
              className={`rounded px-2 py-1 font-medium transition ${
                allDevicesEnabled
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              All ({studio.devices.length})
            </button>
          </div>
        </div>

        {/* Category Filter + Interactive Mode Toggles + Zoom */}
        <div className="flex flex-wrap items-center gap-2">
          <nav
            aria-label="Device category filter"
            className="flex items-center rounded-md border border-white/10 bg-[#0c1018] p-0.5 text-xs"
          >
            {(
              [
                { id: "phone", label: "Phones" },
                { id: "tablet", label: "Tablets" },
                { id: "monitor", label: "Monitors" },
              ] as const
            ).map((cat) => {
              const items = groupedDevices[cat.id];
              const enabledInCat = items.filter((d) =>
                enabledDeviceIds.has(d.id),
              ).length;
              const isCatActive = items.length > 0 && enabledInCat > 0;
              return (
                <button
                  key={cat.id}
                  id={`filter-${cat.id}`}
                  data-testid={`filter-${cat.id}`}
                  type="button"
                  aria-pressed={isCatActive}
                  onClick={() => toggleCategory(cat.id)}
                  className={`rounded px-2 py-1 font-medium transition ${
                    isCatActive
                      ? "bg-slate-800 text-slate-100"
                      : "text-slate-500 line-through hover:text-slate-300"
                  }`}
                >
                  {cat.label} ({enabledInCat}/{items.length})
                </button>
              );
            })}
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
          className="studio-canvas-surface studio-scrollbar relative flex-1 overflow-auto p-8 cursor-grab active:cursor-grabbing"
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
                      targetUrl={studio.targetUrl}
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
                      onReloadDevice={(id) => studio.navigate(studio.targetUrl, id)}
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
