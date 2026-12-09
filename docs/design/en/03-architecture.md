# 🏗️ 3. Architecture

The defining characteristic of this application is **strict thread separation between the React UI (main thread) and the Three.js rendering engine (Web Worker thread)**.

---

## 🔒 Thread Boundaries & Separation of Concerns

1. **No DOM Access in Worker** (`sketch-app/src/worker/`)
   Worker modules never reference `window`, `document`, or `HTMLElement`, relying solely on `DedicatedWorkerGlobalScope` (`self`) and `OffscreenCanvas`.
2. **No Three.js Imports in UI** (`sketch-app/src/components/`)
   React components never import `three` or `three/webgpu`. They dispatch commands via `postMessage` and only mirror notified states (`viewChanged` / `historyChanged`).
3. **Zero-Copy Transfer via Transferable Objects**
   `OffscreenCanvas` at initialization (`sketch-app/src/hooks/useSketchWorker.ts`) and pointer coordinate buffers (`Float32Array`, `sketch-app/src/components/canvas/BrushEvent.ts`) are transferred via the `transfer` list.

---

## 🔄 System Overview & Data Flow

```mermaid
flowchart TB
    subgraph MainThread ["Main Thread (components/* & hooks/*)"]
        UI["React Toolbar & BrushCursor"]
        Input["PointerEvent / WheelEvent / KeyboardEvent"]
        CanvasDOM["<canvas id='screen'>"]
    end

    subgraph WorkerThread ["Web Worker Thread (brush.worker.ts)"]
        Dispatch["onmessage Dispatcher"]
        Engine["BrushEngine"]
        LM["LayerManager (Planned: layers[])"]
        GPUQ["gpuQueue (Serialized Promise Chain)"]
        VT["ViewTransformController"]
        SQ["StrokeQueue (Max 8192 Stamps)"]
        THM["TileHistoryManager (256x256 Diffs)"]
        Renderer["WebGPURenderer (OffscreenCanvas)"]
        LayerRT["layerTarget / per-layer RenderTargets (1200x1697)"]
        ShadowRT["shadowTarget (Pre-stroke Snapshot)"]
    end

    CanvasDOM -- "transferControlToOffscreen()" --> Renderer
    Input -- "postMessage (Transferable Float32Array)" --> Dispatch
    UI -- "postMessage (setTool/setColor/zoomAt/undo/layer ops, etc.)" --> Dispatch
    Dispatch --> Engine
    Engine --> LM
    Engine --> GPUQ
    Engine --> VT
    GPUQ --> SQ
    SQ -- "InstancedMesh Bake" --> LayerRT
    SQ -- "beginStroke / expandBounds / commitStroke" --> THM
    THM <--> ShadowRT
    THM <--> LayerRT
    Renderer -- "setAnimationLoop (renders when isDisplayDirty)" --> CanvasDOM
    Engine -- "viewChanged / historyChanged / layersChanged / exportedBlob" --> UI
```

---

## 🎨 Two-Stage Rendering Pipeline

`BrushEngine` separates stroke baking from viewport presentation (`sketch-app/src/worker/brush/BrushEngine.ts:87-174`).

```mermaid
sequenceDiagram
    participant Main as ThreeView (Main)
    participant Engine as BrushEngine (Worker)
    participant SQ as StrokeQueue
    participant Layer as layerTarget (1200x1697)
    participant Display as OffscreenCanvas (Viewport)

    Main->>Engine: pointer (Float32Array)
    Engine->>Engine: screenToCanvas() to document coordinates
    Engine->>SQ: processCanvasPointerBuffer() via enqueueGpuTask()
    SQ->>SQ: Interpolate points into fixed Float32Array stamp queue
    SQ->>Layer: Batch render with InstancedMesh (autoClear = false)
    Note over Engine,Display: tick() (setAnimationLoop)
    alt isDisplayDirty === true
        Engine->>Display: Render paperPlane + layerPlane with displayCamera
        Engine->>Engine: isDisplayDirty = false
    end
```

### 1. Bake Pipeline (Offscreen Accumulation)
- **Target**: `layerTarget` (`1200×1697`, transparent `RGBAFormat` / `UnsignedByteType`)
- **Camera**: `bakeCamera` (`OrthographicCamera(0, docWidth, 0, docHeight, -1, 1)`)
- **Batching**: `stampMesh` (`THREE.InstancedMesh`, capacity `MAX_STAMPS_PER_FRAME = 8192`) renders interpolated stamps into `layerTarget` in a single draw call (`sketch-app/src/worker/brush/StrokeQueue.ts`).

### 2. Display Pipeline (Viewport Presentation)
- **Target**: `null` (`OffscreenCanvas` surface)
- **Camera**: `displayCamera` (`OrthographicCamera(0, viewWidth, 0, viewHeight, -1, 1)`)
- **Scene Graph**: `canvasGroup` holds `paperPlane` (`z = -0.1`, `renderOrder = 0`) and drawing layer planes, transformed by `ViewTransformController` (`sketch-app/src/worker/brush/BrushEngine.ts:138-167`).
  - *Multi-Layer Design (Planned / `docs/.spec/layer-support.md`)*: Replaces the single `layerPlane` with per-layer `displayMesh` instances managed by `LayerManager` (`renderOrder = index + 1`, `opacityNode = uniform(meta.opacity)`, `visible` toggle), alpha-blended back-to-front.
- **On-Demand Redraw**: `renderer.render(displayScene, displayCamera)` only executes when `isDisplayDirty` is `true` (`sketch-app/src/worker/brush/BrushEngine.ts:446-455`).

---

## ⏳ GPU Task Serialization (`gpuQueue`)

To avoid WebGPU/WebGL resource races and readback inconsistencies, `BrushEngine` serializes asynchronous GPU operations (pointer processing, tool/color/size changes, undo/redo, clear, export) onto a single Promise chain `gpuQueue` (`sketch-app/src/worker/brush/BrushEngine.ts:386-399`).

```typescript
// sketch-app/src/worker/brush/BrushEngine.ts:386-399
private enqueueGpuTask(task: () => Promise<void> | void): void {
    this.pendingGpuTasks++;
    this.gpuQueue = this.gpuQueue
        .then(async () => {
            if (!this.isInitialized) return;
            await task();
        })
        .catch((error: unknown) => {
            console.error("BrushEngine GPU task failed:", error);
        })
        .finally(() => {
            this.pendingGpuTasks--;
        });
}
```

---

## 📚 Related Documentation

- [📁 4. Directory Structure](./04-directory-structure.md)
- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
