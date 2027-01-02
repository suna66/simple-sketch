import type { PluginImportResult, PluginSummary } from "../plugins/types";

export const TOOL_TYPES = [
    "brush",
    "eraser",
    "lasso",
    "fill",
    "select",
] as const;
export type ToolType = (typeof TOOL_TYPES)[number];
export type LassoMode = "cut" | "copy" | "fill";
export type SelectionCombineMode = "add" | "replace" | "subtract";
export type CleanRoughPreset = "light" | "medium" | "strong";
export interface CleanRoughOptions {
    threshold: number;
    mergeRadius: number;
    pruneLength: number;
    weightScale: number;
}
export const CLEAN_ROUGH_PRESETS: Record<CleanRoughPreset, CleanRoughOptions> =
    {
        light: {
            threshold: 0.22,
            mergeRadius: 1,
            pruneLength: 8,
            weightScale: 1.0,
        },
        medium: {
            threshold: 0.35,
            mergeRadius: 2,
            pruneLength: 16,
            weightScale: 1.0,
        },
        strong: {
            threshold: 0.48,
            mergeRadius: 3,
            pruneLength: 26,
            weightScale: 1.0,
        },
    };
export type PaperType = "plain" | "ruled" | "grid";
export type { PluginImportResult, PluginSummary };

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
    tiltX: number;
    tiltY: number;
}

export const POINTER_STRIDE = 6; // [phase, screenX, screenY, pressure, tiltX, tiltY]
export const STAMP_STRIDE = 6; // [x, y, sizeX, sizeY, rotation, pressure]
export const MAX_STAMPS_PER_FRAME = 8192;
export const MAX_LAYERS = 16;

export interface LayerMeta {
    id: string;
    name: string;
    opacity: number;
    visible: boolean;
}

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
    | { type: "setLassoMode"; mode: LassoMode }
    | { type: "setSelectionCombineMode"; mode: SelectionCombineMode }
    | { type: "invertSelection" }
    | { type: "clearSelectionMask" }
    | {
          type: "previewCleanRough";
          options: CleanRoughOptions;
          requestId: number;
      }
    | {
          type: "applyCleanRough";
          options: CleanRoughOptions;
          requestId: number;
      }
    | { type: "setShiftPressed"; pressed: boolean }
    | { type: "setColor"; color: number; alpha?: number }
    | { type: "pickColor"; screenX: number; screenY: number }
    | { type: "floodFill"; screenX: number; screenY: number }
    | { type: "setSize"; size: number; tool?: ToolType; pluginId?: string }
    | { type: "setGrade"; grade: number }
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
    | { type: "cancelStroke" }
    | { type: "snapShape" }
    | { type: "commitSelection" }
    | { type: "cancelSelection" }
    | { type: "clear" }
    | { type: "saveNow" }
    | { type: "newProject" }
    | { type: "listProjects" }
    | { type: "loadProject"; projectId: string }
    | { type: "deleteProject"; projectId: string }
    | { type: "addLayer" }
    | { type: "deleteLayer"; layerId: string }
    | { type: "selectLayer"; layerId: string }
    | { type: "reorderLayer"; layerId: string; toIndex: number }
    | { type: "setLayerOpacity"; layerId: string; opacity: number }
    | { type: "setLayerVisible"; layerId: string; visible: boolean }
    | { type: "listPlugins" }
    | { type: "importPlugin"; zipBuffer: ArrayBuffer }
    | { type: "deletePlugin"; pluginId: string }
    | { type: "setPlugin"; pluginId: string }
    | { type: "dispose" };

export interface RestoredAppState {
    brushColor: number;
    brushAlpha: number;
    brushSize: number;
    eraserSize: number;
    paperType: PaperType;
    pencilGrade: PencilGrade;
}

export type SaveStatus = "saved" | "error";

export interface ProjectSummary {
    projectId: string;
    title: string;
    savedAt: number;
    thumbnailBlob: Blob | null;
}

export type WorkerOutMessage =
    | { type: "viewChanged"; state: ViewTransformState }
    | { type: "colorPicked"; color: number }
    | { type: "historyChanged"; canUndo: boolean; canRedo: boolean }
    | { type: "selectionMaskChanged"; hasSelection: boolean }
    | {
          type: "cleanRoughPreview";
          requestId: number;
          blob: Blob | null;
          hasLines: boolean;
          usedSelectionMask: boolean;
      }
    | {
          type: "cleanRoughApplied";
          requestId: number;
          ok: boolean;
          reason?: "empty" | "maxLayers";
      }
    | { type: "exportedPng"; blob: Blob; filename: string }
    | { type: "exportedPsd"; blob: Blob; filename: string }
    | { type: "restored"; projectId: string; state: RestoredAppState }
    | { type: "saveStatus"; status: SaveStatus; savedAt?: number }
    | { type: "saveDirtyChanged"; isDirty: boolean }
    | { type: "projectsListed"; projects: ProjectSummary[] }
    | { type: "projectDeleted"; projectId: string }
    | { type: "layersChanged"; layers: LayerMeta[]; activeLayerId: string }
    | {
          type: "pluginsUpdated";
          plugins: PluginSummary[];
          activeBrushPluginId: string;
          activeEraserPluginId: string;
          activePluginId: string;
          pluginSizes: Record<string, number>;
      }
    | { type: "pluginImportResult"; result: PluginImportResult };

// Definition of Pencil Hardness
export type PencilGrade = "2H" | "H" | "HB" | "B" | "2B" | "4B";
export const PENCIL_GRADE_LIST: Array<PencilGrade> = [
    "HB",
    "B",
    "2B",
    "4B",
    "H",
    "2H",
];

export interface PencilConfig {
    gamma: number;
    maxDensity: number;
    minSizeRatio: number;
}

export const PENCIL_CONFIGS: Record<PencilGrade, PencilConfig> = {
    "2H": { gamma: 1.6, maxDensity: 0.45, minSizeRatio: 0.7 },
    H: { gamma: 1.3, maxDensity: 0.6, minSizeRatio: 0.6 },
    HB: { gamma: 0.85, maxDensity: 0.8, minSizeRatio: 0.4 }, //default
    B: { gamma: 0.7, maxDensity: 0.9, minSizeRatio: 0.3 },
    "2B": { gamma: 0.55, maxDensity: 0.95, minSizeRatio: 0.25 },
    "4B": { gamma: 0.4, maxDensity: 1.0, minSizeRatio: 0.2 },
};
