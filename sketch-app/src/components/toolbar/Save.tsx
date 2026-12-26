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
        <div className="flex items-center pl-1.5 lg:pl-2 border-l border-white/15">
            <button
                type="button"
                onClick={onClick}
                className={`h-8 px-2 lg:px-2.5 rounded cursor-pointer flex items-center justify-center transition-colors ${
                    isDirty
                        ? "save-dirty-pulse"
                        : "bg-white/10 hover:bg-white/20"
                }`}
                title={isDirty ? "Save (Unsaved changes)" : "Save"}
                aria-label="Save"
                data-dirty={isDirty}
            >
                <LuSave size={16} />
            </button>
        </div>
    );
}
