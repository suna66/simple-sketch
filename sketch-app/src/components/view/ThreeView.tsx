import { useEffect, useRef, useState } from "react";
import Worker from "../../worker/brush.worker?worker";
import type { ToolType, ViewTransformState } from "../../worker/brush.worker";
import { BrushCursor } from "../cursor/BrushCursor";
import { FaPencil } from "react-icons/fa6";
import { BsEraserFill } from "react-icons/bs";
import { BsFiletypePng } from "react-icons/bs";
import { BsFiletypePsd } from "react-icons/bs";
import { IoIosUndo } from "react-icons/io";
import { IoIosRedo } from "react-icons/io";
import { RiFlipHorizontalFill } from "react-icons/ri";
import { CiZoomIn } from "react-icons/ci";
import { CiZoomOut } from "react-icons/ci";
import { TbZoomReset } from "react-icons/tb";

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
                buffer[offset + 3] = pt.pressure;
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
            cachedRect = canvas.getBoundingClientRect();
            canvas.setPointerCapture(e.pointerId);

            if (e.button === 1 || isSpacePressed) {
                isPanning = true;
                lastPanX = e.clientX;
                lastPanY = e.clientY;
                return;
            }

            if (e.button === 0) {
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

            sendEvents(e, 1);
        };

        const onPointerUp = (e: PointerEvent): void => {
            if (isPanning) {
                isPanning = false;
                return;
            }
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
        canvas.addEventListener("wheel", onWheel, { passive: false });
        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        document.addEventListener("contextmenu", onDisableContextMenu);

        return () => {
            resizeObserver.disconnect();
            canvas.removeEventListener("pointerdown", onPointerDown);
            canvas.removeEventListener("pointermove", onPointerMove);
            canvas.removeEventListener("pointerup", onPointerUp);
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
            className="relative h-screen bg-neutral-900 select-none "
            ref={frameRef}
        >
            <div className="absolute inset-x-3 w-auto z-10 flex flex-wrap items-center justify-center gap-3.5 px-5 py-2.5 rounded bg-neutral-950/85 text-white text-base font-mono border border-white/10">
                <button
                    className="btn btn-lg btn-circle"
                    onClick={() => handleToolChange(activeTool)}
                >
                    {activeTool == "brush" ? (
                        <FaPencil size="24" />
                    ) : (
                        <BsEraserFill size="24" />
                    )}
                </button>

                <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
                    <input
                        type="color"
                        defaultValue="#222226"
                        onChange={handleColorInput}
                        className="w-9 h-9 rounded-full overflow-hidden border border-white/40 bg-transparent cursor-pointer appearance-none p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full [&::-moz-color-swatch]:border-none [&::-moz-color-swatch]:rounded-full"
                        title="Color"
                    />
                </div>

                <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
                    <input
                        type="range"
                        min={1}
                        max={100}
                        value={toolSizes[activeTool]}
                        onChange={(e) =>
                            updateToolSize(Number(e.target.value), activeTool)
                        }
                        className="range range-md accent-sky-500 cursor-pointer"
                    />
                    <span className="w-12 text-right">
                        {toolSizes[activeTool]}px
                    </span>
                </div>

                <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
                    <button
                        type="button"
                        onClick={() => handleZoomCenter(1 / 1.25)}
                        className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Zoom out"
                    >
                        <CiZoomOut size="24" />
                    </button>
                    <span className="w-14 text-center">
                        {Math.round(viewState.zoom * 100)}%
                    </span>
                    <button
                        type="button"
                        onClick={() => handleZoomCenter(1.25)}
                        className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Zoom in"
                    >
                        <CiZoomIn size="24" />
                    </button>

                    <button
                        type="button"
                        onClick={() =>
                            workerRef.current?.postMessage({
                                type: "toggleFlipX",
                            })
                        }
                        className={`px-4 py-2 rounded cursor-pointer ${
                            viewState.flipX
                                ? "bg-sky-600 text-white"
                                : "bg-white/10 hover:bg-white/20"
                        }`}
                        title="Flip (H)"
                    >
                        <RiFlipHorizontalFill size="24" />
                    </button>

                    <button
                        type="button"
                        onClick={() =>
                            workerRef.current?.postMessage({
                                type: "rotateBy",
                                deltaRad: -DEG_15,
                            })
                        }
                        className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Rotate Left(Shift+R)"
                    >
                        ↺
                    </button>
                    <span className="w-12 text-center">{rotationDeg}°</span>
                    <button
                        type="button"
                        onClick={() =>
                            workerRef.current?.postMessage({
                                type: "rotateBy",
                                deltaRad: DEG_15,
                            })
                        }
                        className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Rotate Right(R)"
                    >
                        ↻
                    </button>

                    <button
                        type="button"
                        onClick={() =>
                            workerRef.current?.postMessage({
                                type: "resetView",
                            })
                        }
                        className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Reset View (0)"
                    >
                        <TbZoomReset size="24" />
                    </button>
                </div>
                <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
                    <button
                        type="button"
                        disabled={!canUndo}
                        onClick={() =>
                            workerRef.current?.postMessage({ type: "undo" })
                        }
                        className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title="Undo (Ctrl+Z)"
                    >
                        <IoIosUndo size="24" />
                    </button>
                    <button
                        type="button"
                        disabled={!canRedo}
                        onClick={() =>
                            workerRef.current?.postMessage({ type: "redo" })
                        }
                        className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                    >
                        <IoIosRedo size="24" />
                    </button>
                </div>
                <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
                    <button
                        type="button"
                        onClick={() =>
                            workerRef.current?.postMessage({
                                type: "exportPng",
                                includePaper: true,
                            })
                        }
                        className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Export PNG"
                    >
                        <BsFiletypePng size="24" />
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            workerRef.current?.postMessage({
                                type: "exportPsd",
                            })
                        }
                        className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                        title="Export PSD"
                    >
                        <BsFiletypePsd size="24" />
                    </button>
                </div>
            </div>
            <BrushCursor ref={brushCursorRef} size={toolSizes[activeTool]} />
        </div>
    );
}
