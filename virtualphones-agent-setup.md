# virtualphones — Agent Bootstrap Instructions

You are setting up **`virtualphones`** in the user's current project workspace.

## What `virtualphones` Is

`virtualphones` is a local-first **15-device responsive hardware wall** (5 Phones, 5 Tablets, 5 Monitors across WebKit and Chromium) with:
- **Interactive Studio UI** at `http://127.0.0.1:4444` (zoomable/pannable SVG hardware bezels, Dynamic Island & safe-area guides, Sync Input, Pin Comment, and live AI Ghost Cursor).
- **Automated DOM Layout Auditor & `sharp` Contact-Sheet Stitcher** (detects horizontal overflow `scrollWidth > innerWidth`, off-screen/clipped elements, and `< 44px` touch targets, outputting `phones-wall.png`, `tablets-wall.png`, and `monitors-wall.png`).
- **Stdio MCP Server** exposing 4 tools to AI coding agents:
  - `inspect_wall`: Run the 15-device layout audit and stitch comparison PNG walls.
  - `interact_device`: Move the AI ghost cursor in Studio and `click`, `scroll`, `type`, or `navigate` on a target device, returning a fresh screenshot and audit.
  - `get_user_pins`: Read human-pinned DOM comments (`id`, `deviceId`, `selector`, `x`, `y`, `note`, `timestamp`) flagged by the developer in Studio.
  - `sync_auth`: Propagate Playwright `storageState` (cookies + `localStorage`) from a logged-in device or JSON file across all 15 devices.

---

## Step-by-Step Setup Instructions (Execute Automatically)

Follow these steps in order in the user's current workspace:

### Step 1: Ensure `~/.virtualphones/virtualphones` Is Installed

Check whether `~/.virtualphones/virtualphones` already exists:

```bash
ls -la "$HOME/.virtualphones/virtualphones" 2>/dev/null
```

If it does **not** exist, download and extract the latest release archive from `https://github.com/Animatic-collab/virtualphones/releases/latest` into `~/.virtualphones`, then ensure Playwright `chromium` and `webkit` browsers are installed:

**macOS / Linux:**
```bash
set -euo pipefail
TAG=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/Animatic-collab/virtualphones/releases/latest | awk -F/ '{print $NF}')
mkdir -p "$HOME/.virtualphones"
curl -fsSL "https://github.com/Animatic-collab/virtualphones/releases/download/${TAG}/virtualphones-${TAG}.tar.gz" \
  | tar -xz --strip-components=1 -C "$HOME/.virtualphones"
chmod +x "$HOME/.virtualphones/virtualphones"
npx --prefix "$HOME/.virtualphones" playwright install chromium webkit
```

*(If running on Linux without browser system libraries, run `npx --prefix "$HOME/.virtualphones" playwright install --with-deps chromium webkit`.)*

### Step 2: Initialize This Project Workspace

Run `init` inside the user's current project root to configure `.mcp.json` and install the Antigravity skill at `.agents/skills/virtualphones/SKILL.md`:

```bash
"$HOME/.virtualphones/virtualphones" init
```

Verify `.mcp.json` and `.agents/skills/virtualphones/SKILL.md` were created.

### Step 3: Detect the Local Dev Server & Launch or Audit

1. Inspect the current workspace (`package.json`, running processes/ports, or `.env`) to detect the project's local dev server port (for example `http://localhost:3000`, `http://localhost:5173`, `http://localhost:4321`, or `http://localhost:8080`).
2. If no dev server URL can be inferred or reached, ask the user for their target URL.
3. Once you have the URL, either:
   - **Run an immediate 15-device layout audit** (or filter with `--category` / `--devices`):
     ```bash
     "$HOME/.virtualphones/virtualphones" audit <URL> --out ./virtualphones-out
     # Optional targeted audit:
     "$HOME/.virtualphones/virtualphones" audit <URL> --category phone
     "$HOME/.virtualphones/virtualphones" audit <URL> --devices iphone-16-pro,galaxy-s24-ultra
     ```
   - **And/or launch the live interactive Studio wall** (background daemon) at `http://127.0.0.1:4444`:
     ```bash
     "$HOME/.virtualphones/virtualphones" <URL>
     # Or launch a focused subset:
     "$HOME/.virtualphones/virtualphones" <URL> --category phone,tablet
     ```
4. Report the installed paths, Studio URL (`http://127.0.0.1:4444`), and any layout issues or contact-sheet PNGs generated.
