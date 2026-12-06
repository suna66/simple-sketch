import type { ToolType } from "../../worker/brush.worker";
import { useState } from "react";
import { BsArrowLeftSquare } from "react-icons/bs";
import { BsArrowRightSquare } from "react-icons/bs";
import Undo from "./Undo";
import BrushSize from "./BrushSize";
import BrushMaterial from "./BrushMaterial";

export interface BrushCtrlProps {
    size: number;
    activeTool: ToolType;
    position?: "left" | "right";
    onToolChange: (tool: ToolType) => void;
    onColorChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onSizeChange: (nextSize: number, targetTool: ToolType) => void;
    onGradeChange?: (idx: number) => void;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
}

/**
 * Left/right dockable floating side panel containing brush material, size, and undo/redo controls.
 */
export default function BrushCtrl(prop: BrushCtrlProps) {
    const [position, setPosition] = useState<string>(prop.position ?? "left");

    /**
     * Toggles the panel docking side between left and right.
     */
    const handleChangePosition = (currentPosition: string) => {
        const nextPosition = currentPosition === "left" ? "right" : "left";
        setPosition(nextPosition);
    };

    return (
        <div
            className={`fixed rounded top-1/2 -translate-y-1/2 ${position === "right" ? "right-5" : "left-5"} w-16 h-auto z-10 items-center justify-center bg-neutral-950/80`}
        >
            <div className="flex pt-2 pb-2 flex-col items-center justify-center">
                <button
                    type="button"
                    className="btn btn-circle h-10 w-10 min-h-0"
                    onClick={() => handleChangePosition(position)}
                >
                    {position === "left" ? (
                        <BsArrowRightSquare size={24} />
                    ) : (
                        <BsArrowLeftSquare size={24} />
                    )}
                </button>
            </div>

            <BrushMaterial
                activeTool={prop.activeTool}
                onToolChange={prop.onToolChange}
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
        </div>
    );
}
