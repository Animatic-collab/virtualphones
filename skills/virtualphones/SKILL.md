---
name: virtualphones
description: Inspect, interact with, and audit web apps across 15 emulated phones, tablets, and desktop monitors simultaneously using the virtualphones MCP server and Studio wall.
---

# virtualphones — 15-Device Responsive Wall

Use `virtualphones` whenever you are building, debugging, or verifying responsive web UIs, mobile layouts, safe-area insets, touch target sizes, or cross-browser (WebKit + Chromium) rendering.

> **Verify Target Dev Server First:** Before attaching to a running `localhost` port (`8080`, `3000`, `5173`, etc.), verify that the running process/page actually belongs to the current project workspace rather than another app. If no matching server is running for the current project, start the current project's dev server first (or ask the user).

## MCP Tools (Preferred)

When the `virtualphones` MCP server is connected, prefer these tools:

1. **`inspect_wall`**:
   - Runs `DeviceWallManager` across all 15 devices (5 phones, 5 tablets, 5 monitors) against a target URL.
   - Generates `phones-wall.png`, `tablets-wall.png`, and `monitors-wall.png` contact sheets via `sharp`.
   - Returns structured per-device layout audits: horizontal overflow (`scrollWidth > innerWidth`), off-screen/clipped elements, and `< 44px` touch targets.
2. **`get_user_pins`**:
   - Reads **submitted** annotations (`pin`, `region`, `arrow`, `screenshot` note) from Studio's Review Queue—never unconfirmed `draft` pins—plus `ai-detected` items, batch metadata, and any cropped region screenshots as image blocks.
   - Wait for the user to click **Confirm & Send Batch** in Studio before acting on manual annotations.
3. **`agentic_visual_audit`**:
   - Autonomously audits active devices with **zero human input** for overlapping elements, clipped text, crushed flex/grid columns (`< 160px`), broken images, and safe-area / Dynamic Island occlusion.
   - Auto-places numbered AI annotations on the live Studio wall and returns structured defect findings **plus** PNG image blocks for every failing device so you can visually inspect the UI.
4. **`interact_device`**:
   - Moves the animated **AI Ghost Cursor** in Studio on a target `deviceId` and performs `click`, `scroll`, `type`, or `navigate`.
   - Returns a fresh PNG screenshot and layout audit of that device.
5. **`sync_auth`**:
   - Captures Playwright `storageState` (`cookies` + `localStorage`) from a logged-in `sourceDeviceId` or `storageStatePath` JSON file and propagates the authenticated session to all 15 devices.

## CLI Fallback

If MCP tools are not connected, use the `virtualphones` CLI directly:

- **One-command layout audit**: `virtualphones audit http://localhost:3000 --out ./virtualphones-out`
- **Filter audit by category or devices**: `virtualphones audit http://localhost:3000 --category phone` or `virtualphones audit http://localhost:3000 --devices iphone-16-pro,galaxy-s24-ultra`
- **Launch interactive Studio (`localhost:4444`)**: `virtualphones http://localhost:3000` (optionally `--category phone` or `--devices iphone-16-pro,ipad-mini`)
- **Start MCP stdio server**: `virtualphones mcp`
- **Initialize `.mcp.json` and this skill in a repo**: `virtualphones init`
