import type { ToolType } from "../../worker/brush.worker";
import { useState } from "react";
import { BsArrowLeftSquare } from "react-icons/bs";
import { BsArrowRightSquare } from "react-icons/bs";
import { FaPencil } from "react-icons/fa6";
import { BsEraserFill } from "react-icons/bs";
import { IoIosUndo } from "react-icons/io";
import { IoIosRedo } from "react-icons/io";
import { PENCIL_GRADE_LIST } from "../../worker/brush/types";

export interface BrushCtrlProps {
    size: number;
    activeTool: ToolType;
    position?: "left" | "right";
    onToolChange: (tool: ToolType) => void;
    onColorChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onSizeChange: (nextSize: number, targetTool: ToolType) => void;
    onGradeChange?: (idx: number) => void;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
}

export default function BrushCtrl(prop: BrushCtrlProps) {
    const [position, setPosition] = useState<string>(prop.position ?? "left");
    const [grade, setGrade] = useState<number>(0);

    const handleChangePosition = (currentPosition: string) => {
        const nextPosition = currentPosition === "left" ? "right" : "left";
        setPosition(nextPosition);
    };

    const handleGradeChange = (index: number) => {
        index++;
        if (PENCIL_GRADE_LIST.length <= index) index = 0;
        setGrade(index);
        if (prop.onGradeChange) prop.onGradeChange(index);
    };

    return (
        <div
            className={`fixed rounded top-1/2 -translate-y-1/2 ${position === "right" ? "right-5" : "left-5"} w-16 h-auto z-10 items-center justify-center bg-neutral-950/80`}
        >
            <div className="flex pt-2 pb-2 flex-col items-center justify-center">
                <button
                    type="button"
                    className="btn btn-circle h-10 w-10 min-h-0"
                    onClick={() => handleChangePosition(position)}
                >
                    {position === "left" ? (
                        <BsArrowRightSquare size={24} />
                    ) : (
                        <BsArrowLeftSquare size={24} />
                    )}
                </button>
            </div>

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
                    {prop.activeTool == "brush" ? (
                        <FaPencil size={18} />
                    ) : (
                        <BsEraserFill size={18} />
                    )}
                </button>
                <div className="flex pb-2"></div>
                <button
                    type="button"
                    className="btn btn-circle h-10 w-10 min-h-0"
                    onClick={() => handleGradeChange(grade)}
                    title="pencil grade"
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
                    />
                </div>
            </div>
            <div className="flex pt-5 pb-5 flex-col items-center justify-center">
                <input
                    type="range"
                    min={1}
                    max={100}
                    value={prop.size}
                    onChange={(e) =>
                        prop.onSizeChange(
                            Number(e.target.value),
                            prop.activeTool,
                        )
                    }
                    className="range range-vertical w-12 shrink-0 accent-sky-500 cursor-pointer h-40 text-white [--range-bg:#252525] [--range-fill:1]"
                />
            </div>
            <div className="pb-5 font-bold text-center text-white tabular-nums">
                {prop.size}px
            </div>

            <div className="flex flex-col items-center pb-2 text-white">
                <button
                    type="button"
                    disabled={!prop.canUndo}
                    onClick={prop.onUndo}
                    className="h-10 px-2.5 lg:px-3.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
                    title="Undo (Ctrl+Z)"
                >
                    <IoIosUndo size={20} />
                </button>
            </div>
            <div className="flex flex-col items-center pb-2 text-white">
                <button
                    type="button"
                    disabled={!prop.canRedo}
                    onClick={prop.onRedo}
                    className="h-10 px-2.5 lg:px-3.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
                    title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                >
                    <IoIosRedo size={20} />
                </button>
            </div>
        </div>
    );
}
