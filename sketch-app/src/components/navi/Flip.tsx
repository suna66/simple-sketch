import { RiFlipHorizontalFill } from "react-icons/ri";

export interface FlipProps {
    state: boolean;
    onClick: () => void;
}

export default function Zoom(prop: FlipProps) {
    return (
        <>
            <button
                type="button"
                onClick={prop.onClick}
                className={`px-4 py-2 rounded cursor-pointer ${
                    prop.state
                        ? "bg-sky-600 text-white"
                        : "bg-white/10 hover:bg-white/20"
                }`}
                title="Flip (H)"
            >
                <RiFlipHorizontalFill size="24" />
            </button>
        </>
    );
}
