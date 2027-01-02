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
    const isDisabled =
        prop.activeTool === "lasso" ||
        prop.activeTool === "fill" ||
        prop.activeTool === "select";

    return (
        <>
            <div className="flex pt-1.5 pb-1.5 flex-col items-center justify-center">
                <input
                    type="range"
                    min={1}
                    max={100}
                    value={prop.size}
                    disabled={isDisabled}
                    onChange={(e) =>
                        prop.onChange(Number(e.target.value), prop.activeTool)
                    }
                    className="range range-xs range-vertical w-10 shrink-0 accent-sky-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed h-24 text-white [--range-bg:#252525] [--range-fill:1]"
                />
            </div>
            <div className="pb-1.5 font-bold text-center text-xs text-white tabular-nums">
                {prop.size}px
            </div>
        </>
    );
}
