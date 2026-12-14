import { z } from "zod";
import { DeviceProfileSchema, NetworkPresetSchema } from "./devices.js";

export const STUDIO_PORT = 4444;
export const DEFAULT_ENGINE_WS_PORT = 4445;

export const DEFAULT_STUDIO_DEVICE_IDS = [
  "iphone-16-pro",
  "galaxy-s24-ultra",
  "macbook-air-13",
] as const;

export const AnnotationKindSchema = z.enum([
  "pin",
  "region",
  "arrow",
  "screenshot",
]);
export type AnnotationKind = z.infer<typeof AnnotationKindSchema>;

export const AnnotationStatusSchema = z.enum([
  "draft",
  "submitted",
  "ai-detected",
]);
export type AnnotationStatus = z.infer<typeof AnnotationStatusSchema>;

export const AnnotationSourceSchema = z.enum(["human", "ai"]);

export const UserPinSchema = z
  .object({
    id: z.string().min(1),
    deviceId: z.string().min(1),
    selector: z.string().min(1),
    x: z.number().finite(),
    y: z.number().finite(),
    note: z.string().min(1),
    timestamp: z.number().int().nonnegative(),
    kind: AnnotationKindSchema.default("pin"),
    status: AnnotationStatusSchema.default("draft"),
    source: AnnotationSourceSchema.default("human"),
    // Region box / screenshot note geometry (device viewport px)
    width: z.number().finite().nonnegative().optional(),
    height: z.number().finite().nonnegative().optional(),
    // Arrow geometry (device viewport px); x/y is the arrow tail
    x1: z.number().finite().optional(),
    y1: z.number().finite().optional(),
    x2: z.number().finite().optional(),
    y2: z.number().finite().optional(),
    batchId: z.string().min(1).optional(),
    screenshotBase64: z.string().min(1).optional(),
    defectType: z.string().min(1).optional(),
    severity: z.enum(["low", "medium", "high"]).optional(),
    number: z.number().int().positive().optional(),
  })
  .strict();

export type UserPin = z.infer<typeof UserPinSchema>;

export const AiCursorActionSchema = z.enum([
  "move",
  "click",
  "scroll",
  "type",
  "idle",
]);

export type AiCursorAction = z.infer<typeof AiCursorActionSchema>;

export const AiCursorStateSchema = z
  .object({
    deviceId: z.string().min(1),
    x: z.number().finite(),
    y: z.number().finite(),
    action: AiCursorActionSchema,
    label: z.string().optional(),
    visible: z.boolean(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export type AiCursorState = z.infer<typeof AiCursorStateSchema>;

export const LiveSessionSnapshotSchema = z
  .object({
    targetUrl: z.string(),
    syncInput: z.boolean(),
    devices: z.array(DeviceProfileSchema),
    activeDeviceIds: z.array(z.string().min(1)),
    pins: z.array(UserPinSchema),
    aiCursors: z.array(AiCursorStateSchema),
  })
  .strict();

export type LiveSessionSnapshot = z.infer<typeof LiveSessionSnapshotSchema>;

export const StorageStateCookieSchema = z
  .object({
    name: z.string().min(1),
    value: z.string(),
    domain: z.string().min(1),
    path: z.string().min(1),
    expires: z.number(),
    httpOnly: z.boolean(),
    secure: z.boolean(),
    sameSite: z.enum(["Strict", "Lax", "None"]),
  })
  .strict();

export type StorageStateCookie = z.infer<typeof StorageStateCookieSchema>;

export const StorageStateOriginSchema = z
  .object({
    origin: z.string().min(1),
    localStorage: z.array(
      z
        .object({
          name: z.string(),
          value: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

export type StorageStateOrigin = z.infer<typeof StorageStateOriginSchema>;

export const PlaywrightStorageStateSchema = z
  .object({
    cookies: z.array(StorageStateCookieSchema),
    origins: z.array(StorageStateOriginSchema),
  })
  .strict();

export type PlaywrightStorageState = z.infer<
  typeof PlaywrightStorageStateSchema
>;

export const InteractDeviceActionSchema = z.enum([
  "click",
  "scroll",
  "type",
  "navigate",
]);

export type InteractDeviceAction = z.infer<typeof InteractDeviceActionSchema>;

const BoundingRectSnapshotSchema = z
  .object({
    left: z.number(),
    top: z.number(),
    right: z.number(),
    bottom: z.number(),
    width: z.number(),
    height: z.number(),
  })
  .strict();

export const DeviceLayoutAuditSchema = z
  .object({
    passed: z.boolean(),
    horizontalOverflow: z
      .object({
        hasOverflow: z.boolean(),
        scrollWidth: z.number(),
        innerWidth: z.number(),
        clientWidth: z.number(),
        scrollbarWidthPx: z.number(),
        overflowPx: z.number(),
      })
      .strict(),
    offscreenElements: z.array(
      z
        .object({
          selector: z.string(),
          tagName: z.string(),
          reason: z.enum(["extends-right", "extends-left", "clipped-content"]),
          rect: BoundingRectSnapshotSchema,
        })
        .strict(),
    ),
    smallTouchTargets: z.array(
      z
        .object({
          selector: z.string(),
          tagName: z.string(),
          width: z.number(),
          height: z.number(),
          minRequiredPx: z.number(),
          rect: BoundingRectSnapshotSchema,
        })
        .strict(),
    ),
    emulation: z
      .object({
        safeAreaCssVars: z
          .object({
            top: z.string(),
            right: z.string(),
            bottom: z.string(),
            left: z.string(),
          })
          .strict(),
        measuredScrollbarWidthPx: z.number(),
        cpuThrottleApplied: z.boolean(),
        networkPresetApplied: NetworkPresetSchema,
      })
      .strict(),
  })
  .strict();

export const InteractDeviceResultSchema = z
  .object({
    deviceId: z.string().min(1),
    deviceName: z.string().min(1),
    action: InteractDeviceActionSchema,
    url: z.string(),
    cursor: AiCursorStateSchema,
    screenshotBase64: z.string().min(1),
    mimeType: z.literal("image/png"),
    audit: DeviceLayoutAuditSchema,
  })
  .strict();

export type InteractDeviceResult = z.infer<typeof InteractDeviceResultSchema>;

export const SyncAuthResultSchema = z
  .object({
    source: z.string().min(1),
    syncedDeviceIds: z.array(z.string().min(1)),
    cookieCount: z.number().int().nonnegative(),
    originCount: z.number().int().nonnegative(),
    localStorageEntryCount: z.number().int().nonnegative(),
  })
  .strict();

export type SyncAuthResult = z.infer<typeof SyncAuthResultSchema>;

export const VisualDefectTypeSchema = z.enum([
  "overlap",
  "text-clipped",
  "crushed-column",
  "broken-image",
  "safe-area-occlusion",
]);
export type VisualDefectType = z.infer<typeof VisualDefectTypeSchema>;

export const VisualDefectSchema = z
  .object({
    type: VisualDefectTypeSchema,
    selector: z.string().min(1),
    message: z.string().min(1),
    severity: z.enum(["low", "medium", "high"]),
    rect: BoundingRectSnapshotSchema,
  })
  .strict();
export type VisualDefect = z.infer<typeof VisualDefectSchema>;

export const AgenticAuditDeviceResultSchema = z
  .object({
    deviceId: z.string().min(1),
    deviceName: z.string().min(1),
    passed: z.boolean(),
    defects: z.array(VisualDefectSchema),
    screenshotBase64: z.string().min(1).optional(),
    mimeType: z.literal("image/png").optional(),
  })
  .strict();
export type AgenticAuditDeviceResult = z.infer<
  typeof AgenticAuditDeviceResultSchema
>;

export const AgenticAuditResultSchema = z
  .object({
    targetUrl: z.string(),
    devices: z.array(AgenticAuditDeviceResultSchema),
    totalDefects: z.number().int().nonnegative(),
    annotations: z.array(UserPinSchema),
  })
  .strict();
export type AgenticAuditResult = z.infer<typeof AgenticAuditResultSchema>;

export const ScreenshotModeSchema = z.enum(["viewport", "fullPage"]);
export type ScreenshotMode = z.infer<typeof ScreenshotModeSchema>;

export const PinBatchSchema = z
  .object({
    batchId: z.string().min(1),
    submittedAt: z.number().int().nonnegative(),
    pinIds: z.array(z.string().min(1)),
    deviceIds: z.array(z.string().min(1)),
    count: z.number().int().nonnegative(),
  })
  .strict();
export type PinBatch = z.infer<typeof PinBatchSchema>;

// Client (Studio / MCP) -> Engine WebSocket messages
export const StudioClientMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("session:hello"),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:set_sync_input"),
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:set_devices"),
      deviceIds: z.array(z.string().min(1)),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:toggle_device"),
      deviceId: z.string().min(1),
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("input:click"),
      deviceId: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
      button: z.enum(["left", "right", "middle"]).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("input:scroll"),
      deviceId: z.string().min(1),
      deltaX: z.number().finite(),
      deltaY: z.number().finite(),
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("input:type"),
      deviceId: z.string().min(1),
      text: z.string().optional(),
      key: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("input:navigate"),
      url: z.string().url(),
      deviceId: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:inspect"),
      requestId: z.string().min(1),
      deviceId: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:add"),
      deviceId: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
      note: z.string().min(1),
      selector: z.string().min(1).optional(),
      kind: AnnotationKindSchema.optional(),
      width: z.number().finite().nonnegative().optional(),
      height: z.number().finite().nonnegative().optional(),
      x1: z.number().finite().optional(),
      y1: z.number().finite().optional(),
      x2: z.number().finite().optional(),
      y2: z.number().finite().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:remove"),
      pinId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:clear"),
    })
    .strict(),
  z
    .object({
      type: z.literal("ai:cursor"),
      cursor: AiCursorStateSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:get_pins"),
      requestId: z.string().min(1),
      includeDrafts: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:capture_screenshot"),
      requestId: z.string().min(1),
      deviceId: z.string().min(1),
      mode: ScreenshotModeSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("session:submit_pin_batch"),
      pinIds: z.array(z.string().min(1)).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:run_agentic_audit"),
      deviceIds: z.array(z.string().min(1)).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:agentic_audit"),
      requestId: z.string().min(1),
      deviceIds: z.array(z.string().min(1)).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:interact_device"),
      requestId: z.string().min(1),
      deviceId: z.string().min(1),
      action: InteractDeviceActionSchema,
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
      selector: z.string().min(1).optional(),
      deltaX: z.number().finite().optional(),
      deltaY: z.number().finite().optional(),
      text: z.string().optional(),
      key: z.string().min(1).optional(),
      url: z.string().url().optional(),
      label: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:sync_auth"),
      requestId: z.string().min(1),
      sourceDeviceId: z.string().min(1).optional(),
      storageStatePath: z.string().min(1).optional(),
      storageState: PlaywrightStorageStateSchema.optional(),
      reloadPages: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("ping"),
      timestamp: z.number().int().nonnegative().optional(),
    })
    .strict(),
]);

export type StudioClientMessage = z.infer<typeof StudioClientMessageSchema>;

// Engine -> Client (Studio / MCP) WebSocket messages
export const EngineServerMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("session:state"),
      state: LiveSessionSnapshotSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("session:sync_input_changed"),
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:devices_changed"),
      activeDeviceIds: z.array(z.string().min(1)),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:url_changed"),
      url: z.string(),
      deviceIds: z.array(z.string().min(1)),
    })
    .strict(),
  z
    .object({
      type: z.literal("device:frame"),
      deviceId: z.string().min(1),
      mimeType: z.enum(["image/jpeg", "image/png"]),
      dataBase64: z.string().min(1),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      timestamp: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:inspected"),
      requestId: z.string().min(1),
      deviceId: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
      selector: z.string().min(1),
      tagName: z.string().optional(),
      textPreview: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:added"),
      pin: UserPinSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:removed"),
      pinId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:list"),
      pins: z.array(UserPinSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal("ai:cursor_updated"),
      cursor: AiCursorStateSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:pins_result"),
      requestId: z.string().min(1),
      pins: z.array(UserPinSchema),
      targetUrl: z.string(),
      activeDeviceIds: z.array(z.string().min(1)),
      batches: z.array(PinBatchSchema).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:screenshot_captured"),
      requestId: z.string().min(1),
      deviceId: z.string().min(1),
      mode: ScreenshotModeSchema,
      mimeType: z.literal("image/png"),
      dataBase64: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("pin:batch_submitted"),
      batch: PinBatchSchema,
      pins: z.array(UserPinSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:agentic_audit_started"),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:agentic_audit_result"),
      result: AgenticAuditResultSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:agentic_audit_result"),
      requestId: z.string().min(1),
      result: AgenticAuditResultSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:interact_result"),
      requestId: z.string().min(1),
      result: InteractDeviceResultSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:sync_auth_result"),
      requestId: z.string().min(1),
      result: SyncAuthResultSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp:error"),
      requestId: z.string().min(1),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("session:error"),
      message: z.string().min(1),
      code: z.string().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("pong"),
      timestamp: z.number().int().nonnegative(),
    })
    .strict(),
]);

export type EngineServerMessage = z.infer<typeof EngineServerMessageSchema>;

export function parseStudioClientMessage(raw: string): StudioClientMessage {
  const json: unknown = JSON.parse(raw);
  return StudioClientMessageSchema.parse(json);
}

export function parseEngineServerMessage(raw: string): EngineServerMessage {
  const json: unknown = JSON.parse(raw);
  return EngineServerMessageSchema.parse(json);
}

export function serializeStudioClientMessage(
  message: StudioClientMessage,
): string {
  const validated = StudioClientMessageSchema.parse(message);
  return JSON.stringify(validated);
}

export function serializeEngineServerMessage(
  message: EngineServerMessage,
): string {
  const validated = EngineServerMessageSchema.parse(message);
  return JSON.stringify(validated);
}
