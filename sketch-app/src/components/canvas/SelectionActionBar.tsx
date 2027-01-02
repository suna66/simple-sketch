import {
    LuContrast,
    LuPaintBucket,
    LuSquare,
    LuSquareMinus,
    LuSquarePlus,
    LuX,
} from "react-icons/lu";
import type { SelectionCombineMode } from "../../worker/brush.worker";

export interface SelectionActionBarProps {
    visible: boolean;
    combineMode: SelectionCombineMode;
    onCombineModeChange: (mode: SelectionCombineMode) => void;
    onFillSelection: () => void;
    onInvertSelection: () => void;
    onClearSelection: () => void;
}

/**
 * Compact bottom-center floating action bar displayed only while a selection mask
 * is active, providing combine mode switching (Add/Replace/Subtract), one-click fill,
 * invert, and clear actions.
 */
export default function SelectionActionBar({
    visible,
    combineMode,
    onCombineModeChange,
    onFillSelection,
    onInvertSelection,
    onClearSelection,
}: SelectionActionBarProps) {
    if (!visible) return null;

    return (
        <div
            role="toolbar"
            aria-label="Selection Actions"
            data-selection-bar="true"
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-1.5rem)] flex items-center gap-1 px-2 py-1.5 rounded-lg bg-neutral-950/90 border border-white/15 shadow-2xl text-white"
        >
            <div
                role="group"
                aria-label="Selection Combine Mode"
                className="flex items-center gap-0.5 pr-1.5 border-r border-white/15"
            >
                <button
                    type="button"
                    aria-label="Add to Selection"
                    title="Add to Selection"
                    aria-pressed={combineMode === "add"}
                    data-combine-mode="add"
                    onClick={() => onCombineModeChange("add")}
                    className={`h-8 w-8 rounded flex items-center justify-center cursor-pointer transition ${
                        combineMode === "add"
                            ? "bg-sky-600 text-white"
                            : "hover:bg-white/10 text-neutral-300"
                    }`}
                >
                    <LuSquarePlus size={15} />
                </button>
                <button
                    type="button"
                    aria-label="New Selection"
                    title="New Selection (Replace)"
                    aria-pressed={combineMode === "replace"}
                    data-combine-mode="replace"
                    onClick={() => onCombineModeChange("replace")}
                    className={`h-8 w-8 rounded flex items-center justify-center cursor-pointer transition ${
                        combineMode === "replace"
                            ? "bg-sky-600 text-white"
                            : "hover:bg-white/10 text-neutral-300"
                    }`}
                >
                    <LuSquare size={15} />
                </button>
                <button
                    type="button"
                    aria-label="Subtract from Selection"
                    title="Subtract from Selection"
                    aria-pressed={combineMode === "subtract"}
                    data-combine-mode="subtract"
                    onClick={() => onCombineModeChange("subtract")}
                    className={`h-8 w-8 rounded flex items-center justify-center cursor-pointer transition ${
                        combineMode === "subtract"
                            ? "bg-sky-600 text-white"
                            : "hover:bg-white/10 text-neutral-300"
                    }`}
                >
                    <LuSquareMinus size={15} />
                </button>
            </div>

            <button
                type="button"
                aria-label="Fill Selection"
                title="Fill Selection"
                onClick={onFillSelection}
                className="h-8 px-2.5 rounded bg-sky-600 hover:bg-sky-500 text-white flex items-center gap-1.5 text-xs font-medium cursor-pointer transition"
            >
                <LuPaintBucket size={14} />
                <span className="hidden sm:inline">Fill</span>
            </button>

            <button
                type="button"
                aria-label="Invert Selection"
                title="Invert Selection"
                onClick={onInvertSelection}
                className="h-8 w-8 rounded hover:bg-white/15 text-neutral-200 flex items-center justify-center cursor-pointer transition"
            >
                <LuContrast size={15} />
            </button>

            <button
                type="button"
                aria-label="Clear Selection"
                title="Clear Selection (Esc)"
                onClick={onClearSelection}
                className="h-8 w-8 rounded hover:bg-white/15 text-neutral-200 flex items-center justify-center cursor-pointer transition"
            >
                <LuX size={16} />
            </button>
        </div>
    );
}
