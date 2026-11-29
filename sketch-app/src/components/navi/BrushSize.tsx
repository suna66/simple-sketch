import type { ToolType } from "../../worker/brush.worker";

export interface BrushSizeProps {
    size: number;
    activeTool: ToolType;
    onChange: (nextSize: number, targetTool: ToolType) => void;
}

export default function BrushSize(prop: BrushSizeProps) {
    return (
        <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
            <input
                type="range"
                min={1}
                max={100}
                value={prop.size}
                onChange={(e) =>
                    prop.onChange(Number(e.target.value), prop.activeTool)
                }
                className="range range-md accent-sky-500 cursor-pointer"
            />
            <span className="w-12 text-right">{prop.size}px</span>
        </div>
    );
}
