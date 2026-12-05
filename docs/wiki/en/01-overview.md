# 📖 1. Overview

**Simple Sketch Book App** (`sketch-app`) is a minimal sketchbook Single Page Application (SPA) / PWA focused on reproducing natural pencil strokes in the browser.

To prevent UI thread blocking and achieve low-latency drawing, **the entire Three.js (`three/webgpu`) rendering engine runs inside a Web Worker thread via `OffscreenCanvas`**.

---

## ✨ Key Features

| Category | Feature | Source Reference |
| :--- | :--- | :--- |
| **Drawing Tool** | Procedural pencil rendering via TSL node materials combining pressure-sensitive grain, paper tooth noise, and 6 pencil hardness grades (`2H`–`4B`) | `sketch-app/src/worker/materials/PencilMaterial.ts:24-106` |
| **Eraser** | Alpha-subtraction blending (`CustomBlending`) to erase strokes while preserving layer transparency | `sketch-app/src/worker/materials/EraserMaterial.ts:11-68` |
| **High-Frequency Input** | `PointerEvent.getCoalescedEvents()` capturing coordinates, pressure (`1.0` fixed for touch), and tilt into a transferable `Float32Array` | `sketch-app/src/components/view/ThreeView.tsx:212-235` |
| **Paper Background** | Real-time switching between `plain`, `grid`, and `ruled` procedural paper patterns | `sketch-app/src/worker/papers/PaperMaterial.ts:16-240` |
| **View Controls** | Startup fit-to-height auto-zoom, cursor-centered zoom, pan (`Space` + drag / middle-click), 15° incremental rotation, horizontal flip, and reset | `sketch-app/src/worker/brush/viewTransform.ts:8-192` |
| **History** | Memory-efficient Undo / Redo using `256×256` dirty tile diffs + RLE compression (up to 50 steps / 256 MiB) | `sketch-app/src/worker/brush/TileHistoryManager.ts:10-12` |
| **Export** | PNG export (composited with paper) and multi-layer PSD (`Paper` + `Sketch`) export | `sketch-app/src/worker/DataFile.ts:25-124` |
| **PWA Support** | Offline asset caching and standalone installation via `vite-plugin-pwa` | `sketch-app/vite.config.ts:10-42` |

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
- **Export**: `ag-psd` (Clip Studio Paint-compatible multi-layer PSD generation) (`sketch-app/src/worker/DataFile.ts:103-120`)
- **Build / Toolchain**: Vite 8, `pnpm`, ESLint, `terser`, `vite-plugin-pwa` (`sketch-app/package.json:6-11`)

---

## 📚 Related Documentation

- [🚀 2. Quick Start](./02-quick-start.md) — Environment setup and build commands
- [🏗️ 3. Architecture](./03-architecture.md) — Thread boundaries and rendering pipeline
- [📁 4. Directory Structure](./04-directory-structure.md) — Module layout and responsibilities
