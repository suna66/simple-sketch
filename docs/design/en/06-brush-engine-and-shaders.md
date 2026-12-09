# 🖌️ 6. Brush Engine & Shaders

Rendering inside the Web Worker is orchestrated by `BrushEngine`, `StrokeQueue`, `ViewTransformController`, and TSL-based (Three.js Shading Language) materials.

---

## ⚙️ BrushEngine (`sketch-app/src/worker/brush/BrushEngine.ts`)

`BrushEngine` manages `WebGPURenderer` initialization, scenes, stroke lifecycle, animation loop, and resource disposal.

- **Async Initialization (`init`)** (`sketch-app/src/worker/brush/BrushEngine.ts:79-206`)
  Initializes `new THREE.WebGPURenderer({ canvas, antialias: false, alpha: false })` via `await this.renderer.init()`, sets up `layerTarget`, `bakeScene` / `bakeCamera`, `displayScene` / `displayCamera`, and `TileHistoryManager`, fits the initial zoom to the viewport height (`viewTransform.setZoom(height / docHeight)`), and starts `setAnimationLoop(this.tick)`.
- **Pencil Grade Switching (`setPencilGrade`)** (`sketch-app/src/worker/brush/BrushEngine.ts:286-295`)
  Flushes pending stamps on `gpuQueue` and updates `PencilMaterial.grade` from `PENCIL_GRADE_LIST[idx]` (defaulting to `"HB"`).
- **WebGL Backend Compatibility** (`sketch-app/src/worker/brush/BrushEngine.ts:179-184`)
  When `isWebGLBackend` is true, applies `layerPlane.scale.y = -1` to compensate for RenderTarget Y-axis orientation.
- **Resource Disposal (`dispose`)** (`sketch-app/src/worker/brush/BrushEngine.ts:449-465`)
  Explicitly calls `.dispose()` on `renderer`, `layerTarget`, `stampMesh.geometry`, `TileHistoryManager`, all tool materials, and `paperMaterial`.

---

## 🗂️ LayerManager *(Planned / Not Yet Implemented)* (`docs/.spec/layer-support.md`)

> **Note**: The current implementation uses a single layer (`DEFAULT_LAYER_ID = "main"`). The following describes the planned multi-layer architecture.

- **Layer Lifecycle (`LayerEntry[]`, `MAX_LAYERS = 16`)**:
  Maintains a dedicated `RenderTarget`, `displayMaterial` (`opacityNode = uniform(meta.opacity)`), and `displayMesh` (sharing one `PlaneGeometry`) per layer, ordered back-to-front (`layers[0]` at `renderOrder = 1`).
- **GPU Serialization & Stamp Flushing**:
  `selectLayer`, `addLayer`, `deleteLayer`, and `reorderLayer` run inside `gpuQueue` and call `await this.flushStampsAsync()` before mutating the active layer, preventing queued stamps from bleeding across layers.
- **Clear & Disposal**:
  `clearLayer` clears only the active layer's `RenderTarget`. `deleteLayer` removes `displayMesh` from `canvasGroup` and immediately disposes the deleted layer's `renderTarget` and `displayMaterial`.

---

## 〰️ StrokeQueue (`sketch-app/src/worker/brush/StrokeQueue.ts`)

`StrokeQueue` performs stroke interpolation and batched GPU rendering using a zero-allocation fixed-length buffer.

- **Fixed-Length Buffer**: Pre-allocates `Float32Array(MAX_STAMPS_PER_FRAME * STAMP_STRIDE)` (`8192 × 5` floats: `[x, y, size, rotation, pressure]`) to avoid GC pressure during drawing (`sketch-app/src/worker/brush/StrokeQueue.ts`).
- **Segment Interpolation (`enqueueSegment`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  - Steps along the segment between `p1` and `p2` at `Math.max(0.8, avgSize * 0.18)` pixels based on average pressure, skipping zero-size/zero-pressure stamps.
  - Calls `TileHistoryManager.expandBounds(stampX, stampY, size * 0.75)` as stamps are generated.
  - Automatically flushes mid-stroke if the queue reaches `8192` stamps.
- **GPU Batch Upload (`flushToLayer`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  Marks dirty ranges via `addUpdateRange` on `stampMesh.instanceMatrix` and `aPressure`, then renders onto `layerTarget` with `autoClear = false`.

---

## 🧭 ViewTransformController (`sketch-app/src/worker/brush/ViewTransformController.ts`)

Manages viewport zoom (`0.1`–`10.0`), rotation, horizontal flip (`flipX`), and pan, and computes inverse transforms from screen space to document space.

```mermaid
flowchart LR
    Screen["Screen Coords (screenX, screenY)"] --> T1["1. Undo center & pan translation"]
    T1 --> T2["2. Undo rotation (-rotation)"]
    T2 --> T3["3. Undo zoom & flipX scale"]
    T3 --> Doc["Document Coords (docX, docY)"]
```

- **Initial Fit Zoom (`setZoom`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:93-95`)
  Sets the initial zoom directly (used by `BrushEngine.init()` to fit document height into the viewport at startup).
- **Cursor-Anchored Zoom (`zoomAt`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:124-154`)
  Captures the document-local point `local` under the cursor before zooming, updates `zoom`, and recalculates `panX` / `panY` so `local` remains anchored under `(screenX, screenY)`.
- **Coordinate Snapshot Timing**: `BrushEngine.processPointer()` runs `screenToCanvas()` **before** enqueuing onto `gpuQueue`, preventing view changes from shifting in-flight pointer points (`sketch-app/src/worker/brush/BrushEngine.ts:212-223`).

---

## 🎨 TSL Node Materials & Shaders

All drawing materials extend the abstract `Material` base class (`sketch-app/src/worker/materials/Material.ts:16-77`), sharing `colorUniform` (`uniform(new THREE.Color(...))`) and `toolSize` (`1.0–200.0`).

### 1. PencilMaterial (`sketch-app/src/worker/materials/PencilMaterial.ts`)
- **Grain & Paper Tooth Composition** (`sketch-app/src/worker/materials/PencilMaterial.ts:37-69`):
  - Samples a procedural `64×64` `DataTexture` with circular edge falloff and power-curved noise.
  - Computes world-space paper tooth hash (`positionWorld.xy`) ranging from `0.45` to `1.0`.
  - Applies pressure-driven thresholding (`threshold = 1.0 - vPressure * 0.85` with `smoothstep`) so light strokes catch only paper peaks while heavy strokes fill densely.
- **Pencil Hardness Grades (`PencilGrade`)** (`sketch-app/src/worker/brush/types.ts:62-85`, `PencilMaterial.ts:74-106`):
  Supports 6 hardness presets (`2H`, `H`, `HB`, `B`, `2B`, `4B`; default `"HB"`). Each grade defines `{ gamma, maxDensity, minSizeRatio }` in `PENCIL_CONFIGS`:
  - Applies a pressure curve `pressure = Math.pow(rawPressure, config.gamma)`.
  - Scales stamp opacity via `density = pressure * config.maxDensity` and stamp diameter via `toolSize * (minSizeRatio + pressure * (1 - minSizeRatio))`.
- **Jitter & Rotation** (`sketch-app/src/worker/materials/PencilMaterial.ts:92-105`):
  Adds size-proportional jitter (`Math.min(1.5, size * 0.08)`) and random `0–2π` rotation per stamp.

### 2. EraserMaterial (`sketch-app/src/worker/materials/EraserMaterial.ts`)
- **Radial Falloff** (`sketch-app/src/worker/materials/EraserMaterial.ts:15-22`):
  Uses `smoothstep(1.0, 0.35, length(uv - 0.5))` scaled by `aPressure` (`applyStamp` currently stamps at constant `toolSize` and `pressure = 1.0`).
- **Alpha-Subtraction Blending** (`sketch-app/src/worker/materials/EraserMaterial.ts:24-37`):
  Uses `CustomBlending` (`ZeroFactor` / `OneMinusSrcAlphaFactor`) equivalent to `destination-out`, preserving layer transparency.

### 3. PaperMaterial (`sketch-app/src/worker/papers/PaperMaterial.ts`)
- **Procedural Paper Patterns** (`sketch-app/src/worker/papers/PaperMaterial.ts:59-145`):
  Multiplies UV by paper dimensions (`1200×1697`) and evaluates `fract(paperPosition / spacing)` (`spacing = 40px`, `lineWidth = 1px`). Switching `_mode` (`0: plain`, `1: ruled`, `2: grid`) updates the pattern instantaneously without texture swaps.

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [💾 7. History & Persistence](./07-history-and-persistence.md)
