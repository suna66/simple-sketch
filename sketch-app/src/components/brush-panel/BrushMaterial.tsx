import { SketchPicker, type ColorResult } from "react-color";
import type {
    LassoMode,
    PluginSummary,
    ToolType,
} from "../../worker/brush.worker";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";
import { FaPencil } from "react-icons/fa6";
import { BsEraserFill } from "react-icons/bs";
import { LuLasso, LuPaintBucket } from "react-icons/lu";
import { useDropdown } from "../../hooks/useDropdown";

const SKETCH_PRESET_COLORS = [
    "#222226",
    "#404044",
    "#66666c",
    "#8e8e93",
    "#b8b8be",
    "#e5e5ea",
    "#5c4033",
    "#8b5a2b",
    "#b54534",
    "#cc3322",
    "#d97706",
    "#2f6f4e",
    "#2563eb",
    "#4f46e5",
];

const DARK_SKETCH_STYLES = {
    default: {
        picker: {
            background: "#171717",
            boxShadow:
                "0 0 0 1px rgba(255, 255, 255, 0.15), 0 10px 24px rgba(0, 0, 0, 0.55)",
            borderRadius: "6px",
        },
    },
};

export interface BrushMaterialProps {
    activeTool: ToolType;
    lassoMode: LassoMode;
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
 * Brush controls for switching between brush and eraser plugins via popovers,
 * cycling pencil hardness grade, and selecting color via a unified Sketch picker.
 */
export default function BrushMaterial(prop: BrushMaterialProps) {
    const brushDropdown = useDropdown();
    const eraserDropdown = useDropdown();
    const lassoDropdown = useDropdown();
    const colorDropdown = useDropdown();

    const brushPlugins = prop.plugins.filter((p) => p.category === "brush");
    const eraserPlugins = prop.plugins.filter((p) => p.category === "eraser");
    const activePlugin = prop.plugins.find((p) => p.id === prop.activePluginId);
    const isGradeSupported =
        prop.activeTool === "brush" && (activePlugin?.supportsGrade ?? true);
    const isColorEnabled =
        prop.activeTool === "brush" ||
        prop.activeTool === "fill" ||
        (prop.activeTool === "lasso" && prop.lassoMode === "fill");

    /**
     * Advances to the next pencil hardness grade in PENCIL_GRADE_LIST and notifies the parent.
     */
    const handleGradeChange = (): void => {
        const nextIndex = (prop.gradeIndex + 1) % PENCIL_GRADE_LIST.length;
        if (prop.onGradeChange) prop.onGradeChange(nextIndex);
    };

    /**
     * Handles clicking a plugin tool button: switches category if inactive,
     * or toggles the plugin selection popover if already active.
     */
    const handleCategoryClick = (category: "brush" | "eraser"): void => {
        colorDropdown.close();
        lassoDropdown.close();
        if (prop.activeTool !== category) {
            brushDropdown.close();
            eraserDropdown.close();
            prop.onToolChange(category);
            return;
        }
        if (category === "brush") {
            eraserDropdown.close();
            brushDropdown.toggle();
        } else {
            brushDropdown.close();
            eraserDropdown.toggle();
        }
    };

    /**
     * Switches to the lasso tool if inactive, or toggles the lasso mode popover if already active.
     */
    const handleLassoClick = (): void => {
        brushDropdown.close();
        eraserDropdown.close();
        colorDropdown.close();
        if (prop.activeTool !== "lasso") {
            lassoDropdown.close();
            prop.onToolChange("lasso");
            return;
        }
        lassoDropdown.toggle();
    };

    /**
     * Toggles the color picker popover when brush or lasso fill mode is active.
     */
    const handleColorButtonClick = (): void => {
        if (!isColorEnabled) return;
        brushDropdown.close();
        eraserDropdown.close();
        lassoDropdown.close();
        colorDropdown.toggle();
    };

    const popoverSideClass =
        prop.panelPosition === "right" ? "right-full mr-2" : "left-full ml-2";

    /**
     * Renders a popover listing available plugins for the given tool category.
     */
    const renderPopover = (
        category: "brush" | "eraser",
        items: readonly PluginSummary[],
        activeCategoryPluginId: string,
        close: () => void,
    ) => (
        <div
            role="menu"
            aria-label={
                category === "brush" ? "Brush Plugins" : "Eraser Plugins"
            }
            className={`absolute top-0 ${popoverSideClass} z-20 min-w-44 max-h-[50dvh] overflow-y-auto rounded bg-neutral-950/95 border border-white/15 p-1.5 shadow-xl text-white`}
        >
            <div className="px-2 py-1 text-[11px] font-semibold text-neutral-400 border-b border-white/10 mb-1">
                {category === "brush" ? "Brush Plugins" : "Eraser Plugins"}
            </div>
            {items.map((item) => {
                const isSelected = item.id === activeCategoryPluginId;
                return (
                    <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            prop.onSelectPlugin(item.id);
                            close();
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs text-left cursor-pointer transition ${
                            isSelected
                                ? "bg-sky-600 text-white"
                                : "hover:bg-white/10 text-neutral-200"
                        }`}
                    >
                        {category === "brush" ? (
                            <FaPencil size={13} className="shrink-0" />
                        ) : (
                            <BsEraserFill size={13} className="shrink-0" />
                        )}
                        <span className="truncate">{item.name}</span>
                    </button>
                );
            })}
        </div>
    );

    return (
        <div className="flex pt-1 pb-1 flex-col items-center justify-center">
            <div className="relative" ref={brushDropdown.containerRef}>
                <button
                    type="button"
                    className={`btn btn-circle h-8 w-8 min-h-0 ${
                        prop.activeTool === "brush"
                            ? "bg-sky-600 hover:bg-sky-500 text-white border-sky-400"
                            : ""
                    }`}
                    onClick={() => handleCategoryClick("brush")}
                    title="Pencil (B)"
                    aria-pressed={prop.activeTool === "brush"}
                >
                    <FaPencil size={15} />
                </button>
                {brushDropdown.isOpen &&
                    renderPopover(
                        "brush",
                        brushPlugins,
                        prop.activeBrushPluginId,
                        brushDropdown.close,
                    )}
            </div>

            <div className="flex pb-1"></div>

            <div className="relative" ref={eraserDropdown.containerRef}>
                <button
                    type="button"
                    className={`btn btn-circle h-8 w-8 min-h-0 ${
                        prop.activeTool === "eraser"
                            ? "bg-sky-600 hover:bg-sky-500 text-white border-sky-400"
                            : ""
                    }`}
                    onClick={() => handleCategoryClick("eraser")}
                    title="Eraser (E)"
                    aria-pressed={prop.activeTool === "eraser"}
                >
                    <BsEraserFill size={15} />
                </button>
                {eraserDropdown.isOpen &&
                    renderPopover(
                        "eraser",
                        eraserPlugins,
                        prop.activeEraserPluginId,
                        eraserDropdown.close,
                    )}
            </div>

            <div className="flex pb-1"></div>

            <div className="relative" ref={lassoDropdown.containerRef}>
                <button
                    type="button"
                    className={`btn btn-circle h-8 w-8 min-h-0 ${
                        prop.activeTool === "lasso"
                            ? "bg-sky-600 hover:bg-sky-500 text-white border-sky-400"
                            : ""
                    }`}
                    onClick={handleLassoClick}
                    title={
                        prop.lassoMode === "fill"
                            ? "Lasso Fill (L)"
                            : "Lasso (L)"
                    }
                    aria-pressed={prop.activeTool === "lasso"}
                    data-lasso-mode={prop.lassoMode}
                >
                    {prop.lassoMode === "fill" ? (
                        <LuPaintBucket size={15} />
                    ) : (
                        <LuLasso size={16} />
                    )}
                </button>
                {lassoDropdown.isOpen && (
                    <div
                        role="menu"
                        aria-label="Lasso Modes"
                        className={`absolute top-0 ${popoverSideClass} z-20 min-w-40 rounded bg-neutral-950/95 border border-white/15 p-1.5 shadow-xl text-white`}
                    >
                        <div className="px-2 py-1 text-[11px] font-semibold text-neutral-400 border-b border-white/10 mb-1">
                            Lasso Modes
                        </div>
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                prop.onSelectLassoMode("cut");
                                lassoDropdown.close();
                            }}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs text-left cursor-pointer transition ${
                                prop.lassoMode === "cut"
                                    ? "bg-sky-600 text-white"
                                    : "hover:bg-white/10 text-neutral-200"
                            }`}
                        >
                            <LuLasso size={13} className="shrink-0" />
                            <span>Cut / Move</span>
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                prop.onSelectLassoMode("fill");
                                lassoDropdown.close();
                            }}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-xs text-left cursor-pointer transition ${
                                prop.lassoMode === "fill"
                                    ? "bg-sky-600 text-white"
                                    : "hover:bg-white/10 text-neutral-200"
                            }`}
                        >
                            <LuPaintBucket size={13} className="shrink-0" />
                            <span>Fill</span>
                        </button>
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
                        className={`absolute bottom-0 ${popoverSideClass} z-20 max-h-[85dvh] overflow-y-auto rounded [&_input]:bg-neutral-800! [&_input]:text-neutral-100! [&_input]:shadow-none! [&_input]:border! [&_input]:border-white/20! [&_label]:text-neutral-400!`}
                    >
                        <SketchPicker
                            color={hexAndAlphaToRgba(prop.color, prop.alpha)}
                            presetColors={SKETCH_PRESET_COLORS}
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
                    </div>
                )}
            </div>
        </div>
    );
}
