import { CiZoomIn } from "react-icons/ci";
import { CiZoomOut } from "react-icons/ci";

export interface ZoomProps {
    size: number;
    onChange: (size: number) => void;
}

/**
 * Toolbar controls for zooming in/out and displaying the current zoom percentage.
 */
export default function Zoom(prop: ZoomProps) {
    return (
        <>
            <button
                type="button"
                onClick={() => prop.onChange(1 / 1.25)}
                className="h-10 min-w-9 px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                title="Zoom out"
            >
                <CiZoomOut size={22} />
            </button>
            <span className="w-12 text-center text-sm tabular-nums">
                {Math.round(prop.size * 100)}%
            </span>
            <button
                type="button"
                onClick={() => prop.onChange(1.25)}
                className="h-10 min-w-9 px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                title="Zoom in"
            >
                <CiZoomIn size={22} />
            </button>
        </>
    );
}
