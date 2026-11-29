import { CiZoomIn } from "react-icons/ci";
import { CiZoomOut } from "react-icons/ci";

export interface ZoomProps {
    size: number;
    onChange: (size: number) => void;
}

export default function Zoom(prop: ZoomProps) {
    return (
        <>
            <button
                type="button"
                onClick={() => prop.onChange(1 / 1.25)}
                className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Zoom out"
            >
                <CiZoomOut size="24" />
            </button>
            <span className="w-14 text-center">
                {Math.round(prop.size * 100)}%
            </span>
            <button
                type="button"
                onClick={() => prop.onChange(1.25)}
                className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Zoom in"
            >
                <CiZoomIn size="24" />
            </button>
        </>
    );
}
