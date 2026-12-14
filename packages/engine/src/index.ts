export {
  BrowserEngineSchema,
  DEVICE_REGISTRY,
  DeviceCategorySchema,
  DeviceProfileSchema,
  DeviceRegistrySchema,
  EmulationSchema,
  NetworkPresetSchema,
  SafeAreaSchema,
  ViewportSchema,
  getDeviceById,
  getDevicesByCategory,
} from "./devices.js";

export type {
  BrowserEngine,
  DeviceCategory,
  DeviceProfile,
  Emulation,
  NetworkPreset,
  SafeArea,
  Viewport,
} from "./devices.js";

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
} from "./protocol.js";

export type {
  AiCursorAction,
  AiCursorState,
  EngineServerMessage,
  LiveSessionSnapshot,
  StudioClientMessage,
  UserPin,
} from "./protocol.js";

export {
  DEFAULT_NAVIGATION_TIMEOUT_MS,
  DEFAULT_WALL_CONCURRENCY,
  DeviceWallManager,
  TOUCH_TARGET_MIN_PX,
  WallRunOptionsSchema,
} from "./wall-manager.js";

export type {
  BoundingRectSnapshot,
  DeviceLayoutAudit,
  DeviceWallItemResult,
  DeviceWallManagerOptions,
  EmulationAuditSnapshot,
  HorizontalOverflowAudit,
  OffscreenElementIssue,
  SmallTouchTargetIssue,
  WallRunOptions,
  WallRunResult,
  WallSheetOutputs,
} from "./wall-manager.js";

export { LiveWallSessionServer } from "./live-session.js";
export type { LiveWallSessionOptions } from "./live-session.js";
