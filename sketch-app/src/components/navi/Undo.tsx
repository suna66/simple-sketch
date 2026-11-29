import { IoIosUndo } from "react-icons/io";
import { IoIosRedo } from "react-icons/io";

export interface UndoProp {
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
}

export default function Undo(prop: UndoProp) {
    return (
        <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
            <button
                type="button"
                disabled={!prop.canUndo}
                onClick={prop.onUndo}
                className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Undo (Ctrl+Z)"
            >
                <IoIosUndo size="24" />
            </button>
            <button
                type="button"
                disabled={!prop.canRedo}
                onClick={prop.onRedo}
                className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            >
                <IoIosRedo size="24" />
            </button>
        </div>
    );
}
