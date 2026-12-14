export {
  AiCursorActionSchema,
  AiCursorStateSchema,
  DEFAULT_ENGINE_WS_PORT,
  EngineServerMessageSchema,
  LiveSessionSnapshotSchema,
  STUDIO_PORT,
  StudioClientMessageSchema,
  UserPinSchema,
  parseEngineServerMessage,
  parseStudioClientMessage,
  serializeEngineServerMessage,
  serializeStudioClientMessage,
} from "@virtualphones/engine/protocol";

export type {
  AiCursorAction,
  AiCursorState,
  EngineServerMessage,
  LiveSessionSnapshot,
  StudioClientMessage,
  UserPin,
} from "@virtualphones/engine/protocol";

export { App } from "./App.js";
export type { CategoryFilter } from "./App.js";
export { DeviceFrame, computeDisplayDimensions } from "./components/DeviceFrame.js";
export type { DeviceFrameProps } from "./components/DeviceFrame.js";
export { IosDeviceChrome } from "./components/IosDeviceChrome.js";
export type { IosDeviceChromeProps } from "./components/IosDeviceChrome.js";
export { resolveDefaultWsUrl, useStudioSocket } from "./hooks/useStudioSocket.js";
export type {
  ConnectionStatus,
  PendingPinInspection,
  SocketLike,
  StreamedDeviceFrame,
  UseStudioSocketOptions,
} from "./hooks/useStudioSocket.js";
