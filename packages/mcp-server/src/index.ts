import { z } from "zod";

export const MCP_TOOL_NAMES = [
  "inspect_wall",
  "interact_device",
  "get_user_pins",
  "sync_auth",
] as const;

export const InspectWallInputSchema = z.object({
  url: z.string().url(),
});

export type InspectWallInput = z.infer<typeof InspectWallInputSchema>;
