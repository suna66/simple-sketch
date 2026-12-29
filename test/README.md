# End-to-End (E2E) Functional Tests

This directory contains Playwright-based end-to-end functional verification tests for **Simple Sketch Book App** (`../sketch-app`).
Each spec exercises real browser interactions (pointer drawing, touch gestures, toolbar controls, keyboard shortcuts, downloads, and responsive viewports) against the running application.

## Prerequisites

- Node.js (LTS)
- `pnpm`
- Application dependencies installed in `../sketch-app` (`pnpm --dir sketch-app install`)

## Setup

Run the following commands from the repository root:

```bash
# Install Playwright test dependencies
pnpm --dir test install

# Install Chromium browser binaries for Playwright
pnpm --dir test exec playwright install chromium
```

## Running Tests

`playwright.config.ts` automatically starts the Vite dev server for `sketch-app` on `http://localhost:5179` before running the suite and stops it afterward.

```bash
# Run all E2E specs in headless mode
pnpm --dir test test

# Run tests with a visible browser window
pnpm --dir test test:headed

# Open Playwright interactive UI mode
pnpm --dir test test:ui

# Run a single feature spec
pnpm --dir test exec playwright test specs/01-drawing-and-history.spec.ts

# Open the HTML test report from the last run
pnpm --dir test report
```

To run against a locally installed Google Chrome instead of bundled Chromium:

```bash
PW_CHANNEL=chrome pnpm --dir test test
```

## Test Structure

```text
test/
├── README.md                                 # This guide
├── package.json                              # Test scripts and Playwright dependencies
├── playwright.config.ts                      # Playwright & webServer configuration
├── helpers/
│   └── canvas.ts                             # Shared app boot and pointer drawing helpers
└── specs/
    ├── 01-drawing-and-history.spec.ts        # Stroke drawing, Undo/Redo, Clear, multi-touch cancelStroke
    ├── 02-brush-controls.spec.ts             # Icon-based Active Tool popover, previous-tool swap (Q), hardness grades, size, color & 20-slot favorites, panel docking
    ├── 03-view-controls.spec.ts              # Startup auto-zoom, zoom, rotate, flip, reset, wheel & keyboard shortcuts
    ├── 04-paper-and-export.spec.ts           # Paper background menu (Plain/Grid/Ruled), PNG & PSD export validation
    ├── 05-responsive-and-help.spec.ts        # Keyboard shortcuts modal, tablet single-row toolbar, narrow ViewMenu popover
    ├── 06-autosave-and-projects.spec.ts      # OPFS autosave/restore, Projects modal thumbnails, switching & two-step delete
    ├── 07-layers.spec.ts                     # LayerPanel popup, multi-layer add/reorder/opacity/visibility/delete & OPFS v2
    ├── 08-brush-plugins.spec.ts              # Plugin ZIP import, built-in protection, inline sub-menu select, previous-tool fallback & OPFS wipe recovery
    ├── 09-pencil-tilt.spec.ts                # Stylus tilt anisotropic width shading, touch ignore & rotation/flip inverse transform
    ├── 10-quick-shape.spec.ts                # Hold-to-snap QuickShape (line/circle/triangle), post-snap drag adjust & 1-step Undo
    ├── 11-lasso-move.spec.ts                 # Lasso Cut/Copy/Fill modes, 8-handle resize & across-edge flip, floating move, color/alpha fill, cancel & 1-step Undo
    ├── 12-eyedropper.spec.ts                 # Alt/Option & unified menu/I one-shot eyedropper (multi-layer sampling, drag preview, alpha/tool preservation, blur reset)
    └── 13-bucket-fill.spec.ts                # Shortcut-G & unified menu bucket fill with 3px gap closing, visible-layer reference, paperGrain fill & 1-step Undo
```

## Notes

- **WebGPU / WebGL2 in Headless Mode**: Chromium is launched with ANGLE SwiftShader flags (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`) so Three.js `WebGPURenderer` (WebGL2 fallback) and `OffscreenCanvas` work reliably in headless and CI environments.
- **Error Checks**: Every spec listens for uncaught `pageerror` events and asserts that none occur during interaction.
