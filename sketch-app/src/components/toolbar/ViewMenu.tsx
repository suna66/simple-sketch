import { LuChevronDown, LuSlidersHorizontal } from "react-icons/lu";
import Flip from "./Flip";
import Rotate from "./Rotate";
import Zoom from "./Zoom";
import ZoomReset from "./ZoomReset";
import { useDropdown } from "../../hooks/useDropdown";

export interface ViewMenuProps {
    zoom: number;
    rotationDeg: number;
    flipX: boolean;
    onZoomChange: (factor: number) => void;
    onToggleFlipX: () => void;
    onRotateLeft: () => void;
    onRotateRight: () => void;
    onResetView: () => void;
}

/**
 * Compact view-controls dropdown shown on narrower (tablet) viewports.
 */
export default function ViewMenu(props: ViewMenuProps) {
    const { isOpen, toggle, containerRef } = useDropdown();

    return (
        <div
            ref={containerRef}
            className="relative flex md:hidden items-center pl-2 border-l border-white/15"
        >
            <button
                type="button"
                onClick={toggle}
                className="h-10 flex items-center gap-1.5 px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="View Controls"
                aria-label="View Controls"
                aria-haspopup="dialog"
                aria-expanded={isOpen}
            >
                <LuSlidersHorizontal size={18} />
                <span className="text-sm tabular-nums">
                    {Math.round(props.zoom * 100)}%
                </span>
                <LuChevronDown
                    size={14}
                    className={`transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
            </button>

            {isOpen && (
                <div
                    role="dialog"
                    aria-label="View Controls"
                    className="absolute left-1/2 -translate-x-1/2 top-full mt-2 p-3 rounded bg-neutral-900 text-white border border-white/15 shadow-xl z-20 flex flex-col gap-2.5 whitespace-nowrap"
                >
                    <div className="flex items-center justify-between gap-2">
                        <Zoom
                            size={props.zoom}
                            onChange={props.onZoomChange}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <Rotate
                            value={props.rotationDeg}
                            onLeftClick={props.onRotateLeft}
                            onRightClick={props.onRotateRight}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                        <Flip
                            state={props.flipX}
                            onClick={props.onToggleFlipX}
                        />
                        <ZoomReset onClick={props.onResetView} />
                    </div>
                </div>
            )}
        </div>
    );
}
