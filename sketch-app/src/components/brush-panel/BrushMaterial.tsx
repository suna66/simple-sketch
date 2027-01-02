import { useEffect, useState } from "react";
import { SketchPicker, type ColorResult } from "react-color";
import { BsEraserFill } from "react-icons/bs";
import { FaPencil } from "react-icons/fa6";
import {
    LuChevronRight,
    LuCopy,
    LuLasso,
    LuLassoSelect,
    LuPaintBucket,
    LuPipette,
    LuWandSparkles,
} from "react-icons/lu";
import type {
    LassoMode,
    PluginSummary,
    ToolType,
} from "../../worker/brush.worker";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";
import { useDropdown } from "../../hooks/useDropdown";
import { useFavoriteColors } from "../../hooks/useFavoriteColors";
import FavoriteColorPalette from "./FavoriteColorPalette";
import {
    getToolSnapshotLabel,
    renderToolIcon,
    type ToolSnapshot,
} from "./toolSnapshot";

const EMPTY_PRESET_COLORS: string[] = [];

const DARK_SKETCH_STYLES = {
    default: {
        picker: {
            background: "transparent",
            boxShadow: "none",
            borderRadius: "0px",
        },
    },
};

type ExpandableTool = "brush" | "eraser" | "lasso";

export interface BrushMaterialProps {
    activeTool: ToolType;
    lassoMode: LassoMode;
    isEyedropperActive: boolean;
    plugins: readonly PluginSummary[];
    activeBrushPluginId: string;
    activeEraserPluginId: string;
    activePluginId: string;
    color: string;
    alpha: number;
    gradeIndex: number;
    panelPosition?: "left" | "right";
    onToolChange: (tool: ToolType) => void;
    onSelectLassoMode: (mode: LassoMode) => void;
    onSelectPlugin: (pluginId: string) => void;
    onActivateEyedropper: () => void;
    onColorChange: (hex: string, alpha: number) => void;
    onGradeChange?: (idx: number) => void;
}

/**
 * Converts a 6-digit CSS hex string and alpha [0, 1] into an RGBA object for SketchPicker.
 */
function hexAndAlphaToRgba(
    hex: string,
    alpha: number,
): { r: number; g: number; b: number; a: number } {
    const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#222226";
    return {
        r: Number.parseInt(clean.slice(1, 3), 16),
        g: Number.parseInt(clean.slice(3, 5), 16),
        b: Number.parseInt(clean.slice(5, 7), 16),
        a: Math.min(1, Math.max(0, alpha)),
    };
}

/**
 * Unified single-icon tool selector (Brush, Eraser, Lasso, Eyedropper, Bucket Fill)
 * with a compact icon-based popover, icon-based Lasso mode selector (Cut/Copy/Fill),
 * text-list plugin pickers for Brush/Eraser, plus pencil grade and SketchPicker.
 */
export default function BrushMaterial(prop: BrushMaterialProps) {
    const toolDropdown = useDropdown();
    const colorDropdown = useDropdown();
    const favorites = useFavoriteColors();
    const [expandedSubmenu, setExpandedSubmenu] =
        useState<ExpandableTool | null>(null);
    const [isFavoriteDeleteMode, setIsFavoriteDeleteMode] = useState(false);

    useEffect(() => {
        if (!colorDropdown.isOpen) {
            setIsFavoriteDeleteMode(false);
        }
    }, [colorDropdown.isOpen]);

    const brushPlugins = prop.plugins.filter((p) => p.category === "brush");
    const eraserPlugins = prop.plugins.filter((p) => p.category === "eraser");
    const activePlugin = prop.plugins.find((p) => p.id === prop.activePluginId);
    const isGradeSupported =
        !prop.isEyedropperActive &&
        prop.activeTool === "brush" &&
        (activePlugin?.supportsGrade ?? true);
    const isColorEnabled =
        !prop.isEyedropperActive &&
        (prop.activeTool === "brush" ||
            prop.activeTool === "fill" ||
            prop.activeTool === "select" ||
            (prop.activeTool === "lasso" && prop.lassoMode === "fill"));

    const currentSnapshot: ToolSnapshot = {
        tool: prop.activeTool,
        pluginId:
            prop.activeTool === "eraser"
                ? prop.activeEraserPluginId
                : prop.activeTool === "brush"
                  ? prop.activeBrushPluginId
                  : undefined,
        lassoMode: prop.activeTool === "lasso" ? prop.lassoMode : undefined,
    };
    const activeToolLabel = prop.isEyedropperActive
        ? "Eyedropper (I)"
        : getToolSnapshotLabel(currentSnapshot, prop.plugins);

    const closeToolMenu = (): void => {
        toolDropdown.close();
        setExpandedSubmenu(null);
    };

    const handleActiveToolButtonClick = (): void => {
        colorDropdown.close();
        if (toolDropdown.isOpen) {
            closeToolMenu();
        } else {
            setExpandedSubmenu(null);
            toolDropdown.toggle();
        }
    };

    const toggleSubmenu = (section: ExpandableTool): void => {
        setExpandedSubmenu((prev) => (prev === section ? null : section));
    };

    const handleGradeChange = (): void => {
        const nextIndex = (prop.gradeIndex + 1) % PENCIL_GRADE_LIST.length;
        if (prop.onGradeChange) prop.onGradeChange(nextIndex);
    };

    const handleColorButtonClick = (): void => {
        if (!isColorEnabled) return;
        closeToolMenu();
        colorDropdown.toggle();
    };

    const popoverSideClass =
        prop.panelPosition === "right" ? "right-full mr-2" : "left-full ml-2";

    const activeBrushName =
        brushPlugins.find((p) => p.id === prop.activeBrushPluginId)?.name ??
        "Pencil";
    const activeEraserName =
        eraserPlugins.find((p) => p.id === prop.activeEraserPluginId)?.name ??
        "Eraser";
    const activeLassoModeName =
        prop.lassoMode === "fill"
            ? "Fill"
            : prop.lassoMode === "copy"
              ? "Copy"
              : "Cut / Move";

    const isPluginTextExpanded =
        expandedSubmenu === "brush" || expandedSubmenu === "eraser";

    return (
        <div className="flex pt-1 pb-1 flex-col items-center justify-center">
            <div className="relative" ref={toolDropdown.containerRef}>
                <button
                    type="button"
                    className="btn btn-circle h-8 w-8 min-h-0 bg-sky-600 hover:bg-sky-500 text-white border-sky-400"
                    onClick={handleActiveToolButtonClick}
                    title={`Active Tool: ${activeToolLabel}`}
                    aria-label={`Active Tool: ${activeToolLabel}`}
                    aria-haspopup="menu"
                    aria-expanded={toolDropdown.isOpen}
                    data-active-tool={
                        prop.isEyedropperActive ? "eyedropper" : prop.activeTool
                    }
                    data-active-plugin={prop.activePluginId}
                    data-lasso-mode={prop.lassoMode}
                >
                    {renderToolIcon(
                        prop.isEyedropperActive
                            ? "eyedropper"
                            : prop.activeTool,
                        prop.lassoMode,
                        14,
                    )}
                </button>

                {toolDropdown.isOpen && (
                    <div
                        role="menu"
                        aria-label="Tools"
                        className={`absolute top-0 ${popoverSideClass} z-20 ${
                            isPluginTextExpanded ? "w-44" : "w-auto"
                        } max-h-[65dvh] overflow-y-auto rounded bg-neutral-950/95 border border-white/15 p-1.5 shadow-xl text-white space-y-1`}
                    >
                        {/* Brush icon row + plugin text sub-list */}
                        <div>
                            <div className="flex items-center gap-0.5">
                                <button
                                    type="button"
                                    role="menuitem"
                                    aria-label={`Brush (${activeBrushName})`}
                                    title={`Brush: ${activeBrushName} (B)`}
                                    onClick={() => {
                                        prop.onToolChange("brush");
                                        closeToolMenu();
                                    }}
                                    className={`h-8 w-8 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                        !prop.isEyedropperActive &&
                                        prop.activeTool === "brush"
                                            ? "bg-sky-600 text-white"
                                            : "hover:bg-white/10 text-neutral-200"
                                    }`}
                                >
                                    <FaPencil size={14} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => toggleSubmenu("brush")}
                                    aria-label="Brush Plugins"
                                    aria-expanded={expandedSubmenu === "brush"}
                                    title="Select Brush Plugin"
                                    className={`h-8 w-6 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                        expandedSubmenu === "brush"
                                            ? "bg-white/20 text-white"
                                            : "hover:bg-white/10 text-neutral-400"
                                    }`}
                                >
                                    <LuChevronRight
                                        size={12}
                                        className={`transition-transform ${
                                            expandedSubmenu === "brush"
                                                ? "rotate-90"
                                                : ""
                                        }`}
                                    />
                                </button>
                            </div>
                            {expandedSubmenu === "brush" && (
                                <div
                                    role="group"
                                    aria-label="Brush Plugins"
                                    className="mt-1 pl-2 border-l border-white/15 space-y-0.5"
                                >
                                    {brushPlugins.map((item) => {
                                        const isSelected =
                                            !prop.isEyedropperActive &&
                                            prop.activeTool === "brush" &&
                                            item.id ===
                                                prop.activeBrushPluginId;
                                        return (
                                            <button
                                                key={item.id}
                                                type="button"
                                                role="menuitem"
                                                onClick={() => {
                                                    prop.onSelectPlugin(
                                                        item.id,
                                                    );
                                                    closeToolMenu();
                                                }}
                                                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-xs text-left cursor-pointer transition ${
                                                    isSelected
                                                        ? "bg-sky-600/80 text-white"
                                                        : "hover:bg-white/10 text-neutral-200"
                                                }`}
                                            >
                                                <FaPencil
                                                    size={11}
                                                    className="shrink-0"
                                                />
                                                <span className="truncate">
                                                    {item.name}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Eraser icon row + plugin text sub-list */}
                        <div>
                            <div className="flex items-center gap-0.5">
                                <button
                                    type="button"
                                    role="menuitem"
                                    aria-label={`Eraser (${activeEraserName})`}
                                    title={`Eraser: ${activeEraserName} (E)`}
                                    onClick={() => {
                                        prop.onToolChange("eraser");
                                        closeToolMenu();
                                    }}
                                    className={`h-8 w-8 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                        !prop.isEyedropperActive &&
                                        prop.activeTool === "eraser"
                                            ? "bg-sky-600 text-white"
                                            : "hover:bg-white/10 text-neutral-200"
                                    }`}
                                >
                                    <BsEraserFill size={14} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => toggleSubmenu("eraser")}
                                    aria-label="Eraser Plugins"
                                    aria-expanded={expandedSubmenu === "eraser"}
                                    title="Select Eraser Plugin"
                                    className={`h-8 w-6 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                        expandedSubmenu === "eraser"
                                            ? "bg-white/20 text-white"
                                            : "hover:bg-white/10 text-neutral-400"
                                    }`}
                                >
                                    <LuChevronRight
                                        size={12}
                                        className={`transition-transform ${
                                            expandedSubmenu === "eraser"
                                                ? "rotate-90"
                                                : ""
                                        }`}
                                    />
                                </button>
                            </div>
                            {expandedSubmenu === "eraser" && (
                                <div
                                    role="group"
                                    aria-label="Eraser Plugins"
                                    className="mt-1 pl-2 border-l border-white/15 space-y-0.5"
                                >
                                    {eraserPlugins.map((item) => {
                                        const isSelected =
                                            !prop.isEyedropperActive &&
                                            prop.activeTool === "eraser" &&
                                            item.id ===
                                                prop.activeEraserPluginId;
                                        return (
                                            <button
                                                key={item.id}
                                                type="button"
                                                role="menuitem"
                                                onClick={() => {
                                                    prop.onSelectPlugin(
                                                        item.id,
                                                    );
                                                    closeToolMenu();
                                                }}
                                                className={`w-full flex items-center gap-2 px-2 py-1 rounded text-xs text-left cursor-pointer transition ${
                                                    isSelected
                                                        ? "bg-sky-600/80 text-white"
                                                        : "hover:bg-white/10 text-neutral-200"
                                                }`}
                                            >
                                                <BsEraserFill
                                                    size={11}
                                                    className="shrink-0"
                                                />
                                                <span className="truncate">
                                                    {item.name}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Lasso icon row + horizontal 3-icon mode selector */}
                        <div>
                            <div className="flex items-center gap-0.5">
                                <button
                                    type="button"
                                    role="menuitem"
                                    aria-label={`Lasso (${activeLassoModeName})`}
                                    title={`Lasso: ${activeLassoModeName} (L)`}
                                    onClick={() => {
                                        prop.onToolChange("lasso");
                                        closeToolMenu();
                                    }}
                                    className={`h-8 w-8 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                        !prop.isEyedropperActive &&
                                        prop.activeTool === "lasso"
                                            ? "bg-sky-600 text-white"
                                            : "hover:bg-white/10 text-neutral-200"
                                    }`}
                                >
                                    {renderToolIcon(
                                        "lasso",
                                        prop.lassoMode,
                                        14,
                                    )}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => toggleSubmenu("lasso")}
                                    aria-label="Lasso Modes"
                                    aria-expanded={expandedSubmenu === "lasso"}
                                    title="Select Lasso Mode"
                                    className={`h-8 w-6 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                        expandedSubmenu === "lasso"
                                            ? "bg-white/20 text-white"
                                            : "hover:bg-white/10 text-neutral-400"
                                    }`}
                                >
                                    <LuChevronRight
                                        size={12}
                                        className={`transition-transform ${
                                            expandedSubmenu === "lasso"
                                                ? "rotate-90"
                                                : ""
                                        }`}
                                    />
                                </button>
                            </div>
                            {expandedSubmenu === "lasso" && (
                                <div
                                    role="group"
                                    aria-label="Lasso Modes"
                                    className="mt-1 pt-1 border-t border-white/10 flex items-center justify-center gap-1"
                                >
                                    <button
                                        type="button"
                                        role="menuitem"
                                        aria-label="Cut / Move"
                                        title="Cut / Move"
                                        onClick={() => {
                                            prop.onSelectLassoMode("cut");
                                            closeToolMenu();
                                        }}
                                        className={`h-7 w-7 rounded flex items-center justify-center cursor-pointer transition ${
                                            !prop.isEyedropperActive &&
                                            prop.activeTool === "lasso" &&
                                            prop.lassoMode === "cut"
                                                ? "bg-sky-600/90 text-white"
                                                : "hover:bg-white/10 text-neutral-200"
                                        }`}
                                    >
                                        <LuLasso size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        aria-label="Copy"
                                        title="Copy"
                                        onClick={() => {
                                            prop.onSelectLassoMode("copy");
                                            closeToolMenu();
                                        }}
                                        className={`h-7 w-7 rounded flex items-center justify-center cursor-pointer transition ${
                                            !prop.isEyedropperActive &&
                                            prop.activeTool === "lasso" &&
                                            prop.lassoMode === "copy"
                                                ? "bg-sky-600/90 text-white"
                                                : "hover:bg-white/10 text-neutral-200"
                                        }`}
                                    >
                                        <LuCopy size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        aria-label="Fill"
                                        title="Fill"
                                        onClick={() => {
                                            prop.onSelectLassoMode("fill");
                                            closeToolMenu();
                                        }}
                                        className={`h-7 w-7 rounded flex items-center justify-center cursor-pointer transition ${
                                            !prop.isEyedropperActive &&
                                            prop.activeTool === "lasso" &&
                                            prop.lassoMode === "fill"
                                                ? "bg-sky-600/90 text-white"
                                                : "hover:bg-white/10 text-neutral-200"
                                        }`}
                                    >
                                        <LuLassoSelect size={14} />
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* Selection Mask icon row (freehand 10px edge snap + tap auto-select) */}
                        <div className="flex items-center">
                            <button
                                type="button"
                                role="menuitem"
                                aria-label="Selection Mask (M)"
                                title="Selection Mask: Drag or Tap (M)"
                                onClick={() => {
                                    prop.onToolChange("select");
                                    closeToolMenu();
                                }}
                                className={`h-8 w-8 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                    !prop.isEyedropperActive &&
                                    prop.activeTool === "select"
                                        ? "bg-sky-600 text-white"
                                        : "hover:bg-white/10 text-neutral-200"
                                }`}
                            >
                                <LuWandSparkles size={14} />
                            </button>
                        </div>

                        {/* Eyedropper icon row */}
                        <div className="flex items-center">
                            <button
                                type="button"
                                role="menuitem"
                                aria-label="Eyedropper (I)"
                                title="Eyedropper (I)"
                                onClick={() => {
                                    prop.onActivateEyedropper();
                                    closeToolMenu();
                                }}
                                className={`h-8 w-8 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                    prop.isEyedropperActive
                                        ? "bg-sky-600 text-white"
                                        : "hover:bg-white/10 text-neutral-200"
                                }`}
                            >
                                <LuPipette size={14} />
                            </button>
                        </div>

                        {/* Bucket Fill icon row */}
                        <div className="flex items-center">
                            <button
                                type="button"
                                role="menuitem"
                                aria-label="Bucket Fill (G)"
                                title="Bucket Fill (G)"
                                onClick={() => {
                                    prop.onToolChange("fill");
                                    closeToolMenu();
                                }}
                                className={`h-8 w-8 shrink-0 rounded flex items-center justify-center cursor-pointer transition ${
                                    !prop.isEyedropperActive &&
                                    prop.activeTool === "fill"
                                        ? "bg-sky-600 text-white"
                                        : "hover:bg-white/10 text-neutral-200"
                                }`}
                            >
                                <LuPaintBucket size={14} />
                            </button>
                        </div>
                    </div>
                )}
            </div>

            <div className="flex pb-1"></div>

            <button
                type="button"
                className="btn btn-circle h-8 w-8 min-h-0 text-xs"
                onClick={handleGradeChange}
                title="pencil grade"
                disabled={!isGradeSupported}
            >
                {PENCIL_GRADE_LIST[prop.gradeIndex] ?? "HB"}
            </button>
            <div className="flex pb-1"></div>

            <div
                className="relative flex pt-1.5 pb-1 items-center gap-2 border-t border-white/15"
                ref={colorDropdown.containerRef}
            >
                <button
                    type="button"
                    onClick={handleColorButtonClick}
                    title="Color"
                    aria-label="Color"
                    aria-haspopup="dialog"
                    aria-expanded={colorDropdown.isOpen && isColorEnabled}
                    disabled={!isColorEnabled}
                    className="w-7 h-7 rounded-full border border-white/40 overflow-hidden cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{
                        backgroundImage:
                            "repeating-conic-gradient(#525252 0% 25%, #262626 0% 50%)",
                        backgroundSize: "8px 8px",
                    }}
                    data-color={prop.color}
                    data-alpha={prop.alpha.toFixed(2)}
                >
                    <span
                        className="block w-full h-full"
                        style={{
                            backgroundColor: prop.color,
                            opacity: prop.alpha,
                        }}
                    />
                </button>

                {colorDropdown.isOpen && isColorEnabled && (
                    <div
                        role="dialog"
                        aria-label="Color Picker"
                        className={`absolute bottom-0 ${popoverSideClass} z-20 w-[220px] max-h-[85dvh] overflow-y-auto rounded-md bg-[#171717] border border-white/15 shadow-2xl [&_input]:bg-neutral-800! [&_input]:text-neutral-100! [&_input]:shadow-none! [&_input]:border! [&_input]:border-white/20! [&_label]:text-neutral-400!`}
                    >
                        <SketchPicker
                            color={hexAndAlphaToRgba(prop.color, prop.alpha)}
                            presetColors={EMPTY_PRESET_COLORS}
                            styles={DARK_SKETCH_STYLES}
                            onChange={(result: ColorResult) => {
                                if (/^#[0-9a-fA-F]{6}$/.test(result.hex)) {
                                    const nextAlpha =
                                        typeof result.rgb.a === "number" &&
                                        Number.isFinite(result.rgb.a)
                                            ? Math.min(
                                                  1,
                                                  Math.max(0, result.rgb.a),
                                              )
                                            : prop.alpha;
                                    prop.onColorChange(
                                        result.hex.toLowerCase(),
                                        nextAlpha,
                                    );
                                }
                            }}
                        />
                        <FavoriteColorPalette
                            slots={favorites.slots}
                            filledCount={favorites.filledCount}
                            isFull={favorites.isFull}
                            highlightedSlot={favorites.highlightedSlot}
                            activeColor={prop.color}
                            activeAlpha={prop.alpha}
                            isDeleteMode={isFavoriteDeleteMode}
                            onToggleDeleteMode={() =>
                                setIsFavoriteDeleteMode((prev) => !prev)
                            }
                            onAddCurrentColor={() => {
                                favorites.addCurrentColor(
                                    prop.color,
                                    prop.alpha,
                                );
                            }}
                            onSelectColor={(hex, alpha) => {
                                prop.onColorChange(hex, alpha);
                            }}
                            onSetSlot={(index) => {
                                favorites.setSlot(
                                    index,
                                    prop.color,
                                    prop.alpha,
                                );
                            }}
                            onRemoveSlot={(index) => {
                                favorites.removeSlot(index);
                            }}
                            onResetSlots={() => {
                                favorites.resetSlots();
                                setIsFavoriteDeleteMode(false);
                            }}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
