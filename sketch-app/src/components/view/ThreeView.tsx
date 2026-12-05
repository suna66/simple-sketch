import { useEffect, useRef, useState } from "react";
import Worker from "../../worker/brush.worker?worker";
import type {
    PaperType,
    ToolType,
    ViewTransformState,
} from "../../worker/brush.worker";
import { BrushCursor } from "../cursor/BrushCursor";
import Zoom from "../navi/Zoom";
import Flip from "../navi/Flip";
import Rotate from "../navi/Rotate";
import ZoomReset from "../navi/ZoomReset";
import Paper from "../navi/Paper";
import ViewMenu from "../navi/ViewMenu";
import Export from "../navi/Export";
import Help from "../navi/Help";
import Reload from "../navi/Reload";
import BrushCtrl from "../navi/BrushCtrl";

type WorkerOutMessage =
    | { type: "viewChanged"; state: ViewTransformState }
    | { type: "historyChanged"; canUndo: boolean; canRedo: boolean }
    | { type: "exportedPng"; blob: Blob; filename: string }
    | { type: "exportedPsd"; blob: Blob; filename: string };

const DEG_15 = Math.PI / 12;
const DocWidth = 1200;
const DocHeight = 1697;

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
    const [viewState, setViewState] = useState<ViewTransformState>({
        zoom: 1.0,
        rotation: 0.0,
        flipX: false,
        panX: 0.0,
        panY: 0.0,
    });
    const [toolSizes, setToolSizes] = useState<Record<ToolType, number>>({
        brush: 4,
        eraser: 24,
    });
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);

    const activeToolRef = useRef<ToolType>(activeTool);
    const toolSizesRef = useRef<Record<ToolType, number>>(toolSizes);

    const activePointerMapRef = useRef<Set<number>>(new Set());
    const activePointerIdRef = useRef<number>(0);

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

    const handleToolChange = (currentTool: ToolType): void => {
        const nextTool: ToolType = currentTool === "brush" ? "eraser" : "brush";

        setActiveTool(nextTool);
        workerRef.current?.postMessage({
            type: "setTool",
            tool: nextTool,
        });
    };

    const handleColorChange = (hexNumber: number): void => {
        workerRef.current?.postMessage({ type: "setColor", color: hexNumber });
        setActiveTool("brush");
        workerRef.current?.postMessage({ type: "setTool", tool: "brush" });
    };

    const handleColorInput = (e: React.ChangeEvent<HTMLInputElement>): void => {
        const hexNumber = Number.parseInt(e.target.value.slice(1), 16);
        handleColorChange(hexNumber);
    };

    const handleZoomCenter = (factor: number): void => {
        const { width, height } = canvasSizeRef.current;
        workerRef.current?.postMessage({
            type: "zoomAt",
            factor,
            screenX: width * 0.5,
            screenY: height * 0.5,
        });
    };

    const handlePaperTypeChange = (nextPaperType: PaperType): void => {
        setPaperType(nextPaperType);
        workerRef.current?.postMessage({
            type: "setPaperType",
            paperType: nextPaperType,
        });
    };

    const handleToggleFlipX = (): void => {
        workerRef.current?.postMessage({ type: "toggleFlipX" });
    };

    const handleRotateBy = (deltaRad: number): void => {
        workerRef.current?.postMessage({ type: "rotateBy", deltaRad });
    };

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

        let isSpacePressed = false;
        let isPanning = false;
        let lastPanX = 0;
        let lastPanY = 0;

        const sendEvents = (e: PointerEvent, phase: 0 | 1 | 2): void => {
            if (cachedRect.width === 0 || cachedRect.height === 0) return;

            const events =
                phase === 1 && e.getCoalescedEvents
                    ? e.getCoalescedEvents()
                    : [e];
            const buffer = new Float32Array(events.length * 6);

            events.forEach((pt, idx) => {
                const offset = idx * 6;
                buffer[offset] = phase;
                buffer[offset + 1] = pt.clientX - cachedRect.left;
                buffer[offset + 2] = pt.clientY - cachedRect.top;
                buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;
                buffer[offset + 4] = pt.tiltX;
                buffer[offset + 5] = pt.tiltY;
            });

            workerRef.current?.postMessage({ type: "pointer", data: buffer }, [
                buffer.buffer,
            ]);
        };

        const onPointerDown = (e: PointerEvent): void => {
            if (
                document.activeElement instanceof HTMLElement &&
                document.activeElement !== document.body &&
                document.activeElement !== canvas
            ) {
                document.activeElement.blur();
            }

            activePointerMapRef.current.add(e.pointerId);
            if (activePointerMapRef.current.size >= 2)  return;

            cachedRect = canvas.getBoundingClientRect();
            canvas.setPointerCapture(e.pointerId);

            if (e.button === 1 || isSpacePressed) {
                isPanning = true;
                lastPanX = e.clientX;
                lastPanY = e.clientY;
                return;
            }

            if (e.button === 0) {
                activePointerIdRef.current = e.pointerId;
                sendEvents(e, 0);
            }
        };

        const onPointerMove = (e: PointerEvent): void => {
            const x = e.clientX - cachedRect.left;
            const y = e.clientY - cachedRect.top;

            const cursor = brushCursorRef.current;
            if (cursor) {
                cursor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
            }

            if (isPanning) {
                const deltaX = e.clientX - lastPanX;
                const deltaY = e.clientY - lastPanY;
                lastPanX = e.clientX;
                lastPanY = e.clientY;

                workerRef.current?.postMessage({
                    type: "panBy",
                    deltaX,
                    deltaY,
                });
                return;
            }

            if (activePointerIdRef.current !== e.pointerId) return;

            sendEvents(e, 1);
        };

        const onPointerUp = (e: PointerEvent): void => {
            activePointerMapRef.current.delete(e.pointerId);
            if (activePointerMapRef.current.size >= 2) return;
            
            if (isPanning) {
                isPanning = false;
                return;
            }
            if (activePointerIdRef.current !== e.pointerId) return;
            activePointerIdRef.current = 0;
            sendEvents(e, 2);
        };

        const onWheel = (e: WheelEvent): void => {
            e.preventDefault();
            if (cachedRect.width === 0 || cachedRect.height === 0) return;

            const screenX = e.clientX - cachedRect.left;
            const screenY = e.clientY - cachedRect.top;
            const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;

            workerRef.current?.postMessage({
                type: "zoomAt",
                factor,
                screenX,
                screenY,
            });
        };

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
                isSpacePressed = true;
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
                isSpacePressed = false;
                canvas.style.cursor = "none";
            }
        };

        const onDisableContextMenu = (e: MouseEvent): void => {
            e.preventDefault();
        };

        canvas.addEventListener("pointerdown", onPointerDown);
        canvas.addEventListener("pointermove", onPointerMove);
        canvas.addEventListener("pointerup", onPointerUp);
        canvas.addEventListener("pointercancel", onPointerUp);
        canvas.addEventListener("wheel", onWheel, { passive: false });
        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        document.addEventListener("contextmenu", onDisableContextMenu);

        return () => {
            resizeObserver.disconnect();
            canvas.removeEventListener("pointerdown", onPointerDown);
            canvas.removeEventListener("pointermove", onPointerMove);
            canvas.removeEventListener("pointerup", onPointerUp);
            canvas.removeEventListener("pointercancel", onPointerUp);
            canvas.removeEventListener("wheel", onWheel);
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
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
            <div className="absolute inset-x-3 w-auto z-10 flex flex-wrap md:flex-nowrap items-center justify-center gap-2 lg:gap-2.5 px-3 lg:px-4 py-1.5 rounded bg-neutral-950/80 text-white text-sm lg:text-base font-mono border border-white/10">
                {/* <BrushMaterial
                    activeTool={activeTool}
                    onToolChange={handleToolChange}
                    onColorChange={handleColorInput}
                /> */}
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

                <div className="hidden xl:flex items-center gap-2 pl-3 border-l border-white/15">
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
                {/* <Undo
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={() =>
                        workerRef.current?.postMessage({ type: "undo" })
                    }
                    onRedo={() =>
                        workerRef.current?.postMessage({ type: "redo" })
                    }
                /> */}
                <Reload
                    onClick={() =>
                        workerRef.current?.postMessage({ type: "clear" })
                    }
                />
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
            {/* <BrushSize size={toolSizes[activeTool]} activeTool={activeTool} onChange={updateToolSize} /> */}
            <BrushCtrl 
                size={toolSizes[activeTool]}
                activeTool={activeTool}
                onToolChange={handleToolChange}
                onColorChange={handleColorInput}
                onSizeChange={updateToolSize}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={() =>
                    workerRef.current?.postMessage({ type: "undo" })
                }
                onRedo={() =>
                    workerRef.current?.postMessage({ type: "redo" })
                }
            />
            <BrushCursor ref={brushCursorRef} size={toolSizes[activeTool]} />
        </div>
    );
}
