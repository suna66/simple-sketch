# 🖥️ 5. UI Components

The main-thread React components consist of the canvas host (`ThreeView`), the cursor overlay (`BrushCursor`), and the responsive toolbar (`navi/*`). They hold no direct dependency on Three.js and communicate with the Worker exclusively via `postMessage`.

---

## 🎯 ThreeView & Hooks (`sketch-app/src/components/canvas/ThreeView.tsx`, `sketch-app/src/hooks/`)

`ThreeView` wires UI state and overlays while delegating lifecycle, shortcuts, and toast timers to dedicated hooks:

1. **OffscreenCanvas, Worker & Resize (`useSketchWorker`)** (`sketch-app/src/hooks/useSketchWorker.ts`)
   Dynamically creates `<canvas id="screen">`, transfers control via `transferControlToOffscreen()`, initializes the Worker (`1200×1697`), tracks viewport resizes via `ResizeObserver`, dispatches `onmessage` (including shared `downloadBlob` for PNG/PSD), and flushes pending autosaves on `visibilitychange` (`hidden`) / `pagehide`.
2. **Pointer, Touch Gestures, Palm Rejection, Eyedropper & Bucket Fill (`BrushEvent`)** (`sketch-app/src/components/canvas/BrushEvent.ts`)
   - Manages interaction modes (`"none" | "draw" | "pan" | "gesture" | "three-finger" | "eyedropper" | "fill-tap"`).
   - **Temporary Eyedropper (`DES-INPUT-004`, `DES-INPUT-006`)**: While `Alt` (`Option` on macOS) is held (with `Space` pan taking precedence and editable inputs ignored), or while one-shot eyedropper mode is active via the tool menu / `I` key, left click/drag enters `"eyedropper"` mode and dispatches `{ type: "pickColor", screenX, screenY }` without starting strokes or QuickShape timers (one-shot eyedropper automatically returns to the previous tool on `pointerup`).
   - **Bucket Fill Tap (`DES-INPUT-005`)**: While the `G` fill tool is active, left `pointerdown` enters `"fill-tap"` (suppressing QuickShape) and dispatches `{ type: "floodFill", screenX, screenY }` on `pointerup` only if movement stays within `15px` and no 2-finger gesture occurred.
   - **Stylus Palm Rejection**: Ignores `"touch"` pointerdown while actively drawing with a `"pen"` pointer.
   - **2-Finger Gesture**: Transitions to `"gesture"` mode for simultaneous pan, pinch zoom, and rotation; if a stroke was in progress, immediately posts `{ type: "cancelStroke" }` so the Worker reverts the partial stroke without polluting Undo history.
   - **3-Finger Tap Undo**: Posts `{ type: "undo" }` when a 3-finger tap lifts within `15px` movement threshold.
   - **QuickShape Hold Detection (`DES-INPUT-003`)**: Starts a `500ms` stationary timer (`6px` tolerance) while drawing and posts `{ type: "snapShape" }` when held; clears the timer immediately on `pointerup`, `pointercancel`, or 2-finger gesture transition.
   - On `pointermove` (`phase = 1`), collects coalesced samples via `e.getCoalescedEvents()`, packs 6 floats per event into a `Float32Array` (fixing pressure to `1.0` for `"touch"`), and transfers its `ArrayBuffer`.
3. **Global Keyboard Shortcuts (`useKeyboardShortcuts`)** (`sketch-app/src/hooks/useKeyboardShortcuts.ts`)
   Handles `Space` panning, `Alt`/`Option` temporary eyedropper, `Shift` modifier tracking (free-aspect override for lasso corner handles, `DES-INPUT-007`; all auto-cleared on `window.blur` / `visibilitychange`, `DES-INPUT-004`), `Ctrl/Cmd+Z/Y`, `[` / `]`, `B`/`E`/`L`/`M` (`DES-UI-010`, selection mask)/`G` (`DES-INPUT-005`)/`I`/`Q` (`DES-INPUT-006`, previous-tool swap without modifiers)/`Esc` (open dropdowns/dialogs consume `Escape` first; otherwise cancels pending lasso before clearing selection mask)/`H`/`R`/`0`/`+`/`-`, ignoring events when focus is inside `INPUT` or `TEXTAREA` elements.
4. **Autosave Toast Timer (`useSaveToast`)** (`sketch-app/src/hooks/useSaveToast.ts`)
   Manages `Saved` / `Failed to save` toast visibility and cleans up the auto-dismiss timeout on unmount.
5. **Favorite Colors Persistence (`useFavoriteColors`, `DES-STORE-002`)** (`sketch-app/src/hooks/useFavoriteColors.ts`)
   Manages 20 fixed global favorite color slots (`{ hex, alpha }`) persisted immediately to `localStorage` (`"simple-sketch:favorite-colors:v1"`), using strict runtime type-guard validation and `try/catch` guards to safely fall back to the default 14 presets + 6 empty slots on missing, malformed, or inaccessible storage.

```typescript
// sketch-app/src/components/canvas/BrushEvent.ts:58-72
const events =
    phase === 1 && e.getCoalescedEvents
        ? e.getCoalescedEvents()
        : [e];
const buffer = new Float32Array(events.length * 6);

events.forEach((pt, idx) => {
    const offset = idx * 6;
    buffer[offset] = phase;                       // 0: down, 1: move, 2: up
    buffer[offset + 1] = pt.clientX - this._cachedRect.left;
    buffer[offset + 2] = pt.clientY - this._cachedRect.top;
    buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;
    buffer[offset + 4] = e.pointerType !== "touch" ? pt.tiltX : 0; // DES-INPUT-002
    buffer[offset + 5] = e.pointerType !== "touch" ? pt.tiltY : 0; // DES-INPUT-002
});

this._sender({ type: "pointer", data: buffer }, [
    buffer.buffer, // Zero-copy transfer
]);
```

---

## ⭕ BrushCursor (`sketch-app/src/components/canvas/BrushCursor.tsx`)

`BrushCursor` is a `pointerEvents: "none"` circular overlay (remains circular without tilt deformation in phase 1 per `NFR-005`).
While `Alt` / `Option` is held, it switches to an eyedropper crosshair and displays a live sampled-color preview ring while clicking/dragging (`DES-UI-005`; no dedicated eyedropper toggle button is added to the UI). When the shortcut-only `G` bucket fill tool is active, it displays a dedicated fill reticle (`data-fill-tool="true"`) without adding a toolbar/panel button (`DES-UI-006`).
`BrushEvent` updates `this._cursor.style.transform` directly inside `onPointerMove` (`sketch-app/src/components/canvas/BrushEvent.ts:151-158`), keeping cursor movement smooth without triggering React re-renders.

---

## 🧰 Toolbar, Brush Panel & Overlays (`components/toolbar/`, `components/brush-panel/`, `components/common/`)

### Component Layout & Responsive Behavior

```mermaid
graph LR
    Toolbar["Top Toolbar (centered, ThreeView.tsx)"] --> Projects["Projects (Leftmost: Modal)"]
    Toolbar --> VM["ViewMenu (< md: Popover)"]
    Toolbar --> MD["md+: Inline Controls"]
    MD --> Zoom["Zoom"]
    MD --> Flip["Flip"]
    MD --> Rotate["Rotate"]
    Toolbar --> Paper["Paper (Plain/Grid/Ruled)"]
    Toolbar --> Export["Export (PNG/PSD)"]
    Toolbar --> Help["Help (Shortcuts Modal)"]

    Floating["BrushCtrl (Left/Right Dockable Panel)"] --> BM["BrushMaterial (Brush & Eraser Popovers / Grade / Color)"]
    Floating --> BS["BrushSize (Vertical Slider 1-100px)"]
    Floating --> Undo["Undo / Redo"]
    Floating --> Clear["Clear Canvas (IoReload)"]

    Overlay["Top-Right Overlay"] --> Toast["Toast (Saved / Failed to save)"]
    LayerUI["LayerPanel (Top-Right Round Button Popup)"] --> LayerList["Add(+) / Opacity / Reverse List (Visibility, ↑↓, Delete)"]
```

| Component | Behavior & Notes | Source Reference |
| :--- | :--- | :--- |
| `Projects` | Leftmost toolbar button opening a tabbed modal (`Projects` / `Plugins`). `Projects` manages OPFS canvases (`New Canvas`, thumbnail grid, switching, two-step delete); `Plugins` lists built-in/external plugins, imports `.zip` packages, and deletes external plugins with two-step confirmation | `sketch-app/src/components/toolbar/Projects.tsx` |
| `Toast` | Non-interactive top-right (`top-16 right-4`) English save status toast (`Saved` / `Failed to save`, `1.8s` fade) | `sketch-app/src/components/common/Toast.tsx` |
| `BrushCtrl` | Compact floating side panel (`fixed top-1/2 -translate-y-1/2`, toggleable between `left-5` and `right-5`) housing unified tool picker (`BrushMaterial`), `BrushSize`, **Previous Tool quick-swap button** (`DES-UI-007`), `Undo`, and Clear Canvas (`IoReload`) | `sketch-app/src/components/brush-panel/BrushCtrl.tsx` |
| `LayerPanel` | Top-right round button opening a layer management popup: Clean Rough trigger (`LuSparkles`, `DES-UI-011`), add (`+`, max 16), active opacity slider (`0–100%`), and reverse-order list (select, eye visibility toggle, `↑`/`↓` reorder, delete keeping at least 1 layer) | `sketch-app/src/components/layer-panel/LayerPanel.tsx` |
| `CleanRoughModal` | Algorithm-based rough sketch cleanup modal (`DES-UI-011`) featuring a 25% rough underlay + cleaned line preview, `Light` / `Medium` / `Strong` presets, 4 adjustment sliders (Thin Line Cutoff / Merge Strays / Prune Spurs / Line Weight), selection-mask scope badge, `Cleaning...` loading overlay, and empty/max-layer guards | `sketch-app/src/components/layer-panel/CleanRoughModal.tsx` |
| `BrushMaterial` | Single active-tool icon button (`DES-UI-007`, `DES-UI-008`, `DES-UI-010`: 8 distinct icons `FaPencil` / `BsEraserFill` / `LuLasso` / `LuCopy` / `LuLassoSelect` / `LuWandSparkles` / `LuPipette` / `LuPaintBucket`) opening a compact vertical icon-based 6-tool popover (`Tools`: Brush, Eraser, Lasso, Selection Mask, Eyedropper, Bucket Fill) with trailing `>` sub-menu toggles: Lasso expands a horizontal row of 3 mode icons (`Cut / Move`, `Copy`, `Fill`), while Brush and Eraser expand text lists of built-in and user-imported plugin names, plus grade cycle (`supportsGrade`) and dark-themed `SketchPicker` integrated with the 20-slot `FavoriteColorPalette` (`DES-UI-009`) | `sketch-app/src/components/brush-panel/BrushMaterial.tsx` |
| `SelectionActionBar` | Compact bottom-center floating action bar visible only while a selection mask is active (`DES-UI-010`), providing combine mode toggles (Add default / Replace / Subtract), Invert Selection, and Clear Selection (`Esc`) | `sketch-app/src/components/canvas/SelectionActionBar.tsx` |
| `BrushSize` | Vertical range slider (`range-vertical`, `1–100px` in UI; `[` / `]` shortcuts allow `1–200px`) inside `BrushCtrl` | `sketch-app/src/components/brush-panel/BrushSize.tsx` |
| `ViewMenu` | Consolidates `Zoom`, `Rotate`, and `Flip` into a popover below the `md` breakpoint (`md:hidden`) | `sketch-app/src/components/toolbar/ViewMenu.tsx` |
| `Paper` | Dropdown selector for `plain` / `grid` / `ruled` | `sketch-app/src/components/toolbar/Paper.tsx` |
| `Undo` | Vertically stacked Undo/Redo buttons inside `BrushCtrl`, disabled based on `canUndo` / `canRedo` | `sketch-app/src/components/brush-panel/Undo.tsx` |
| `Export` | Dropdown menu for PNG (with paper) and PSD export | `sketch-app/src/components/toolbar/Export.tsx` |
| `Help` | `<dialog className="modal">` displaying keyboard shortcuts | `sketch-app/src/components/toolbar/Help.tsx` |
| `useDropdown` | Shared dropdown hook closing on outside `pointerdown` or `Escape` | `sketch-app/src/hooks/useDropdown.ts` |

---

## 📚 Related Documentation

- [🏗️ 3. Architecture](./03-architecture.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
