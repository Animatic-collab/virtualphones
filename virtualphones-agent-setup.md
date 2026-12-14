# virtualphones — Agent Bootstrap Instructions

You are setting up **`virtualphones`** in the user's current project workspace.

## What `virtualphones` Is

`virtualphones` is a local-first **15-device responsive hardware wall** (5 Phones, 5 Tablets, 5 Monitors across WebKit and Chromium) with:
- **Interactive Studio UI** at `http://127.0.0.1:4444` (zoomable/pannable SVG hardware bezels, 1:1 Dynamic Island & safe-area guides, Single-Device Focus Mode + PNG capture, Multi-Tool Review Queue with Pin / Region Box / Arrow / Screenshot Note + **Confirm & Send Batch**, and **Agentic AI** mode).
- **Automated DOM & Visual Defect Auditor** (detects horizontal overflow, off-screen/clipped elements, `< 44px` touch targets, overlapping elements, text clipping, crushed `< 160px` columns, broken images, and safe-area occlusion, outputting `phones-wall.png`, `tablets-wall.png`, and `monitors-wall.png`).
- **Stdio MCP Server** exposing 5 tools to AI coding agents:
  - `inspect_wall`: Run the 15-device layout audit and stitch comparison PNG walls.
  - `agentic_visual_audit`: Autonomously audit active devices for visual/layout defects with zero human input, auto-place numbered AI annotations on the wall, and return structured findings + PNG image blocks for failing devices.
  - `interact_device`: Move the AI ghost cursor in Studio and `click`, `scroll`, `type`, or `navigate` on a target device, returning a fresh screenshot and audit.
  - `get_user_pins`: Read **submitted** Review Queue annotations (pins, region boxes, arrows, screenshot notes) after the user clicks **Confirm & Send Batch** in Studio, plus `ai-detected` items, batch metadata, and cropped region screenshots (drafts are never returned).
  - `sync_auth`: Propagate Playwright `storageState` (cookies + `localStorage`) from a logged-in device or JSON file across all active devices.

---

## Step-by-Step Setup Instructions (Execute Automatically)

Follow these steps in order in the user's current workspace:

### Step 1: Ensure `~/.virtualphones` Is Installed

Check whether `~/.virtualphones/virtualphones` (or `%USERPROFILE%\.virtualphones\virtualphones.cmd` on Windows) already exists.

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

**Windows (PowerShell):**
```powershell
$resp = Invoke-WebRequest -Uri "https://github.com/Animatic-collab/virtualphones/releases/latest" -MaximumRedirection 0 -ErrorAction SilentlyContinue
$tag = ($resp.Headers.Location -split '/')[-1]
$dest = "$env:USERPROFILE\.virtualphones"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Invoke-WebRequest -Uri "https://github.com/Animatic-collab/virtualphones/releases/download/$tag/virtualphones-$tag.zip" -OutFile "$env:TEMP\virtualphones.zip"
Expand-Archive -Path "$env:TEMP\virtualphones.zip" -DestinationPath "$env:TEMP\vp-extract" -Force
Copy-Item -Path "$env:TEMP\vp-extract\virtualphones\*" -Destination $dest -Recurse -Force
npx --prefix $dest playwright install chromium webkit
```

### Step 2: Initialize Globally & In This Project

Run `init` inside the user's current project root. This configures `.mcp.json` and installs the Antigravity skill both locally (`.agents/skills/virtualphones/SKILL.md`) and **globally** (`~/.agents/skills/virtualphones/SKILL.md` and `~/.gemini/antigravity/skills/virtualphones/SKILL.md`) so every future Antigravity chat has it automatically:

```bash
"$HOME/.virtualphones/virtualphones" init
```

*(On Windows: `& "$env:USERPROFILE\.virtualphones\virtualphones.cmd" init`)*

### Step 3: Detect the Local Dev Server & Launch or Audit

1. Inspect the current workspace (`package.json`, running processes/ports, or `.env`) to detect the project's local dev server port (for example `http://localhost:3000`, `http://localhost:5173`, `http://localhost:4321`, or `http://localhost:8080`).
2. **Verify Workspace Ownership:** Before attaching to any running `localhost` port (`8080`, `3000`, `5173`, etc.), verify that the running process or served page actually belongs to the **current project workspace** rather than another unrelated app. If no matching server is running for the current project, start the current project's dev server first (or ask the user for the URL).
3. Launch the live interactive Studio wall with the fast 2-phone preset (`--devices iphone-16-pro,galaxy-s24-ultra`) or default 3-device preset (`iphone-16-pro`, `galaxy-s24-ultra`, `macbook-air-13`) for instant zero-lag startup (users can toggle any of the 15 devices live via **Pick Devices** in Studio):
   ```bash
   "$HOME/.virtualphones/virtualphones" <URL> --devices iphone-16-pro,galaxy-s24-ultra
   ```
   Or run an immediate layout audit across the wall:
   ```bash
   "$HOME/.virtualphones/virtualphones" audit <URL> --out ./virtualphones-out
   ```
4. Report the installed paths, Studio URL (`http://127.0.0.1:4444`), and any layout issues or contact-sheet PNGs generated.
