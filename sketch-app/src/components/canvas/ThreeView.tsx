import { useRef, useState } from "react";
import type {
    LassoMode,
    LayerMeta,
    PaperType,
    PluginImportResult,
    PluginSummary,
    ProjectSummary,
    RestoredAppState,
    ToolType,
    ViewTransformState,
} from "../../worker/brush.worker";
import {
    BUILTIN_BRUSH_PLUGIN_ID,
    BUILTIN_ERASER_PLUGIN_ID,
} from "../../worker/plugins/types";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";
import { BrushCursor } from "./BrushCursor";
import Zoom from "../toolbar/Zoom";
import Flip from "../toolbar/Flip";
import Rotate from "../toolbar/Rotate";
import Paper from "../toolbar/Paper";
import ViewMenu from "../toolbar/ViewMenu";
import Save from "../toolbar/Save";
import Export from "../toolbar/Export";
import Help from "../toolbar/Help";
import Projects from "../toolbar/Projects";
import Toast from "../common/Toast";
import BrushCtrl from "../brush-panel/BrushCtrl";
import LayerPanel from "../layer-panel/LayerPanel";
import { useSaveToast } from "../../hooks/useSaveToast";
import { useSketchWorker } from "../../hooks/useSketchWorker";
import { useKeyboardShortcuts } from "../../hooks/useKeyboardShortcuts";

const DEG_15 = Math.PI / 12;
const DocWidth = 1200;
const DocHeight = 1697;

/**
 * Converts a 24-bit integer color value to a CSS hex string (e.g. 0x222226 -> "#222226").
 */
const hexNumberToCss = (hex: number): string =>
    `#${(hex & 0xffffff).toString(16).padStart(6, "0")}`;

/**
 * Main canvas host component wiring UI state, toolbar/panel overlays,
 * Web Worker lifecycle, keyboard shortcuts, and autosave toast notifications.
 */
export default function ThreeView() {
    const frameRef = useRef<HTMLDivElement | null>(null);
    const brushCursorRef = useRef<HTMLDivElement>(null);

    const [activeTool, setActiveTool] = useState<ToolType>("brush");
    const [lassoMode, setLassoMode] = useState<LassoMode>("cut");
    const [paperType, setPaperType] = useState<PaperType>("plain");
    const [brushColor, setBrushColor] = useState<string>("#222226");
    const [brushAlpha, setBrushAlpha] = useState<number>(1.0);
    const [pencilGradeIndex, setPencilGradeIndex] = useState<number>(0);
    const [currentProjectId, setCurrentProjectId] = useState<string>("");
    const [projects, setProjects] = useState<ProjectSummary[]>([]);
    const [viewState, setViewState] = useState<ViewTransformState>({
        zoom: 1.0,
        rotation: 0.0,
        flipX: false,
        panX: 0.0,
        panY: 0.0,
    });
    const [pluginSizes, setPluginSizes] = useState<Record<string, number>>({
        [BUILTIN_BRUSH_PLUGIN_ID]: 4,
        [BUILTIN_ERASER_PLUGIN_ID]: 24,
    });
    const [plugins, setPlugins] = useState<PluginSummary[]>([
        {
            id: BUILTIN_BRUSH_PLUGIN_ID,
            name: "Pencil",
            version: "1.0.0",
            category: "brush",
            defaultSize: 4,
            supportsGrade: true,
            isBuiltIn: true,
        },
        {
            id: BUILTIN_ERASER_PLUGIN_ID,
            name: "Eraser",
            version: "1.0.0",
            category: "eraser",
            defaultSize: 24,
            supportsGrade: false,
            isBuiltIn: true,
        },
    ]);
    const [activeBrushPluginId, setActiveBrushPluginId] = useState<string>(
        BUILTIN_BRUSH_PLUGIN_ID,
    );
    const [activeEraserPluginId, setActiveEraserPluginId] = useState<string>(
        BUILTIN_ERASER_PLUGIN_ID,
    );
    const [activePluginId, setActivePluginId] = useState<string>(
        BUILTIN_BRUSH_PLUGIN_ID,
    );
    const [pluginImportResult, setPluginImportResult] =
        useState<PluginImportResult | null>(null);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);
    const [layers, setLayers] = useState<LayerMeta[]>([
        { id: "layer_1", name: "Layer 1", opacity: 1.0, visible: true },
    ]);
    const [activeLayerId, setActiveLayerId] = useState<string>("layer_1");
    const [isSaveDirty, setIsSaveDirty] = useState(false);
    const [isAltPressed, setIsAltPressed] = useState(false);
    const [isPickingColor, setIsPickingColor] = useState(false);

    const { toastStatus, toastVisible, showToast } = useSaveToast();

    /**
     * Synchronizes UI tool and paper state with metadata restored by the worker.
     */
    const handleRestored = (
        projectId: string,
        state: RestoredAppState,
    ): void => {
        setCurrentProjectId(projectId);
        setBrushColor(hexNumberToCss(state.brushColor));
        setBrushAlpha(state.brushAlpha ?? 1.0);
        setPaperType(state.paperType);
        const gradeIdx = PENCIL_GRADE_LIST.indexOf(state.pencilGrade);
        setPencilGradeIndex(gradeIdx >= 0 ? gradeIdx : 0);
        setPluginSizes((prev) => ({
            ...prev,
            [BUILTIN_BRUSH_PLUGIN_ID]: Math.round(state.brushSize),
            [BUILTIN_ERASER_PLUGIN_ID]: Math.round(state.eraserSize),
        }));
    };

    const {
        postMessage,
        canvasSizeRef,
        setSpacePressed,
        setAltPressed,
        setFillTool,
    } = useSketchWorker({
            frameRef,
            brushCursorRef,
            docWidth: DocWidth,
            docHeight: DocHeight,
            callbacks: {
                onViewChanged: setViewState,
                onColorPicked: (hexNumber) => {
                    setBrushColor(hexNumberToCss(hexNumber));
                },
                onEyedropperPickingChange: setIsPickingColor,
                onHistoryChanged: (nextCanUndo, nextCanRedo) => {
                setCanUndo(nextCanUndo);
                setCanRedo(nextCanRedo);
            },
            onLayersChanged: (nextLayers, nextActiveLayerId) => {
                setLayers(nextLayers);
                setActiveLayerId(nextActiveLayerId);
            },
            onRestored: handleRestored,
            onSaveStatus: showToast,
            onSaveDirtyChanged: setIsSaveDirty,
            onProjectsListed: setProjects,
            onPluginsUpdated: (
                nextPlugins,
                nextBrushId,
                nextEraserId,
                nextActiveId,
                nextPluginSizes,
            ) => {
                setPlugins(nextPlugins);
                setActiveBrushPluginId(nextBrushId);
                setActiveEraserPluginId(nextEraserId);
                setActivePluginId(nextActiveId);
                setPluginSizes((prev) => {
                    const next: Record<string, number> = {};
                    for (const plugin of nextPlugins) {
                        const existing = prev[plugin.id];
                        next[plugin.id] =
                            existing !== undefined
                                ? existing
                                : (nextPluginSizes[plugin.id] ??
                                  Math.round(plugin.defaultSize));
                    }
                    return next;
                });
                const activeMeta = nextPlugins.find(
                    (p) => p.id === nextActiveId,
                );
                if (activeMeta) {
                    setActiveTool((prev) =>
                        prev === "lasso" || prev === "fill"
                            ? prev
                            : activeMeta.category,
                    );
                }
            },
            onPluginImportResult: (result) => {
                setPluginImportResult(result);
                if (result.ok && result.pluginId) {
                    const importedId = result.pluginId;
                    setPluginSizes((prev) => {
                        if (!(importedId in prev)) return prev;
                        const next = { ...prev };
                        delete next[importedId];
                        return next;
                    });
                }
            },
        },
    });

    /**
     * Resolves the current UI size for the specified plugin ID.
     */
    const getPluginSize = (pluginId: string): number => {
        const saved = pluginSizes[pluginId];
        if (saved !== undefined) return saved;
        const meta = plugins.find((p) => p.id === pluginId);
        return meta ? Math.round(meta.defaultSize) : 4;
    };

    /**
     * Clamps and updates the size for the active plugin of the specified tool, notifying the worker.
     */
    const updateToolSize = (
        nextSize: number,
        targetTool: ToolType = activeTool,
    ): void => {
        if (targetTool === "lasso" || targetTool === "fill") return;
        const clamped = Math.min(200, Math.max(1, Math.round(nextSize)));
        const targetPluginId =
            targetTool === "eraser"
                ? activeEraserPluginId
                : activeBrushPluginId;
        setPluginSizes((prev) => ({ ...prev, [targetPluginId]: clamped }));
        postMessage({
            type: "setSize",
            size: clamped,
            tool: targetTool,
            pluginId: targetPluginId,
        });
    };

    /**
     * Selects a tool category, activating the last-used plugin for brush/eraser.
     */
    const selectTool = (nextTool: ToolType): void => {
        setActiveTool(nextTool);
        setFillTool(nextTool === "fill");
        if (nextTool === "brush") {
            setActivePluginId(activeBrushPluginId);
        } else if (nextTool === "eraser") {
            setActivePluginId(activeEraserPluginId);
        }
        postMessage({ type: "setTool", tool: nextTool });
    };

    /**
     * Switches the active lasso mode ("cut" or "fill") and activates the lasso tool.
     */
    const handleSelectLassoMode = (nextMode: LassoMode): void => {
        setLassoMode(nextMode);
        setActiveTool("lasso");
        setFillTool(false);
        postMessage({ type: "setLassoMode", mode: nextMode });
        postMessage({ type: "setTool", tool: "lasso" });
    };

    /**
     * Selects a specific plugin by ID and notifies the worker.
     */
    const handleSelectPlugin = (pluginId: string): void => {
        const target = plugins.find((p) => p.id === pluginId);
        if (target) {
            setActiveTool(target.category);
            setFillTool(false);
            if (target.category === "eraser") {
                setActiveEraserPluginId(pluginId);
            } else {
                setActiveBrushPluginId(pluginId);
            }
            setActivePluginId(pluginId);
        }
        postMessage({ type: "setPlugin", pluginId });
    };

    /**
     * Reads a plugin ZIP file as an ArrayBuffer and transfers it to the worker.
     */
    const handleImportPlugin = (file: File): void => {
        setPluginImportResult(null);
        void file.arrayBuffer().then((zipBuffer) => {
            postMessage({ type: "importPlugin", zipBuffer }, [zipBuffer]);
        });
    };

    /**
     * Sends the selected pencil hardness grade index to the worker.
     */
    const handlePencilGrade = (idx: number): void => {
        setPencilGradeIndex(idx);
        postMessage({ type: "setGrade", grade: idx });
    };

    /**
     * Updates the brush color and alpha in the worker, keeping lasso fill active when in fill mode.
     */
    const handleColorChange = (hexNumber: number, alpha: number): void => {
        const clampedAlpha = Math.min(1, Math.max(0, alpha));
        setBrushColor(hexNumberToCss(hexNumber));
        setBrushAlpha(clampedAlpha);
        postMessage({
            type: "setColor",
            color: hexNumber,
            alpha: clampedAlpha,
        });
        if (
            !(
                activeTool === "fill" ||
                (activeTool === "lasso" && lassoMode === "fill")
            )
        ) {
            selectTool("brush");
        }
    };

    /**
     * Validates a 6-digit hex color string and alpha, then applies them to the brush.
     */
    const handleColorInput = (hex: string, alpha: number): void => {
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
        const hexNumber = Number.parseInt(hex.slice(1), 16);
        handleColorChange(hexNumber, alpha);
    };

    /**
     * Zooms the canvas around the center of the current viewport.
     */
    const handleZoomCenter = (factor: number): void => {
        const { width, height } = canvasSizeRef.current;
        postMessage({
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
        postMessage({
            type: "setPaperType",
            paperType: nextPaperType,
        });
    };

    /**
     * Toggles horizontal mirroring of the canvas in the worker.
     */
    const handleToggleFlipX = (): void => {
        postMessage({ type: "toggleFlipX" });
    };

    /**
     * Rotates the canvas by the specified angle in radians.
     */
    const handleRotateBy = (deltaRad: number): void => {
        postMessage({ type: "rotateBy", deltaRad });
    };

    /**
     * Resets the canvas view transform to its default state.
     */
    const handleResetView = (): void => {
        postMessage({ type: "resetView" });
    };

    const activeSizePluginId =
        activeTool === "eraser" ? activeEraserPluginId : activeBrushPluginId;
    const activeToolSize = getPluginSize(activeSizePluginId);

    useKeyboardShortcuts({
        onSpaceChange: setSpacePressed,
        onAltChange: (pressed) => {
            setIsAltPressed(pressed);
            setAltPressed(pressed);
        },
        onUndo: () => postMessage({ type: "undo" }),
        onRedo: () => postMessage({ type: "redo" }),
        onAdjustToolSize: (delta) =>
            updateToolSize(activeToolSize + delta, activeTool),
        onSelectTool: selectTool,
        onCancelSelection: () => postMessage({ type: "cancelSelection" }),
        onToggleFlipX: handleToggleFlipX,
        onRotateBy: handleRotateBy,
        onResetView: handleResetView,
        onZoomCenter: handleZoomCenter,
    });

    const rotationDeg = Math.round((viewState.rotation * 180) / Math.PI) % 360;

    return (
        <div
            className="relative h-screen bg-neutral-900 select-none overflow-hidden"
            ref={frameRef}
        >
            <div className="absolute left-1/2 -translate-x-1/2 w-max z-10 flex flex-wrap md:flex-nowrap items-center justify-center gap-1.5 lg:gap-2 px-2.5 lg:px-3 py-1 rounded bg-neutral-950/80 text-white text-xs lg:text-sm font-mono border border-white/10">
                <Projects
                    currentProjectId={currentProjectId}
                    projects={projects}
                    plugins={plugins}
                    pluginImportResult={pluginImportResult}
                    onOpen={() => postMessage({ type: "listProjects" })}
                    onOpenPlugins={() => postMessage({ type: "listPlugins" })}
                    onNewProject={() => postMessage({ type: "newProject" })}
                    onLoadProject={(projectId) =>
                        postMessage({ type: "loadProject", projectId })
                    }
                    onDeleteProject={(projectId) =>
                        postMessage({ type: "deleteProject", projectId })
                    }
                    onImportPlugin={handleImportPlugin}
                    onDeletePlugin={(pluginId) =>
                        postMessage({ type: "deletePlugin", pluginId })
                    }
                    onClearImportResult={() => setPluginImportResult(null)}
                />
                <ViewMenu
                    zoom={viewState.zoom}
                    rotationDeg={rotationDeg}
                    flipX={viewState.flipX}
                    onZoomChange={handleZoomCenter}
                    onToggleFlipX={handleToggleFlipX}
                    onRotateLeft={() => handleRotateBy(-DEG_15)}
                    onRotateRight={() => handleRotateBy(DEG_15)}
                />

                <div className="hidden md:flex items-center gap-1.5 pl-2 border-l border-white/15">
                    <Zoom size={viewState.zoom} onChange={handleZoomCenter} />
                    <Flip state={viewState.flipX} onClick={handleToggleFlipX} />
                    <Rotate
                        value={rotationDeg}
                        onLeftClick={() => handleRotateBy(-DEG_15)}
                        onRightClick={() => handleRotateBy(DEG_15)}
                    />
                </div>
                <Paper value={paperType} onChange={handlePaperTypeChange} />
                <Save
                    isDirty={isSaveDirty}
                    onClick={() => postMessage({ type: "saveNow" })}
                />
                <Export
                    onClick={(type) => {
                        if (type === "png") {
                            postMessage({
                                type: "exportPng",
                                includePaper: true,
                            });
                        } else {
                            postMessage({ type: "exportPsd" });
                        }
                    }}
                />
                <Help />
            </div>
            <BrushCtrl
                size={activeToolSize}
                activeTool={activeTool}
                lassoMode={lassoMode}
                plugins={plugins}
                activeBrushPluginId={activeBrushPluginId}
                activeEraserPluginId={activeEraserPluginId}
                activePluginId={activePluginId}
                color={brushColor}
                alpha={brushAlpha}
                gradeIndex={pencilGradeIndex}
                onToolChange={selectTool}
                onSelectLassoMode={handleSelectLassoMode}
                onSelectPlugin={handleSelectPlugin}
                onColorChange={handleColorInput}
                onSizeChange={updateToolSize}
                onGradeChange={handlePencilGrade}
                canUndo={canUndo}
                canRedo={canRedo}
                onUndo={() => postMessage({ type: "undo" })}
                onRedo={() => postMessage({ type: "redo" })}
                onClear={() => postMessage({ type: "clear" })}
            />
            <LayerPanel
                layers={layers}
                activeLayerId={activeLayerId}
                onAddLayer={() => postMessage({ type: "addLayer" })}
                onDeleteLayer={(layerId) =>
                    postMessage({ type: "deleteLayer", layerId })
                }
                onSelectLayer={(layerId) =>
                    postMessage({ type: "selectLayer", layerId })
                }
                onReorderLayer={(layerId, toIndex) =>
                    postMessage({ type: "reorderLayer", layerId, toIndex })
                }
                onSetLayerOpacity={(layerId, opacity) =>
                    postMessage({ type: "setLayerOpacity", layerId, opacity })
                }
                onSetLayerVisible={(layerId, visible) =>
                    postMessage({ type: "setLayerVisible", layerId, visible })
                }
            />
            <Toast status={toastStatus} visible={toastVisible} />
            <BrushCursor
                ref={brushCursorRef}
                size={activeTool === "lasso" ? 10 : activeToolSize}
                isEyedropper={isAltPressed || isPickingColor}
                isPickingColor={isPickingColor}
                isFillTool={activeTool === "fill"}
                previewColor={brushColor}
            />
        </div>
    );
}
