import type { DeviceProfile } from "@virtualphones/engine/devices";
import type {
  AiCursorState,
  AnnotationKind,
  UserPin,
} from "@virtualphones/engine/protocol";
import {
  useEffect,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
} from "react";
import type {
  PendingPinInspection,
  StreamedDeviceFrame,
} from "../hooks/useStudioSocket.js";
import { IosDeviceChrome } from "./IosDeviceChrome.js";

export type AnnotationTool = AnnotationKind;

export interface PendingShape {
  kind: Exclude<AnnotationKind, "pin">;
  x: number;
  y: number;
  width?: number;
  height?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface DeviceFrameProps {
  device: DeviceProfile;
  frame?: StreamedDeviceFrame;
  targetUrl?: string;
  pins: readonly UserPin[];
  aiCursor?: AiCursorState;
  isFocused: boolean;
  pinMode: boolean;
  annotationTool?: AnnotationTool;
  scaleMultiplier?: number;
  isFocusView?: boolean;
  showOverlays?: boolean;
  onEnterFocus?: (deviceId: string) => void;
  onCaptureScreenshot?: (deviceId: string) => void;
  showSafeAreas: boolean;
  pendingInspection: PendingPinInspection | null;
  onFocusDevice: (deviceId: string) => void;
  onClickViewport: (deviceId: string, x: number, y: number) => void;
  onScrollViewport: (
    deviceId: string,
    deltaX: number,
    deltaY: number,
    x: number,
    y: number,
  ) => void;
  onTypeViewport: (
    deviceId: string,
    payload: { text?: string; key?: string },
  ) => void;
  onReloadDevice?: (deviceId: string) => void;
  onInspectPin: (deviceId: string, x: number, y: number) => void;
  onSubmitPin: (params: {
    deviceId: string;
    x: number;
    y: number;
    note: string;
    selector?: string;
    kind?: AnnotationKind;
    width?: number;
    height?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
  }) => void;
  onCancelPin: () => void;
}

const FORWARDED_CONTROL_KEYS = new Set([
  "Enter",
  "Backspace",
  "Delete",
  "Tab",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

export function computeDisplayDimensions(
  device: DeviceProfile,
  multiplier = 1,
): {
  width: number;
  height: number;
} {
  const { width, height } = device.viewport;
  const scaleByCategory: Record<DeviceProfile["category"], number> = {
    phone: 0.6,
    tablet: 0.36,
    monitor: 0.24,
  };
  const scale = scaleByCategory[device.category] * multiplier;
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

export function DeviceFrame({
  device,
  frame,
  targetUrl,
  pins,
  aiCursor,
  isFocused,
  pinMode,
  annotationTool = "pin",
  scaleMultiplier = 1,
  isFocusView = false,
  showOverlays = true,
  onEnterFocus,
  onCaptureScreenshot,
  showSafeAreas,
  pendingInspection,
  onFocusDevice,
  onClickViewport,
  onScrollViewport,
  onTypeViewport,
  onReloadDevice,
  onInspectPin,
  onSubmitPin,
  onCancelPin,
}: DeviceFrameProps) {
  const [pinNote, setPinNote] = useState<string>("");
  const [customSelector, setCustomSelector] = useState<string>("");
  const [isSafariCollapsed, setIsSafariCollapsed] = useState<boolean>(false);
  const [isPageLoading, setIsPageLoading] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [dragNow, setDragNow] = useState<{ x: number; y: number } | null>(null);
  const [pendingShape, setPendingShape] = useState<PendingShape | null>(null);
  const [shapeNote, setShapeNote] = useState<string>("");
  const display = computeDisplayDimensions(device, scaleMultiplier);
  const isShapeTool = pinMode && annotationTool !== "pin";

  const isIosPhone =
    device.id === "iphone-16-pro" || device.id === "iphone-se";

  useEffect(() => {
    if (!isIosPhone || !targetUrl) {
      return;
    }
    setIsPageLoading(true);
    const timer = setTimeout(() => setIsPageLoading(false), 750);
    return () => clearTimeout(timer);
  }, [isIosPhone, targetUrl]);

  const handleReload = (deviceId: string) => {
    setIsPageLoading(true);
    setTimeout(() => setIsPageLoading(false), 900);
    onReloadDevice?.(deviceId);
  };

  const isLaptop =
    device.id === "macbook-air-13" || device.id === "budget-windows-laptop-15";
  const isMonitorStand = device.category === "monitor" && !isLaptop;
  const hasDynamicIsland = device.id === "iphone-16-pro";
  const isClassicHomePhone = device.id === "iphone-se";
  const hasPunchHoleCamera =
    device.category === "phone" && !hasDynamicIsland && !isClassicHomePhone;
  const hasLaptopNotch = device.id === "macbook-air-13";

  const bezelPadX =
    device.category === "phone" ? 12 : device.category === "tablet" ? 16 : 12;
  const bezelTop = isClassicHomePhone
    ? 34
    : device.category === "phone"
      ? 12
      : device.category === "tablet"
        ? 16
        : 14;
  const bezelBottom = isClassicHomePhone
    ? 38
    : device.category === "phone"
      ? 12
      : device.category === "tablet"
        ? 16
        : 16;

  const outerWidth = display.width + bezelPadX * 2;
  const outerHeight = display.height + bezelTop + bezelBottom;
  const cornerRadius =
    device.category === "phone"
      ? isClassicHomePhone
        ? 26
        : 34
      : device.category === "tablet"
        ? 20
        : 12;

  const mapPointerToDevice = (
    clientX: number,
    clientY: number,
    element: HTMLElement,
  ): { x: number; y: number } => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return {
        x: Math.max(0, Math.min(device.viewport.width - 1, Math.round(clientX))),
        y: Math.max(
          0,
          Math.min(device.viewport.height - 1, Math.round(clientY)),
        ),
      };
    }

    const ratioX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ratioY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return {
      x: Math.min(
        device.viewport.width - 1,
        Math.round(ratioX * device.viewport.width),
      ),
      y: Math.min(
        device.viewport.height - 1,
        Math.round(ratioY * device.viewport.height),
      ),
    };
  };

  const handleShapeMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (!isShapeTool) {
      return;
    }
    event.stopPropagation();
    onFocusDevice(device.id);
    const point = mapPointerToDevice(
      event.clientX,
      event.clientY,
      event.currentTarget,
    );
    setPendingShape(null);
    setDragStart(point);
    setDragNow(point);
  };

  const handleShapeMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (!dragStart) {
      return;
    }
    setDragNow(
      mapPointerToDevice(event.clientX, event.clientY, event.currentTarget),
    );
  };

  const handleShapeMouseUp = (event: MouseEvent<HTMLDivElement>) => {
    if (!dragStart) {
      return;
    }
    event.stopPropagation();
    const end = mapPointerToDevice(
      event.clientX,
      event.clientY,
      event.currentTarget,
    );
    const start = dragStart;
    setDragStart(null);
    setDragNow(null);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
      return;
    }
    setShapeNote("");
    if (annotationTool === "arrow") {
      setPendingShape({
        kind: "arrow",
        x: start.x,
        y: start.y,
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
      });
    } else {
      setPendingShape({
        kind: annotationTool === "screenshot" ? "screenshot" : "region",
        x: Math.min(start.x, end.x),
        y: Math.min(start.y, end.y),
        width: Math.abs(dx),
        height: Math.abs(dy),
      });
    }
  };

  const handleShapeSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!pendingShape || !shapeNote.trim()) {
      return;
    }
    onSubmitPin({
      deviceId: device.id,
      note: shapeNote.trim(),
      ...pendingShape,
    });
    setPendingShape(null);
    setShapeNote("");
  };

  const handleViewportClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    onFocusDevice(device.id);
    if (isShapeTool) {
      return;
    }

    const coords = mapPointerToDevice(
      event.clientX,
      event.clientY,
      event.currentTarget,
    );

    if (pinMode) {
      setPinNote("");
      setCustomSelector("");
      onInspectPin(device.id, coords.x, coords.y);
      return;
    }

    onClickViewport(device.id, coords.x, coords.y);
  };

  const handleViewportWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      // Allow canvas zoom shortcut to bubble
      return;
    }
    event.stopPropagation();
    const coords = mapPointerToDevice(
      event.clientX,
      event.clientY,
      event.currentTarget,
    );
    if (isIosPhone) {
      if (event.deltaY > 5) {
        setIsSafariCollapsed(true);
      } else if (event.deltaY < -5) {
        setIsSafariCollapsed(false);
      }
    }
    onScrollViewport(
      device.id,
      Math.round(event.deltaX),
      Math.round(event.deltaY),
      coords.x,
      coords.y,
    );
  };

  const handleViewportKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (pinMode) {
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    if (event.key.length === 1) {
      event.preventDefault();
      onTypeViewport(device.id, { text: event.key });
      return;
    }

    if (FORWARDED_CONTROL_KEYS.has(event.key)) {
      event.preventDefault();
      onTypeViewport(device.id, { key: event.key });
    }
  };

  const isInspectingThisDevice = pendingInspection?.deviceId === device.id;
  const activeSelector =
    customSelector.trim() || pendingInspection?.selector || "body";

  const handlePinFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!pendingInspection || !pinNote.trim()) {
      return;
    }
    onSubmitPin({
      deviceId: device.id,
      x: pendingInspection.x,
      y: pendingInspection.y,
      note: pinNote.trim(),
      selector: activeSelector,
    });
    setPinNote("");
    setCustomSelector("");
  };

  const hasAnySafeArea =
    device.safeArea.top > 0 ||
    device.safeArea.right > 0 ||
    device.safeArea.bottom > 0 ||
    device.safeArea.left > 0;

  return (
    <article
      id={`device-card-${device.id}`}
      data-testid={`device-card-${device.id}`}
      className="flex flex-col items-center select-none"
    >
      {/* Hardware Telemetry Strip */}
      <div
        className="mb-2.5 flex w-full items-center justify-between gap-2 px-1"
        style={{ maxWidth: `${Math.max(outerWidth, 230)}px` }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold tracking-tight text-slate-100">
              {device.name}
            </span>
            {isFocused && (
              <span className="rounded bg-teal-500/20 px-1.5 py-0.5 text-[10px] font-medium text-teal-300">
                Active
              </span>
            )}
          </div>
          <div className="font-mono-code mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
            <span>
              {device.viewport.width}×{device.viewport.height}
            </span>
            <span>•</span>
            <span>{device.browser}</span>
            <span>•</span>
            <span>{device.viewport.deviceScaleFactor}x</span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          {device.emulation.cpuThrottleMultiplier > 1 && (
            <span className="font-mono-code rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              {device.emulation.cpuThrottleMultiplier}x CPU
            </span>
          )}
          {device.emulation.networkPreset !== "none" && (
            <span className="font-mono-code rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase text-amber-300">
              {device.emulation.networkPreset}
            </span>
          )}
          {device.emulation.scrollbarWidthPx > 0 && (
            <span className="font-mono-code rounded bg-slate-700/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
              {device.emulation.scrollbarWidthPx}px sb
            </span>
          )}
          {onEnterFocus && !isFocusView && (
            <button
              type="button"
              data-testid={`focus-device-${device.id}`}
              aria-label={`Focus ${device.name}`}
              title="Focus / Maximize"
              onClick={(e) => {
                e.stopPropagation();
                onEnterFocus(device.id);
              }}
              className="rounded bg-slate-700/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 transition hover:bg-slate-600"
            >
              ⤢ Focus
            </button>
          )}
          {onCaptureScreenshot && !isFocusView && (
            <button
              type="button"
              data-testid={`screenshot-device-${device.id}`}
              aria-label={`Screenshot ${device.name}`}
              title="Capture Viewport PNG"
              onClick={(e) => {
                e.stopPropagation();
                onCaptureScreenshot(device.id);
              }}
              className="rounded bg-slate-700/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 transition hover:bg-slate-600"
            >
              📷 Shot
            </button>
          )}
          {onReloadDevice && !isFocusView && (
            <button
              type="button"
              data-testid={`reload-device-${device.id}`}
              aria-label={`Reload ${device.name}`}
              title="Reload Device"
              onClick={(e) => {
                e.stopPropagation();
                handleReload(device.id);
              }}
              className="rounded bg-slate-700/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 transition hover:bg-slate-600"
            >
              ↻ Reload
            </button>
          )}
          {pins.length > 0 && (
            <span className="font-mono-code rounded bg-teal-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-teal-300">
              {pins.length} {pins.length === 1 ? "pin" : "pins"}
            </span>
          )}
        </div>
      </div>

      {/* SVG Hardware Chassis + Interactive Viewport */}
      <div className="relative flex flex-col items-center">
        <div
          className="relative shadow-2xl shadow-black/70 transition-transform duration-150"
          style={{ width: `${outerWidth}px`, height: `${outerHeight}px` }}
        >
          {/* SVG Hardware Bezel */}
          <svg
            width={outerWidth}
            height={outerHeight}
            viewBox={`0 0 ${outerWidth} ${outerHeight}`}
            className="pointer-events-none absolute inset-0"
            aria-hidden="true"
          >
            {/* Side hardware buttons on phones */}
            {device.category === "phone" && (
              <>
                <rect
                  x={0}
                  y={72}
                  width={2}
                  height={26}
                  rx={1}
                  fill="#334155"
                />
                <rect
                  x={0}
                  y={108}
                  width={2}
                  height={42}
                  rx={1}
                  fill="#334155"
                />
                <rect
                  x={outerWidth - 2}
                  y={96}
                  width={2}
                  height={54}
                  rx={1}
                  fill="#334155"
                />
              </>
            )}

            {/* Anodized Outer Shell */}
            <rect
              x={1}
              y={1}
              width={outerWidth - 2}
              height={outerHeight - 2}
              rx={cornerRadius}
              fill="#171c26"
              stroke={isFocused ? "rgba(20, 184, 166, 0.55)" : "#2c3545"}
              strokeWidth={isFocused ? 2 : 1.5}
            />

            {/* Inner Bezel Rim */}
            <rect
              x={4}
              y={4}
              width={outerWidth - 8}
              height={outerHeight - 8}
              rx={Math.max(6, cornerRadius - 3)}
              fill="#0d1017"
              stroke="rgba(255,255,255,0.05)"
              strokeWidth={1}
            />

            {/* Classic iPhone SE Top Speaker + Front Camera + Touch ID Home Button */}
            {isClassicHomePhone && (
              <>
                <circle
                  cx={outerWidth / 2 - 22}
                  cy={18}
                  r={2.5}
                  fill="#262f3f"
                />
                <rect
                  x={outerWidth / 2 - 12}
                  y={16.5}
                  width={24}
                  height={3}
                  rx={1.5}
                  fill="#262f3f"
                />
                <circle
                  cx={outerWidth / 2}
                  cy={outerHeight - 19}
                  r={11}
                  fill="#11151e"
                  stroke="#2c3545"
                  strokeWidth={1.5}
                />
              </>
            )}

            {/* Tablet Front Camera */}
            {device.category === "tablet" && (
              <circle cx={outerWidth / 2} cy={8} r={2.2} fill="#293244" />
            )}

            {/* Monitor / Windows Laptop Top Webcam Dot */}
            {device.category === "monitor" && !hasLaptopNotch && (
              <circle cx={outerWidth / 2} cy={7} r={2} fill="#293244" />
            )}
          </svg>

          {/* Interactive Device Viewport Screen */}
          <div
            id={`device-viewport-${device.id}`}
            data-testid={`device-viewport-${device.id}`}
            role="application"
            aria-label={`${device.name} interactive viewport`}
            tabIndex={0}
            onClick={handleViewportClick}
            onMouseDown={handleShapeMouseDown}
            onMouseMove={handleShapeMouseMove}
            onMouseUp={handleShapeMouseUp}
            onWheel={handleViewportWheel}
            onKeyDown={handleViewportKeyDown}
            onFocus={() => onFocusDevice(device.id)}
            className={`absolute overflow-hidden bg-[#090c12] outline-none ${
              pinMode ? "cursor-crosshair" : "cursor-pointer"
            }`}
            style={{
              left: `${bezelPadX}px`,
              top: `${bezelTop}px`,
              width: `${display.width}px`,
              height: `${display.height}px`,
              borderRadius:
                device.category === "phone" && !isClassicHomePhone
                  ? "24px"
                  : device.category === "tablet"
                    ? "10px"
                    : "4px",
            }}
          >
            {/* Live Streamed Frame or Standby Telemetry Surface */}
            {frame ? (
              <img
                src={`data:${frame.mimeType};base64,${frame.dataBase64}`}
                alt={`${device.name} live viewport`}
                draggable={false}
                className="h-full w-full object-fill select-none"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-[#0e131d] px-4 text-center">
                <div className="font-mono-code text-[11px] font-medium text-slate-300">
                  {device.viewport.width} × {device.viewport.height}
                </div>
                <div className="mt-1 text-[10px] text-slate-500">
                  Waiting for live {device.browser} stream
                </div>
              </div>
            )}

            {/* iOS 1:1 Status Bar, Dynamic Island, Safari Bar & Home Indicator */}
            {isIosPhone && (
              <IosDeviceChrome
                device={device}
                displayWidth={display.width}
                displayHeight={display.height}
                targetUrl={targetUrl}
                aiCursor={aiCursor}
                isPageLoading={isPageLoading}
                isSafariCollapsed={isSafariCollapsed}
                onReloadDevice={handleReload}
              />
            )}

            {/* Android Punch-Hole Front Camera */}
            {hasPunchHoleCamera && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1.5 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-black ring-1 ring-white/15"
              />
            )}

            {/* MacBook Camera Notch */}
            {hasLaptopNotch && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-0 h-2.5 w-14 -translate-x-1/2 rounded-b-md bg-black"
              />
            )}

            {/* Bottom Home Indicator Pill (non-iPhone safe-area tablets) */}
            {!isIosPhone && device.safeArea.bottom >= 20 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1.5 left-1/2 h-1 w-20 -translate-x-1/2 rounded-full bg-white/45"
              />
            )}

            {/* Safe-Area Guides Overlay */}
            {showSafeAreas && hasAnySafeArea && (
              <div
                data-testid={`safe-area-guide-${device.id}`}
                aria-hidden="true"
                className="pointer-events-none absolute border border-dashed border-amber-400/75"
                style={{
                  top: `${(device.safeArea.top / device.viewport.height) * 100}%`,
                  right: `${(device.safeArea.right / device.viewport.width) * 100}%`,
                  bottom: `${(device.safeArea.bottom / device.viewport.height) * 100}%`,
                  left: `${(device.safeArea.left / device.viewport.width) * 100}%`,
                }}
              >
                {device.safeArea.top > 0 && (
                  <span className="font-mono-code absolute left-1.5 top-0.5 rounded bg-amber-950/85 px-1 py-0.2 text-[9px] text-amber-300">
                    safe-top {device.safeArea.top}px
                  </span>
                )}
                {device.safeArea.bottom > 0 && (
                  <span className="font-mono-code absolute bottom-0.5 right-1.5 rounded bg-amber-950/85 px-1 py-0.2 text-[9px] text-amber-300">
                    safe-bottom {device.safeArea.bottom}px
                  </span>
                )}
              </div>
            )}

            {/* Annotation Shapes: region boxes, arrows, screenshot notes */}
            {showOverlays && pins.map((pin) => {
              const vw = device.viewport.width;
              const vh = device.viewport.height;
              const isAi = pin.source === "ai";
              const tone = isAi
                ? "border-rose-400 bg-rose-500/15 text-rose-300"
                : pin.status === "draft"
                  ? "border-amber-400 bg-amber-400/10 text-amber-300"
                  : "border-teal-400 bg-teal-400/10 text-teal-300";
              const stroke = isAi
                ? "#fb7185"
                : pin.status === "draft"
                  ? "#fbbf24"
                  : "#2dd4bf";
              if (
                (pin.kind === "region" || pin.kind === "screenshot") &&
                pin.width !== undefined &&
                pin.height !== undefined
              ) {
                return (
                  <div
                    key={`shape-${pin.id}`}
                    data-testid={`pin-shape-${pin.id}`}
                    aria-hidden="true"
                    className={`pointer-events-none absolute z-10 border-2 ${tone} ${
                      pin.status === "draft" ? "border-dashed" : ""
                    }`}
                    style={{
                      left: `${(pin.x / vw) * 100}%`,
                      top: `${(pin.y / vh) * 100}%`,
                      width: `${(pin.width / vw) * 100}%`,
                      height: `${(pin.height / vh) * 100}%`,
                    }}
                  />
                );
              }
              if (
                pin.kind === "arrow" &&
                pin.x1 !== undefined &&
                pin.y1 !== undefined &&
                pin.x2 !== undefined &&
                pin.y2 !== undefined
              ) {
                return (
                  <svg
                    key={`shape-${pin.id}`}
                    data-testid={`pin-shape-${pin.id}`}
                    aria-hidden="true"
                    viewBox={`0 0 ${vw} ${vh}`}
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 z-10 h-full w-full"
                  >
                    <defs>
                      <marker
                        id={`arrowhead-${pin.id}`}
                        markerWidth="8"
                        markerHeight="8"
                        refX="6"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,0 L8,4 L0,8 Z" fill={stroke} />
                      </marker>
                    </defs>
                    <line
                      x1={pin.x1}
                      y1={pin.y1}
                      x2={pin.x2}
                      y2={pin.y2}
                      stroke={stroke}
                      strokeWidth={Math.max(3, vw / 120)}
                      strokeDasharray={pin.status === "draft" ? "10 6" : undefined}
                      markerEnd={`url(#arrowhead-${pin.id})`}
                    />
                  </svg>
                );
              }
              return null;
            })}

            {/* Live drag preview for region / arrow / screenshot tools */}
            {dragStart && dragNow && (
              <div
                data-testid={`drag-preview-${device.id}`}
                aria-hidden="true"
                className="pointer-events-none absolute z-20 border-2 border-dashed border-amber-300 bg-amber-300/10"
                style={{
                  left: `${(Math.min(dragStart.x, dragNow.x) / device.viewport.width) * 100}%`,
                  top: `${(Math.min(dragStart.y, dragNow.y) / device.viewport.height) * 100}%`,
                  width: `${(Math.abs(dragNow.x - dragStart.x) / device.viewport.width) * 100}%`,
                  height: `${(Math.abs(dragNow.y - dragStart.y) / device.viewport.height) * 100}%`,
                }}
              />
            )}

            {/* Numbered Annotation Markers */}
            {showOverlays && pins.map((pin, idx) => {
              const leftPct = (pin.x / device.viewport.width) * 100;
              const topPct = (pin.y / device.viewport.height) * 100;
              const badge =
                pin.source === "ai"
                  ? "bg-rose-500 text-white"
                  : pin.status === "draft"
                    ? "bg-amber-500 text-slate-950"
                    : "bg-teal-400 text-slate-950";
              return (
                <div
                  key={pin.id}
                  data-testid={`pin-marker-${pin.id}`}
                  data-status={pin.status}
                  data-kind={pin.kind}
                  title={`${pin.selector}: ${pin.note}`}
                  className="group absolute z-20 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${Math.max(3, Math.min(97, leftPct))}%`,
                    top: `${Math.max(3, Math.min(97, topPct))}%`,
                  }}
                >
                  <div
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold shadow-md ring-2 ring-slate-950 ${badge} ${
                      pin.status === "draft" ? "opacity-80" : ""
                    }`}
                  >
                    {pin.number ?? idx + 1}
                  </div>
                  <div className="pointer-events-none invisible absolute left-6 top-0 z-30 w-48 rounded-md border border-white/15 bg-[#121721]/95 p-2 text-left shadow-xl group-hover:visible">
                    <div className="font-mono-code truncate text-[10px] text-teal-300">
                      {pin.kind} • {pin.status} • {pin.selector}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-100">
                      {pin.note}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Live Animated AI Ghost Cursor Overlay */}
            {aiCursor && aiCursor.visible && (
              <div
                data-testid={`ai-cursor-${device.id}`}
                aria-label={`AI cursor on ${device.name}`}
                className="ai-cursor-glide pointer-events-none absolute z-30"
                style={{
                  left: `${Math.max(0, Math.min(100, (aiCursor.x / device.viewport.width) * 100))}%`,
                  top: `${Math.max(0, Math.min(100, (aiCursor.y / device.viewport.height) * 100))}%`,
                }}
              >
                {aiCursor.action === "click" && (
                  <span className="ai-cursor-ripple absolute left-0 top-0 h-7 w-7 rounded-full border-2 border-teal-400" />
                )}
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  className="-translate-x-0.5 -translate-y-0.5 drop-shadow-md"
                >
                  <path
                    d="M4 3L11.2 20.4L14.1 13.8L20.7 10.9L4 3Z"
                    fill="#14b8a6"
                    stroke="#090d14"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="font-mono-code ml-3 -mt-1 inline-block whitespace-nowrap rounded bg-teal-500 px-1.5 py-0.5 text-[9px] font-semibold text-slate-950 shadow">
                  {aiCursor.label ?? `AI • ${aiCursor.action}`}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Laptop Deck Base SVG */}
        {isLaptop && (
          <svg
            width={outerWidth + 32}
            height={10}
            viewBox={`0 0 ${outerWidth + 32} 10`}
            aria-hidden="true"
            className="pointer-events-none -mt-0.5"
          >
            <path
              d={`M2 1 H${outerWidth + 30} L${outerWidth + 24} 9 H8 Z`}
              fill="#273040"
              stroke="#3b475c"
              strokeWidth="1"
            />
            <rect
              x={(outerWidth + 32) / 2 - 20}
              y={1}
              width={40}
              height={3}
              rx={1.5}
              fill="#151a24"
            />
          </svg>
        )}

        {/* Desktop Monitor Pedestal Stand SVG */}
        {isMonitorStand && (
          <svg
            width={120}
            height={28}
            viewBox="0 0 120 28"
            aria-hidden="true"
            className="pointer-events-none -mt-0.5"
          >
            <rect x="48" y="0" width="24" height="20" fill="#202736" />
            <rect
              x="20"
              y="20"
              width="80"
              height="6"
              rx="3"
              fill="#2a3346"
              stroke="#3b475c"
              strokeWidth="0.8"
            />
          </svg>
        )}

        {/* Inline Pin Comment Composer */}
        {isInspectingThisDevice && pendingInspection && (
          <form
            data-testid={`pin-composer-${device.id}`}
            onSubmit={handlePinFormSubmit}
            onClick={(e) => e.stopPropagation()}
            className="mt-3 w-72 rounded-lg border border-white/15 bg-[#151b27] p-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-300">
                Pin Comment • ({Math.round(pendingInspection.x)},{" "}
                {Math.round(pendingInspection.y)})
              </span>
              <button
                type="button"
                onClick={onCancelPin}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>

            <label className="mt-2 block text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Captured CSS Selector
              <input
                type="text"
                aria-label="Captured CSS Selector"
                value={customSelector || pendingInspection.selector}
                onChange={(e) => setCustomSelector(e.target.value)}
                className="font-mono-code mt-1 w-full rounded border border-white/10 bg-[#0d1119] px-2 py-1 text-[11px] text-teal-300 outline-none focus:border-teal-500"
              />
            </label>

            <label className="mt-2 block text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Issue / Review Note
              <input
                type="text"
                aria-label="Issue Note"
                placeholder="e.g. CTA button overflows right edge"
                value={pinNote}
                onChange={(e) => setPinNote(e.target.value)}
                autoFocus
                className="mt-1 w-full rounded border border-white/10 bg-[#0d1119] px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-amber-400"
              />
            </label>

            <div className="mt-2.5 flex justify-end gap-2">
              <button
                type="submit"
                disabled={!pinNote.trim()}
                className="rounded bg-amber-500 px-3 py-1 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-40"
              >
                Save Pin
              </button>
            </div>
          </form>
        )}

        {/* Shape (region / arrow / screenshot note) composer */}
        {pendingShape && (
          <form
            data-testid={`shape-composer-${device.id}`}
            onSubmit={handleShapeSubmit}
            onClick={(e) => e.stopPropagation()}
            className="mt-3 w-72 rounded-lg border border-white/15 bg-[#151b27] p-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold capitalize text-amber-300">
                {pendingShape.kind === "screenshot"
                  ? "Screenshot Note"
                  : pendingShape.kind}{" "}
                • draft
              </span>
              <button
                type="button"
                onClick={() => setPendingShape(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>
            <input
              type="text"
              aria-label="Annotation Note"
              placeholder="What is wrong here?"
              value={shapeNote}
              onChange={(e) => setShapeNote(e.target.value)}
              autoFocus
              className="mt-2 w-full rounded border border-white/10 bg-[#0d1119] px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-amber-400"
            />
            <div className="mt-2.5 flex justify-end">
              <button
                type="submit"
                disabled={!shapeNote.trim()}
                className="rounded bg-amber-500 px-3 py-1 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-40"
              >
                Add to Review Queue
              </button>
            </div>
          </form>
        )}
      </div>
    </article>
  );
}
