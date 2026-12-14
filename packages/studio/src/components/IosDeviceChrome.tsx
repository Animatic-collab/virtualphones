import type { DeviceProfile } from "@virtualphones/engine/devices";
import type { AiCursorState } from "@virtualphones/engine/protocol";
import { useState, type MouseEvent } from "react";

export interface IosDeviceChromeProps {
  device: DeviceProfile;
  displayWidth: number;
  displayHeight: number;
  targetUrl?: string;
  aiCursor?: AiCursorState;
  isPageLoading?: boolean;
  isSafariCollapsed: boolean;
  onReloadDevice?: (deviceId: string) => void;
}

const SPRING_TRANSITION = "all 380ms cubic-bezier(0.32, 0.72, 0, 1)";

function extractHostname(rawUrl?: string): string {
  if (!rawUrl) {
    return "localhost:3000";
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.host || parsed.hostname || rawUrl;
  } catch {
    return rawUrl.replace(/^https?:\/\//i, "").split("/")[0] || "localhost";
  }
}

export function IosDeviceChrome({
  device,
  displayWidth,
  displayHeight,
  targetUrl,
  aiCursor,
  isPageLoading = false,
  isSafariCollapsed,
  onReloadDevice,
}: IosDeviceChromeProps) {
  const [isQuickInspectOpen, setIsQuickInspectOpen] = useState<boolean>(false);

  const isIphone16Pro = device.id === "iphone-16-pro";
  const isIphoneSe = device.id === "iphone-se";

  if (!isIphone16Pro && !isIphoneSe) {
    return null;
  }

  const scale = displayWidth / device.viewport.width;
  const hostname = extractHostname(targetUrl);
  const isAiActive = Boolean(aiCursor && aiCursor.visible);

  // Proportional Dynamic Island dimensions (126px x 37px on 402px width)
  const idleIslandW = Math.round(126 * scale);
  const idleIslandH = Math.round(37 * scale);

  const islandWidth = isQuickInspectOpen
    ? Math.round(displayWidth * 0.88)
    : isAiActive
      ? Math.round(displayWidth * 0.66)
      : isPageLoading
        ? Math.round(displayWidth * 0.56)
        : idleIslandW;

  const islandHeight = isQuickInspectOpen
    ? 92
    : isAiActive || isPageLoading
      ? Math.max(idleIslandH + 4, 26)
      : idleIslandH;

  const islandRadius = isQuickInspectOpen ? 18 : 9999;

  const handleIslandClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setIsQuickInspectOpen((prev) => !prev);
  };

  const handleReloadClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onReloadDevice?.(device.id);
  };

  const handleNavNoopClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
  };

  const statusBarHeight = isIphone16Pro
    ? Math.max(26, Math.round(device.safeArea.top * scale))
    : Math.max(16, Math.round(device.safeArea.top * scale));

  const homeIndicatorBottomPx = isIphone16Pro
    ? Math.max(5, Math.round(8 * scale))
    : 4;

  const safariBottomOffsetPx = isIphone16Pro
    ? Math.max(12, Math.round((device.safeArea.bottom - 10) * scale))
    : 0;

  return (
    <>
      {/* iOS Status Bar */}
      <div
        data-testid={`ios-status-bar-${device.id}`}
        className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between text-[9px] font-semibold tracking-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
          isIphone16Pro ? "px-4 pt-1" : "px-2.5"
        }`}
        style={{ height: `${statusBarHeight}px` }}
      >
        <span className="tabular-nums">9:41</span>

        <div className="flex items-center gap-1">
          {/* 5G / Cellular Signal Bars */}
          <svg
            width="12"
            height="9"
            viewBox="0 0 12 9"
            fill="currentColor"
            aria-hidden="true"
          >
            <rect x="0" y="6" width="2" height="3" rx="0.5" />
            <rect x="3" y="4.5" width="2" height="4.5" rx="0.5" />
            <rect x="6" y="2.5" width="2" height="6.5" rx="0.5" />
            <rect x="9" y="0.5" width="2" height="8.5" rx="0.5" />
          </svg>
          {isIphone16Pro && <span className="text-[8px]">5G</span>}
          {/* Wi-Fi Icon */}
          <svg
            width="11"
            height="9"
            viewBox="0 0 16 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M1.5 4.2C5.2 1 10.8 1 14.5 4.2" />
            <path d="M4.2 7C6.4 5 9.6 5 11.8 7" />
            <circle cx="8" cy="10" r="1.2" fill="currentColor" stroke="none" />
          </svg>
          {/* Battery Icon */}
          <svg
            width="16"
            height="9"
            viewBox="0 0 20 10"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="0.75"
              y="0.75"
              width="16.5"
              height="8.5"
              rx="2.2"
              stroke="currentColor"
              strokeOpacity="0.8"
              strokeWidth="1.2"
            />
            <rect
              x="2.2"
              y="2.2"
              width="13.5"
              height="5.6"
              rx="1"
              fill="currentColor"
            />
            <path
              d="M18.2 3.4V6.6"
              stroke="currentColor"
              strokeOpacity="0.7"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </div>
      </div>

      {/* Interactive Dynamic Island (iPhone 16 Pro) */}
      {isIphone16Pro && (
        <button
          type="button"
          data-testid={`dynamic-island-${device.id}`}
          aria-expanded={isQuickInspectOpen}
          aria-label="Toggle Dynamic Island Quick-Inspect"
          onClick={handleIslandClick}
          style={{
            width: `${islandWidth}px`,
            height: `${islandHeight}px`,
            borderRadius: `${islandRadius}px`,
            transition: SPRING_TRANSITION,
          }}
          className="absolute left-1/2 top-2 z-30 flex -translate-x-1/2 flex-col justify-center overflow-hidden bg-black px-2.5 text-left text-white shadow-lg ring-1 ring-white/15 focus:outline-none"
        >
          {isQuickInspectOpen ? (
            <div
              data-testid={`dynamic-island-inspect-${device.id}`}
              className="flex w-full flex-col gap-1 py-1"
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold text-white">
                  {device.name}
                </span>
                <span className="font-mono-code rounded bg-teal-500/20 px-1.5 py-0.5 text-[9px] font-medium text-teal-300">
                  {device.browser}
                </span>
              </div>
              <div className="font-mono-code flex items-center justify-between text-[9px] text-slate-300">
                <span>
                  {device.viewport.width}×{device.viewport.height}
                </span>
                <span>DPR {device.viewport.deviceScaleFactor}x</span>
              </div>
              <div className="font-mono-code rounded bg-white/10 px-1.5 py-1 text-[8.5px] text-amber-300">
                safe-area-inset-top: {device.safeArea.top}px • bottom:{" "}
                {device.safeArea.bottom}px
              </div>
            </div>
          ) : isAiActive && aiCursor ? (
            <div
              data-testid={`dynamic-island-ai-${device.id}`}
              className="flex w-full items-center justify-between gap-1.5"
            >
              <span className="flex items-center gap-1.5 truncate text-[9px] font-medium text-teal-300">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-400 animate-pulse" />
                <span className="truncate">
                  {aiCursor.label ?? `AI • ${aiCursor.action}`}
                </span>
              </span>
              <span className="font-mono-code shrink-0 text-[8px] text-slate-400">
                LIVE
              </span>
            </div>
          ) : isPageLoading ? (
            <div
              data-testid={`dynamic-island-loading-${device.id}`}
              className="flex w-full items-center justify-between gap-1.5"
            >
              <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border border-teal-400 border-t-transparent" />
              <span className="font-mono-code truncate text-[9px] text-slate-200">
                {hostname}
              </span>
            </div>
          ) : (
            <div className="flex w-full items-center justify-end">
              {/* Subtle camera-lens glass highlight */}
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full bg-[#0e1526] ring-1 ring-slate-700/70 shadow-inner"
                style={{
                  backgroundImage:
                    "radial-gradient(circle at 35% 35%, rgba(56, 189, 248, 0.35), rgba(15, 23, 42, 0.95) 65%)",
                }}
              />
            </div>
          )}
        </button>
      )}

      {/* Frosted Bottom Safari Bar (floating capsule on iPhone 16 Pro, classic full-width bar on iPhone SE) */}
      <div
        data-testid={`ios-safari-bar-${device.id}`}
        data-collapsed={isSafariCollapsed ? "true" : "false"}
        style={{
          bottom: `${safariBottomOffsetPx}px`,
          transition: SPRING_TRANSITION,
          width: isIphoneSe
            ? "100%"
            : isSafariCollapsed
              ? `${Math.round(displayWidth * 0.56)}px`
              : `${Math.round(displayWidth * 0.92)}px`,
          height: isSafariCollapsed ? (isIphoneSe ? "20px" : "18px") : "28px",
        }}
        className={
          isIphoneSe
            ? "absolute inset-x-0 z-20 flex items-center justify-between border-t border-white/15 bg-slate-900/85 px-2.5 text-slate-100 backdrop-blur-md"
            : "absolute left-1/2 z-20 flex -translate-x-1/2 items-center justify-between rounded-full border border-white/15 bg-slate-900/75 px-2 text-slate-100 shadow-lg backdrop-blur-md"
        }
      >
        {!isSafariCollapsed && (
          <div className="flex items-center gap-1 text-[11px] text-slate-300">
            <button
              type="button"
              aria-label="Safari Back"
              onClick={handleNavNoopClick}
              className="px-1 hover:text-white"
            >
              ‹
            </button>
            <button
              type="button"
              aria-label="Safari Forward"
              onClick={handleNavNoopClick}
              className="px-1 hover:text-white"
            >
              ›
            </button>
          </div>
        )}

        <div className="flex min-w-0 flex-1 items-center justify-center gap-1 px-1">
          <svg
            width="8"
            height="9"
            viewBox="0 0 12 14"
            fill="currentColor"
            className="shrink-0 text-slate-400"
            aria-hidden="true"
          >
            <path d="M9.5 6H9V4a3 3 0 0 0-6 0v2h-.5A1.5 1.5 0 0 0 1 7.5v4A1.5 1.5 0 0 0 2.5 13h7A1.5 1.5 0 0 0 11 11.5v-4A1.5 1.5 0 0 0 9.5 6ZM4.5 4a1.5 1.5 0 0 1 3 0v2h-3V4Z" />
          </svg>
          <span className="font-mono-code truncate text-[9px] font-medium text-slate-100">
            {hostname}
          </span>
        </div>

        {!isSafariCollapsed && (
          <button
            type="button"
            data-testid={`ios-safari-reload-${device.id}`}
            aria-label="Reload page"
            onClick={handleReloadClick}
            className="px-1 text-[10px] text-slate-300 hover:text-white"
          >
            ↻
          </button>
        )}
      </div>

      {/* Bottom Home Indicator Pill (34px bottom safe area on iPhone 16 Pro) */}
      {isIphone16Pro && (
        <div
          aria-hidden="true"
          style={{ bottom: `${homeIndicatorBottomPx}px` }}
          className="pointer-events-none absolute left-1/2 z-20 h-1 w-20 -translate-x-1/2 rounded-full bg-white/60"
        />
      )}
    </>
  );
}
