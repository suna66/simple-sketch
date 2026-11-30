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

---

## 🗜️ RLE Compression & Pixel Utilities (`sketch-app/src/worker/Utility.ts`)

- **`compressRgbaRle` / `encodeRgba`** (`sketch-app/src/worker/Utility.ts:38-97`):
  Treats RGBA buffers as `Uint32Array` and encodes `[runLength, value, ...]` pairs. Uses `rle32` only when smaller than `raw`.
- **`isRgbaEqual`** (`sketch-app/src/worker/Utility.ts:154-195`):
  Compares buffers as `Uint32Array` when 4-byte aligned.
- **`writeBinaryFile` / `writeBlobFile`** (`sketch-app/src/worker/Utility.ts:233-264`):
  Uses the Worker-exclusive `FileSystemFileHandle.createSyncAccessHandle()` when available, falling back to `createWritable()`.

---

## 📤 Export & OPFS Autosave (`sketch-app/src/worker/DataFile.ts`)

### 1. PNG / PSD Export
- **`exportAsPNG`** (`sketch-app/src/worker/DataFile.ts:25-68`):
  Reads pixels via `renderer.readRenderTargetPixelsAsync()` (flipping rows on WebGL backends) and composites `#f8f7f3` paper via `destination-over` when `includePaper` is true.
- **`exportAsPSD`** (`sketch-app/src/worker/DataFile.ts:73-124`):
  Generates a Clip Studio Paint-compatible two-layer PSD (`Paper` `#f8f7f3` + `Sketch`) using `ag-psd`'s `writePsd()`.

### 2. OPFS Project Format (`saveData`)
`saveData()` (`sketch-app/src/worker/DataFile.ts:152-215`) serializes `thumb.webp` (max side `320px`) and `data.bin` under OPFS `simple-sketch/<name>/` (not yet wired to `BrushEngine`).

```text
data.bin Binary Layout (Little Endian):
+0x00 (4B) : Magic = 0x48434B53 ("SKCH")
+0x04 (4B) : Format Version = 1
+0x08 (4B) : Metadata JSON byte length (N)
+0x0C (N B padded to 4B) : UTF-8 JSON (AutosaveMetadata)
+...       : RLE32-compressed RGBA pixel data via compressRgbaRle()
```

---

## 📚 Related Documentation

- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
