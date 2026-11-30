# 🖥️ 5. UI Components

The main-thread React components consist of the canvas host (`ThreeView`), the cursor overlay (`BrushCursor`), and the responsive toolbar (`navi/*`). They hold no direct dependency on Three.js and communicate with the Worker exclusively via `postMessage`.

---

## 🎯 ThreeView (`sketch-app/src/components/view/ThreeView.tsx`)

`ThreeView` is the core UI component responsible for:

1. **OffscreenCanvas & Worker Initialization** (`sketch-app/src/components/view/ThreeView.tsx:128-177`)
   Dynamically creates `<canvas id="screen">`, transfers control via `transferControlToOffscreen()`, and initializes the Worker with a `1200×1697` document size (A4 aspect ratio).
2. **Viewport Sync via ResizeObserver** (`sketch-app/src/components/view/ThreeView.tsx:179-192`)
   Tracks canvas bounding-box changes, updates `cachedRect`, and sends `resize` messages to the Worker.
3. **High-Frequency Pointer Input & Multi-Touch Guard** (`sketch-app/src/components/view/ThreeView.tsx:194-281`)
   - Tracks active pointer IDs in `activePointerMapRef` and suppresses drawing when 2 or more pointers are active (`sketch-app/src/components/view/ThreeView.tsx:227-228`).
   - On `pointermove` (`phase = 1`), collects all coalesced samples via `e.getCoalescedEvents()`, packs 6 floats per event into a `Float32Array`, and transfers its `ArrayBuffer`.
   - Switches to panning (`panBy`) while `Space` is held or middle-clicking (`e.button === 1`).
4. **Wheel & Keyboard Shortcuts** (`sketch-app/src/components/view/ThreeView.tsx:283-361`)
   - Intercepts `wheel` (`passive: false`) to dispatch cursor-anchored `zoomAt` (`1.12` / `1/1.12`).
   - Ignores keyboard shortcuts when focus is inside `INPUT` or `TEXTAREA` elements.

```typescript
// sketch-app/src/components/view/ThreeView.tsx:198-215
const events =
    phase === 1 && e.getCoalescedEvents
        ? e.getCoalescedEvents()
        : [e];
const buffer = new Float32Array(events.length * 6);

events.forEach((pt, idx) => {
    const offset = idx * 6;
    buffer[offset] = phase;                       // 0: down, 1: move, 2: up
    buffer[offset + 1] = pt.clientX - cachedRect.left;
    buffer[offset + 2] = pt.clientY - cachedRect.top;
    buffer[offset + 3] = pt.pressure;
    buffer[offset + 4] = pt.tiltX;
    buffer[offset + 5] = pt.tiltY;
});

workerRef.current?.postMessage({ type: "pointer", data: buffer }, [
    buffer.buffer, // Zero-copy transfer
]);
```

---

## ⭕ BrushCursor (`sketch-app/src/components/cursor/BrushCursor.tsx`)

`BrushCursor` is a `pointerEvents: "none"` circular overlay.
`ThreeView` updates `brushCursorRef.current.style.transform` directly inside `onPointerMove` (`sketch-app/src/components/view/ThreeView.tsx:251-254`), keeping cursor movement smooth without triggering React re-renders.

---

## 🧰 Toolbar (`sketch-app/src/components/navi/`)

### Component Layout & Responsive Behavior

```mermaid
graph LR
    Toolbar["Top Toolbar (ThreeView.tsx:396-455)"] --> BM["BrushMaterial (Tool/Color)"]
    Toolbar --> VM["ViewMenu (< xl: Popover)"]
    Toolbar --> XL["xl+: Inline Controls"]
    XL --> Zoom["Zoom"]
    XL --> Flip["Flip"]
    XL --> Rotate["Rotate"]
    XL --> ZoomReset["ZoomReset"]
    Toolbar --> Paper["Paper (Plain/Grid/Ruled)"]
    Toolbar --> Undo["Undo / Redo"]
    Toolbar --> Reload["Reload (Clear)"]
    Toolbar --> Export["Export (PNG/PSD)"]
    Toolbar --> Help["Help (Shortcuts Modal)"]
    Floating["Floating Panel"] --> BS["BrushSize (Left/Right Dockable / 1-100px)"]
```

| Component | Behavior & Notes | Source Reference |
| :--- | :--- | :--- |
| `BrushMaterial` | Pencil (`B`) / Eraser (`E`) toggle and `<input type="color">` (default `#222226`); picking a color automatically switches back to `brush` | `sketch-app/src/components/navi/BrushMaterial.tsx:10-37`, `ThreeView.tsx:81-85` |
| `BrushSize` | Vertical range slider (`1–100px` in UI; `[` / `]` shortcuts allow `1–200px`) dockable on either left or right | `sketch-app/src/components/navi/BrushSize.tsx:16-56`, `ThreeView.tsx:64-72` |
| `ViewMenu` | Consolidates `Zoom`, `Rotate`, `Flip`, and `ZoomReset` into a popover below `xl` breakpoint | `sketch-app/src/components/navi/ViewMenu.tsx:22-72` |
| `Paper` | Dropdown selector for `plain` / `grid` / `ruled` | `sketch-app/src/components/navi/Paper.tsx:16-86` |
| `Undo` | Disables Undo/Redo buttons based on `canUndo` / `canRedo` | `sketch-app/src/components/navi/Undo.tsx:11-33` |
| `Reload` | Clears the drawing layer (`clear` message) | `sketch-app/src/components/navi/Reload.tsx:9-21` |
| `Export` | Dropdown menu for PNG (with paper) and PSD export | `sketch-app/src/components/navi/Export.tsx:12-62` |
| `Help` | `<dialog className="modal">` displaying keyboard shortcuts | `sketch-app/src/components/navi/Help.tsx:37-135` |
| `useDropdown` | Shared dropdown hook closing on outside `pointerdown` or `Escape` | `sketch-app/src/components/navi/useDropdown.ts:7-38` |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
