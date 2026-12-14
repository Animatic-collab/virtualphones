# virtualphones Engineering Rules

## Workspace Architecture
- Use an npm workspaces monorepo with three packages:
  - `packages/engine`: Playwright multi-device orchestrator, DOM layout checks, and `sharp` contact-sheet stitching.
  - `packages/studio`: React + Vite + Tailwind live interactive device canvas at `localhost:4444`. Communicate with `engine` only over typed WebSocket messages; never import `playwright` or Node `fs`/`child_process` inside `packages/studio`.
  - `packages/mcp-server`: MCP server built with `@modelcontextprotocol/server` exposing `inspect_wall`, `interact_device`, `get_user_pins`, and `sync_auth`.

## Quality & Git Discipline
- Use TypeScript with `"strict": true` and `zod` schemas for device profiles and MCP tool inputs. If using TypeScript 6.0 or newer, include `"types": ["node"]` in `compilerOptions`.
- Add or update Vitest tests for every milestone and verify `npm run typecheck`, `npm run build`, and `npm test` pass before finishing a task.
- Make small, atomic conventional commits (`chore:`, `feat(engine):`, `feat(studio):`, `feat(mcp):`, `test:`, `ci:`) rather than large unreviewed dumps.
