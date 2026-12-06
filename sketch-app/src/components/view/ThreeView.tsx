import { useEffect, useRef, useState } from "react";
import Worker from "../../worker/brush.worker?worker";
import type {
    PaperType,
    ProjectSummary,
    RestoredAppState,
    SaveStatus,
    ToolType,
    ViewTransformState,
} from "../../worker/brush.worker";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";
import { BrushCursor } from "../cursor/BrushCursor";
import Zoom from "../navi/Zoom";
import Flip from "../navi/Flip";
import Rotate from "../navi/Rotate";
import ZoomReset from "../navi/ZoomReset";
import Paper from "../navi/Paper";
import ViewMenu from "../navi/ViewMenu";
import Export from "../navi/Export";
import Help from "../navi/Help";
import Projects from "../navi/Projects";
import Toast from "../navi/Toast";
import BrushCtrl from "../navi/BrushCtrl";
import BrushEvent from "../cursor/BrushEvent";

type WorkerOutMessage =
    | { type: "viewChanged"; state: ViewTransformState }
    | { type: "historyChanged"; canUndo: boolean; canRedo: boolean }
    | { type: "exportedPng"; blob: Blob; filename: string }
    | { type: "exportedPsd"; blob: Blob; filename: string }
    | { type: "restored"; projectId: string; state: RestoredAppState }
    | { type: "saveStatus"; status: SaveStatus; savedAt?: number }
    | { type: "projectsListed"; projects: ProjectSummary[] }
    | { type: "projectDeleted"; projectId: string };

const DEG_15 = Math.PI / 12;
const DocWidth = 1200;
const DocHeight = 1697;
const TOAST_DISPLAY_MS = 1800;

/**
 * Converts a 24-bit integer color value to a CSS hex string (e.g. 0x222226 -> "#222226").
 */
const hexNumberToCss = (hex: number): string =>
    `#${(hex & 0xffffff).toString(16).padStart(6, "0")}`;

/**
 * Main canvas host component managing OffscreenCanvas initialization, Web Worker lifecycle,
 * keyboard shortcuts, and toolbar/brush panel overlays.
 */
export default function ThreeView() {
    const frameRef = useRef<HTMLDivElement | null>(null);
    const workerRef = useRef<Worker | null>(null);
    const canvasSizeRef = useRef<{ width: number; height: number }>({
        width: 1024,
        height: 1024,
    });
    const brushCursorRef = useRef<HTMLDivElement>(null);

    const [activeTool, setActiveTool] = useState<ToolType>("brush");
    const [paperType, setPaperType] = useState<PaperType>("plain");
    const [brushColor, setBrushColor] = useState<string>("#222226");
    const [pencilGradeIndex, setPencilGradeIndex] = useState<number>(0);
    const [currentProjectId, setCurrentProjectId] = useState<string>("");
    const [projects, setProjects] = useState<ProjectSummary[]>([]);
    const [toastStatus, setToastStatus] = useState<SaveStatus | null>(null);
    const [toastVisible, setToastVisible] = useState<boolean>(false);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [viewState, setViewState] = useState<ViewTransformState>({
        zoom: 1.0,
        rotation: 0.0,
        flipX: false,
        panX: 0.0,
        panY: 0.0,
    });
    const [toolSizes, setToolSizes] = useState<Record<ToolType, number>>({
        brush: 4,
        tattoo: 8,
        eraser: 24,
    });
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);

    const activeToolRef = useRef<ToolType>(activeTool);
    const toolSizesRef = useRef<Record<ToolType, number>>(toolSizes);

    /**
     * Clamps and updates the size for the specified tool, notifying the worker.
     */
    const updateToolSize = (
        nextSize: number,
        targetTool: ToolType = activeToolRef.current,
    ): void => {
        const clamped = Math.min(200, Math.max(1, Math.round(nextSize)));
        setToolSizes((prev) => ({ ...prev, [targetTool]: clamped }));
        workerRef.current?.postMessage({
            type: "setSize",
            size: clamped,
            tool: targetTool,
        });
    };

    /**
     * Toggles the active tool between brush and eraser and notifies the worker.
     */
    const handleToolChange = (currentTool: ToolType): void => {
        const nextTool: ToolType = currentTool === "brush" ? "eraser" : "brush";

        setActiveTool(nextTool);
        workerRef.current?.postMessage({
            type: "setTool",
            tool: nextTool,
        });
    };

    /**
     * Sends the selected pencil hardness grade index to the worker.
     */
    const handlePencilGrade = (idx: number): void => {
        setPencilGradeIndex(idx);
        workerRef.current?.postMessage({ type: "setGrade", grade: idx });
    };

    /**
     * Updates the brush color in the worker and switches the active tool back to brush.
     */
    const handleColorChange = (hexNumber: number): void => {
        setBrushColor(hexNumberToCss(hexNumber));
        workerRef.current?.postMessage({ type: "setColor", color: hexNumber });
        setActiveTool("brush");
        workerRef.current?.postMessage({ type: "setTool", tool: "brush" });
    };

    /**
     * Parses a hex color input change event and applies the color.
     */
    const handleColorInput = (e: React.ChangeEvent<HTMLInputElement>): void => {
        const hexNumber = Number.parseInt(e.target.value.slice(1), 16);
        handleColorChange(hexNumber);
    };

    /**
     * Zooms the canvas around the center of the current viewport.
     */
    const handleZoomCenter = (factor: number): void => {
        const { width, height } = canvasSizeRef.current;
        workerRef.current?.postMessage({
            type: "zoomAt",
            factor,
            screenX: width * 0.5,
            screenY: height * 0.5,
        });
    };

    /**
     * Updates the background paper pattern state and notifies the worker.
     */
    const handlePaperTypeChange = (nextPaperType: PaperType): void => {
        setPaperType(nextPaperType);
        workerRef.current?.postMessage({
            type: "setPaperType",
            paperType: nextPaperType,
        });
    };

    /**
     * Toggles horizontal mirroring of the canvas in the worker.
     */
    const handleToggleFlipX = (): void => {
        workerRef.current?.postMessage({ type: "toggleFlipX" });
    };

    /**
     * Rotates the canvas by the specified angle in radians.
     */
    const handleRotateBy = (deltaRad: number): void => {
        workerRef.current?.postMessage({ type: "rotateBy", deltaRad });
    };

    /**
     * Resets the canvas view transform to its default state.
     */
    const handleResetView = (): void => {
        workerRef.current?.postMessage({ type: "resetView" });
    };

    const rotationDeg = Math.round((viewState.rotation * 180) / Math.PI) % 360;

    useEffect(() => {
        activeToolRef.current = activeTool;
    }, [activeTool]);

    useEffect(() => {
        toolSizesRef.current = toolSizes;
    }, [toolSizes]);

    useEffect(() => {
        const container = frameRef.current;
        if (!container) return;

        const canvas = document.createElement("canvas");
        canvas.id = "screen";
        canvas.className = "w-full h-full block touch-none cursor-none";
        container.appendChild(canvas);

        const width = container.clientWidth;
        const height = container.clientHeight;
        canvas.width = width;
        canvas.height = height;
        canvasSizeRef.current = { width, height };

        const worker = new Worker();
        workerRef.current = worker;

        worker.onmessage = (e: MessageEvent<WorkerOutMessage>) => {
            if (e.data.type === "viewChanged") {
                setViewState(e.data.state);
            } else if (e.data.type === "historyChanged") {
                setCanUndo(e.data.canUndo);
                setCanRedo(e.data.canRedo);
            } else if (e.data.type === "exportedPng") {
                const url = URL.createObjectURL(e.data.blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = e.data.filename;
                a.click();
                URL.revokeObjectURL(url);
            } else if (e.data.type === "exportedPsd") {
                const url = URL.createObjectURL(e.data.blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = e.data.filename;
                a.click();
                URL.revokeObjectURL(url);
            } else if (e.data.type === "restored") {
                const { projectId, state } = e.data;
                setCurrentProjectId(projectId);
                setBrushColor(hexNumberToCss(state.brushColor));
                setPaperType(state.paperType);
                const gradeIdx = PENCIL_GRADE_LIST.indexOf(state.pencilGrade);
                setPencilGradeIndex(gradeIdx >= 0 ? gradeIdx : 0);
                setToolSizes((prev) => ({
                    ...prev,
                    brush: Math.round(state.brushSize),
                    eraser: Math.round(state.eraserSize),
                }));
            } else if (e.data.type === "saveStatus") {
                setToastStatus(e.data.status);
                setToastVisible(true);
                if (toastTimerRef.current !== null) {
                    clearTimeout(toastTimerRef.current);
                }
                toastTimerRef.current = setTimeout(() => {
                    setToastVisible(false);
                    toastTimerRef.current = null;
                }, TOAST_DISPLAY_MS);
            } else if (e.data.type === "projectsListed") {
                setProjects(e.data.projects);
            }
        };

        const offscreenCanvas = canvas.transferControlToOffscreen();
        worker.postMessage(
            {
                type: "init",
                canvas: offscreenCanvas,
                width,
                height,
                docWidth: DocWidth,
                docHeight: DocHeight,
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
        );

        brushEvent.init();

        /**
         * Handles global keyboard shortcuts for tools, view transforms, size adjustments, and history.
         */
        const onKeyDown = (e: KeyboardEvent): void => {
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
            ) {
                return;
            }

            if (e.code === "Space") {
                e.preventDefault();
                // isSpacePressed = true;
                brushEvent.isSpacePressed = true;
                canvas.style.cursor = "grab";
                return;
            }

            const key = e.key.toLowerCase();

            if ((e.ctrlKey || e.metaKey) && key === "z") {
                e.preventDefault();
                workerRef.current?.postMessage({
                    type: e.shiftKey ? "redo" : "undo",
                });
                return;
            }
            if ((e.ctrlKey || e.metaKey) && key === "y") {
                e.preventDefault();
                workerRef.current?.postMessage({ type: "redo" });
                return;
            }

            if (e.key === "[" || e.key === "]") {
                const tool = activeToolRef.current;
                const currentSize = toolSizesRef.current[tool];
                updateToolSize(currentSize + (e.key === "]" ? 2 : -2), tool);
                return;
            }

            if (e.repeat) return;

            if (key === "e") {
                setActiveTool("eraser");
                workerRef.current?.postMessage({
                    type: "setTool",
                    tool: "eraser",
                });
            } else if (key === "b") {
                setActiveTool("brush");
                workerRef.current?.postMessage({
                    type: "setTool",
                    tool: "brush",
                });
            } else if (key === "h") {
                workerRef.current?.postMessage({ type: "toggleFlipX" });
            } else if (key === "r") {
                const deltaRad = e.shiftKey ? -DEG_15 : DEG_15;
                workerRef.current?.postMessage({ type: "rotateBy", deltaRad });
            } else if (key === "0") {
                workerRef.current?.postMessage({ type: "resetView" });
            } else if (key === "-" || key === "+") {
                const factor = key === "+" ? 1.12 : 1 / 1.12;
                handleZoomCenter(factor);
            }
        };

        /**
         * Releases Space-key panning mode when Space is released.
         */
        const onKeyUp = (e: KeyboardEvent): void => {
            if (e.code === "Space") {
                const target = e.target as HTMLElement | null;
                if (
                    !target ||
                    (target.tagName !== "INPUT" &&
                        target.tagName !== "TEXTAREA")
                ) {
                    e.preventDefault();
                }
                // isSpacePressed = false;
                brushEvent.isSpacePressed = false;
                canvas.style.cursor = "none";
            }
        };

        /**
         * Suppresses the browser context menu on right-click.
         */
        const onDisableContextMenu = (e: MouseEvent): void => {
            e.preventDefault();
        };

        /**
         * Flushes any pending autosave when the tab becomes hidden.
         */
        const onVisibilityChange = (): void => {
            if (document.visibilityState === "hidden") {
                workerRef.current?.postMessage({ type: "saveNow" });
            }
        };

        /**
         * Flushes any pending autosave when the page is being unloaded or hidden.
         */
        const onPageHide = (): void => {
            workerRef.current?.postMessage({ type: "saveNow" });
        };

        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        window.addEventListener("pagehide", onPageHide);
        document.addEventListener("visibilitychange", onVisibilityChange);
        document.addEventListener("contextmenu", onDisableContextMenu);

        return () => {
            if (toastTimerRef.current !== null) {
                clearTimeout(toastTimerRef.current);
                toastTimerRef.current = null;
            }
            resizeObserver.disconnect();
            brushEvent.dispose();
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
            window.removeEventListener("pagehide", onPageHide);
            document.removeEventListener(
                "visibilitychange",
                onVisibilityChange,
            );
            worker.postMessage({ type: "dispose" });
            worker.terminate();
            workerRef.current = null;
            canvas.remove();
            document.removeEventListener("contextmenu", onDisableContextMenu);
        };
    }, []);

    return (
        <div
            className="relative h-screen bg-neutral-900 select-none scroll-none "
            ref={frameRef}
        >
            <div className="absolute left-1/2 -translate-x-1/2 w-max z-10 flex flex-wrap md:flex-nowrap items-center justify-center gap-2 lg:gap-2.5 px-3 lg:px-4 py-1.5 rounded bg-neutral-950/80 text-white text-sm lg:text-base font-mono border border-white/10">
                <Projects
                    currentProjectId={currentProjectId}
                    projects={projects}
                    onOpen={() =>
                        workerRef.current?.postMessage({ type: "listProjects" })
                    }
                    onNewProject={() =>
                        workerRef.current?.postMessage({ type: "newProject" })
                    }
                    onLoadProject={(projectId) =>
                        workerRef.current?.postMessage({
                            type: "loadProject",
                            projectId,
                        })
                    }
                    onDeleteProject={(projectId) =>
                        workerRef.current?.postMessage({
                            type: "deleteProject",
                            projectId,
                        })
                    }
                />
                <ViewMenu
                    zoom={viewState.zoom}
                    rotationDeg={rotationDeg}
                    flipX={viewState.flipX}
                    onZoomChange={handleZoomCenter}
                    onToggleFlipX={handleToggleFlipX}
                    onRotateLeft={() => handleRotateBy(-DEG_15)}
                    onRotateRight={() => handleRotateBy(DEG_15)}
                    onResetView={handleResetView}
                />

                <div className="hidden md:flex items-center gap-2 pl-3 border-l border-white/15">
                    <Zoom size={viewState.zoom} onChange={handleZoomCenter} />
                    <Flip state={viewState.flipX} onClick={handleToggleFlipX} />
                    <Rotate
                        value={rotationDeg}
                        onLeftClick={() => handleRotateBy(-DEG_15)}
                        onRightClick={() => handleRotateBy(DEG_15)}
                    />

                    <ZoomReset onClick={handleResetView} />
                </div>
                <Paper value={paperType} onChange={handlePaperTypeChange} />
                <Export
                    onClick={(type) => {
                        if (type === "png") {
                            workerRef.current?.postMessage({
                                type: "exportPng",
                                includePaper: true,
                            });
                        } else {
                            workerRef.current?.postMessage({
                                type: "exportPsd",
                            });
                        }
                    }}
                />
                <Help />
            </div>
            <BrushCtrl
                size={toolSizes[activeTool]}
                activeTool={activeTool}
                color={brushColor}
                gradeIndex={pencilGradeIndex}
                onToolChange={handleToolChange}
                onColorChange={handleColorInput}
                onSizeChange={updateToolSize}
                onGradeChange={handlePencilGrade}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={() => workerRef.current?.postMessage({ type: "undo" })}
                onRedo={() => workerRef.current?.postMessage({ type: "redo" })}
                onClear={() =>
                    workerRef.current?.postMessage({ type: "clear" })
                }
            />
            <Toast status={toastStatus} visible={toastVisible} />
            <BrushCursor ref={brushCursorRef} size={toolSizes[activeTool]} />
        </div>
    );
}
