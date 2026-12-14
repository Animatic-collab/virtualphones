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
  DEFAULT_STUDIO_DEVICE_IDS,
  DeviceLayoutAuditSchema,
  EngineServerMessageSchema,
  InteractDeviceActionSchema,
  InteractDeviceResultSchema,
  LiveSessionSnapshotSchema,
  PlaywrightStorageStateSchema,
  STUDIO_PORT,
  StorageStateCookieSchema,
  StorageStateOriginSchema,
  StudioClientMessageSchema,
  SyncAuthResultSchema,
  UserPinSchema,
  AnnotationKindSchema,
  AnnotationStatusSchema,
  VisualDefectSchema,
  AgenticAuditResultSchema,
  PinBatchSchema,
  ScreenshotModeSchema,
  parseEngineServerMessage,
  parseStudioClientMessage,
  serializeEngineServerMessage,
  serializeStudioClientMessage,
} from "./protocol.js";

export type {
  AiCursorAction,
  AiCursorState,
  EngineServerMessage,
  InteractDeviceAction,
  InteractDeviceResult,
  LiveSessionSnapshot,
  PlaywrightStorageState,
  StorageStateCookie,
  StorageStateOrigin,
  StudioClientMessage,
  SyncAuthResult,
  UserPin,
  AnnotationKind,
  AnnotationStatus,
  VisualDefect,
  AgenticAuditResult,
  AgenticAuditDeviceResult,
  PinBatch,
  ScreenshotMode,
} from "./protocol.js";

export { CRUSHED_COLUMN_MIN_PX, evaluateVisualDefects } from "./visual-audit.js";

export {
  DEFAULT_NAVIGATION_TIMEOUT_MS,
  DEFAULT_WALL_CONCURRENCY,
  DeviceWallManager,
  TOUCH_TARGET_MIN_PX,
  WallRunOptionsSchema,
  evaluatePageLayoutAudit,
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
export type {
  InteractDeviceParams,
  LiveWallSessionOptions,
  SyncAuthParams,
} from "./live-session.js";
