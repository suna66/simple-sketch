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
                className="btn btn-lg btn-circle"
                onClick={() => prop.onToolChange(prop.activeTool)}
            >
                {prop.activeTool == "brush" ? (
                    <FaPencil size="24" />
                ) : (
                    <BsEraserFill size="24" />
                )}
            </button>

            <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
                <input
                    type="color"
                    defaultValue="#222226"
                    onChange={prop.onColorChange}
                    className="w-9 h-9 rounded-full overflow-hidden border border-white/40 bg-transparent cursor-pointer appearance-none p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full [&::-moz-color-swatch]:border-none [&::-moz-color-swatch]:rounded-full"
                    title="Color"
                />
            </div>
        </>
    );
}
