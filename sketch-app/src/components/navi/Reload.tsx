import { IoReload } from "react-icons/io5";

export interface ReloadProps {
        onClick: () => void;
}


/**
 * Toolbar button that clears the current drawing layer.
 */
export default function Reload({ onClick }: ReloadProps) {
    return (
        <div className="flex items-center pl-2 lg:pl-3 border-l border-white/15">
            <button
                type="button"
                onClick={onClick}
                className="h-10 px-2.5 lg:px-3.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                title="Reload"
            >
                <IoReload size={20} />
            </button>
        </div>
    );
}