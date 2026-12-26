export interface ZoomProps {
    size: number;
    onChange: (size: number) => void;
}

/**
 * Toolbar controls for zooming in/out and displaying the current zoom percentage.
 */
export default function Zoom(prop: ZoomProps) {
    return (
        <div className="h-8 px-2 rounded border border-neutral-300 bg-white text-black w-fit flex items-center gap-1.5 select-none text-xs">
            <span className="w-9 text-right tabular-nums">
                {Math.round(prop.size * 100)}%
            </span>
            <div className="flex flex-col">
                <button
                    type="button"
                    onClick={() => prop.onChange(1.25)}
                    className="leading-none text-[9px] hover:opacity-70 cursor-pointer"
                    aria-label="+"
                >
                    ▲
                </button>
                <button
                    type="button"
                    onClick={() => prop.onChange(1 / 1.25)}
                    className="leading-none text-[9px] hover:opacity-70 cursor-pointer"
                    aria-label="-"
                >
                    ▼
                </button>
            </div>
        </div>
    );
}
