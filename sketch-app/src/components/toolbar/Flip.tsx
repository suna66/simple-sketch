import { RiFlipHorizontalFill } from "react-icons/ri";

export interface FlipProps {
    state: boolean;
    onClick: () => void;
}

/**
 * Toolbar button that toggles horizontal mirroring of the canvas view.
 */
export default function Flip(prop: FlipProps) {
    return (
        <>
            <button
                type="button"
                onClick={prop.onClick}
                className={`h-8 px-2 lg:px-2.5 rounded cursor-pointer flex items-center justify-center ${
                    prop.state
                        ? "bg-sky-600 text-white"
                        : "bg-white/10 hover:bg-white/20"
                }`}
                title="Flip (H)"
            >
                <RiFlipHorizontalFill size={16} />
            </button>
        </>
    );
}
