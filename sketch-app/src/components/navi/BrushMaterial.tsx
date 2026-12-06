import { useState } from "react";
import type { ToolType } from "../../worker/brush.worker";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";
import { FaPencil } from "react-icons/fa6";
import { BsEraserFill } from "react-icons/bs";
import { PiNeedleFill } from "react-icons/pi";

export interface BrushMaterialProps {
    activeTool: ToolType;
    onToolChange: (tool: ToolType) => void;
    onColorChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onGradeChange?: (idx: number) => void;
}

/**
 * Brush controls for switching between pencil and eraser, cycling pencil hardness grade, and selecting color.
 */
export default function BrushMaterial(prop: BrushMaterialProps) {
    const [grade, setGrade] = useState<number>(0);

    /**
     * Advances to the next pencil hardness grade in PENCIL_GRADE_LIST and notifies the parent.
     */
    const handleGradeChange = (index: number) => {
        index++;
        if (PENCIL_GRADE_LIST.length <= index) index = 0;
        setGrade(index);
        if (prop.onGradeChange) prop.onGradeChange(index);
    };

    const ToolIcon = ({ type }: { type: ToolType }) => {
        switch (type) {
            case "brush":
                return <FaPencil size={18} />;
            case "tattoo":
                return <PiNeedleFill size={18} />;
            case "eraser":
                return <BsEraserFill size={18} />;
            default:
                break;
        }
        return <FaPencil size={18} />;
    };

    return (
        <>
            <div className="flex pt-2 pb-2 flex-col items-center justify-center">
                <button
                    type="button"
                    className="btn btn-circle h-10 w-10 min-h-0"
                    onClick={() => prop.onToolChange(prop.activeTool)}
                    title={
                        prop.activeTool === "brush"
                            ? "Pencil (B)"
                            : "Eraser (E)"
                    }
                >
                    <ToolIcon type={prop.activeTool} />
                </button>
                <div className="flex pb-2"></div>
                <button
                    type="button"
                    className="btn btn-circle h-10 w-10 min-h-0"
                    onClick={() => handleGradeChange(grade)}
                    title="pencil grade"
                    disabled={prop.activeTool === "eraser" ? true : false}
                >
                    {PENCIL_GRADE_LIST[grade]}
                </button>
                <div className="flex pb-2"></div>

                <div className="flex  pt-3 pb-3 items-center gap-2 pt-2 lg:pt-3 border-t border-white/15">
                    <input
                        type="color"
                        defaultValue="#222226"
                        onChange={prop.onColorChange}
                        className="w-8 h-8 rounded-full overflow-hidden border border-white/40 bg-transparent cursor-pointer appearance-none p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full [&::-moz-color-swatch]:border-none [&::-moz-color-swatch]:rounded-full"
                        title="Color"
                        disabled={prop.activeTool === "eraser" ? true : false}
                    />
                </div>
            </div>
        </>
    );
}
