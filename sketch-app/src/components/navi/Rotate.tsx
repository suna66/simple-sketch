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
                className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Rotate Left(Shift+R)"
            >
                ↺
            </button>
            <span className="w-12 text-center">{prop.value}°</span>
            <button
                type="button"
                onClick={prop.onRightClick}
                className="min-w-10 px-3.5 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Rotate Right(R)"
            >
                ↻
            </button>
        </>
    );
}
