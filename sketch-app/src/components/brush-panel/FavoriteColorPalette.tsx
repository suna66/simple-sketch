import { LuPlus, LuRotateCcw, LuTrash2, LuX } from "react-icons/lu";
import {
    FAVORITE_COLOR_SLOT_COUNT,
    isSameFavoriteColor,
    type FavoriteColor,
} from "../../hooks/useFavoriteColors";

export interface FavoriteColorPaletteProps {
    slots: readonly (FavoriteColor | null)[];
    filledCount: number;
    isFull: boolean;
    highlightedSlot: number | null;
    activeColor: string;
    activeAlpha: number;
    isDeleteMode: boolean;
    onToggleDeleteMode: () => void;
    onAddCurrentColor: () => void;
    onSelectColor: (hex: string, alpha: number) => void;
    onSetSlot: (index: number) => void;
    onRemoveSlot: (index: number) => void;
    onResetSlots: () => void;
}

const CHECKERBOARD_STYLE = {
    backgroundImage:
        "repeating-conic-gradient(#525252 0% 25%, #262626 0% 50%)",
    backgroundSize: "6px 6px",
};

/**
 * Integrated 20-slot favorite color palette rendered directly below SketchPicker.
 * Supports RGB + alpha swatches with checkerboard preview, add, delete mode, and reset.
 */
export default function FavoriteColorPalette({
    slots,
    filledCount,
    isFull,
    highlightedSlot,
    activeColor,
    activeAlpha,
    isDeleteMode,
    onToggleDeleteMode,
    onAddCurrentColor,
    onSelectColor,
    onSetSlot,
    onRemoveSlot,
    onResetSlots,
}: FavoriteColorPaletteProps) {
    const activeNormalized: FavoriteColor = {
        hex: activeColor.toLowerCase(),
        alpha: Math.round(activeAlpha * 100) / 100,
    };

    return (
        <div className="border-t border-white/10 px-2.5 pt-2 pb-2.5 bg-[#171717] text-neutral-200">
            <div className="flex items-center justify-between gap-1 mb-1.5">
                <span className="text-[11px] font-medium text-neutral-400">
                    Favorites ({filledCount}/{FAVORITE_COLOR_SLOT_COUNT})
                </span>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={onAddCurrentColor}
                        disabled={isFull}
                        aria-label="Add current color to favorites"
                        title={
                            isFull
                                ? `Favorites full (${FAVORITE_COLOR_SLOT_COUNT}/${FAVORITE_COLOR_SLOT_COUNT})`
                                : "Add current color to favorites"
                        }
                        className="h-5 w-5 rounded flex items-center justify-center bg-white/10 hover:bg-white/20 text-neutral-200 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition"
                    >
                        <LuPlus size={12} />
                    </button>
                    <button
                        type="button"
                        onClick={onToggleDeleteMode}
                        aria-label="Delete favorite colors"
                        aria-pressed={isDeleteMode}
                        title={
                            isDeleteMode
                                ? "Exit delete mode"
                                : "Delete favorite colors"
                        }
                        className={`h-5 w-5 rounded flex items-center justify-center cursor-pointer transition ${
                            isDeleteMode
                                ? "bg-red-600 hover:bg-red-500 text-white"
                                : "bg-white/10 hover:bg-white/20 text-neutral-300"
                        }`}
                    >
                        <LuTrash2 size={11} />
                    </button>
                    <button
                        type="button"
                        onClick={onResetSlots}
                        aria-label="Reset favorite colors"
                        title="Reset favorite colors to defaults"
                        className="h-5 w-5 rounded flex items-center justify-center bg-white/10 hover:bg-white/20 text-neutral-300 cursor-pointer transition"
                    >
                        <LuRotateCcw size={11} />
                    </button>
                </div>
            </div>

            <div
                role="group"
                aria-label="Favorite Colors"
                className="grid grid-cols-5 gap-1.5"
            >
                {slots.map((slot, index) => {
                    const isHighlighted = highlightedSlot === index;

                    if (slot === null) {
                        return (
                            <button
                                key={index}
                                type="button"
                                disabled={isDeleteMode}
                                onClick={() => onSetSlot(index)}
                                aria-label={`Empty favorite slot ${index + 1}`}
                                title={
                                    isDeleteMode
                                        ? `Empty slot ${index + 1}`
                                        : `Save current color to slot ${index + 1}`
                                }
                                data-favorite-slot={index}
                                data-favorite-hex=""
                                data-favorite-alpha=""
                                data-highlighted="false"
                                className="h-5 w-full rounded border border-dashed border-white/20 hover:border-white/45 bg-white/[0.03] flex items-center justify-center text-neutral-500 hover:text-neutral-300 cursor-pointer disabled:opacity-35 disabled:cursor-default transition"
                            >
                                {!isDeleteMode && <LuPlus size={10} />}
                            </button>
                        );
                    }

                    const alphaPct = Math.round(slot.alpha * 100);
                    const isCurrentMatch = isSameFavoriteColor(
                        slot,
                        activeNormalized,
                    );

                    return (
                        <button
                            key={index}
                            type="button"
                            onClick={() => {
                                if (isDeleteMode) {
                                    onRemoveSlot(index);
                                } else {
                                    onSelectColor(slot.hex, slot.alpha);
                                }
                            }}
                            aria-label={
                                isDeleteMode
                                    ? `Delete favorite ${index + 1}: ${slot.hex} (${alphaPct}%)`
                                    : `Favorite ${index + 1}: ${slot.hex} (${alphaPct}%)`
                            }
                            title={
                                isDeleteMode
                                    ? `Click to delete ${slot.hex} (${alphaPct}%)`
                                    : `${slot.hex} (${alphaPct}%)`
                            }
                            data-favorite-slot={index}
                            data-favorite-hex={slot.hex}
                            data-favorite-alpha={slot.alpha.toFixed(2)}
                            data-highlighted={isHighlighted ? "true" : "false"}
                            style={CHECKERBOARD_STYLE}
                            className={`relative h-5 w-full rounded overflow-hidden cursor-pointer transition ${
                                isDeleteMode
                                    ? "border border-red-400/90 hover:scale-95"
                                    : isHighlighted
                                      ? "ring-2 ring-amber-400 scale-105 border border-white/60"
                                      : isCurrentMatch
                                        ? "ring-1 ring-sky-400 border border-white/70"
                                        : "border border-white/25 hover:border-white/60"
                            }`}
                        >
                            <span
                                className="block w-full h-full"
                                style={{
                                    backgroundColor: slot.hex,
                                    opacity: slot.alpha,
                                }}
                            />
                            {isDeleteMode && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white">
                                    <LuX size={11} />
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
