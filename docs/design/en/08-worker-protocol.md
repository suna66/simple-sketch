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
        Main->>Worker: setTool / setColor / setSize / setGrade / setPaperType
        Main->>Worker: zoomAt / panBy / rotateBy / toggleFlipX / resetView
        Worker-->>Main: viewChanged (ViewTransformState)
        Worker-->>Main: historyChanged (canUndo, canRedo)
    end

    Main->>Worker: exportPng / exportPsd
    Worker-->>Main: exportedPng / exportedPsd (Blob, filename)
```

---

## 📥 Main → Worker (`WorkerInMessage`)

Defined in `sketch-app/src/worker/brush/types.ts:27-53` and dispatched in `sketch-app/src/worker/brush.worker.ts:11-78`.

| `type` | Payload | Transfer | Description |
| :--- | :--- | :--- | :--- |
| `init` | `canvas: OffscreenCanvas, width, height, docWidth, docHeight` | `canvas` | Initialize `WebGPURenderer` and document (`1200×1697`) |
| `resize` | `width: number, height: number` | — | Resize viewport and `displayCamera` |
| `pointer` | `data: Float32Array` | `data.buffer` | Transfer pointer sample array (6 floats per point) |
| `setTool` | `tool: "brush" \| "eraser" \| "lasso" \| "fill" \| "select"` | — | Switch active tool (commits pending lasso move when leaving `"lasso"`, `DES-PROTO-002`, `DES-PROTO-005`, `DES-PROTO-007`) |
| `setLassoMode` | `mode: "cut" \| "copy" \| "fill"` | — | Switch lasso mode (commits pending `cut` / `copy` transform when switching modes; discards active `fill` outline when leaving `fill`, `DES-PROTO-003`, `DES-PROTO-006`) |
| `setSelectionCombineMode` | `mode: "add" \| "replace" \| "subtract"` | — | Set selection mask combine mode (default `"add"`, `DES-PROTO-007`) |
| `invertSelection` | — | — | Invert the active selection mask (`DES-PROTO-007`) |
| `clearSelectionMask` | — | — | Clear the active selection mask and hide the marching-ants overlay (`DES-PROTO-007`) |
| `previewCleanRough` | `options: CleanRoughOptions, requestId: number` | — | Render a non-destructive rough line cleanup preview PNG for the active layer (scoped to selection mask when active, `DES-PROTO-008`) |
| `applyCleanRough` | `options: CleanRoughOptions, requestId: number` | — | Run rough line cleanup, insert a new `Clean N` layer directly above the active layer, and lower the source rough layer opacity to `25%` (`DES-PROTO-008`) |
| `setShiftPressed` | `pressed: boolean` | — | Sync `Shift` key state to the Worker for free-aspect override on lasso corner handles (`DES-PROTO-006`) |
| `setColor` | `color: number, alpha?: number` | — | Set brush color (hex integer) and optional alpha (`0.0–1.0`) |
| `pickColor` | `screenX: number, screenY: number` | — | Sample visible RGB color (all visible layers composited over paper) at screen coordinates and apply to brush (`DES-PROTO-004`) |
| `floodFill` | `screenX: number, screenY: number` | — | Execute gap-closing (`<= 3px`) flood fill seeded at screen coordinates using visible-layer reference onto the active layer (`DES-PROTO-005`) |
| `setSize` | `size: number, tool?: ToolType` | — | Set tool size (`1–200`) |
| `setGrade` | `grade: number` | — | Set pencil hardness grade by index into `PENCIL_GRADE_LIST` (`HB`, `B`, `2B`, `4B`, `H`, `2H`) |
| `setPaperType` | `paperType: "plain" \| "ruled" \| "grid"` | — | Switch background paper pattern |
| `zoomAt` | `factor: number, screenX: number, screenY: number` | — | Zoom anchored at screen coordinates |
| `panBy` | `deltaX: number, deltaY: number` | — | Pan by screen-space delta |
| `rotateBy` | `deltaRad: number` | — | Rotate canvas (UI sends `±π/12`) |
| `toggleFlipX` | — | — | Toggle horizontal flip |
| `resetView` | — | — | Reset zoom, rotation, flip, and pan |
| `exportPng` | `includePaper: boolean` | — | Export canvas as PNG |
| `exportPsd` | — | — | Export canvas as multi-layer PSD |
| `undo` / `redo` | — | — | Undo or redo one stroke from tile history |
| `cancelStroke` | — | — | Abort active stroke, clear queued stamps, and revert `layerTarget` from `shadowTarget` |
| `snapShape` | — | — | Recognize active brush stroke as line/circle/ellipse/triangle/rectangle and redraw from `shadowTarget` (`DES-INPUT-003`) |
| `commitSelection` | — | — | Commit pending floating lasso move onto the active layer and record one Undo entry (`DES-PROTO-002`) |
| `cancelSelection` | — | — | Discard pending floating lasso selection/move and restore `shadowTarget` (`Escape` key, `DES-PROTO-002`) |
| `clear` | — | — | Clear layer and reset history |
| `saveNow` | — | — | Immediately flush pending OPFS autosave |
| `newProject` | — | — | Save active non-empty project and switch to a fresh blank canvas |
| `listProjects` | — | — | Flush pending edits if needed and return all OPFS projects |
| `loadProject` | `projectId: string` | — | Save current project if modified and load the specified OPFS project |
| `deleteProject` | `projectId: string` | — | Delete OPFS project (auto-creates a blank project if active) |
| `addLayer` | — | — | Insert a new transparent layer above the active layer and select it |
| `deleteLayer` | `layerId: string` | — | Delete the specified layer (ignored when only 1 layer remains) |
| `selectLayer` | `layerId: string` | — | Switch the active drawing layer |
| `reorderLayer` | `layerId: string, toIndex: number` | — | Move layer to target stack index (`0..length-1`) |
| `setLayerOpacity` | `layerId: string, opacity: number` | — | Set layer opacity (`0.0–1.0`) |
| `setLayerVisible` | `layerId: string, visible: boolean` | — | Toggle layer visibility |
| `listPlugins` | — | — | Return registered built-in and OPFS external plugins |
| `importPlugin` | `zipBuffer: ArrayBuffer` | `zipBuffer` | Unpack, validate, and persist a plugin ZIP package into OPFS |
| `deletePlugin` | `pluginId: string` | — | Delete an external OPFS plugin and fall back to built-in if active |
| `setPlugin` | `pluginId: string` | — | Switch the active drawing tool to the specified plugin ID |
| `dispose` | — | — | Stop animation loop and dispose GPU resources |

---

## 🔢 Pointer Buffer (`Float32Array`) Layout

`POINTER_STRIDE = 6` (`sketch-app/src/worker/brush/types.ts:23`), storing 6 `float32` values per pointer event:

```typescript
// sketch-app/src/components/canvas/BrushEvent.ts:62-70
buffer[offset]     = phase;                                          // 0: pointerdown, 1: pointermove, 2: pointerup
buffer[offset + 1] = pt.clientX - cachedRect.left;                   // screenX (px)
buffer[offset + 2] = pt.clientY - cachedRect.top;                    // screenY (px)
buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;  // Pressure [0.0..1.0] (1.0 fixed for touch; defaults to 0.5 in Worker if 0)
buffer[offset + 4] = e.pointerType !== "touch" ? pt.tiltX : 0;       // Pen tilt X (0 for touch, DES-INPUT-002 / FR-008)
buffer[offset + 5] = e.pointerType !== "touch" ? pt.tiltY : 0;       // Pen tilt Y (0 for touch, DES-INPUT-002 / FR-008)
```

---

## 📤 Worker → Main (`WorkerOutMessage`)

Defined in `sketch-app/src/worker/brush/types.ts:55-59` (and mirrored in `ThreeView.tsx:16-20`).

| `type` | Payload | Description |
| :--- | :--- | :--- |
| `viewChanged` | `state: ViewTransformState` | Notifies updated `zoom`, `rotation`, `flipX`, `panX`, `panY` |
| `colorPicked` | `color: number` | Notifies sampled 24-bit RGB color from eyedropper (`DES-PROTO-004`) |
| `historyChanged` | `canUndo: boolean, canRedo: boolean` | Notifies updated undo/redo availability |
| `selectionMaskChanged` | `hasSelection: boolean` | Notifies whether an active selection mask exists to toggle the bottom floating action bar (`DES-PROTO-007`) |
| `cleanRoughPreview` | `requestId: number, blob: Blob \| null, hasLines: boolean, usedSelectionMask: boolean` | Delivers rough line cleanup preview PNG Blob, detected-line flag, and selection-mask scope flag (`DES-PROTO-008`) |
| `cleanRoughApplied` | `requestId: number, ok: boolean, reason?: "empty" \| "maxLayers"` | Reports success or failure reason (`empty` / `maxLayers`) for rough line cleanup application (`DES-PROTO-008`) |
| `exportedPng` | `blob: Blob, filename: string` | `sketch_YYYYMMDD_HHmmss.png` download Blob |
| `exportedPsd` | `blob: Blob, filename: string` | `sketch_YYYYMMDD_HHmmss.psd` download Blob |
| `restored` | `projectId: string, state: RestoredAppState` | Synchronizes UI tool/color/size/grade/paper state on restore, switch, or new project |
| `saveStatus` | `status: "saved" \| "error", savedAt?: number` | Triggers top-right English save status toast |
| `projectsListed` | `projects: ProjectSummary[]` | Delivers sorted OPFS project metadata and thumbnail Blobs for the `Projects` modal |
| `projectDeleted` | `projectId: string` | Confirms deletion of an OPFS project |
| `layersChanged` | `layers: LayerMeta[], activeLayerId: string` | Notifies updated layer stack, order, visibility, opacity, and active layer ID |
| `pluginsUpdated` | `plugins: PluginSummary[], activeBrushPluginId, activeEraserPluginId, activePluginId` | Notifies registered plugins and active brush/eraser plugin selections |
| `pluginImportResult` | `result: PluginImportResult` | Reports success (`pluginId`) or validation error message after `importPlugin` |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [🖥️ 5. UI Components](./05-ui-components.md)
- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
