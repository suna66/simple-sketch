# 📖 1. Overview

**Simple Sketch Book App** (`sketch-app`) is a minimal sketchbook Single Page Application (SPA) / PWA focused on reproducing natural pencil strokes in the browser.

To prevent UI thread blocking and achieve low-latency drawing, **the entire Three.js (`three/webgpu`) rendering engine runs inside a Web Worker thread via `OffscreenCanvas`**.

---

## ✨ Key Features

| Category | Feature | Source Reference |
| :--- | :--- | :--- |
| **Drawing Tool & Plugins** | Manifest-driven (`manifest.json` + monochrome PNG mask) `PluginMaterial` with built-in Pencil (`000000`, `2H`–`4B` grades) and ZIP-based external plugin import/OPFS persistence | `sketch-app/src/worker/materials/PluginMaterial.ts`, `sketch-app/src/worker/plugins/` |
| **Eraser** | Built-in Eraser (`999999`) using alpha-subtraction blending (`CustomBlending`) to erase strokes while preserving layer transparency | `sketch-app/plugins/builtin-eraser/manifest.json` |
| **High-Frequency Input & Gestures** | `BrushEvent` handles `PointerEvent.getCoalescedEvents()`, 2-finger pinch/pan/rotate (with `cancelStroke`), 3-finger tap Undo, and stylus palm rejection | `sketch-app/src/components/canvas/BrushEvent.ts:4-321` |
| **Paper Background** | Real-time switching between `plain`, `grid`, and `ruled` procedural paper patterns | `sketch-app/src/worker/papers/PaperMaterial.ts:16-240` |
| **View Controls** | Startup fit-to-height auto-zoom, cursor-centered zoom, pan (`Space` + drag / middle-click / 2-finger), 15° incremental rotation, horizontal flip, and reset | `sketch-app/src/worker/brush/ViewTransformController.ts:8-192` |
| **History** | Memory-efficient Undo / Redo using `256×256` dirty tile diffs + RLE compression (up to 50 steps / 256 MiB) and instant `revertStroke()` on cancel | `sketch-app/src/worker/brush/TileHistoryManager.ts:10-335` |
| **OPFS Autosave & Projects** | Debounced OPFS autosave (`1.5s` idle + `visibilitychange` / `pagehide`), startup auto-restore (`state.json`), throttled `160px` WebP thumbnails, `Projects` modal, and top-right `Saved` toast | `sketch-app/src/worker/storage/dataFile.ts`, `sketch-app/src/components/toolbar/Projects.tsx` |
| **Multi-Layer** | Up to 16 transparent layers (add, select, delete, reorder, visibility toggle, opacity slider), top-right `LayerPanel` popup, OPFS v2 persistence | `sketch-app/src/worker/brush/LayerManager.ts`, `sketch-app/src/components/layer-panel/LayerPanel.tsx` |
| **Export** | PNG export (composited with paper & visible layers) and multi-layer PSD (`Paper` + layers) export | `sketch-app/src/worker/storage/dataFile.ts` |
| **PWA & E2E Testing** | Offline asset caching via `vite-plugin-pwa` and Playwright feature-based E2E suite in `test/` | `sketch-app/vite.config.ts:10-42`, `test/specs/` |

---

## 🛠️ Tech Stack

```mermaid
graph LR
    subgraph Frontend ["Main Thread (UI / Input)"]
        React["React 19 + TypeScript"]
        TW["Tailwind CSS v4 + daisyUI v5"]
        Icons["react-icons"]
    end

    subgraph Worker ["Web Worker Thread (Rendering Engine)"]
        Three["Three.js (three/webgpu WebGPURenderer)"]
        TSL["Three.js Shading Language (TSL)"]
        PSD["ag-psd (PSD Export)"]
    end

    subgraph Build ["Build & PWA"]
        Vite["Vite 8 + pnpm"]
        PWA["vite-plugin-pwa (Workbox)"]
    end

    Frontend -- "OffscreenCanvas / Transferable Float32Array" --> Worker
    Worker -- "viewChanged / historyChanged / Blob" --> Frontend
```

- **Frontend**: React 19.3.1, TypeScript (~7.0.2), Tailwind CSS v4, daisyUI v5, `react-icons` (`sketch-app/package.json:12-39`)
- **Graphics**: Three.js (`three/webgpu` `WebGPURenderer` + `OrthographicCamera` + `OffscreenCanvas`) (`sketch-app/src/worker/brush/BrushEngine.ts:79-109`)
- **Export**: `ag-psd` (Clip Studio Paint-compatible multi-layer PSD generation) (`sketch-app/src/worker/storage/dataFile.ts`)
- **Build / Toolchain**: Vite 8, `pnpm`, ESLint, `terser`, `vite-plugin-pwa` (`sketch-app/package.json:6-11`)

---

## 📚 Related Documentation

- [🚀 2. Quick Start](./02-quick-start.md) — Environment setup and build commands
- [🏗️ 3. Architecture](./03-architecture.md) — Thread boundaries and rendering pipeline
- [📁 4. Directory Structure](./04-directory-structure.md) — Module layout and responsibilities
