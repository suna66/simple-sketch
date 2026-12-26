# 💾 7. History & Persistence

This page covers the memory-efficient tile-diff Undo/Redo system (`TileHistoryManager`) and PNG/PSD export & OPFS persistence utilities (`DataFile` / `Utility`).

---

## 🧱 TileHistoryManager (`sketch-app/src/worker/brush/TileHistoryManager.ts`)

Instead of storing full-canvas snapshots, `TileHistoryManager` **stores only modified `256×256` pixel tiles compressed with RLE**.

- **Limits** (`sketch-app/src/worker/brush/TileHistoryManager.ts:10-12`):
  `DEFAULT_MAX_HISTORY = 50` entries or `DEFAULT_MAX_HISTORY_BYTES = 256 MiB`; oldest entries are evicted via `trimUndoStack()` when exceeded.

### Undo / Redo Lifecycle

```mermaid
sequenceDiagram
    participant SQ as StrokeQueue
    participant THM as TileHistoryManager
    participant Shadow as shadowTarget
    participant Layer as layerTarget

    SQ->>THM: beginStroke(layerTarget)
    THM->>Shadow: copyFullTarget(layerTarget -> shadowTarget)
    Note over SQ,THM: During stroke: expandBounds(x, y, radius) tracks dirty rect
    SQ->>THM: Wait for waitUntilStrokeReady(), then draw stamps
    SQ->>THM: commitStroke(layerId, layerTarget)
    THM->>THM: Snap dirty rect to 256x256 tile grid
    THM->>Shadow: readPixelRegion(before)
    THM->>Layer: readPixelRegion(after)
    THM->>THM: Encode changed tiles with encodeRgba() (RLE32 / Raw)
    THM->>THM: Push PixelPatchCommand onto undoStack
```

1. **Begin Stroke (`beginStroke`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts:206-226`)
   After the prior `commitQueue` finishes, copies `layerTarget` into `shadowTarget` (`copyFullTarget`). Stamp rendering waits on `waitUntilStrokeReady()` before mutating `layerTarget`.
2. **Patch Generation (`commitStroke` / `createTilePatches`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts:281-354`, `626-711`)
   Snaps stroke bounds to `256×256` tile boundaries, reads the bounding region from `shadowTarget` (before) and `layerTarget` (after), skips unchanged tiles via `isRgbaEqual()`, and compresses modified tiles with `encodeRgba()`.
3. **Restore (`undo` / `redo` / `applyTilePatches`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts:360-446`, `785-851`)
   Decodes each tile with `decodeRgba()`, uploads it to a temporary `THREE.DataTexture`, blits it onto `target` with `NoBlending`, and immediately disposes the texture.
4. **Stroke Cancellation & QuickShape Shadow Restore (`revertStroke` / `restoreActiveLayerFromShadow`, `DES-HIST-002`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts`)
   Triggered by `cancelStroke` (e.g. when a 2-finger gesture interrupts drawing): awaits `strokeReady`, copies `shadowTarget` back onto `activeLayerTarget` via `copyFullTarget()`, and clears stroke state without recording an undo entry. For QuickShape snapping and live drag redraws, `restoreActiveLayerFromShadow()` restores `activeLayerTarget` from `shadowTarget` and resets `currentBounds` while keeping `strokeActive` true so `pointerup` records a single atomic Undo entry.
5. **Multi-Layer Support**
   Because `PixelPatchCommand` stores `layerId`, resolving `getLayerTarget(layerId)` via `LayerManager` enables cross-layer Undo/Redo. When a layer is deleted, `removeLayerHistory(layerId)` purges its entries from both undo and redo stacks and recalculates `historyBytes`.

---

## 🗜️ RLE Compression & Pixel Utilities (`sketch-app/src/worker/storage/utility.ts`)

- **`compressRgbaRle` / `encodeRgba`** (`sketch-app/src/worker/storage/utility.ts`):
  Treats RGBA buffers as `Uint32Array` and encodes `[runLength, value, ...]` pairs using a dynamically grown temporary buffer (starting at `64 KiB`) to avoid ~16 MB allocation spikes. Uses `rle32` only when smaller than `raw`.
- **`isRgbaEqual`** (`sketch-app/src/worker/storage/utility.ts`):
  Compares buffers as `Uint32Array` when 4-byte aligned.
- **`writeBinaryFile` / `writeBlobFile` / `readBinaryFile` / `readBlobFile`** (`sketch-app/src/worker/storage/utility.ts`):
  Writes via a `.tmp` file + atomic `move()` (falling back to direct overwrite if unsupported or locked), preferring Worker-only `createSyncAccessHandle()` with fallback to `createWritable()`. `writeBlobFile` delegates to `writeBinaryFile` via `blob.arrayBuffer()` for Safari/iPadOS OPFS compatibility.

---

## 📤 Export & OPFS Autosave (`sketch-app/src/worker/storage/dataFile.ts`)

### 1. PNG / PSD Export
- **`exportAsPNG`** (`sketch-app/src/worker/storage/dataFile.ts`):
  Reads pixels via `renderer.readRenderTargetPixelsAsync()` (flipping rows on WebGL backends), composites all `visible && opacity > 0` layers back-to-front using `globalAlpha = layer.opacity`, and fills `#f8f7f3` paper underneath via `destination-over` when `includePaper` is true.
- **`exportAsPSD`** (`sketch-app/src/worker/storage/dataFile.ts`):
  Generates a Clip Studio Paint-compatible multi-layer PSD (`Paper` `#f8f7f3` followed by all layers back-to-front with `name`, `opacity`, `hidden: !visible`, and `imageData`) using `ag-psd`'s `writePsd()`.

### 2. OPFS Autosave, Restore & Multi-Project Persistence
`dataFile.ts` and `BrushEngine.ts` implement full OPFS persistence under `simple-sketch/`:

```text
OPFS root/
└── simple-sketch/
    ├── state.json             # { "lastOpenedProjectId": "<projectId>" }
    └── <projectId>/
        ├── data.bin           # SKCH v2 header + AutosaveMetadata JSON + per-layer RLE32 RGBA pixels
        └── thumb.webp         # Lightweight WebP thumbnail (max side 160px, quality 0.75)
```

- **Autosave & Throttled Thumbnails**: `BrushEngine` debounces saves (`1500ms` idle) after strokes, Undo/Redo, Clear, and tool/paper changes, and flushes immediately on `saveNow` (`visibilitychange` / `pagehide`). Thumbnails are regenerated every **15 saves** (plus first save, project switch, and before creating a new canvas).
- **Startup Restore (`restoreLastOpenedProject`)**: Reads `lastOpenedProjectId` from `state.json`, validates header/metadata/RLE payload in `loadData()`, blits RGBA onto `layerTarget` via a temporary `DataTexture` (with WebGL Y-flip compensation), and posts `{ type: "restored" }` to sync the UI.
- **Project Lifecycle**: Supports `newProject` (skipping blank projects to avoid empty entries), `listProjects`, `loadProject`, and `deleteProject` (auto-creating a fresh blank project when the active project is deleted).

```text
data.bin Binary Layout (Little Endian):
+0x00 (4B) : Magic = 0x48434B53 ("SKCH")
+0x04 (4B) : Format Version = 2 (Multi-Layer; v1 legacy also supported on read)
+0x08 (4B) : Metadata JSON byte length (N)
+0x0C (N B padded to 4B) : UTF-8 JSON (AutosaveMetadata: includes paperType & pencilGrade; v2 adds layers[] & activeLayerId)
+...       : [v1] RLE32-compressed RGBA pixel data via compressRgbaRle()
             [v2] Layer Count (Uint32) + per-layer RLE32 byte length (Uint32) + 4B-aligned RLE32 data
```

> **Note (v1 → v2 Backward Compatibility)**: Legacy `version === 1` files are loaded as a single `"Layer 1"` (`opacity: 1.0`, `visible: true`), and thumbnails composite all visible layers with opacity back-to-front.

---

## 📚 Related Documentation

- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
