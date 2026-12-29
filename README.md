# Simple Sketch Book App

A minimal sketchbook Single Page Application (SPA / PWA) focused on reproducing natural pencil strokes in the browser.

To prevent blocking the UI thread and keep drawing latency low, the entire Three.js (`three/webgpu`) rendering engine runs inside a Web Worker using `OffscreenCanvas`.

## Demo

[https://simple-sketch.pages.dev/](https://simple-sketch.pages.dev/)

## Features

- **Pencil, Eraser & Plugin System**
    - Manifest-driven (`manifest.json` + monochrome PNG mask) `PluginMaterial` using Three.js Shading Language (TSL) node materials, pressure-sensitive grain, paper tooth noise, and 6 pencil hardness grades (`2H`, `H`, `HB`, `B`, `2B`, `4B`)
    - Built-in Pencil (`000000`) and Eraser (`999999`, alpha-subtraction blending) packaged in `plugins/` and copied to `sketch-app/public/plugins/` (`dist/assets/plugin/` on build, with offline fallback), plus external `.zip` brush/eraser plugin import persisted in OPFS (Safari/iOS compatible, lazy stamp loading)
    - High-frequency pointer input via `PointerEvent` (`getCoalescedEvents()`), capturing coordinates, `pressure` (fixed to `1.0` for touch), `tiltX`, and `tiltY` into a transferable `Float32Array`
    - Touch gestures & palm rejection (`BrushEvent`): 2-finger pinch zoom/pan/rotate (canceling any in-progress stroke via `cancelStroke`), 3-finger tap Undo, and ignoring touch input while drawing with a stylus
    - QuickShape hold-to-snap (`ShapeRecognizer`): hold stationary for `500ms` at the end of a brush stroke to snap into a clean line, circle/ellipse, triangle, or rectangle, then drag before lifting to adjust endpoint/scale/rotation (single-step Undo via `shadowTarget`)
    - Lasso tool (`LassoSelectionManager`, `L`) with icon mode selector (`Cut / Move`, `Copy`, and `Fill`): cut or copy selections with an 8-handle bounding box for floating move, corner aspect-locked / `Shift` free scaling, 1-axis edge stretching, and across-anchor horizontal/vertical flipping (auto-committing on tool/mode switch, outside tap, layer change, save, or export), or draw a freehand polygon to fill using the active color, alpha, and brush paper grain (`nonzero` rule, single-step Undo, `Esc` cancel)
    - Temporary Eyedropper (`I`, `Tools` popover, or `Alt` / `Option` + Click or Drag): samples the composited visible RGB color (all visible layers over paper) without altering brush alpha, with a live crosshair and color preview ring (one-shot menu/`I` mode auto-returns to the previous tool on release)
    - Bucket Fill (`FloodFillManager`, shortcut `G` or `Tools` popover): gap-closing flood fill (`<= 3px` gaps sealed) referencing all visible layers composited over paper, rendering onto the active layer with active color, alpha, and brush paper grain (`+1px` halo expansion, single-step Undo)
    - Batched stroke stamp rendering with `InstancedMesh`, incrementally baked into the active layer `RenderTarget`
    - Compact left/right dockable floating brush panel (`BrushCtrl`) with a unified single-icon Active Tool picker (icon-based 5-tool popover with horizontal 3-icon Lasso modes and text-list plugin pickers for Brush/Eraser), pencil grade selector, color picker (with alpha & 20-slot persistent favorite color palette), vertical size slider (`1–100px`; `1–200px` via `[` / `]`), Previous Tool one-click swap button (`Q`) below the slider, Undo / Redo, and Clear Canvas buttons
- **Multi-Layer Support**
    - Up to 16 transparent layers (`LayerManager`) managed from the top-right round `LayerPanel` popup (add, select, delete, `↑`/`↓` reorder, visibility toggle, and `0–100%` opacity slider)
    - Cross-layer `256×256` tile-diff Undo / Redo, multi-layer OPFS v2 persistence (backward-compatible with v1), and multi-layer PNG / PSD export
- **OPFS Save & Project Management**
    - Manual OPFS saving via the toolbar `Save` button (slowly pulses between blue and gray when there are unsaved changes), storing RLE32-compressed RGBA pixels, tool/paper settings, and lightweight WebP thumbnails (`160px`)
    - Automatic restoration of the last opened project (`state.json`) on startup, with top-right English save status toasts (`Saved` / `Failed to save`)
    - `Projects` modal (leftmost button in the top toolbar) with `Projects` and `Plugins` tabs for browsing saved sketches with thumbnails, creating/switching/deleting projects, and importing or deleting external `.zip` brush plugins
- **Paper Background & View Controls**
    - Real-time procedural paper background switching (`Plain`, `Grid`, `Ruled`)
    - Startup fit-to-height auto-zoom, cursor-centered wheel zoom, zoom buttons, and view reset (with a compact `ViewMenu` popover on narrower viewports)
    - Canvas panning (`Space + Drag`, middle-button drag, or 2-finger drag)
    - 15° incremental canvas rotation and horizontal flip
- **History & Reset**
    - Memory-efficient Undo / Redo via `TileHistoryManager`, storing RLE-compressed dirty `256×256` pixel tile diffs
    - One-click reset in `BrushCtrl` (deletes all extra layers, restores a single blank `Layer 1`, and clears Undo / Redo history)
- **Export**
    - **PNG**: Exports all visible layers composited with opacity onto a paper background (`#f8f7f3`)
    - **PSD**: Exports a multi-layer PSD (`Paper` + all layers with names, opacity, and visibility) using `ag-psd`
- **PWA Support**
    - Offline asset caching and standalone installation powered by `vite-plugin-pwa`

## Keyboard Shortcuts

Also accessible from the help (`?`) button in the toolbar.

| Action                            | Shortcut                              |
| :-------------------------------- | :------------------------------------ |
| Brush (Pencil) tool               | `B`                                   |
| Eraser tool                       | `E`                                   |
| Lasso tool                        | `L`                                   |
| Bucket fill (gap close)           | `G`                                   |
| Swap to previous tool             | `Q`                                   |
| Cancel lasso selection            | `Esc`                                 |
| Eyedropper (pick color)           | `I` / `Alt` + Click / `Option` + Click |
| Decrease / Increase tool size     | `[` / `]`                             |
| Pan canvas                        | `Space` + Drag / Middle Click + Drag  |
| Zoom at cursor                    | Mouse Wheel                           |
| Zoom in / out                     | `+` / `-`                             |
| Rotate right (+15°) / left (-15°) | `R` / `Shift` + `R`                   |
| Flip horizontal                   | `H`                                   |
| Reset view                        | `0`                                   |
| Undo                              | `Ctrl` + `Z` (macOS: `Cmd` + `Z`)     |
| Redo                              | `Ctrl` + `Y` / `Ctrl` + `Shift` + `Z` |

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, daisyUI v5, `react-icons`
- **Graphics Engine**: Three.js (`three/webgpu` `WebGPURenderer`, `OrthographicCamera`, `OffscreenCanvas`, Web Worker)
- **Export & Archives**: `ag-psd`, `fflate`
- **PWA**: `vite-plugin-pwa`
- **Package Manager**: `pnpm`

## Project Structure

```text
simple-sketch/
├── AGENTS.md                 # Development & architecture guidelines
├── CHANGELOG.md              # Change log
├── LICENSE                   # MIT License
├── README.md                 # Project overview (this file)
├── docs/                     # Specifications and design documentation
│   └── design/              # Bilingual (en/ja) architecture & module wiki
├── plugins/                  # Brush/eraser plugin workspace (sources, build & copy scripts)
│   ├── package.json
│   ├── scripts/              # build.mjs (ZIP packaging) & copy.mjs (copy built-ins to sketch-app/public/plugins/)
│   ├── builtin-pencil/       # Built-in Pencil plugin (000000)
│   ├── builtin-eraser/       # Built-in Eraser plugin (999999)
│   └── sample-tattoo-dot/    # Sample external stamp plugin
├── test/                     # Playwright feature-based E2E test suite
│   ├── README.md             # E2E setup & execution guide
│   └── specs/                # Functional E2E specs (drawing, controls, view, export, OPFS)
└── sketch-app/               # Application workspace
    ├── index.html
    ├── package.json
    ├── vite.config.ts
    ├── public/               # Favicon, SVG sprite, PWA icons, and built-in plugin ZIPs (plugins/)
    └── src/
        ├── App.tsx
        ├── hooks/                # Custom hooks (useSketchWorker, useKeyboardShortcuts, useSaveToast, useDropdown)
        ├── components/           # React UI components (no Three.js imports)
        │   ├── canvas/           # ThreeView, BrushCursor, BrushEvent pointer/gesture controller
        │   ├── toolbar/          # Top toolbar (Projects, ViewMenu, Zoom, Flip, Rotate, Paper, Save, Export, Help)
        │   ├── brush-panel/      # Dockable BrushCtrl panel (BrushMaterial, BrushSize, Undo)
        │   ├── layer-panel/      # Top-right LayerPanel popup (add, reorder, visibility, opacity, delete)
        │   └── common/           # Toast notifications
        └── worker/               # Web Worker rendering engine
            ├── brush.worker.ts
            ├── brush/            # BrushEngine, FloodFillManager, LassoSelectionManager, LayerManager, ShapeRecognizer, StrokeQueue, TileHistoryManager, ViewTransformController, types
            ├── materials/        # Material, PluginMaterial
            ├── plugins/          # PluginArchive, PluginRegistry, PluginStorage, types
            ├── papers/           # PaperMaterial
            └── storage/          # dataFile (PNG/PSD export & OPFS v2 projects), utility (RLE & Safari-safe OPFS helpers)
```

## Documentation

Detailed architecture, shader, history, and Worker protocol documentation is available in the bilingual Wiki:

- [Design Index](docs/design/README.md) ([English](docs/design/en/README.md) / [日本語](docs/design/ja/README.md))

## Getting Started & Commands

All application commands run against the `sketch-app/` workspace (requires Node.js and `pnpm`).

```bash
# Install dependencies
pnpm --dir sketch-app install

# Start development server
pnpm --dir sketch-app dev

# Run TypeScript type check
pnpm --dir sketch-app tsc --noEmit

# Run ESLint
pnpm --dir sketch-app lint

# Build plugin ZIPs in plugins/ and copy built-in ZIPs to sketch-app/public/plugins/
pnpm --dir plugins install
pnpm --dir plugins build:copy

# Build for production
pnpm --dir sketch-app build

# Preview production build
pnpm --dir sketch-app preview

# Run Playwright E2E tests (see test/README.md for setup)
pnpm --dir test test
```

## License

[MIT License](LICENSE)
