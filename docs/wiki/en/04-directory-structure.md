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
    App --> ThreeView["components/view/ThreeView.tsx"]
    ThreeView --> Cursor["components/cursor/* (BrushCursor, BrushEvent)"]
    ThreeView --> Navi["components/navi/* (16 files)"]
    ThreeView -. "Web Worker" .-> Worker["worker/brush.worker.ts"]
    Worker --> Engine["worker/brush/BrushEngine.ts"]
    Engine --> SQ["worker/brush/strokeQueue.ts"]
    Engine --> VT["worker/brush/viewTransform.ts"]
    Engine --> THM["worker/brush/TileHistoryManager.ts"]
    Engine --> DataFile["worker/DataFile.ts"]
    Engine --> Mats["worker/materials/*"]
    Engine --> Paper["worker/papers/PaperMaterial.ts"]
    THM --> Util["worker/Utility.ts"]
    DataFile --> Util
```

### Main Thread (UI / Input)

| Path | Responsibility |
| :--- | :--- |
| `sketch-app/src/main.tsx` | React entry point (mounts `App` in `StrictMode`) |
| `sketch-app/src/App.tsx` | Root component rendering full-screen `ThreeView` |
| `sketch-app/src/components/view/ThreeView.tsx` | `OffscreenCanvas` host, Worker lifecycle, keyboard shortcuts, OPFS restore/toast/projects state |
| `sketch-app/src/components/cursor/BrushCursor.tsx` | Circular brush cursor overlay scaled to active tool size |
| `sketch-app/src/components/cursor/BrushEvent.ts` | Pointer, stylus palm-rejection, 2-finger pinch/pan/rotate (`cancelStroke`), 3-finger Undo, and wheel handler |
| `sketch-app/src/components/navi/BrushCtrl.tsx` | Left/right dockable floating panel housing `BrushMaterial`, `BrushSize`, `Undo`, and Clear Canvas (`IoReload`) |
| `sketch-app/src/components/navi/BrushMaterial.tsx` | Controlled Pencil/Eraser toggle, pencil hardness grade cycle (`HB`–`2H`), and color picker |
| `sketch-app/src/components/navi/BrushSize.tsx` | Vertical brush-size range slider (`1–100px`) inside `BrushCtrl` |
| `sketch-app/src/components/navi/Projects.tsx` | Leftmost toolbar button & modal for listing thumbnails, creating a new canvas, switching, and two-step deleting OPFS projects |
| `sketch-app/src/components/navi/Toast.tsx` | Top-right English autosave status toast (`Saved` / `Failed to save`) |
| `sketch-app/src/components/navi/ViewMenu.tsx` | Compact view-controls popover for narrow viewports (`< md`) |
| `sketch-app/src/components/navi/Zoom.tsx` | Zoom in/out buttons and percentage readout |
| `sketch-app/src/components/navi/Flip.tsx` | Horizontal flip toggle button |
| `sketch-app/src/components/navi/Rotate.tsx` | 15° incremental rotation buttons and angle readout |
| `sketch-app/src/components/navi/ZoomReset.tsx` | View reset button |
| `sketch-app/src/components/navi/Paper.tsx` | Paper background pattern dropdown (Plain / Grid / Ruled) |
| `sketch-app/src/components/navi/Undo.tsx` | Undo / Redo buttons |
| `sketch-app/src/components/navi/Reload.tsx` | Clear-layer button |
| `sketch-app/src/components/navi/Export.tsx` | PNG / PSD export dropdown |
| `sketch-app/src/components/navi/Help.tsx` | Keyboard shortcuts modal dialog |
| `sketch-app/src/components/navi/useDropdown.ts` | Shared dropdown hook closing on outside `pointerdown` or `Escape` |

### Web Worker Thread (Rendering Engine)

| Path | Responsibility |
| :--- | :--- |
| `sketch-app/src/worker/brush.worker.ts` | Worker message dispatcher |
| `sketch-app/src/worker/brush/types.ts` | Tool types, pencil hardness presets (`PencilGrade`, `PENCIL_CONFIGS`), constants, and Worker message type definitions |
| `sketch-app/src/worker/brush/BrushEngine.ts` | Engine coordinator (WebGPURenderer, scenes, GPU task queue, animation loop) |
| `sketch-app/src/worker/brush/strokeQueue.ts` | Stroke interpolation and fixed-length stamp queue (`InstancedMesh` upload) |
| `sketch-app/src/worker/brush/viewTransform.ts` | Zoom, pan, rotation, flip, and screen-to-canvas coordinate transforms |
| `sketch-app/src/worker/brush/TileHistoryManager.ts` | `256×256` tile-diff Undo / Redo manager |
| `sketch-app/src/worker/materials/Material.ts` | Abstract base class for brush and eraser materials |
| `sketch-app/src/worker/materials/PencilMaterial.ts` | Pencil shader (TSL node material + procedural graphite grain texture) |
| `sketch-app/src/worker/materials/EraserMaterial.ts` | Eraser shader (alpha-subtraction custom blending) |
| `sketch-app/src/worker/papers/PaperMaterial.ts` | Procedural paper shader (plain, ruled, grid) |
| `sketch-app/src/worker/DataFile.ts` | PNG / PSD export, thumbnail generation, OPFS autosave serialization |
| `sketch-app/src/worker/Utility.ts` | RGBA RLE compression/decoding, buffer comparison, region extraction, OPFS file helpers |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [🖥️ 5. UI Components](./05-ui-components.md)
- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
