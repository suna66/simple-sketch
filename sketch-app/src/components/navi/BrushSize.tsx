import type { ToolType } from "../../worker/brush.worker";
import { useState } from "react";
import { BsArrowLeftSquare } from "react-icons/bs";
import { BsArrowRightSquare } from "react-icons/bs";


export interface BrushSizeProps {
    size: number;
    activeTool: ToolType;
    position?: "left" | "right";
    onChange: (nextSize: number, targetTool: ToolType) => void;
}

/**
 * Compact tool-size selector button with a wide slider and preset popover.
 */
export default function BrushSize(prop: BrushSizeProps) {
    const [position, setPosition] = useState<string>(prop.position ?? "left");


    const handleChangePosition = (currentPosition: string) => {
        const nextPosition = currentPosition === "left" ? "right" : "left";
        setPosition(nextPosition);
    }

    return (
        <div className={`absolute rounded top-16 ${position === "right" ? "right-5" : "left-5"} w-16 h-auto z-10 items-center justify-center bg-neutral-950/80`}>
            <div className="flex pt-5 pb-5 flex-col items-center justify-center">
                <button
                type="button"
                className="btn btn-circle h-10 w-10 min-h-0"
                onClick={() => handleChangePosition(position)}>
                {position === "left" ? (
                    <BsArrowRightSquare size={24} />
                ) : (
                    <BsArrowLeftSquare size={24} />
                )}
                </button>
            </div>
            <div className="flex pt-5 pb-5 flex-col items-center justify-center">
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
                    className="range range-vertical w-16 shrink-0 accent-sky-500 cursor-pointer"
                />
            </div>
            <div className="pb-5 font-bold text-center text-white tabular-nums">
                {prop.size}px
            </div>
        </div>
    );
}
