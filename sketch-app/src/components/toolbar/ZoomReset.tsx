import { TbZoomReset } from "react-icons/tb";

export interface ZoomResetProp {
    onClick: () => void;
}

/**
 * Toolbar button that resets canvas zoom, rotation, flip, and pan to defaults.
 */
export default function ZoomReset(prop: ZoomResetProp) {
    return (
        <>
            <button
                type="button"
                onClick={prop.onClick}
                className="h-10 px-2.5 lg:px-3 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                title="Reset View (0)"
            >
                <TbZoomReset size={20} />
            </button>
        </>
    );
}
