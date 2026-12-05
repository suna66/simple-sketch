# 🖥️ 5. UI Components

The main-thread React components consist of the canvas host (`ThreeView`), the cursor overlay (`BrushCursor`), and the responsive toolbar (`navi/*`). They hold no direct dependency on Three.js and communicate with the Worker exclusively via `postMessage`.

---

## 🎯 ThreeView (`sketch-app/src/components/view/ThreeView.tsx`)

`ThreeView` is the core UI component responsible for:

1. **OffscreenCanvas & Worker Initialization** (`sketch-app/src/components/view/ThreeView.tsx:128-177`)
   Dynamically creates `<canvas id="screen">`, transfers control via `transferControlToOffscreen()`, and initializes the Worker with a `1200×1697` document size (A4 aspect ratio).
2. **Viewport Sync via ResizeObserver** (`sketch-app/src/components/view/ThreeView.tsx:179-192`)
   Tracks canvas bounding-box changes, updates `cachedRect`, and sends `resize` messages to the Worker.
3. **High-Frequency Pointer Input & Multi-Touch Guard** (`sketch-app/src/components/view/ThreeView.tsx:212-300`)
   - Tracks active pointer IDs in `activePointerMapRef` and suppresses drawing when 2 or more pointers are active (`sketch-app/src/components/view/ThreeView.tsx:248-249`).
   - On `pointermove` (`phase = 1`), collects all coalesced samples via `e.getCoalescedEvents()`, packs 6 floats per event into a `Float32Array` (fixing pressure to `1.0` for `"touch"` pointers), and transfers its `ArrayBuffer`.
   - Switches to panning (`panBy`) while `Space` is held or middle-clicking (`e.button === 1`).
4. **Wheel & Keyboard Shortcuts** (`sketch-app/src/components/view/ThreeView.tsx:302-380`)
   - Intercepts `wheel` (`passive: false`) to dispatch cursor-anchored `zoomAt` (`1.12` / `1/1.12`).
   - Ignores keyboard shortcuts when focus is inside `INPUT` or `TEXTAREA` elements.

```typescript
// sketch-app/src/components/view/ThreeView.tsx:216-235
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
    buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;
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
    Toolbar["Top Toolbar (centered, ThreeView.tsx:439-483)"] --> VM["ViewMenu (< md: Popover)"]
    Toolbar --> MD["md+: Inline Controls"]
    MD --> Zoom["Zoom"]
    MD --> Flip["Flip"]
    MD --> Rotate["Rotate"]
    MD --> ZoomReset["ZoomReset"]
    Toolbar --> Paper["Paper (Plain/Grid/Ruled)"]
    Toolbar --> Reload["Reload (Clear)"]
    Toolbar --> Export["Export (PNG/PSD)"]
    Toolbar --> Help["Help (Shortcuts Modal)"]

    Floating["BrushCtrl (Left/Right Dockable Panel)"] --> BM["BrushMaterial (Tool / Grade / Color)"]
    Floating --> BS["BrushSize (Vertical Slider 1-100px)"]
    Floating --> Undo["Undo / Redo"]
```

| Component | Behavior & Notes | Source Reference |
| :--- | :--- | :--- |
| `BrushCtrl` | Floating side panel (`fixed top-1/2 -translate-y-1/2`, toggleable between `left-5` and `right-5`) housing `BrushMaterial`, `BrushSize`, and `Undo` | `sketch-app/src/components/navi/BrushCtrl.tsx:23-68` |
| `BrushMaterial` | Pencil (`B`) / Eraser (`E`) toggle, pencil grade cycle button (`HB` → `B` → `2B` → `4B` → `H` → `2H`), and `<input type="color">` (default `#222226`); grade & color are disabled while erasing, and picking a color switches back to `brush` | `sketch-app/src/components/navi/BrushMaterial.tsx:14-68`, `ThreeView.tsx:84-93` |
| `BrushSize` | Vertical range slider (`range-vertical`, `1–100px` in UI; `[` / `]` shortcuts allow `1–200px`) inside `BrushCtrl` | `sketch-app/src/components/navi/BrushSize.tsx:12-32`, `ThreeView.tsx:60-71` |
| `ViewMenu` | Consolidates `Zoom`, `Rotate`, `Flip`, and `ZoomReset` into a popover below the `md` breakpoint (`md:hidden`) | `sketch-app/src/components/navi/ViewMenu.tsx:22-79` |
| `Paper` | Dropdown selector for `plain` / `grid` / `ruled` | `sketch-app/src/components/navi/Paper.tsx:16-86` |
| `Undo` | Vertically stacked Undo/Redo buttons inside `BrushCtrl`, disabled based on `canUndo` / `canRedo` | `sketch-app/src/components/navi/Undo.tsx:11-38` |
| `Reload` | Clears the drawing layer (`clear` message) | `sketch-app/src/components/navi/Reload.tsx:9-21` |
| `Export` | Dropdown menu for PNG (with paper) and PSD export | `sketch-app/src/components/navi/Export.tsx:12-62` |
| `Help` | `<dialog className="modal">` displaying keyboard shortcuts | `sketch-app/src/components/navi/Help.tsx:37-135` |
| `useDropdown` | Shared dropdown hook closing on outside `pointerdown` or `Escape` | `sketch-app/src/components/navi/useDropdown.ts:7-38` |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
