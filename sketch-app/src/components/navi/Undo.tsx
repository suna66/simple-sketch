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
        <div className="flex items-center gap-1.5 lg:gap-2 pl-2 lg:pl-3 border-l border-white/15">
            <button
                type="button"
                disabled={!prop.canUndo}
                onClick={prop.onUndo}
                className="h-10 px-2.5 lg:px-3.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
                title="Undo (Ctrl+Z)"
            >
                <IoIosUndo size={20} />
            </button>
            <button
                type="button"
                disabled={!prop.canRedo}
                onClick={prop.onRedo}
                className="h-10 px-2.5 lg:px-3.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
                title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            >
                <IoIosRedo size={20} />
            </button>
        </div>
    );
}
