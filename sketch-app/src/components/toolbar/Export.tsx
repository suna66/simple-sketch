import { BsFiletypePng, BsFiletypePsd } from "react-icons/bs";
import { LuChevronDown, LuDownload } from "react-icons/lu";
import { useDropdown } from "../../hooks/useDropdown";

export interface ExportProp {
    onClick: (type: string) => void;
}

/**
 * Dropdown menu component for exporting the canvas as PNG or PSD.
 */
export default function Export(prop: ExportProp) {
    const { isOpen, toggle, close, containerRef } = useDropdown();

    /**
     * Closes the export menu and triggers export for the selected format.
     */
    const handleExport = (type: string): void => {
        close();
        prop.onClick(type);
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
                title="Export"
                aria-label="Export"
                aria-haspopup="menu"
                aria-expanded={isOpen}
            >
                <LuDownload size={20} />
                <LuChevronDown
                    size={14}
                    className={`transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
            </button>

            {isOpen && (
                <div
                    role="menu"
                    aria-label="Export Options"
                    className="absolute right-0 top-full mt-2 min-w-40 py-1 rounded bg-neutral-900 text-white border border-white/15 shadow-xl z-20"
                >
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleExport("png")}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm hover:bg-white/10 text-neutral-100 cursor-pointer"
                    >
                        <BsFiletypePng size={18} />
                        <span>Export PNG</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleExport("psd")}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm hover:bg-white/10 text-neutral-100 cursor-pointer"
                    >
                        <BsFiletypePsd size={18} />
                        <span>Export PSD</span>
                    </button>
                </div>
            )}
        </div>
    );
}
