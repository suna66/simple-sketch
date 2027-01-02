import { useRef } from "react";
import { IoIosHelpCircleOutline } from "react-icons/io";
import { FaGithub } from "react-icons/fa6";

const GITHUB_REPO_URL = "https://github.com/suna66/simple-sketch";

interface ShortcutItem {
    combos: string[][];
    description: string;
}

interface ShortcutSection {
    title: string;
    items: ShortcutItem[];
}

const SHORTCUT_SECTIONS: ShortcutSection[] = [
    {
        title: "Tools & Brush",
        items: [
            { combos: [["B"]], description: "Brush tool" },
            { combos: [["E"]], description: "Eraser tool" },
            { combos: [["L"]], description: "Lasso tool" },
            { combos: [["M"]], description: "Selection mask (drag / tap)" },
            { combos: [["G"]], description: "Bucket fill (gap close)" },
            { combos: [["Q"]], description: "Swap to previous tool" },
            { combos: [["Esc"]], description: "Cancel selection" },
            {
                combos: [
                    ["I"],
                    ["Alt", "Click"],
                    ["Option", "Click"],
                ],
                description: "Eyedropper (pick color)",
            },
            { combos: [["["], ["]"]], description: "Decrease / Increase size" },
        ],
    },
    {
        title: "Canvas & View",
        items: [
            { combos: [["Space", "Drag"], ["Middle Click", "Drag"]], description: "Pan canvas" },
            { combos: [["Wheel"]], description: "Zoom at cursor" },
            { combos: [["+"], ["-"]], description: "Zoom in / out" },
            { combos: [["R"]], description: "Rotate right (+15°)" },
            { combos: [["Shift", "R"]], description: "Rotate left (-15°)" },
            { combos: [["H"]], description: "Flip horizontal" },
            { combos: [["0"]], description: "Reset view" },
        ],
    },
    {
        title: "History",
        items: [
            { combos: [["Ctrl", "Z"]], description: "Undo" },
            { combos: [["Ctrl", "Y"], ["Ctrl", "Shift", "Z"]], description: "Redo" },
        ],
    },
];

/**
 * Toolbar button and modal dialog displaying available keyboard shortcuts.
 */
export default function Help() {
    const dialogRef = useRef<HTMLDialogElement | null>(null);

    /**
     * Opens the keyboard shortcuts modal dialog.
     */
    const openModal = (): void => {
        dialogRef.current?.showModal();
    };

    return (
        <div className="flex items-center pl-1.5 lg:pl-2 border-l border-white/15">
            <button
                type="button"
                onClick={openModal}
                className="h-8 px-2 lg:px-2.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                title="Keyboard Shortcuts"
                aria-label="Keyboard Shortcuts"
            >
                <IoIosHelpCircleOutline size={16} />
            </button>

            <dialog ref={dialogRef} className="modal">
                <div className="modal-box max-w-lg bg-neutral-900 text-white border border-white/15 font-mono">
                    <div className="flex items-center justify-between pb-3 border-b border-white/10">
                        <h3 className="text-lg font-bold flex items-center gap-2">
                            <IoIosHelpCircleOutline size="22" />
                            <span>Keyboard Shortcuts</span>
                        </h3>
                        <form method="dialog">
                            <button
                                type="submit"
                                className="btn btn-sm btn-circle btn-ghost text-white/70 hover:text-white"
                                aria-label="Close"
                            >
                                ✕
                            </button>
                        </form>
                    </div>

                    <div className="mt-4 space-y-5 text-sm">
                        {SHORTCUT_SECTIONS.map((section) => (
                            <div key={section.title}>
                                <h4 className="text-xs uppercase tracking-wider text-neutral-400 mb-2">
                                    {section.title}
                                </h4>
                                <ul className="space-y-2">
                                    {section.items.map((item) => (
                                        <li
                                            key={`${section.title}-${item.description}`}
                                            className="flex items-center justify-between gap-4"
                                        >
                                            <span className="text-neutral-200">
                                                {item.description}
                                            </span>
                                            <span className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                                {item.combos.map((combo, comboIdx) => (
                                                    <span
                                                        key={combo.join("+")}
                                                        className="flex items-center gap-1"
                                                    >
                                                        {comboIdx > 0 && (
                                                            <span className="text-neutral-500 px-0.5">
                                                                /
                                                            </span>
                                                        )}
                                                        {combo.map((k, keyIdx) => (
                                                            <span
                                                                key={`${k}-${keyIdx}`}
                                                                className="flex items-center gap-1"
                                                            >
                                                                {keyIdx > 0 && (
                                                                    <span className="text-neutral-500">
                                                                        +
                                                                    </span>
                                                                )}
                                                                <kbd className="kbd kbd-sm bg-neutral-800 text-neutral-100 border-white/20">
                                                                    {k}
                                                                </kbd>
                                                            </span>
                                                        ))}
                                                    </span>
                                                ))}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>

                    <div className="modal-action items-center justify-between pt-3 border-t border-white/10">
                        <a
                            href={GITHUB_REPO_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 text-xs text-neutral-300 hover:text-white underline-offset-2 hover:underline"
                        >
                            <FaGithub size={16} />
                            <span>GitHub (suna66/simple-sketch)</span>
                        </a>
                        <form method="dialog">
                            <button
                                type="submit"
                                className="btn btn-sm bg-white/10 hover:bg-white/20 text-white border-white/15"
                            >
                                Close
                            </button>
                        </form>
                    </div>
                </div>
                <form method="dialog" className="modal-backdrop">
                    <button type="submit">close</button>
                </form>
            </dialog>
        </div>
    );
}
