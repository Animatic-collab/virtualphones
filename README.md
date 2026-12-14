# virtualphones

A local-first, 15-device responsive hardware wall for testing web applications across phones, tablets, and desktop monitors simultaneously — complete with automated DOM layout audits, `sharp` contact-sheet stitching, an interactive live Studio canvas at `localhost:4444`, and a stdio MCP server for AI coding agents.

---

## Fastest Setup: Download & Drag Into Your Agent

1. **Download** [`virtualphones-agent-setup.md`](https://github.com/Animatic-collab/virtualphones/releases/latest/download/virtualphones-agent-setup.md) (one click).
2. **Drag & drop** the file into **Antigravity**, **Claude Code**, **Cursor**, or **Windsurf** inside your web project.
3. Your agent will automatically install `virtualphones` into `~/.virtualphones`, configure `.mcp.json` + `.agents/skills/virtualphones/SKILL.md`, detect your dev server port, and launch the 15-device wall at `http://127.0.0.1:4444` or run an immediate layout audit.

**Or paste this one-liner prompt directly into your agent:**

```text
Follow the setup instructions in https://github.com/Animatic-collab/virtualphones/releases/latest/download/virtualphones-agent-setup.md to install virtualphones into ~/.virtualphones, run init in this project, and inspect my local dev server across all 15 devices.
```

---

## Overview & Architecture

`virtualphones` is an npm workspaces monorepo with three strictly decoupled packages:

```text
┌───────────────────────────┐        stdio (JSON-RPC)        ┌──────────────────────────────┐
│  Claude Code / AI Agent   │ ◄────────────────────────────► │    packages/mcp-server       │
└───────────────────────────┘                                │  (@virtualphones/mcp-server) │
                                                             └──────────────┬───────────────┘
                                                                            │ WebSocket / Direct
┌───────────────────────────┐    Typed Zod WebSocket (ws)    ┌──────────────▼───────────────┐
│     packages/studio       │ ◄────────────────────────────► │       packages/engine        │
│   (@virtualphones/studio) │     localhost:4444 ↔ :4445     │    (@virtualphones/engine)   │
│  React + Vite + Tailwind  │                                │  Playwright + CDP + sharp    │
└───────────────────────────┘                                └──────────────────────────────┘
```

- **`packages/engine` (`@virtualphones/engine`)**:
  - **15-Device Hardware Registry** (`src/devices.ts`): Strict `zod`-validated hardware profiles across WebKit and Chromium.
  - **`DeviceWallManager`** (`src/wall-manager.ts`): Bounded-concurrency (default `5`) Playwright runner that audits horizontal overflow (`scrollWidth > innerWidth`), off-screen/clipped elements, and `< 44px` touch targets, and stitches labeled PNG comparison grids (`phones-wall.png`, `tablets-wall.png`, `monitors-wall.png`) via `sharp`.
  - **`LiveWallSessionServer`** (`src/live-session.ts`): Persistent multi-device WebSocket server streaming live frames (Chromium CDP `Page.startScreencast` + WebKit polling fallback), forwarding single-device or selector-aware **Sync Input** events, storing developer-pinned comments, broadcasting AI ghost cursor coordinates, and syncing Playwright `storageState` auth across contexts.
- **`packages/studio` (`@virtualphones/studio`)**:
  - React + Vite + Tailwind interactive canvas served at `http://127.0.0.1:4444`.
  - Zoomable/pannable 15-device wall inside bespoke SVG hardware bezels (Dynamic Island, safe-area inset guides, laptop decks, and monitor pedestal stands) with direct click/scroll/type forwarding, **Sync Input** toggle, **Pin Comment** selector capture, and live **AI Cursor** overlays.
  - Strictly browser-only: communicates with `engine` exclusively over typed `zod`-validated WebSocket messages (`@virtualphones/engine/protocol`) and never imports `playwright`, `sharp`, `fs`, or `child_process`.
- **`packages/mcp-server` (`@virtualphones/mcp-server`)**:
  - Stdio MCP server built with `@modelcontextprotocol/server` exposing `inspect_wall`, `interact_device`, `get_user_pins`, and `sync_auth` with strict `zod` input validation.

---

## 15-Device Hardware Matrix

### Phones (5)

| ID | Name | Browser | Viewport (DPR) | Safe Area (`T/R/B/L` px) | Emulation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `iphone-se` | iPhone SE | `webkit` | `375×667` (`2x`) | `20 / 0 / 0 / 0` | Mobile + Touch |
| `iphone-16-pro` | iPhone 16 Pro | `webkit` | `402×874` (`3x`) | `59 / 0 / 34 / 0` | Dynamic Island safe area, Touch |
| `galaxy-s24-ultra` | Galaxy S24 Ultra | `chromium` | `412×915` (`3.5x`) | `32 / 0 / 16 / 0` | Mobile + Touch |
| `budget-moto-g` | Budget Moto G | `chromium` | `360×800` (`2x`) | `24 / 0 / 16 / 0` | **4x CPU throttle**, **3G** network, Touch |
| `galaxy-z-fold-unfolded` | Galaxy Z Fold Unfolded | `chromium` | `717×841` (`3x`) | `24 / 0 / 16 / 0` | Mobile + Touch |

### Tablets (5)

| ID | Name | Browser | Viewport (DPR) | Safe Area (`T/R/B/L` px) | Emulation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ipad-mini` | iPad Mini | `webkit` | `744×1133` (`2x`) | `24 / 0 / 20 / 0` | Mobile + Touch |
| `ipad-air-11` | iPad Air 11 | `webkit` | `820×1180` (`2x`) | `24 / 0 / 20 / 0` | Mobile + Touch |
| `ipad-pro-13-landscape` | iPad Pro 13 Landscape | `webkit` | `1366×1024` (`2x`) | `24 / 0 / 20 / 0` | Mobile + Touch (Landscape) |
| `galaxy-tab-s9` | Galaxy Tab S9 | `chromium` | `800×1280` (`2x`) | `24 / 0 / 16 / 0` | Mobile + Touch |
| `surface-pro` | Surface Pro | `chromium` | `912×1368` (`2x`) | `0 / 0 / 0 / 0` | Touch, **17px** classic scrollbar |

### Monitors (5)

| ID | Name | Browser | Viewport (DPR) | Safe Area (`T/R/B/L` px) | Emulation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `macbook-air-13` | 13" MacBook Air | `webkit` | `1280×832` (`2x`) | `0 / 0 / 0 / 0` | Desktop overlay scrollbar (`0px`) |
| `budget-windows-laptop-15` | 15" Budget Windows Laptop | `chromium` | `1366×768` (`1x`) | `0 / 0 / 0 / 0` | **17px** classic scrollbar |
| `monitor-24-1080p` | 24" 1080p Monitor | `chromium` | `1920×1080` (`1x`) | `0 / 0 / 0 / 0` | **17px** classic scrollbar |
| `display-27-4k` | 27" 4K Display | `chromium` | `2560×1440` (`2x`) | `0 / 0 / 0 / 0` | **17px** classic scrollbar |
| `ultrawide-34` | 34" Ultrawide | `chromium` | `3440×1440` (`1x`) | `0 / 0 / 0 / 0` | **17px** classic scrollbar |

---

## Quick Start

### Option A: Download Prebuilt Release Archive (No Build Required)

1. Download `virtualphones-<tag>.tar.gz` (macOS / Linux) or `virtualphones-<tag>.zip` (Windows) from [**GitHub Releases**](https://github.com/Animatic-collab/virtualphones/releases).
2. Extract the archive and install Playwright browsers once:

```bash
tar -xzf virtualphones-v0.1.0.tar.gz
cd virtualphones
npx playwright install chromium webkit
```

3. Run any command directly with the bundled launcher:

```bash
./virtualphones http://localhost:3000                 # Serve Studio (localhost:4444) + 15-device wall
./virtualphones http://localhost:3000 --category phone # Launch only the 5 phone profiles in Studio
./virtualphones audit http://localhost:3000           # Run layout audit & stitch PNG contact sheets
./virtualphones audit http://localhost:3000 --devices iphone-16-pro,budget-moto-g
./virtualphones init                                  # Configure .mcp.json + Antigravity skill in your repo
```

### Option B: From Source

**Prerequisites**: Node.js `22+` and npm `10+`

```bash
npm install
npx playwright install chromium webkit
npm run build
```

*(On Linux hosts missing system browser libraries, run `npx playwright install --with-deps chromium webkit`.)*

```bash
npm run start:studio
# Or pass a custom target URL:
node packages/cli/dist/index.js http://localhost:3000
```

---

## Antigravity & Claude Code / MCP Setup

### 1-Command Setup (`virtualphones init`)

From inside any web project you want to test, run:

```bash
virtualphones init
```

This single command:
1. Creates (or updates) `.mcp.json` with the `virtualphones` stdio MCP server entry.
2. Installs the Antigravity skill into `.agents/skills/virtualphones/SKILL.md` so Antigravity automatically knows when and how to invoke `inspect_wall`, `interact_device`, `get_user_pins`, and `sync_auth`.

### Manual `.mcp.json` Configuration

```json
{
  "mcpServers": {
    "virtualphones": {
      "command": "node",
      "args": ["/absolute/path/to/virtualphones/packages/cli/dist/index.js", "mcp"],
      "env": {
        "VIRTUALPHONES_URL": "http://localhost:3000",
        "VIRTUALPHONES_WS_URL": "ws://127.0.0.1:4445"
      }
    }
  }
}
```

### Exposed MCP Tools

| Tool | Description |
| :--- | :--- |
| `inspect_wall` | Runs `DeviceWallManager` against a target URL (or active Studio session URL), writes `phones-wall.png`, `tablets-wall.png`, and `monitors-wall.png` via `sharp`, and returns per-device horizontal overflow, clipped element, and `< 44px` touch-target audit results. |
| `interact_device` | Connects to the running `LiveWallSessionServer` (or launches one on demand), animates the AI ghost cursor in Studio on the target `deviceId`, performs `click`, `scroll`, `type`, or `navigate`, and returns a fresh PNG screenshot plus layout audit. |
| `get_user_pins` | Fetches all human-pinned comments (`id`, `deviceId`, `selector`, `x`, `y`, `note`, `timestamp`) created in Studio's **Pin Comment** mode so the agent knows exactly which DOM elements the developer flagged. |
| `sync_auth` | Captures Playwright `storageState` (cookies + `localStorage`) from a `sourceDeviceId` or a `storageStatePath` JSON file and propagates it across all active device contexts in the wall. |

---

## Contributing & Quality Checks

Before opening or merging a pull request, run the full monorepo verification suite:

```bash
npm run typecheck
npm run build
npm test
```

Please follow the engineering rules in [`AGENTS.md`](./AGENTS.md):
- Keep TypeScript `"strict": true` with `zod` schemas for device profiles, WebSocket messages, and MCP tool inputs (and `"types": ["node"]` in `compilerOptions` for TypeScript 6.0+ compatibility).
- Never import `playwright`, `sharp`, or Node `fs`/`child_process` inside `packages/studio`.
- Add or update Vitest tests for every milestone.
- Use small, atomic conventional commits (`chore:`, `feat(engine):`, `feat(studio):`, `feat(mcp):`, `test:`, `docs:`, `ci:`).
