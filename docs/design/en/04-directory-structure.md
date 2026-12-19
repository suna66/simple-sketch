# 📁 4. Directory Structure

This page summarizes the repository layout and the responsibilities of modules under `sketch-app/src/`.

---

## 🌳 Repository Layout

```text
simple-sketch/
├── AGENTS.md                 # AI agent & development guidelines
├── CHANGELOG.md              # Change log
├── LICENSE                   # MIT License
├── README.md                 # Project overview
├── docs/                     # Specifications and design documentation
│   ├── spec.md               # Specification notes
│   └── wiki/                 # Generated architecture wiki (en/ & ja/)
├── test/                     # Playwright feature-based E2E test suite
│   ├── README.md             # E2E setup & execution guide
│   ├── playwright.config.ts
│   ├── helpers/
│   └── specs/
└── sketch-app/               # SPA workspace
    ├── index.html
    ├── package.json
    ├── tsconfig.app.json
    ├── vite.config.ts
    ├── public/               # Favicons, SVG sprite, PWA icons
    └── src/                  # Application source code
```

---

## 📂 `sketch-app/src/` Module Overview

```mermaid
graph TD
    main["main.tsx"] --> App["App.tsx"]
    App --> ThreeView["components/canvas/ThreeView.tsx"]
    ThreeView --> Hooks["hooks/* (4 hooks)"]
    ThreeView --> Canvas["components/canvas/* (BrushCursor, BrushEvent)"]
    ThreeView --> Toolbar["components/toolbar/* (9 files)"]
    ThreeView --> BrushPanel["components/brush-panel/* (4 files)"]
    ThreeView --> LayerPanel["components/layer-panel/LayerPanel.tsx"]
    ThreeView --> Common["components/common/Toast.tsx"]
    Hooks -. "Web Worker" .-> Worker["worker/brush.worker.ts"]
    Worker --> Engine["worker/brush/BrushEngine.ts"]
    Engine --> LM["worker/brush/LayerManager.ts"]
    Engine --> SQ["worker/brush/StrokeQueue.ts"]
    Engine --> VT["worker/brush/ViewTransformController.ts"]
    Engine --> THM["worker/brush/TileHistoryManager.ts"]
    Engine --> DataFile["worker/storage/dataFile.ts"]
    Engine --> Mats["worker/materials/PluginMaterial.ts"]
    Engine --> Plugins["worker/plugins/*"]
    Engine --> Paper["worker/papers/PaperMaterial.ts"]
    THM --> Util["worker/storage/utility.ts"]
    DataFile --> Util
```

### Main Thread (UI / Hooks / Input)

| Path | Responsibility |
| :--- | :--- |
| `sketch-app/src/main.tsx` | React entry point (mounts `App` in `StrictMode`) |
| `sketch-app/src/App.tsx` | Root component rendering full-screen `ThreeView` |
| `sketch-app/src/hooks/useSketchWorker.ts` | `OffscreenCanvas` creation, Worker lifecycle, `ResizeObserver`, `BrushEvent` wiring, `onmessage`, `visibilitychange`/`pagehide` flush |
| `sketch-app/src/hooks/useKeyboardShortcuts.ts` | Global keyboard shortcut handler (tools, sizing, view transforms, Space pan, Undo/Redo) |
| `sketch-app/src/hooks/useSaveToast.ts` | Autosave toast status and auto-dismiss timer management |
| `sketch-app/src/hooks/useDropdown.ts` | Shared dropdown hook closing on outside `pointerdown` or `Escape` |
| `sketch-app/src/components/canvas/ThreeView.tsx` | Canvas host component wiring state, hooks, toolbar, brush panel, and overlays |
| `sketch-app/src/components/canvas/BrushCursor.tsx` | Circular brush cursor overlay scaled to active tool size |
| `sketch-app/src/components/canvas/BrushEvent.ts` | Pointer, stylus palm-rejection, 2-finger pinch/pan/rotate (`cancelStroke`), 3-finger Undo, and wheel handler |
| `sketch-app/src/components/brush-panel/BrushCtrl.tsx` | Left/right dockable floating panel housing `BrushMaterial`, `BrushSize`, `Undo`, and Clear Canvas (`IoReload`) |
| `sketch-app/src/components/brush-panel/BrushMaterial.tsx` | Separate Brush/Eraser buttons (switches category or opens plugin popover on active re-click), grade cycle (`supportsGrade`), and color picker |
| `sketch-app/src/components/brush-panel/BrushSize.tsx` | Vertical brush-size range slider (`1–100px`) inside `BrushCtrl` |
| `sketch-app/src/components/brush-panel/Undo.tsx` | Undo / Redo buttons |
| `sketch-app/src/components/layer-panel/LayerPanel.tsx` | Top-right round button opening the layer management popup (add, select, delete, `↑`/`↓` reorder, visibility toggle, opacity slider) |
| `sketch-app/src/components/toolbar/Projects.tsx` | Leftmost toolbar button & tabbed modal (`Projects` / `Plugins`) for OPFS projects and ZIP plugin import/deletion |
| `sketch-app/src/components/toolbar/ViewMenu.tsx` | Compact view-controls popover for narrow viewports (`< md`) |
| `sketch-app/src/components/toolbar/Zoom.tsx` | Zoom in/out buttons and percentage readout |
| `sketch-app/src/components/toolbar/Flip.tsx` | Horizontal flip toggle button |
| `sketch-app/src/components/toolbar/Rotate.tsx` | 15° incremental rotation buttons and angle readout |
| `sketch-app/src/components/toolbar/ZoomReset.tsx` | View reset button |
| `sketch-app/src/components/toolbar/Paper.tsx` | Paper background pattern dropdown (Plain / Grid / Ruled) |
| `sketch-app/src/components/toolbar/Export.tsx` | PNG / PSD export dropdown |
| `sketch-app/src/components/toolbar/Help.tsx` | Keyboard shortcuts modal dialog |
| `sketch-app/src/components/common/Toast.tsx` | Top-right English autosave status toast (`Saved` / `Failed to save`) |

### Web Worker Thread (Rendering Engine)

| Path | Responsibility |
| :--- | :--- |
| `sketch-app/src/worker/brush.worker.ts` | Worker message dispatcher & shared type re-exports |
| `sketch-app/src/worker/brush/types.ts` | Tool types, pencil hardness presets (`PencilGrade`, `PENCIL_CONFIGS`), constants, and Worker message type definitions |
| `sketch-app/src/worker/brush/BrushEngine.ts` | Engine coordinator (WebGPURenderer, scenes, GPU task queue, autosave/project lifecycle, animation loop) |
| `sketch-app/src/worker/brush/LayerManager.ts` | Manages multi-layer `RenderTarget` and `displayMesh` lifecycle, ordering, and disposal (up to 16 layers) |
| `sketch-app/src/worker/brush/StrokeQueue.ts` | Stroke interpolation and fixed-length stamp queue (`InstancedMesh` upload, skips zero-size stamps) |
| `sketch-app/src/worker/brush/ViewTransformController.ts` | Zoom, pan, rotation, flip, and screen-to-canvas coordinate transforms |
| `sketch-app/src/worker/brush/TileHistoryManager.ts` | `256×256` tile-diff Undo / Redo manager & `revertStroke()` |
| `sketch-app/src/worker/materials/Material.ts` | Abstract base class for brush/eraser materials with owned GPU texture tracking & disposal |
| `sketch-app/src/worker/materials/PluginMaterial.ts` | Data-driven TSL node material (`pencil` / `stamp` / `eraser` presets) and monochrome PNG mask decoder (`OffscreenCanvas`) |
| `sketch-app/src/worker/plugins/types.ts` | `BrushPluginManifest`, `PluginSummary`, built-in reserved IDs (`000000`, `999999`), and manifest schema validator |
| `sketch-app/src/worker/plugins/PluginArchive.ts` | `fflate` ZIP unpacker with Zip Slip, Zip Bomb, and PNG dimension validation |
| `sketch-app/src/worker/plugins/PluginStorage.ts` | Cross-browser OPFS persistence (`/plugins/<pluginId>/`) using `writeBinaryFile` (Safari/iOS compatible), lazy stamp reads, and `navigator.storage.persist()` |
| `sketch-app/src/worker/plugins/PluginRegistry.ts` | Unified registry loading built-in ZIPs (`/assets/plugin/index.json` with offline fallbacks) and OPFS plugins with built-in ID protection and on-demand stamp resolution |
| `sketch-app/src/worker/papers/PaperMaterial.ts` | Procedural paper shader (plain, ruled, grid) |
| `sketch-app/src/worker/storage/dataFile.ts` | PNG / PSD export, lightweight thumbnail generation, OPFS project persistence (`saveData`, `loadData`, `listProjects`, `deleteProject`, `state.json`) |
| `sketch-app/src/worker/storage/utility.ts` | Dynamic-growth RGBA RLE compression/decoding, buffer comparison, region extraction, cross-browser OPFS file helpers |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [🖥️ 5. UI Components](./05-ui-components.md)
- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
