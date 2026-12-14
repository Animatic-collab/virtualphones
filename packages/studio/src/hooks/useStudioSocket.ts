import {
  DEVICE_REGISTRY,
  type DeviceProfile,
} from "@virtualphones/engine/devices";
import {
  DEFAULT_ENGINE_WS_PORT,
  DEFAULT_STUDIO_DEVICE_IDS,
  parseEngineServerMessage,
  serializeStudioClientMessage,
  type AgenticAuditResult,
  type AiCursorState,
  type AnnotationKind,
  type PinBatch,
  type ScreenshotMode,
  type StudioClientMessage,
  type UserPin,
} from "@virtualphones/engine/protocol";
import { useCallback, useEffect, useRef, useState } from "react";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface StreamedDeviceFrame {
  mimeType: "image/jpeg" | "image/png";
  dataBase64: string;
  width: number;
  height: number;
  timestamp: number;
}

export interface PendingPinInspection {
  requestId: string;
  deviceId: string;
  x: number;
  y: number;
  selector: string;
  tagName?: string;
  textPreview?: string;
  isResolving: boolean;
}

export interface SocketLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent<string>) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface UseStudioSocketOptions {
  wsUrl?: string;
  autoConnect?: boolean;
  createSocket?: (url: string) => SocketLike;
}

export function resolveDefaultWsUrl(): string {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("ws");
    if (fromQuery) {
      return fromQuery;
    }
  }
  return `ws://127.0.0.1:${DEFAULT_ENGINE_WS_PORT}`;
}

export function useStudioSocket(options: UseStudioSocketOptions = {}) {
  const wsUrl = options.wsUrl ?? resolveDefaultWsUrl();
  const autoConnect = options.autoConnect ?? true;
  const createSocketRef = useRef(options.createSocket);
  createSocketRef.current = options.createSocket;

  const socketRef = useRef<SocketLike | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>(autoConnect ? "connecting" : "disconnected");
  const [targetUrl, setTargetUrl] = useState<string>("http://localhost:3000");
  const [syncInput, setSyncInputState] = useState<boolean>(false);
  const [devices, setDevices] =
    useState<readonly DeviceProfile[]>(DEVICE_REGISTRY);
  const [activeDeviceIds, setActiveDeviceIds] = useState<Set<string>>(
    () => new Set<string>(DEFAULT_STUDIO_DEVICE_IDS),
  );
  const [frames, setFrames] = useState<Record<string, StreamedDeviceFrame>>({});
  const [pins, setPins] = useState<UserPin[]>([]);
  const [aiCursors, setAiCursors] = useState<Record<string, AiCursorState>>({});
  const [pendingInspection, setPendingInspection] =
    useState<PendingPinInspection | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [agenticRunning, setAgenticRunning] = useState(false);
  const [auditResult, setAuditResult] = useState<AgenticAuditResult | null>(
    null,
  );
  const [lastBatch, setLastBatch] = useState<PinBatch | null>(null);
  const screenshotWaiters = useRef(
    new Map<string, (data: { dataBase64: string; mode: ScreenshotMode }) => void>(),
  );

  const sendMessage = useCallback((message: StudioClientMessage): boolean => {
    const payload = serializeStudioClientMessage(message);
    const socket = socketRef.current;
    if (socket && socket.readyState === 1) {
      socket.send(payload);
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (!autoConnect) {
      setConnectionStatus("disconnected");
      return;
    }

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (disposed) {
        return;
      }

      setConnectionStatus("connecting");
      let socket: SocketLike;
      try {
        socket = createSocketRef.current
          ? createSocketRef.current(wsUrl)
          : (new WebSocket(wsUrl) as unknown as SocketLike);
      } catch {
        setConnectionStatus("disconnected");
        return;
      }

      socketRef.current = socket;

      socket.onopen = () => {
        if (disposed) {
          return;
        }
        setConnectionStatus("connected");
        setLastError(null);
        socket.send(serializeStudioClientMessage({ type: "session:hello" }));
      };

      socket.onmessage = (event: MessageEvent<string>) => {
        if (disposed || typeof event.data !== "string") {
          return;
        }
        try {
          const msg = parseEngineServerMessage(event.data);
          switch (msg.type) {
            case "session:state": {
              setTargetUrl(msg.state.targetUrl);
              setSyncInputState(msg.state.syncInput);
              if (msg.state.devices.length > 0) {
                setDevices(msg.state.devices);
              }
              setActiveDeviceIds(new Set(msg.state.activeDeviceIds));
              setPins(msg.state.pins);
              const cursorMap: Record<string, AiCursorState> = {};
              for (const cursor of msg.state.aiCursors) {
                cursorMap[cursor.deviceId] = cursor;
              }
              setAiCursors(cursorMap);
              break;
            }
            case "session:sync_input_changed": {
              setSyncInputState(msg.enabled);
              break;
            }
            case "session:devices_changed": {
              setActiveDeviceIds(new Set(msg.activeDeviceIds));
              break;
            }
            case "session:url_changed": {
              setTargetUrl(msg.url);
              break;
            }
            case "device:frame": {
              setFrames((prev) => ({
                ...prev,
                [msg.deviceId]: {
                  mimeType: msg.mimeType,
                  dataBase64: msg.dataBase64,
                  width: msg.width,
                  height: msg.height,
                  timestamp: msg.timestamp,
                },
              }));
              break;
            }
            case "pin:inspected": {
              setPendingInspection((prev) => {
                if (!prev || prev.requestId !== msg.requestId) {
                  return prev;
                }
                return {
                  ...prev,
                  selector: msg.selector,
                  tagName: msg.tagName,
                  textPreview: msg.textPreview,
                  isResolving: false,
                };
              });
              break;
            }
            case "pin:added": {
              setPins((prev) =>
                prev.some((p) => p.id === msg.pin.id)
                  ? prev
                  : [...prev, msg.pin],
              );
              break;
            }
            case "pin:removed": {
              setPins((prev) => prev.filter((p) => p.id !== msg.pinId));
              break;
            }
            case "pin:list": {
              setPins(msg.pins);
              break;
            }
            case "ai:cursor_updated": {
              setAiCursors((prev) => ({
                ...prev,
                [msg.cursor.deviceId]: msg.cursor,
              }));
              break;
            }
            case "session:screenshot_captured": {
              const waiter = screenshotWaiters.current.get(msg.requestId);
              if (waiter) {
                screenshotWaiters.current.delete(msg.requestId);
                waiter({ dataBase64: msg.dataBase64, mode: msg.mode });
              }
              break;
            }
            case "pin:batch_submitted": {
              setLastBatch(msg.batch);
              break;
            }
            case "session:agentic_audit_started": {
              setAgenticRunning(true);
              break;
            }
            case "session:agentic_audit_result": {
              setAgenticRunning(false);
              setAuditResult(msg.result);
              break;
            }
            case "session:error": {
              setAgenticRunning(false);
              setLastError(msg.message);
              break;
            }
            case "pong": {
              break;
            }
          }
        } catch (err) {
          setLastError(
            err instanceof Error
              ? err.message
              : "Failed to parse engine message",
          );
        }
      };

      socket.onerror = () => {
        if (!disposed) {
          setConnectionStatus("disconnected");
        }
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        setConnectionStatus("disconnected");
        if (!createSocketRef.current) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [wsUrl, autoConnect]);

  const setSyncInput = useCallback(
    (enabled: boolean) => {
      setSyncInputState(enabled);
      sendMessage({ type: "session:set_sync_input", enabled });
    },
    [sendMessage],
  );

  const setActiveDevices = useCallback(
    (deviceIds: string[]) => {
      setActiveDeviceIds(new Set(deviceIds));
      sendMessage({ type: "session:set_devices", deviceIds });
    },
    [sendMessage],
  );

  const toggleDevice = useCallback(
    (deviceId: string, enabled: boolean) => {
      setActiveDeviceIds((prev) => {
        const next = new Set(prev);
        if (enabled) {
          next.add(deviceId);
        } else {
          next.delete(deviceId);
        }
        return next;
      });
      sendMessage({ type: "session:toggle_device", deviceId, enabled });
    },
    [sendMessage],
  );

  const sendClick = useCallback(
    (deviceId: string, x: number, y: number) => {
      sendMessage({ type: "input:click", deviceId, x, y });
    },
    [sendMessage],
  );

  const sendScroll = useCallback(
    (
      deviceId: string,
      deltaX: number,
      deltaY: number,
      x?: number,
      y?: number,
    ) => {
      sendMessage({ type: "input:scroll", deviceId, deltaX, deltaY, x, y });
    },
    [sendMessage],
  );

  const sendType = useCallback(
    (deviceId: string, payload: { text?: string; key?: string }) => {
      sendMessage({
        type: "input:type",
        deviceId,
        text: payload.text,
        key: payload.key,
      });
    },
    [sendMessage],
  );

  const navigate = useCallback(
    (url: string, deviceId?: string) => {
      setTargetUrl(url);
      sendMessage({ type: "input:navigate", url, deviceId });
    },
    [sendMessage],
  );

  const inspectPinTarget = useCallback(
    (deviceId: string, x: number, y: number) => {
      const requestId = `pin-req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const fallbackSelector = `[data-device-point="${Math.round(x)},${Math.round(y)}"]`;
      const sent = sendMessage({
        type: "pin:inspect",
        requestId,
        deviceId,
        x,
        y,
      });

      setPendingInspection({
        requestId,
        deviceId,
        x,
        y,
        selector: fallbackSelector,
        isResolving: sent,
      });
    },
    [sendMessage],
  );

  const submitPin = useCallback(
    (params: {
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
    }) => {
      const trimmedNote = params.note.trim();
      if (!trimmedNote) {
        return;
      }

      const selector =
        params.selector?.trim() ||
        `[data-device-point="${Math.round(params.x)},${Math.round(params.y)}"]`;

      const sent = sendMessage({
        type: "pin:add",
        deviceId: params.deviceId,
        x: params.x,
        y: params.y,
        note: trimmedNote,
        selector: params.selector?.trim() || undefined,
        kind: params.kind,
        width: params.width,
        height: params.height,
        x1: params.x1,
        y1: params.y1,
        x2: params.x2,
        y2: params.y2,
      });

      if (!sent) {
        // Optimistic offline storage when previewing Studio standalone
        const localPin: UserPin = {
          id: `local-pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          deviceId: params.deviceId,
          selector,
          x: Math.round(params.x),
          y: Math.round(params.y),
          note: trimmedNote,
          timestamp: Date.now(),
          kind: params.kind ?? "pin",
          status: "draft",
          source: "human",
          width: params.width,
          height: params.height,
          x1: params.x1,
          y1: params.y1,
          x2: params.x2,
          y2: params.y2,
        };
        setPins((prev) => [...prev, localPin]);
      }

      setPendingInspection(null);
    },
    [sendMessage],
  );

  const cancelPinInspection = useCallback(() => {
    setPendingInspection(null);
  }, []);

  const removePin = useCallback(
    (pinId: string) => {
      setPins((prev) => prev.filter((p) => p.id !== pinId));
      sendMessage({ type: "pin:remove", pinId });
    },
    [sendMessage],
  );

  const clearPins = useCallback(() => {
    setPins([]);
    sendMessage({ type: "pin:clear" });
  }, [sendMessage]);

  const clearAiPins = useCallback(() => {
    setPins((prev) => {
      for (const pin of prev) {
        if (pin.source === "ai") {
          sendMessage({ type: "pin:remove", pinId: pin.id });
        }
      }
      return prev.filter((p) => p.source !== "ai");
    });
  }, [sendMessage]);

  const submitPinBatch = useCallback(() => {
    const sent = sendMessage({ type: "session:submit_pin_batch" });
    if (!sent) {
      setPins((prev) =>
        prev.map((p) =>
          p.status === "draft" ? { ...p, status: "submitted" } : p,
        ),
      );
    }
  }, [sendMessage]);

  const captureScreenshot = useCallback(
    (deviceId: string, mode: ScreenshotMode) =>
      new Promise<{ dataBase64: string; mode: ScreenshotMode } | null>(
        (resolve) => {
          const requestId = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const sent = sendMessage({
            type: "session:capture_screenshot",
            requestId,
            deviceId,
            mode,
          });
          if (!sent) {
            resolve(null);
            return;
          }
          screenshotWaiters.current.set(requestId, resolve);
          setTimeout(() => {
            if (screenshotWaiters.current.delete(requestId)) {
              resolve(null);
            }
          }, 20_000);
        },
      ),
    [sendMessage],
  );

  const runAgenticAudit = useCallback(() => {
    if (sendMessage({ type: "session:run_agentic_audit" })) {
      setAgenticRunning(true);
    }
  }, [sendMessage]);

  return {
    agenticRunning,
    auditResult,
    lastBatch,
    submitPinBatch,
    captureScreenshot,
    runAgenticAudit,
    wsUrl,
    connectionStatus,
    targetUrl,
    syncInput,
    devices,
    activeDeviceIds,
    frames,
    pins,
    aiCursors,
    pendingInspection,
    lastError,
    setSyncInput,
    setActiveDevices,
    toggleDevice,
    sendClick,
    sendScroll,
    sendType,
    navigate,
    inspectPinTarget,
    submitPin,
    cancelPinInspection,
    removePin,
    clearPins,
    clearAiPins,
  };
}
