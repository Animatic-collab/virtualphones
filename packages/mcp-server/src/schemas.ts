import { z } from "zod";

export const MCP_TOOL_NAMES = [
  "inspect_wall",
  "interact_device",
  "get_user_pins",
  "sync_auth",
  "agentic_visual_audit",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const InspectWallInputSchema = z
  .object({
    url: z
      .string()
      .url()
      .optional()
      .describe(
        "Target URL to audit across the device wall. Defaults to the active live session URL if omitted.",
      ),
    outputDir: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Directory where phones-wall.png, tablets-wall.png, and monitors-wall.png will be saved.",
      ),
    deviceIds: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "Optional subset of device IDs from DEVICE_REGISTRY. Defaults to all 15 devices.",
      ),
    concurrency: z
      .number()
      .int()
      .min(1)
      .max(15)
      .optional()
      .describe("Maximum concurrent browser contexts (default: 5)."),
  })
  .strict();

export type InspectWallInput = z.infer<typeof InspectWallInputSchema>;

export const InteractDeviceInputSchema = z
  .object({
    deviceId: z
      .string()
      .min(1)
      .describe('Target device ID (e.g. "iphone-16-pro", "galaxy-s24-ultra").'),
    action: z
      .enum(["click", "scroll", "type", "navigate"])
      .describe("Interaction type to execute on the device."),
    url: z
      .string()
      .url()
      .optional()
      .describe(
        'Target URL when action is "navigate", or initial session URL if auto-starting a session.',
      ),
    x: z
      .number()
      .finite()
      .optional()
      .describe("Viewport X coordinate in CSS pixels."),
    y: z
      .number()
      .finite()
      .optional()
      .describe("Viewport Y coordinate in CSS pixels."),
    selector: z
      .string()
      .min(1)
      .optional()
      .describe(
        "CSS selector to locate and target on the device (resolves center coordinates for the AI cursor).",
      ),
    deltaX: z
      .number()
      .finite()
      .optional()
      .describe("Horizontal scroll delta in pixels (for scroll action)."),
    deltaY: z
      .number()
      .finite()
      .optional()
      .describe("Vertical scroll delta in pixels (for scroll action)."),
    text: z
      .string()
      .optional()
      .describe("Text characters to type (for type action)."),
    key: z
      .string()
      .min(1)
      .optional()
      .describe('Keyboard key to press, e.g. "Enter" or "Tab" (for type action).'),
    label: z
      .string()
      .optional()
      .describe("Optional AI ghost cursor badge label displayed in Studio."),
  })
  .strict();

export type InteractDeviceInput = z.infer<typeof InteractDeviceInputSchema>;

export const GetUserPinsInputSchema = z
  .object({
    deviceId: z
      .string()
      .min(1)
      .optional()
      .describe("Optional device ID filter to fetch pins for a single device."),
    clearAfterRead: z
      .boolean()
      .optional()
      .describe("If true, clears retrieved pins from the active session."),
    includeDrafts: z
      .boolean()
      .optional()
      .describe(
        "Debug only: also return unsent 'draft' annotations. Default false — drafts stay hidden until the user clicks Confirm & Send Batch in Studio.",
      ),
  })
  .strict();

export type GetUserPinsInput = z.infer<typeof GetUserPinsInputSchema>;

export const SyncAuthInputSchema = z
  .object({
    sourceDeviceId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Active device ID whose authenticated cookies and localStorage should be cloned across the wall.",
      ),
    storageStatePath: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Filesystem path to a Playwright storageState JSON file containing cookies and origins.",
      ),
    reloadPages: z
      .boolean()
      .optional()
      .describe(
        "Whether to reload active device pages after applying cookies and localStorage (default: true).",
      ),
  })
  .strict();

export type SyncAuthInput = z.infer<typeof SyncAuthInputSchema>;

export function validateSyncAuthInput(input: SyncAuthInput): SyncAuthInput {
  const parsed = SyncAuthInputSchema.parse(input);
  if (!parsed.sourceDeviceId && !parsed.storageStatePath) {
    throw new Error(
      'sync_auth requires at least one of "sourceDeviceId" or "storageStatePath".',
    );
  }
  return parsed;
}

export const AgenticVisualAuditInputSchema = z
  .object({
    url: z
      .string()
      .url()
      .optional()
      .describe(
        "Optional URL to load before auditing (defaults to the live session URL, or localhost:3000 when auto-launching).",
      ),
    deviceIds: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Optional subset of active device IDs to audit (default: all active)."),
  })
  .strict();

export type AgenticVisualAuditInput = z.infer<
  typeof AgenticVisualAuditInputSchema
>;
