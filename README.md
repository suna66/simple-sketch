# Simple Sketch Book App

A minimal sketchbook Single Page Application (SPA / PWA) focused on reproducing natural pencil strokes in the browser.

To prevent blocking the UI thread and keep drawing latency low, the entire Three.js (`three/webgpu`) rendering engine runs inside a Web Worker using `OffscreenCanvas`.

## Features

- **Pencil & Eraser Drawing**
  - Procedural pencil stroke rendering using Three.js Shading Language (TSL) node materials combining pressure-sensitive grain and paper tooth noise
  - High-frequency pointer input via `PointerEvent` (`getCoalescedEvents()`), capturing coordinates, `pressure`, `tiltX`, and `tiltY` into a transferable `Float32Array`
  - Batched stroke stamp rendering with `InstancedMesh` during drawing, baked into the active layer `RenderTarget` on `pointerup`
  - Eraser tool using alpha-subtraction blending to preserve layer transparency
  - Color picker support and per-tool size adjustment (`1–200px`; UI slider range `1–100px`)
- **Canvas & View Controls**
  - Cursor-centered wheel zoom, zoom buttons, and view reset
  - Canvas panning (`Space + Drag` or middle-button drag)
  - 15° incremental canvas rotation and horizontal flip
- **History & Reset**
  - Memory-efficient Undo / Redo via `TileHistoryManager`, storing dirty `256×256` pixel tile diffs
  - One-click canvas clear
- **Export**
  - **PNG**: Exports the sketch composited onto a paper background (`#f8f7f3`)
  - **PSD**: Exports a multi-layer PSD (`Paper` + `Sketch` layers) using `ag-psd`
- **PWA Support**
  - Offline asset caching and standalone installation powered by `vite-plugin-pwa`

## Keyboard Shortcuts

Also accessible from the help (`?`) button in the toolbar.

| Action | Shortcut |
| :--- | :--- |
| Brush (Pencil) tool | `B` |
| Eraser tool | `E` |
| Decrease / Increase tool size | `[` / `]` |
| Pan canvas | `Space` + Drag / Middle Click + Drag |
| Zoom at cursor | Mouse Wheel |
| Zoom in / out | `+` / `-` |
| Rotate right (+15°) / left (-15°) | `R` / `Shift` + `R` |
| Flip horizontal | `H` |
| Reset view | `0` |
| Undo | `Ctrl` + `Z` (macOS: `Cmd` + `Z`) |
| Redo | `Ctrl` + `Y` / `Ctrl` + `Shift` + `Z` |

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, daisyUI v5, `react-icons`
- **Graphics Engine**: Three.js (`three/webgpu` `WebGPURenderer`, `OrthographicCamera`, `OffscreenCanvas`, Web Worker)
- **Export**: `ag-psd`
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
└── sketch-app/               # Application workspace
    ├── index.html
    ├── package.json
    ├── vite.config.ts
    ├── public/               # Favicon, SVG sprite, and PWA icons
    └── src/
        ├── App.tsx
        ├── components/       # React UI components (no Three.js imports)
        │   ├── cursor/       # Brush cursor overlay
        │   ├── navi/         # Toolbar controls (brush, zoom, history, export, help)
        │   └── view/         # OffscreenCanvas host & pointer/keyboard handling (ThreeView)
        └── worker/           # Web Worker rendering engine
            ├── brush.worker.ts
            ├── DataFile.ts   # PNG / PSD export and save serialization utilities
            ├── Utility.ts
            ├── brush/        # BrushEngine, StrokeQueue, TileHistoryManager, ViewTransform
            ├── materials/    # PencilMaterial, EraserMaterial
            └── papers/       # PaperMaterial
```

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

# Build for production
pnpm --dir sketch-app build

# Preview production build
pnpm --dir sketch-app preview
```

## License

[MIT License](LICENSE)
