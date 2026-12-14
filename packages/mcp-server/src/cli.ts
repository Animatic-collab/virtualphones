#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  createVirtualPhonesMcpServer,
  type VirtualPhonesMcpServerOptions,
} from "./server.js";

export async function startMcpStdioServer(
  options: VirtualPhonesMcpServerOptions = {},
): Promise<{ close: () => Promise<void> }> {
  const { mcpServer, close } = createVirtualPhonesMcpServer(options);
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  return { close };
}

async function main(): Promise<void> {
  const { close } = await startMcpStdioServer();

  const shutdown = async () => {
    await close();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

if (
  process.argv[1] &&
  (process.argv[1].endsWith("/cli.js") || process.argv[1].endsWith("/cli.ts"))
) {
  void main().catch((error) => {
    console.error(
      "[virtualphones-mcp] Fatal error:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  });
}
