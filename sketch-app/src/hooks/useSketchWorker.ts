import { useCallback, useEffect, useRef, type RefObject } from "react";
import Worker from "../worker/brush.worker?worker";
import type {
    LayerMeta,
    PluginImportResult,
    PluginSummary,
    ProjectSummary,
    RestoredAppState,
    SaveStatus,
    ViewTransformState,
    WorkerInMessage,
    WorkerOutMessage,
} from "../worker/brush.worker";
import BrushEvent from "../components/canvas/BrushEvent";

export interface SketchWorkerCallbacks {
    onViewChanged: (state: ViewTransformState) => void;
    onColorPicked: (color: number) => void;
    onEyedropperPickingChange: (picking: boolean) => void;
    onEyedropperComplete: () => void;
    onHistoryChanged: (canUndo: boolean, canRedo: boolean) => void;
    onSelectionMaskChanged: (hasSelection: boolean) => void;
    onCleanRoughPreview: (
        requestId: number,
        blob: Blob | null,
        hasLines: boolean,
        usedSelectionMask: boolean,
    ) => void;
    onCleanRoughApplied: (
        requestId: number,
        ok: boolean,
        reason?: "empty" | "maxLayers",
    ) => void;
    onLayersChanged: (layers: LayerMeta[], activeLayerId: string) => void;
    onRestored: (projectId: string, state: RestoredAppState) => void;
    onSaveStatus: (status: SaveStatus) => void;
    onSaveDirtyChanged: (isDirty: boolean) => void;
    onProjectsListed: (projects: ProjectSummary[]) => void;
    onPluginsUpdated: (
        plugins: PluginSummary[],
        activeBrushPluginId: string,
        activeEraserPluginId: string,
        activePluginId: string,
        pluginSizes: Record<string, number>,
    ) => void;
    onPluginImportResult: (result: PluginImportResult) => void;
}

export interface UseSketchWorkerOptions {
    frameRef: RefObject<HTMLDivElement | null>;
    brushCursorRef: RefObject<HTMLDivElement | null>;
    docWidth: number;
    docHeight: number;
    callbacks: SketchWorkerCallbacks;
}

export interface UseSketchWorkerResult {
    postMessage: (msg: WorkerInMessage, transfer?: Transferable[]) => void;
    canvasSizeRef: RefObject<{ width: number; height: number }>;
    setSpacePressed: (pressed: boolean) => void;
    setAltPressed: (pressed: boolean) => void;
    setEyedropperTool: (active: boolean) => void;
    setFillTool: (active: boolean) => void;
}

/**
 * Triggers a browser file download for an exported Blob and revokes the object URL.
 */
function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

/**
 * Manages the OffscreenCanvas element, Web Worker lifecycle, ResizeObserver,
 * BrushEvent pointer/gesture controller, context menu suppression, and
 * visibilitychange/pagehide autosave flushing.
 */
export function useSketchWorker({
    frameRef,
    brushCursorRef,
    docWidth,
    docHeight,
    callbacks,
}: UseSketchWorkerOptions): UseSketchWorkerResult {
    const workerRef = useRef<Worker | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const brushEventRef = useRef<BrushEvent | null>(null);
    const canvasSizeRef = useRef<{ width: number; height: number }>({
        width: 1024,
        height: 1024,
    });
    const callbacksRef = useRef<SketchWorkerCallbacks>(callbacks);

    useEffect(() => {
        callbacksRef.current = callbacks;
    }, [callbacks]);

    /**
     * Posts a typed command message to the active brush Web Worker.
     */
    const postMessage = useCallback(
        (msg: WorkerInMessage, transfer?: Transferable[]): void => {
            if (transfer) {
                workerRef.current?.postMessage(msg, { transfer });
            } else {
                workerRef.current?.postMessage(msg);
            }
        },
        [],
    );

    /**
     * Updates Space-key panning state on BrushEvent and toggles the canvas grab cursor.
     */
    const setSpacePressed = useCallback((pressed: boolean): void => {
        if (brushEventRef.current) {
            brushEventRef.current.isSpacePressed = pressed;
        }
        if (canvasRef.current) {
            canvasRef.current.style.cursor = pressed ? "grab" : "none";
        }
    }, []);

    /**
     * Updates Alt/Option eyedropper state on BrushEvent.
     */
    const setAltPressed = useCallback((pressed: boolean): void => {
        if (brushEventRef.current) {
            brushEventRef.current.isAltPressed = pressed;
        }
    }, []);

    /**
     * Updates one-shot eyedropper tool state on BrushEvent.
     */
    const setEyedropperTool = useCallback((active: boolean): void => {
        if (brushEventRef.current) {
            brushEventRef.current.isEyedropperTool = active;
        }
    }, []);

    /**
     * Updates whether the shortcut-only bucket fill tool (G) is active on BrushEvent.
     */
    const setFillTool = useCallback((active: boolean): void => {
        if (brushEventRef.current) {
            brushEventRef.current.isFillTool = active;
        }
    }, []);

    useEffect(() => {
        const container = frameRef.current;
        if (!container) return;

        const canvas = document.createElement("canvas");
        canvas.id = "screen";
        canvas.className = "w-full h-full block touch-none cursor-none";
        container.appendChild(canvas);
        canvasRef.current = canvas;

        const width = container.clientWidth;
        const height = container.clientHeight;
        canvas.width = width;
        canvas.height = height;
        canvasSizeRef.current = { width, height };

        const worker = new Worker();
        workerRef.current = worker;

        worker.onmessage = (e: MessageEvent<WorkerOutMessage>) => {
            const msg = e.data;
            switch (msg.type) {
                case "viewChanged":
                    callbacksRef.current.onViewChanged(msg.state);
                    break;
                case "colorPicked":
                    callbacksRef.current.onColorPicked(msg.color);
                    break;
                case "historyChanged":
                    callbacksRef.current.onHistoryChanged(
                        msg.canUndo,
                        msg.canRedo,
                    );
                    break;
                case "selectionMaskChanged":
                    callbacksRef.current.onSelectionMaskChanged(
                        msg.hasSelection,
                    );
                    break;
                case "cleanRoughPreview":
                    callbacksRef.current.onCleanRoughPreview(
                        msg.requestId,
                        msg.blob,
                        msg.hasLines,
                        msg.usedSelectionMask,
                    );
                    break;
                case "cleanRoughApplied":
                    callbacksRef.current.onCleanRoughApplied(
                        msg.requestId,
                        msg.ok,
                        msg.reason,
                    );
                    break;
                case "exportedPng":
                case "exportedPsd":
                    downloadBlob(msg.blob, msg.filename);
                    break;
                case "restored":
                    callbacksRef.current.onRestored(msg.projectId, msg.state);
                    break;
                case "saveStatus":
                    callbacksRef.current.onSaveStatus(msg.status);
                    break;
                case "saveDirtyChanged":
                    callbacksRef.current.onSaveDirtyChanged(msg.isDirty);
                    break;
                case "projectsListed":
                    callbacksRef.current.onProjectsListed(msg.projects);
                    break;
                case "projectDeleted":
                    break;
                case "layersChanged":
                    callbacksRef.current.onLayersChanged(
                        msg.layers,
                        msg.activeLayerId,
                    );
                    break;
                case "pluginsUpdated":
                    callbacksRef.current.onPluginsUpdated(
                        msg.plugins,
                        msg.activeBrushPluginId,
                        msg.activeEraserPluginId,
                        msg.activePluginId,
                        msg.pluginSizes,
                    );
                    break;
                case "pluginImportResult":
                    callbacksRef.current.onPluginImportResult(msg.result);
                    break;
            }
        };

        const offscreenCanvas = canvas.transferControlToOffscreen();
        worker.postMessage(
            {
                type: "init",
                canvas: offscreenCanvas,
                width,
                height,
                docWidth,
                docHeight,
            },
            [offscreenCanvas],
        );

        let cachedRect = canvas.getBoundingClientRect();
        const resizeObserver = new ResizeObserver(() => {
            cachedRect = canvas.getBoundingClientRect();
            const nextW = Math.round(cachedRect.width);
            const nextH = Math.round(cachedRect.height);
            if (nextW > 0 && nextH > 0) {
                canvasSizeRef.current = { width: nextW, height: nextH };
                workerRef.current?.postMessage({
                    type: "resize",
                    width: nextW,
                    height: nextH,
                });
            }
        });
        resizeObserver.observe(canvas);

        const brushEvent = new BrushEvent(
            canvas,
            brushCursorRef.current!,
            (message: object, transfer?: Transferable[]) => {
                workerRef.current?.postMessage(message, { transfer });
            },
            (picking: boolean) => {
                callbacksRef.current.onEyedropperPickingChange(picking);
            },
            () => {
                callbacksRef.current.onEyedropperComplete();
            },
        );
        brushEvent.init();
        brushEventRef.current = brushEvent;

        /**
         * Suppresses the browser context menu on right-click.
         */
        const onDisableContextMenu = (e: MouseEvent): void => {
            e.preventDefault();
        };

        document.addEventListener("contextmenu", onDisableContextMenu);

        return () => {
            resizeObserver.disconnect();
            brushEvent.dispose();
            brushEventRef.current = null;
            document.removeEventListener("contextmenu", onDisableContextMenu);
            worker.postMessage({ type: "dispose" });
            worker.terminate();
            workerRef.current = null;
            canvas.remove();
            canvasRef.current = null;
        };
    }, [frameRef, brushCursorRef, docWidth, docHeight]);

    return {
        postMessage,
        canvasSizeRef,
        setSpacePressed,
        setAltPressed,
        setEyedropperTool,
        setFillTool,
    };
}
