import { LuSave } from "react-icons/lu";

export interface SaveProps {
    isDirty?: boolean;
    onClick: () => void;
}

/**
 * Toolbar button that manually saves the active project to OPFS.
 * Pulses slowly between blue and gray when there are unsaved changes.
 */
export default function Save({ isDirty = false, onClick }: SaveProps) {
    return (
        <div className="flex items-center pl-2 lg:pl-3 border-l border-white/15">
            <button
                type="button"
                onClick={onClick}
                className={`h-10 px-2.5 lg:px-3 rounded cursor-pointer flex items-center justify-center transition-colors ${
                    isDirty
                        ? "save-dirty-pulse"
                        : "bg-white/10 hover:bg-white/20"
                }`}
                title={isDirty ? "Save (Unsaved changes)" : "Save"}
                aria-label="Save"
                data-dirty={isDirty}
            >
                <LuSave size={20} />
            </button>
        </div>
    );
}
