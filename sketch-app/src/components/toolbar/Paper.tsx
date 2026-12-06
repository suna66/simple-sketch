import type { IconType } from "react-icons";
import {
    LuCheck,
    LuChevronDown,
    LuGrid3X3,
    LuRows4,
    LuSquare,
} from "react-icons/lu";
import type { PaperType } from "../../worker/brush.worker";
import { useDropdown } from "../../hooks/useDropdown";

interface PaperOption {
    readonly type: PaperType;
    readonly label: string;
    readonly Icon: IconType;
}

const PAPER_OPTIONS: readonly PaperOption[] = [
    { type: "plain", label: "Plain", Icon: LuSquare },
    { type: "grid", label: "Grid", Icon: LuGrid3X3 },
    { type: "ruled", label: "Ruled", Icon: LuRows4 },
];

export interface PaperProps {
    value: PaperType;
    onChange: (paperType: PaperType) => void;
}

/**
 * Dropdown menu component for switching the canvas paper background pattern.
 */
export default function Paper({ value, onChange }: PaperProps) {
    const { isOpen, toggle, close, containerRef } = useDropdown();

    const activeOption =
        PAPER_OPTIONS.find((opt) => opt.type === value) ?? PAPER_OPTIONS[0];
    const ActiveIcon = activeOption.Icon;

    /**
     * Closes the paper menu and applies the newly selected paper pattern.
     */
    const handleSelect = (nextType: PaperType): void => {
        close();
        if (nextType !== value) {
            onChange(nextType);
        }
    };

    return (
        <div
            ref={containerRef}
            className="relative flex items-center pl-2 lg:pl-3 border-l border-white/15"
        >
            <button
                type="button"
                onClick={toggle}
                className="h-10 flex items-center gap-1.5 px-2.5 lg:px-3 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title={`Paper Background: ${activeOption.label}`}
                aria-label="Paper Background"
                aria-haspopup="menu"
                aria-expanded={isOpen}
            >
                <ActiveIcon size={20} />
                <LuChevronDown
                    size={14}
                    className={`transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
            </button>

            {isOpen && (
                <div
                    role="menu"
                    aria-label="Paper Background Options"
                    className="absolute left-2 lg:left-3 top-full mt-2 min-w-36 py-1 rounded bg-neutral-900 text-white border border-white/15 shadow-xl z-20"
                >
                    {PAPER_OPTIONS.map(({ type, label, Icon }) => {
                        const isSelected = type === value;
                        return (
                            <button
                                key={type}
                                type="button"
                                role="menuitemradio"
                                aria-checked={isSelected}
                                onClick={() => handleSelect(type)}
                                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2 text-sm cursor-pointer ${
                                    isSelected
                                        ? "bg-sky-600/25 text-sky-300"
                                        : "hover:bg-white/10 text-neutral-100"
                                }`}
                            >
                                <span className="flex items-center gap-2.5">
                                    <Icon size={18} />
                                    <span>{label}</span>
                                </span>
                                {isSelected && <LuCheck size={16} />}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
