import { useEffect, useMemo, useRef, useState } from "react";
import { BsEraserFill } from "react-icons/bs";
import { FaPencil } from "react-icons/fa6";
import {
    LuFilePlus,
    LuFolderOpen,
    LuPuzzle,
    LuTrash2,
    LuUpload,
} from "react-icons/lu";
import type {
    PluginImportResult,
    PluginSummary,
    ProjectSummary,
} from "../../worker/brush.worker";

export interface ProjectsProps {
    currentProjectId: string;
    projects: readonly ProjectSummary[];
    plugins: readonly PluginSummary[];
    pluginImportResult: PluginImportResult | null;
    onOpen: () => void;
    onOpenPlugins: () => void;
    onNewProject: () => void;
    onLoadProject: (projectId: string) => void;
    onDeleteProject: (projectId: string) => void;
    onImportPlugin: (file: File) => void;
    onDeletePlugin: (pluginId: string) => void;
    onClearImportResult: () => void;
}

/**
 * Formats a Unix timestamp in milliseconds as a concise local date/time string.
 */
function formatSavedAt(savedAt: number): string {
    const date = new Date(savedAt);
    const yyyy = date.getFullYear();
    const MM = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `${yyyy}-${MM}-${dd} ${hh}:${mm}`;
}

/**
 * Toolbar button and modal dialog for browsing OPFS projects and managing brush/eraser plugins.
 */
export default function Projects({
    currentProjectId,
    projects,
    plugins,
    pluginImportResult,
    onOpen,
    onOpenPlugins,
    onNewProject,
    onLoadProject,
    onDeleteProject,
    onImportPlugin,
    onDeletePlugin,
    onClearImportResult,
}: ProjectsProps) {
    const dialogRef = useRef<HTMLDialogElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [activeTab, setActiveTab] = useState<"projects" | "plugins">(
        "projects",
    );
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmDeletePluginId, setConfirmDeletePluginId] = useState<
        string | null
    >(null);

    const thumbnailUrls = useMemo(() => {
        const urls = new Map<string, string>();
        for (const proj of projects) {
            if (proj.thumbnailBlob) {
                urls.set(proj.projectId, URL.createObjectURL(proj.thumbnailBlob));
            }
        }
        return urls;
    }, [projects]);

    useEffect(() => {
        return () => {
            for (const url of thumbnailUrls.values()) {
                URL.revokeObjectURL(url);
            }
        };
    }, [thumbnailUrls]);

    /**
     * Requests the latest project and plugin lists and opens the modal dialog.
     */
    const openModal = (): void => {
        setActiveTab("projects");
        setConfirmDeleteId(null);
        setConfirmDeletePluginId(null);
        onClearImportResult();
        onOpen();
        onOpenPlugins();
        dialogRef.current?.showModal();
    };

    /**
     * Closes the modal dialog and clears any pending delete confirmations.
     */
    const closeModal = (): void => {
        setConfirmDeleteId(null);
        setConfirmDeletePluginId(null);
        dialogRef.current?.close();
    };

    /**
     * Creates a new blank canvas project and closes the modal.
     */
    const handleNew = (): void => {
        onNewProject();
        closeModal();
    };

    /**
     * Loads the selected project and closes the modal.
     */
    const handleSelect = (projectId: string): void => {
        onLoadProject(projectId);
        closeModal();
    };

    /**
     * Handles two-step delete confirmation for a project card.
     */
    const handleDeleteClick = (
        e: React.MouseEvent<HTMLButtonElement>,
        projectId: string,
    ): void => {
        e.stopPropagation();
        if (confirmDeleteId === projectId) {
            setConfirmDeleteId(null);
            onDeleteProject(projectId);
        } else {
            setConfirmDeleteId(projectId);
        }
    };

    /**
     * Handles two-step delete confirmation for an external plugin row.
     */
    const handleDeletePluginClick = (pluginId: string): void => {
        if (confirmDeletePluginId === pluginId) {
            setConfirmDeletePluginId(null);
            onDeletePlugin(pluginId);
        } else {
            setConfirmDeletePluginId(pluginId);
        }
    };

    /**
     * Dispatches the selected ZIP file to the worker for plugin import.
     */
    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
        const file = e.target.files?.[0];
        if (file) {
            onImportPlugin(file);
        }
        e.target.value = "";
    };

    return (
        <div className="flex items-center">
            <button
                type="button"
                onClick={openModal}
                className="h-10 px-2.5 lg:px-3.5 rounded bg-white/10 hover:bg-white/20 cursor-pointer flex items-center justify-center"
                title="Projects"
                aria-label="Projects"
            >
                <LuFolderOpen size={20} />
            </button>

            <dialog
                ref={dialogRef}
                className="modal"
                aria-label="Projects"
                onClose={() => {
                    setConfirmDeleteId(null);
                    setConfirmDeletePluginId(null);
                }}
            >
                <div className="modal-box max-w-2xl bg-neutral-900 text-white border border-white/15 font-mono">
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
                        <div className="flex items-center gap-2" role="tablist">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "projects"}
                                onClick={() => setActiveTab("projects")}
                                className={`btn btn-sm flex items-center gap-1.5 ${
                                    activeTab === "projects"
                                        ? "bg-white/20 text-white border-white/30"
                                        : "btn-ghost text-neutral-400 hover:text-white"
                                }`}
                            >
                                <LuFolderOpen size={16} />
                                <span>Projects</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === "plugins"}
                                onClick={() => {
                                    setActiveTab("plugins");
                                    onOpenPlugins();
                                }}
                                className={`btn btn-sm flex items-center gap-1.5 ${
                                    activeTab === "plugins"
                                        ? "bg-white/20 text-white border-white/30"
                                        : "btn-ghost text-neutral-400 hover:text-white"
                                }`}
                            >
                                <LuPuzzle size={16} />
                                <span>Plugins</span>
                            </button>
                        </div>

                        <div className="flex items-center gap-2">
                            {activeTab === "projects" ? (
                                <button
                                    type="button"
                                    onClick={handleNew}
                                    className="btn btn-sm bg-sky-600 hover:bg-sky-500 text-white border-none flex items-center gap-1.5"
                                >
                                    <LuFilePlus size={16} />
                                    <span>New Canvas</span>
                                </button>
                            ) : (
                                <>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept=".zip,application/zip,application/x-zip-compressed"
                                        onChange={handleFileChange}
                                        className="hidden"
                                        aria-label="Import Plugin ZIP"
                                    />
                                    <button
                                        type="button"
                                        onClick={() =>
                                            fileInputRef.current?.click()
                                        }
                                        className="btn btn-sm bg-sky-600 hover:bg-sky-500 text-white border-none flex items-center gap-1.5"
                                    >
                                        <LuUpload size={16} />
                                        <span>Import Plugin</span>
                                    </button>
                                </>
                            )}
                            <button
                                type="button"
                                onClick={closeModal}
                                className="btn btn-sm btn-circle btn-ghost text-white/70 hover:text-white"
                                aria-label="Close"
                            >
                                ✕
                            </button>
                        </div>
                    </div>

                    {activeTab === "projects" ? (
                        <div className="mt-4 max-h-[60vh] overflow-y-auto pr-1">
                            {projects.length === 0 ? (
                                <p className="py-10 text-center text-sm text-neutral-400">
                                    No saved sketches yet. Start drawing to
                                    autosave.
                                </p>
                            ) : (
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                    {projects.map((proj) => {
                                        const isCurrent =
                                            proj.projectId === currentProjectId;
                                        const thumbUrl = thumbnailUrls.get(
                                            proj.projectId,
                                        );
                                        const isConfirming =
                                            confirmDeleteId === proj.projectId;

                                        return (
                                            <div
                                                key={proj.projectId}
                                                role="button"
                                                tabIndex={0}
                                                onClick={() =>
                                                    handleSelect(proj.projectId)
                                                }
                                                onKeyDown={(e) => {
                                                    if (
                                                        e.key === "Enter" ||
                                                        e.key === " "
                                                    ) {
                                                        e.preventDefault();
                                                        handleSelect(
                                                            proj.projectId,
                                                        );
                                                    }
                                                }}
                                                className={`group relative flex flex-col rounded border p-2 text-left transition cursor-pointer ${
                                                    isCurrent
                                                        ? "border-sky-500 bg-sky-500/10"
                                                        : "border-white/15 bg-white/5 hover:bg-white/10"
                                                }`}
                                            >
                                                <div className="relative aspect-[1200/1697] w-full overflow-hidden rounded bg-[#f8f7f3] flex items-center justify-center">
                                                    {thumbUrl ? (
                                                        <img
                                                            src={thumbUrl}
                                                            alt={proj.title}
                                                            className="w-full h-full object-contain"
                                                        />
                                                    ) : (
                                                        <span className="text-xs text-neutral-500">
                                                            No preview
                                                        </span>
                                                    )}
                                                    {isCurrent && (
                                                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-sky-600 text-[10px] font-bold text-white">
                                                            Current
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="mt-2 flex items-start justify-between gap-1.5">
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-semibold text-neutral-100 truncate">
                                                            {proj.title}
                                                        </div>
                                                        <div className="text-[11px] text-neutral-400">
                                                            {formatSavedAt(
                                                                proj.savedAt,
                                                            )}
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={(e) =>
                                                            handleDeleteClick(
                                                                e,
                                                                proj.projectId,
                                                            )
                                                        }
                                                        className={`shrink-0 px-1.5 py-1 rounded text-xs cursor-pointer flex items-center gap-1 ${
                                                            isConfirming
                                                                ? "bg-red-600 hover:bg-red-500 text-white"
                                                                : "bg-white/10 hover:bg-red-600/80 text-neutral-300 hover:text-white"
                                                        }`}
                                                        title={
                                                            isConfirming
                                                                ? "Confirm delete"
                                                                : "Delete project"
                                                        }
                                                        aria-label={
                                                            isConfirming
                                                                ? `Confirm delete ${proj.title}`
                                                                : `Delete ${proj.title}`
                                                        }
                                                    >
                                                        <LuTrash2 size={14} />
                                                        {isConfirming && (
                                                            <span>Delete?</span>
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="mt-4 max-h-[60vh] overflow-y-auto pr-1 space-y-3">
                            {pluginImportResult && (
                                <div
                                    role="status"
                                    className={`px-3 py-2 rounded text-xs border ${
                                        pluginImportResult.ok
                                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                                            : "bg-red-500/15 border-red-500/40 text-red-300"
                                    }`}
                                >
                                    {pluginImportResult.ok
                                        ? `Imported plugin "${pluginImportResult.pluginId}"`
                                        : pluginImportResult.message ??
                                          "Failed to import plugin"}
                                </div>
                            )}

                            <div className="space-y-2">
                                {plugins.map((plugin) => {
                                    const isConfirming =
                                        confirmDeletePluginId === plugin.id;
                                    return (
                                        <div
                                            key={plugin.id}
                                            className="flex items-center justify-between gap-3 rounded border border-white/15 bg-white/5 px-3 py-2.5"
                                        >
                                            <div className="flex items-center gap-3 min-w-0">
                                                <div className="w-8 h-8 rounded bg-white/10 flex items-center justify-center shrink-0 text-neutral-200">
                                                    {plugin.category ===
                                                    "brush" ? (
                                                        <FaPencil size={15} />
                                                    ) : (
                                                        <BsEraserFill
                                                            size={15}
                                                        />
                                                    )}
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-sm font-semibold text-neutral-100 truncate">
                                                            {plugin.name}
                                                        </span>
                                                        <span className="text-[11px] text-neutral-400">
                                                            v{plugin.version}
                                                        </span>
                                                        {plugin.isBuiltIn && (
                                                            <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-semibold text-neutral-300">
                                                                Built-in
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[11px] text-neutral-400 truncate">
                                                        ID: {plugin.id} ·{" "}
                                                        {plugin.category}
                                                    </div>
                                                </div>
                                            </div>

                                            {!plugin.isBuiltIn && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handleDeletePluginClick(
                                                            plugin.id,
                                                        )
                                                    }
                                                    className={`shrink-0 px-2 py-1 rounded text-xs cursor-pointer flex items-center gap-1 ${
                                                        isConfirming
                                                            ? "bg-red-600 hover:bg-red-500 text-white"
                                                            : "bg-white/10 hover:bg-red-600/80 text-neutral-300 hover:text-white"
                                                    }`}
                                                    title={
                                                        isConfirming
                                                            ? "Confirm delete plugin"
                                                            : "Delete plugin"
                                                    }
                                                    aria-label={
                                                        isConfirming
                                                            ? `Confirm delete ${plugin.name}`
                                                            : `Delete ${plugin.name}`
                                                    }
                                                >
                                                    <LuTrash2 size={14} />
                                                    {isConfirming && (
                                                        <span>Delete?</span>
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <div className="modal-action">
                        <button
                            type="button"
                            onClick={closeModal}
                            className="btn btn-sm bg-white/10 hover:bg-white/20 text-white border-white/15"
                        >
                            Close
                        </button>
                    </div>
                </div>
                <form method="dialog" className="modal-backdrop">
                    <button type="submit">close</button>
                </form>
            </dialog>
        </div>
    );
}
