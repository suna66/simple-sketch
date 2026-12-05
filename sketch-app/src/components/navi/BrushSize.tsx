import type { ToolType } from "../../worker/brush.worker";

export interface BrushSizeProps {
    size: number;
    activeTool: ToolType;
    onChange: (nextSize: number, targetTool: ToolType) => void;
}

/**
 * Compact tool-size selector button with a wide slider and preset popover.
 */
export default function BrushSize(prop: BrushSizeProps) {
    return (
        <>
            <div className="flex pt-5 pb-5 flex-col items-center justify-center">
                <input
                    type="range"
                    min={1}
                    max={100}
                    value={prop.size}
                    onChange={(e) =>
                        prop.onChange(Number(e.target.value), prop.activeTool)
                    }
                    className="range range-vertical w-12 shrink-0 accent-sky-500 cursor-pointer h-40 text-white [--range-bg:#252525] [--range-fill:1]"
                />
            </div>
            <div className="pb-5 font-bold text-center text-white tabular-nums">
                {prop.size}px
            </div>
        </>
    );
}
