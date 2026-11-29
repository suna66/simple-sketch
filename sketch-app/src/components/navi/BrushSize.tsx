import { LuChevronDown } from "react-icons/lu";
import type { ToolType } from "../../worker/brush.worker";
import { useDropdown } from "./useDropdown";

const SIZE_PRESETS = [2, 4, 8, 16, 32, 64] as const;

export interface BrushSizeProps {
    size: number;
    activeTool: ToolType;
    onChange: (nextSize: number, targetTool: ToolType) => void;
}

/**
 * Compact tool-size selector button with a wide slider and preset popover.
 */
export default function BrushSize(prop: BrushSizeProps) {
    const { isOpen, toggle, containerRef } = useDropdown();
    const dotSize = Math.min(18, Math.max(4, Math.round(prop.size * 0.25)));
    const label = prop.activeTool === "brush" ? "Brush Size" : "Eraser Size";

    return (
        <div
            ref={containerRef}
            className="relative flex items-center pl-2 lg:pl-3 border-l border-white/15"
        >
            <button
                type="button"
                onClick={toggle}
                className="h-10 flex items-center gap-2 px-2.5 lg:px-3 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title={`${label} ([ / ])`}
                aria-label={label}
                aria-haspopup="dialog"
                aria-expanded={isOpen}
            >
                <span className="w-5 h-5 flex items-center justify-center shrink-0">
                    <span
                        className="rounded-full bg-white block"
                        style={{
                            width: `${dotSize}px`,
                            height: `${dotSize}px`,
                        }}
                    />
                </span>
                <span className="text-sm tabular-nums min-w-9 text-right">
                    {prop.size}px
                </span>
                <LuChevronDown
                    size={14}
                    className={`transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
            </button>

            {isOpen && (
                <div
                    role="dialog"
                    aria-label={label}
                    className="absolute left-0 top-full mt-2 p-3.5 rounded bg-neutral-900 text-white border border-white/15 shadow-xl z-20 flex flex-col gap-3"
                >
                    <div className="flex items-center justify-between text-xs text-neutral-300">
                        <span>{label}</span>
                        <span className="font-bold text-white tabular-nums">
                            {prop.size}px
                        </span>
                    </div>

                    <input
                        type="range"
                        min={1}
                        max={100}
                        value={prop.size}
                        onChange={(e) =>
                            prop.onChange(
                                Number(e.target.value),
                                prop.activeTool,
                            )
                        }
                        className="range range-sm w-52 shrink-0 accent-sky-500 cursor-pointer"
                    />

                    <div className="grid grid-cols-6 gap-1.5">
                        {SIZE_PRESETS.map((preset) => {
                            const isSelected = prop.size === preset;
                            return (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() =>
                                        prop.onChange(preset, prop.activeTool)
                                    }
                                    className={`py-1 rounded text-xs cursor-pointer tabular-nums ${
                                        isSelected
                                            ? "bg-sky-600 text-white"
                                            : "bg-white/10 hover:bg-white/20 text-neutral-200"
                                    }`}
                                >
                                    {preset}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}
