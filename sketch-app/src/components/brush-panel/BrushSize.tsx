import type { ToolType } from "../../worker/brush.worker";

export interface BrushSizeProps {
    size: number;
    activeTool: ToolType;
    onChange: (nextSize: number, targetTool: ToolType) => void;
}

/**
 * Vertical tool-size slider displayed inside the dockable BrushCtrl side panel.
 */
export default function BrushSize(prop: BrushSizeProps) {
    return (
        <>
            <div className="flex pt-3 pb-3 flex-col items-center justify-center">
                <input
                    type="range"
                    min={1}
                    max={100}
                    value={prop.size}
                    onChange={(e) =>
                        prop.onChange(Number(e.target.value), prop.activeTool)
                    }
                    className="range range-vertical w-12 shrink-0 accent-sky-500 cursor-pointer h-32 text-white [--range-bg:#252525] [--range-fill:1]"
                />
            </div>
            <div className="pb-3 font-bold text-center text-sm text-white tabular-nums">
                {prop.size}px
            </div>
        </>
    );
}
