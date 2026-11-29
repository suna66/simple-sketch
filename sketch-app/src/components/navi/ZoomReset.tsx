import { TbZoomReset } from "react-icons/tb";

export interface ZoomResetProp {
    onClick: () => void;
}

export default function ZoomReset(prop: ZoomResetProp) {
    return (
        <>
            <button
                type="button"
                onClick={prop.onClick}
                className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Reset View (0)"
            >
                <TbZoomReset size="24" />
            </button>
        </>
    );
}
