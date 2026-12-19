export interface ZoomProps {
    size: number;
    onChange: (size: number) => void;
}

/**
 * Toolbar controls for zooming in/out and displaying the current zoom percentage.
 */
export default function Zoom(prop: ZoomProps) {
    return (
        <div className="input w-fit flex items-center text-black gap-2 select-none">
            <span className="w-10 text-right tabular-nums">
                {Math.round(prop.size * 100)}%
            </span>
            <div className="flex flex-col">
                <button
                    type="button"
                    onClick={() => prop.onChange(1.25)}
                    className="leading-none text-[10px] hover:opacity-70"
                    aria-label="+"
                >
                    ▲
                </button>
                <button
                    type="button"
                    onClick={() => prop.onChange(1 / 1.25)}
                    className="leading-none text-[10px] hover:opacity-70"
                    aria-label="-"
                >
                    ▼
                </button>
            </div>
        </div>
    );
}
