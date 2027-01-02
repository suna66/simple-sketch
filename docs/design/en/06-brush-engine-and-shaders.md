# 🖌️ 6. Brush Engine & Shaders

Rendering inside the Web Worker is orchestrated by `BrushEngine`, `StrokeQueue`, `ViewTransformController`, and TSL-based (Three.js Shading Language) materials.

---

## ⚙️ BrushEngine (`sketch-app/src/worker/brush/BrushEngine.ts`)

`BrushEngine` manages `WebGPURenderer` initialization, scenes, stroke lifecycle, animation loop, and resource disposal.

- **Async Initialization (`init`)** (`sketch-app/src/worker/brush/BrushEngine.ts:79-206`)
  Initializes `new THREE.WebGPURenderer({ canvas, antialias: false, alpha: false })` via `await this.renderer.init()`, sets up `layerTarget`, `bakeScene` / `bakeCamera`, `displayScene` / `displayCamera`, and `TileHistoryManager`, fits the initial zoom to the viewport height (`viewTransform.setZoom(height / docHeight)`), and starts `setAnimationLoop(this.tick)`.
- **Pencil Grade Switching (`setPencilGrade`)** (`sketch-app/src/worker/brush/BrushEngine.ts`)
  Flushes pending stamps on `gpuQueue` and updates `grade` on cached `PluginMaterial` instances from `PENCIL_GRADE_LIST[idx]` (defaulting to `"HB"`).
- **Plugin Lifecycle & Fallback (`importPlugin`, `deletePlugin`, `setPlugin`)**:
  Unpacks and validates ZIP packages via `PluginRegistry` (`000000` Pencil and `999999` Eraser are built-in, protected, and backed by offline fallbacks), lazily resolves external stamp PNGs from OPFS and caches `PluginMaterial` per plugin ID, disposes replaced materials on overwrite, and falls back to built-in plugins when an active external plugin is deleted.
- **WebGL Backend Compatibility** (`sketch-app/src/worker/brush/BrushEngine.ts:179-184`)
  When `isWebGLBackend` is true, applies `layerPlane.scale.y = -1` to compensate for RenderTarget Y-axis orientation.
- **Temporary Eyedropper Sampling (`pickColorAt`, `DES-BRUSH-007`)**:
  Converts `(screenX, screenY)` via `viewTransform.screenToCanvas()`, ignores out-of-bounds document coordinates, and coalesces rapid drag requests to the latest coordinate before scheduling on `gpuQueue`. After flushing queued stamps, reads `1×1` pixel from each visible layer (`readY = docHeight - 1 - docY` on WebGL2), alpha-composites back-to-front over paper color `#f8f7f3`, updates `brushColor` and all brush materials, and posts `colorPicked` (preserving `brushAlpha`, active tool, Undo history, and pending lasso selection).
- **Resource Disposal (`dispose`)** (`sketch-app/src/worker/brush/BrushEngine.ts:449-465`)
  Explicitly calls `.dispose()` on `renderer`, `layerTarget`, `stampMesh.geometry`, `TileHistoryManager`, all tool materials, and `paperMaterial`.

---

## 🗂️ LayerManager (`sketch-app/src/worker/brush/LayerManager.ts`)

- **Layer Lifecycle (`LayerEntry[]`, `MAX_LAYERS = 16`)**:
  Maintains a dedicated `RenderTarget`, `displayMaterial` (`opacityNode = uniform(meta.opacity)`), and `displayMesh` (sharing one `PlaneGeometry`) per layer, ordered back-to-front (`layers[0]` at `renderOrder = 1`).
- **GPU Serialization & Stamp Flushing**:
  `selectLayer`, `addLayer`, `deleteLayer`, and `reorderLayer` run inside `gpuQueue` and call `await this.flushStampsAsync()` before mutating the active layer, preventing queued stamps from bleeding across layers.
- **Clear & Disposal**:
  `clearLayer` clears only the active layer's `RenderTarget`. `deleteLayer` removes `displayMesh` from `canvasGroup` and immediately disposes the deleted layer's `renderTarget` and `displayMaterial`.

---

## 〰️ StrokeQueue (`sketch-app/src/worker/brush/StrokeQueue.ts`)

`StrokeQueue` performs stroke interpolation and batched GPU rendering using a zero-allocation fixed-length buffer.

- **Fixed-Length Buffer (`DES-BRUSH-003`)**: Pre-allocates `Float32Array(MAX_STAMPS_PER_FRAME * STAMP_STRIDE)` (`8192 × 6` floats: `[x, y, sizeX, sizeY, rotation, pressure]`) to support anisotropic tilt scaling without GC pressure during drawing.
- **Segment Interpolation (`enqueueSegment`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  - Interpolates `x`, `y`, `pressure`, `tiltX`, and `tiltY` across `PointerPoint` segments (`FR-003`, `FR-006`).
  - Steps along the segment between `p1` and `p2` at `Math.max(0.8, avgMinorSize * 0.18)` pixels, skipping zero-size/zero-pressure stamps.
  - Calls `TileHistoryManager.expandBounds(stampX, stampY, Math.max(sizeX, sizeY) * 0.75)` as stamps are generated so elongated tilt stamps never clip dirty tiles.
  - Automatically flushes mid-stroke if the queue reaches `8192` stamps.
- **GPU Batch Upload (`flushToLayer`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  Builds an anisotropic 2D rotation-scale matrix (`matrix[0] = cos(rot) * sizeX`, `matrix[1] = sin(rot) * sizeX`, `matrix[4] = -sin(rot) * sizeY`, `matrix[5] = cos(rot) * sizeY`), marks dirty ranges via `addUpdateRange` on `stampMesh.instanceMatrix` and `aPressure`, and renders onto `layerTarget` with `autoClear = false`.
- **QuickShape Recognition & Live Adjustment (`ShapeRecognizer.ts`, `DES-BRUSH-004`)**:
  Records decimated stroke points (max `2048`) during brush drawing. On `snapShape`, recognizes **line**, **circle/ellipse** (snapping aspect ratio `< 1.18` to a perfect circle), **triangle**, or **rectangle**, restores the active layer from `shadowTarget` via `TileHistoryManager.restoreActiveLayerFromShadow()`, and redraws the ideal shape with the active brush material. Subsequent `pointermove` events before `pointerup` adjust the snapped shape in real time (line endpoint or closed-shape scale & rotation around center) using only the latest point per buffer.
- **Algorithm-Based Rough Sketch Line Cleanup (`RoughLineCleaner.ts`, `DES-BRUSH-011`)**:
  Cleans stray lines purely via local Worker image processing (no AI models or network) over the tight non-empty bounding box of the active layer (strictly clipped to the active selection mask when present). Applies 3×3 Gaussian smoothing (bridging pencil paper-grain micro-holes) and faint-line thresholding, 3-4 Chamfer distance transform for stroke-weight preservation, separable 1D morphological closing to merge nearby parallel stray lines, non-recursive Zhang-Suen thinning (capped at 64 iterations), iterative spur pruning and speck removal, polyline tracing, iterative RDP simplification, and 2-pass Chaikin smoothing, then redraws antialiased round-cap strokes using `brushColor` and local stroke width scaled by `weightScale`. Previews return a compact PNG Blob overlaying cleaned lines on a `25%` rough underlay; applying creates a new `Clean N` layer directly above the active layer, blits the cleaned output (immediately disposing temporary GPU textures), and lowers the source rough layer opacity to `25%`.
- **Selection Mask, 10px Edge Snapping & Tap Auto-Selection (`SelectionMaskManager.ts`, `RegionExtraction.ts`, `DES-BRUSH-010`)**:
  Manages a document-resolution (`1200×1697`) `Uint8Array` mask, shared GPU `DataTexture`, and full-canvas marching-ants TSL overlay shader supporting holes and disjoint islands. In the Selection Mask tool (`M`), pointer gestures seamlessly switch between **tap (`<= 8` screen px) = gap-closing (`<= 3px`) visible-layer Magic Wand extraction (`RegionExtraction.extractFloodFillRegion` with `+1px` halo expansion)** and **drag (`> 8` screen px) = freehand selection with always-on 10px document-space color-edge snapping (`snapPolygonToColorEdges`: segment resampling + 3×3 Gaussian smoothing + RGB gradient search within 10px radius)**. Supports `combineMode` (`"add"` default / `"replace"` / `"subtract"`) and selection inversion. All `PluginMaterial` brush and eraser shaders multiply `opacityNode` by the sampled mask at `positionWorld.xy` via `SelectionMaskBinding`, and both Bucket Fill (`FloodFillManager`) and Lasso Fill (`LassoSelectionManager`) clip rendered pixels against the active selection mask so no tool bleeds outside the selection (zero overhead/regression when inactive with `enabledUniform = 0.0`).
- **Gap-Closing Flood Fill (`FloodFillManager.ts`, `RegionExtraction.ts`, `DES-BRUSH-008`)**:
  On `floodFill`, composites all visible layers (`visible && opacity > 0`) via `readRenderTargetPixelsAsync` (WebGL2 row-flip normalized) over paper `#f8f7f3`. Builds a barrier mask from RGB max-channel difference `> 32`, closes gaps up to `3px` wide using a separable 1D dilation filter (`radius = 2px`), runs a non-recursive scanline flood fill (with a narrow-corner seed fallback), recovers `2px` within original fillable pixels plus `+1px` anti-alias expansion, and composites only the tight bounding box onto the active layer using a `paperGrain`-modulated TSL material (`NormalBlending`, WebGL2 row-flip normalized), immediately disposing the temporary `DataTexture` and recording one `TileHistoryManager` Undo step.
- **Lasso Selection, Copy, 8-Handle Transform & Lasso Fill (`LassoSelectionManager.ts`, `DES-BRUSH-005`, `DES-BRUSH-006`, `DES-BRUSH-009`)**:
  Manages `mode: "cut" | "copy" | "fill"` (defaulting to `"cut"`).
  - **`cut` / `copy` (Cut, Copy, Move, Resize & Flip, `DES-BRUSH-005`, `DES-BRUSH-009`)**: Renders a marching-ants closed polygon outline, bounding-box frame, and 8 zoom-invariant resize handles (4 corners + 4 edge midpoints) on `canvasGroup`. Dragging inside moves the selection; dragging corners scales with locked aspect ratio (`Shift` unlocks free scaling); dragging edges scales along one axis; dragging any handle across its opposite anchor edge flips horizontally, vertically, or both (clamped to `>= 8px` absolute extent) non-destructively from `floatingTex` (`NearestFilter` at 1:1 scale, `LinearFilter` when scaled). `cut` punches out the source region via `cutBaseTex`, whereas `copy` leaves the base layer untouched and composites only `floatingTex` (identity/no-op commits skip history). Pressing `Escape` or `Undo` before commit discards all transforms and restores `shadowTarget`; committing expands dirty bounds across both original `bbox` and final `currentRect` for a single `TileHistoryManager` Undo step.
  - **`fill` (Lasso Fill, `DES-BRUSH-006`)**: Updates only the pre-allocated `outlineLine` during drag; on `pointerup`, if the polygon is valid (`>= 3` vertices, extent `>= 4px`, intersecting document bounds), snapshots `shadowTarget`, fills the clipped bounding box on an `OffscreenCanvas` using the `nonzero` rule with current `brushColor` / `brushAlpha` (antialiased), composites onto the active layer via a dedicated `blitFillMesh` (`NormalBlending`, modulating opacity with the active brush plugin's `manifest.shader.paperGrain` world-space noise when enabled, WebGL2 row-flip normalized), immediately disposes the temporary `DataTexture`, and records one `TileHistoryManager` Undo step. `cancelStroke` / `cancelSelection` / `undo` while dragging discards the outline without touching history; switching away from an uncommitted `cut` / `copy` selection commits it first.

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

- **Tilt Vector Inverse Transform (`screenTiltToCanvas`, `DES-BRUSH-002`)**:
  Sanitizes `NaN` / `Infinity` to `0`, clamps inputs to `[-90, 90]` degrees (`FR-006`), undoes canvas rotation (`-rotation`), and negates X when `flipX` is enabled so anisotropic stamp orientation always matches the physical stylus tilt direction on screen (`FR-007`).

- **Initial Fit Zoom (`setZoom`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:93-95`)
  Sets the initial zoom directly (used by `BrushEngine.init()` to fit document height into the viewport at startup).
- **Cursor-Anchored Zoom (`zoomAt`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:124-154`)
  Captures the document-local point `local` under the cursor before zooming, updates `zoom`, and recalculates `panX` / `panY` so `local` remains anchored under `(screenX, screenY)`.
- **Coordinate Snapshot Timing**: `BrushEngine.processPointer()` runs `screenToCanvas()` **before** enqueuing onto `gpuQueue`, preventing view changes from shifting in-flight pointer points (`sketch-app/src/worker/brush/BrushEngine.ts:212-223`).

---

## 🎨 TSL Node Materials & Shaders

All drawing materials extend the abstract `Material` base class (`sketch-app/src/worker/materials/Material.ts`), sharing `colorUniform` (`uniform(new THREE.Color(...))`), `toolSize` (`1.0–200.0`), and tracked GPU texture disposal.

### 1. PluginMaterial (`sketch-app/src/worker/materials/PluginMaterial.ts`)
Replaces hardcoded brush/eraser classes with a single manifest-driven TSL material (`schemaVersion: 1`):
- **Monochrome PNG Mask Decoding (`decodeMaskPng`)**:
  Decodes optional stamp PNG bytes in the Worker via `createImageBitmap()` and `OffscreenCanvas` (using alpha directly when transparency is present, or luminance otherwise) into a `THREE.DataTexture` registered for disposal. Falls back to a radial `smoothstep` mask when no PNG is specified.
- **Shader Presets (`shader.preset`: `"pencil" | "stamp" | "eraser"`)**:
  - `pencil` / `stamp`: Optionally multiplies the mask by world-space paper tooth noise (`positionWorld.xy`) and applies pressure-driven thresholding (`smoothstep` around `threshold.base - vPressure * threshold.pressureScale`).
  - `eraser`: Uses `CustomBlending` (`ZeroFactor` / `OneMinusSrcAlphaFactor`) equivalent to `destination-out`, preserving layer transparency.
- **Stamp Placement, Hardness Grades & Tilt Shading (`applyStamp`, `DES-PLUGIN-002`)**:
  Applies `PENCIL_CONFIGS` (`2H`–`4B`) when `supportsGrade` is true or `stroke.defaultGradeConfig` otherwise, supporting `spacing` accumulation, size-proportional `jitter`, and `rotation` (`"none"`, `"random"`, or `{ rangeRad }`).
  When `manifest.tilt?.enabled` is true (`FR-001`–`FR-005`, `NFR-004`):
  - Computes `tiltDeg = Math.min(90, Math.hypot(p.tiltX, p.tiltY))` and maps `[startAngleDeg, 75]` via `smoothstep` to `tiltFactor ∈ [0, 1]`.
  - Sets `sizeX = Math.min(MAX_TOOL_SIZE, baseSize * (1 + (maxWidthScale - 1) * tiltFactor))` and `sizeY = baseSize`.
  - Scales `pressure = density * (1 - (1 - opacityScale) * tiltFactor)` so the existing `threshold = base - vPressure * pressureScale` naturally lowers opacity and emphasizes paper tooth without extra shader branches.
  - When `tiltFactor > 0`, aligns `rotation = Math.atan2(tiltY, tiltX)`.
- **Built-in & Sample Plugins (`plugins/`)**:
  - `builtin-pencil` (`000000`): Built-in graphite pencil with `stamp.png`, paper tooth noise, and hardness grade support.
  - `builtin-eraser` (`999999`): Built-in radial alpha-subtraction eraser.
  - `sample-tattoo-dot`: External sample ZIP packaged from the 4-needle stipple brush.

### 2. PaperMaterial (`sketch-app/src/worker/papers/PaperMaterial.ts`)
- **Procedural Paper Patterns** (`sketch-app/src/worker/papers/PaperMaterial.ts:59-145`):
  Multiplies UV by paper dimensions (`1200×1697`) and evaluates `fract(paperPosition / spacing)` (`spacing = 40px`, `lineWidth = 1px`). Switching `_mode` (`0: plain`, `1: ruled`, `2: grid`) updates the pattern instantaneously without texture swaps.

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [💾 7. History & Persistence](./07-history-and-persistence.md)
