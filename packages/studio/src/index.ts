export const STUDIO_PORT = 4444;

export type StudioWsMessage =
  | { type: "ping" }
  | { type: "pong" }
  | { type: "wall:sync"; deviceIds: string[] };

export function createPingMessage(): StudioWsMessage {
  return { type: "ping" };
}
