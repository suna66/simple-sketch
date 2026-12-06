import type { ToolType } from "../../worker/brush.worker";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";
import { FaPencil } from "react-icons/fa6";
import { BsEraserFill } from "react-icons/bs";

export interface BrushMaterialProps {
    activeTool: ToolType;
    color: string;
    gradeIndex: number;
    onToolChange: (tool: ToolType) => void;
    onColorChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onGradeChange?: (idx: number) => void;
}

/**
 * Brush controls for switching between pencil and eraser, cycling pencil hardness grade, and selecting color.
 */
export default function BrushMaterial(prop: BrushMaterialProps) {
    /**
     * Advances to the next pencil hardness grade in PENCIL_GRADE_LIST and notifies the parent.
     */
    const handleGradeChange = (): void => {
        const nextIndex = (prop.gradeIndex + 1) % PENCIL_GRADE_LIST.length;
        if (prop.onGradeChange) prop.onGradeChange(nextIndex);
    };

    return (
        <>
            <div className="flex pt-1.5 pb-1.5 flex-col items-center justify-center">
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
                    {prop.activeTool == "brush" ? (
                        <FaPencil size={18} />
                    ) : (
                        <BsEraserFill size={18} />
                    )}
                </button>
                <div className="flex pb-1.5"></div>
                <button
                    type="button"
                    className="btn btn-circle h-10 w-10 min-h-0"
                    onClick={handleGradeChange}
                    title="pencil grade"
                    disabled={prop.activeTool === "brush" ? false : true}
                >
                    {PENCIL_GRADE_LIST[prop.gradeIndex] ?? "HB"}
                </button>
                <div className="flex pb-1.5"></div>

                <div className="flex pt-2.5 pb-2 items-center gap-2 border-t border-white/15">
                    <input
                        type="color"
                        value={prop.color}
                        onChange={prop.onColorChange}
                        className="w-8 h-8 rounded-full overflow-hidden border border-white/40 bg-transparent cursor-pointer appearance-none p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full [&::-moz-color-swatch]:border-none [&::-moz-color-swatch]:rounded-full"
                        title="Color"
                        disabled={prop.activeTool === "brush" ? false : true}
                    />
                </div>
            </div>
        </>
    );
}
