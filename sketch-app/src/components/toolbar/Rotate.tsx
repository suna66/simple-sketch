export interface RotateProp {
    value: number;
    onLeftClick: () => void;
    onRightClick: () => void;
}

/**
 * Toolbar controls for rotating the canvas in 15-degree increments and displaying the current angle.
 */
export default function Rotate(prop: RotateProp) {
    return (
        <>
            <button
                type="button"
                onClick={prop.onLeftClick}
                className="h-8 min-w-8 px-2 btn-ghost rounded bg-white/10 hover:bg-white/20 cursor-pointer text-sm"
                title="Rotate Left(Shift+R)"
            >
                ↺
            </button>
            {/* <span className="w-11 text-center text-sm tabular-nums">
                {prop.value}°
            </span> */}
            <button
                type="button"
                onClick={prop.onRightClick}
                className="h-8 min-w-8 px-2 btn-ghost rounded bg-white/10 hover:bg-white/20 cursor-pointer text-sm"
                title="Rotate Right(R)"
            >
                ↻
            </button>
        </>
    );
}
