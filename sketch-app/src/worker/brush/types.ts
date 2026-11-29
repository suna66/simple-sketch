export type ToolType = "brush" | "eraser";
export type PaperType = "plain" | "ruled" | "grid";

export const MAX_TOOL_SIZE = 200.0;
export const MIN_TOOL_SIZE = 1.0;
export const DEFAULT_PENCIL_SIZE = 4.0;
export const DEFAULT_ERASER_SIZE = 24.0;

export interface ViewTransformState {
    zoom: number;
    rotation: number; // Radians
    flipX: boolean;
    panX: number;
    panY: number;
}

export interface PointerPoint {
    x: number;
    y: number;
    pressure: number;
}

export const POINTER_STRIDE = 6; // [phase, screenX, screenY, pressure, tiltX, tiltY]
export const STAMP_STRIDE = 5; // [x, y, size, rotation, pressure]
export const MAX_STAMPS_PER_FRAME = 8192;

export type WorkerInMessage =
    | {
          type: "init";
          canvas: OffscreenCanvas;
          width: number;
          height: number;
          docWidth: number;
          docHeight: number;
      }
    | { type: "resize"; width: number; height: number }
    | { type: "pointer"; data: Float32Array }
    | { type: "setTool"; tool: ToolType }
    | { type: "setColor"; color: number }
    | { type: "setSize"; size: number; tool?: ToolType }
    | { type: "setPaperType"; paperType: PaperType }
    | { type: "zoomAt"; factor: number; screenX: number; screenY: number }
    | { type: "panBy"; deltaX: number; deltaY: number }
    | { type: "rotateBy"; deltaRad: number }
    | { type: "toggleFlipX" }
    | { type: "resetView" }
    | { type: "exportPng"; includePaper: boolean }
    | { type: "exportPsd" }
    | { type: "undo" }
    | { type: "redo" }
    | { type: "clear" }
    | { type: "dispose" };

export type WorkerOutMessage =
    | { type: "viewChanged"; state: ViewTransformState }
    | { type: "historyChanged"; canUndo: boolean; canRedo: boolean }
    | { type: "exportedPng"; blob: Blob; filename: string }
    | { type: "exportedPsd"; blob: Blob; filename: string };
