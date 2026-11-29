export interface RotateProp {
    value: number;
    onLeftClick: () => void;
    onRightClick: () => void;
}

export default function Rotate(prop: RotateProp) {
    return (
        <>
            <button
                type="button"
                onClick={prop.onLeftClick}
                className="h-10 min-w-9 px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Rotate Left(Shift+R)"
            >
                ↺
            </button>
            <span className="w-11 text-center text-sm tabular-nums">
                {prop.value}°
            </span>
            <button
                type="button"
                onClick={prop.onRightClick}
                className="h-10 min-w-9 px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Rotate Right(R)"
            >
                ↻
            </button>
        </>
    );
}
