# 📡 8. Worker Protocol

Defines the message types and transferable buffer layout exchanged between the main thread (`ThreeView.tsx`) and the Web Worker (`brush.worker.ts`).

---

## 📨 Message Flow

```mermaid
sequenceDiagram
    participant Main as ThreeView.tsx (Main)
    participant Worker as brush.worker.ts (Worker)

    Main->>Worker: init (OffscreenCanvas [transfer], size, docSize)
    Worker-->>Main: historyChanged (canUndo: false, canRedo: false)

    loop Drawing & View Controls
        Main->>Worker: pointer (Float32Array [transfer])
        Main->>Worker: setTool / setColor / setSize / setPaperType
        Main->>Worker: zoomAt / panBy / rotateBy / toggleFlipX / resetView
        Worker-->>Main: viewChanged (ViewTransformState)
        Worker-->>Main: historyChanged (canUndo, canRedo)
    end

    Main->>Worker: exportPng / exportPsd
    Worker-->>Main: exportedPng / exportedPsd (Blob, filename)
```

---

## 📥 Main → Worker (`WorkerInMessage`)

Defined in `sketch-app/src/worker/brush/types.ts:24-47` and dispatched in `sketch-app/src/worker/brush.worker.ts:11-69`.

| `type` | Payload | Transfer | Description |
| :--- | :--- | :--- | :--- |
| `init` | `canvas: OffscreenCanvas, width, height, docWidth, docHeight` | `canvas` | Initialize `WebGPURenderer` and document (`1200×1697`) |
| `resize` | `width: number, height: number` | — | Resize viewport and `displayCamera` |
| `pointer` | `data: Float32Array` | `data.buffer` | Transfer pointer sample array (6 floats per point) |
| `setTool` | `tool: "brush" \| "eraser"` | — | Switch active tool |
| `setColor` | `color: number` | — | Set brush color (hex integer) |
| `setSize` | `size: number, tool?: ToolType` | — | Set tool size (`1–200`) |
| `setPaperType` | `paperType: "plain" \| "ruled" \| "grid"` | — | Switch background paper pattern |
| `zoomAt` | `factor: number, screenX: number, screenY: number` | — | Zoom anchored at screen coordinates |
| `panBy` | `deltaX: number, deltaY: number` | — | Pan by screen-space delta |
| `rotateBy` | `deltaRad: number` | — | Rotate canvas (UI sends `±π/12`) |
| `toggleFlipX` | — | — | Toggle horizontal flip |
| `resetView` | — | — | Reset zoom, rotation, flip, and pan |
| `exportPng` | `includePaper: boolean` | — | Export canvas as PNG |
| `exportPsd` | — | — | Export canvas as multi-layer PSD |
| `undo` / `redo` | — | — | Undo or redo one stroke from tile history |
| `clear` | — | — | Clear layer and reset history |
| `dispose` | — | — | Stop animation loop and dispose GPU resources |

---

## 🔢 Pointer Buffer (`Float32Array`) Layout

`POINTER_STRIDE = 6` (`sketch-app/src/worker/brush/types.ts:20`), storing 6 `float32` values per pointer event:

```typescript
// sketch-app/src/components/view/ThreeView.tsx:204-210
buffer[offset]     = phase;                        // 0: pointerdown, 1: pointermove, 2: pointerup
buffer[offset + 1] = pt.clientX - cachedRect.left; // screenX (px)
buffer[offset + 2] = pt.clientY - cachedRect.top;  // screenY (px)
buffer[offset + 3] = pt.pressure;                  // Pressure [0.0..1.0] (defaults to 0.5 in Worker if 0)
buffer[offset + 4] = pt.tiltX;                     // Pen tilt X
buffer[offset + 5] = pt.tiltY;                     // Pen tilt Y
```

---

## 📤 Worker → Main (`WorkerOutMessage`)

Defined in `sketch-app/src/worker/brush/types.ts:49-53` (and mirrored in `ThreeView.tsx:18-22`).

| `type` | Payload | Description |
| :--- | :--- | :--- |
| `viewChanged` | `state: ViewTransformState` | Notifies updated `zoom`, `rotation`, `flipX`, `panX`, `panY` |
| `historyChanged` | `canUndo: boolean, canRedo: boolean` | Notifies updated undo/redo availability |
| `exportedPng` | `blob: Blob, filename: string` | `sketch_YYYYMMDD_HHmmss.png` download Blob |
| `exportedPsd` | `blob: Blob, filename: string` | `sketch_YYYYMMDD_HHmmss.psd` download Blob |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [🖥️ 5. UI Components](./05-ui-components.md)
- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
