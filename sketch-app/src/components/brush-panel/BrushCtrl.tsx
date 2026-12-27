import type {
    LassoMode,
    PluginSummary,
    ToolType,
} from "../../worker/brush.worker";
import { useState } from "react";
import { BsArrowLeftSquare, BsArrowRightSquare } from "react-icons/bs";
import { IoReload } from "react-icons/io5";
import Undo from "./Undo";
import BrushSize from "./BrushSize";
import BrushMaterial from "./BrushMaterial";

export interface BrushCtrlProps {
    size: number;
    activeTool: ToolType;
    lassoMode: LassoMode;
    plugins: readonly PluginSummary[];
    activeBrushPluginId: string;
    activeEraserPluginId: string;
    activePluginId: string;
    color: string;
    alpha: number;
    gradeIndex: number;
    position?: "left" | "right";
    onToolChange: (tool: ToolType) => void;
    onSelectLassoMode: (mode: LassoMode) => void;
    onSelectPlugin: (pluginId: string) => void;
    onColorChange: (hex: string, alpha: number) => void;
    onSizeChange: (nextSize: number, targetTool: ToolType) => void;
    onGradeChange?: (idx: number) => void;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
    onClear: () => void;
}

/**
 * Left/right dockable floating side panel containing brush material, size, undo/redo, and clear controls.
 */
export default function BrushCtrl(prop: BrushCtrlProps) {
    const [position, setPosition] = useState<"left" | "right">(
        prop.position ?? "left",
    );

    /**
     * Toggles the panel docking side between left and right.
     */
    const handleChangePosition = (
        currentPosition: "left" | "right",
    ): void => {
        const nextPosition = currentPosition === "left" ? "right" : "left";
        setPosition(nextPosition);
    };

    return (
        <div
            className={`fixed rounded top-1/2 -translate-y-1/2 ${position === "right" ? "right-5" : "left-5"} w-14 h-auto z-10 items-center justify-center bg-neutral-950/80 border border-white/10`}
        >
            <div className="flex pt-1.5 pb-1 flex-col items-center justify-center">
                <button
                    type="button"
                    className="btn btn-circle h-8 w-8 min-h-0"
                    onClick={() => handleChangePosition(position)}
                    title="Switch panel side"
                >
                    {position === "left" ? (
                        <BsArrowRightSquare size={18} />
                    ) : (
                        <BsArrowLeftSquare size={18} />
                    )}
                </button>
            </div>

            <BrushMaterial
                activeTool={prop.activeTool}
                lassoMode={prop.lassoMode}
                plugins={prop.plugins}
                activeBrushPluginId={prop.activeBrushPluginId}
                activeEraserPluginId={prop.activeEraserPluginId}
                activePluginId={prop.activePluginId}
                color={prop.color}
                alpha={prop.alpha}
                gradeIndex={prop.gradeIndex}
                panelPosition={position}
                onToolChange={prop.onToolChange}
                onSelectLassoMode={prop.onSelectLassoMode}
                onSelectPlugin={prop.onSelectPlugin}
                onColorChange={prop.onColorChange}
                onGradeChange={prop.onGradeChange}
            />
            <BrushSize
                size={prop.size}
                activeTool={prop.activeTool}
                onChange={prop.onSizeChange}
            />
            <Undo
                canUndo={prop.canUndo}
                canRedo={prop.canRedo}
                onUndo={prop.onUndo}
                onRedo={prop.onRedo}
            />
            <div className="flex flex-col items-center pt-1 pb-1.5 text-white border-t border-white/15 mx-1.5">
                <button
                    type="button"
                    onClick={prop.onClear}
                    className="h-8 px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                    title="Clear Canvas"
                    aria-label="Clear Canvas"
                >
                    <IoReload size={16} />
                </button>
            </div>
        </div>
    );
}
