import type { ToolType } from "../../worker/brush.worker";
import { FaPencil } from "react-icons/fa6";
import { BsEraserFill } from "react-icons/bs";

export interface BrushMaterialProps {
    activeTool: ToolType;
    onToolChange: (tool: ToolType) => void;
    onColorChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export default function BrushMaterial(prop: BrushMaterialProps) {
    return (
        <>
            <button
                type="button"
                className="btn btn-circle h-10 w-10 min-h-0"
                onClick={() => prop.onToolChange(prop.activeTool)}
                title={prop.activeTool === "brush" ? "Pencil (B)" : "Eraser (E)"}
            >
                {prop.activeTool == "brush" ? (
                    <FaPencil size={18} />
                ) : (
                    <BsEraserFill size={18} />
                )}
            </button>

            <div className="flex items-center gap-2 pl-2 lg:pl-3 border-l border-white/15">
                <input
                    type="color"
                    defaultValue="#222226"
                    onChange={prop.onColorChange}
                    className="w-8 h-8 rounded-full overflow-hidden border border-white/40 bg-transparent cursor-pointer appearance-none p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full [&::-moz-color-swatch]:border-none [&::-moz-color-swatch]:rounded-full"
                    title="Color"
                />
            </div>
        </>
    );
}
