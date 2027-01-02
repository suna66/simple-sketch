import { useEffect, useRef, useState } from "react";
import { LuSparkles, LuX } from "react-icons/lu";
import {
    CLEAN_ROUGH_PRESETS,
    MAX_LAYERS,
    type CleanRoughOptions,
    type CleanRoughPreset,
} from "../../worker/brush/types";

export interface CleanRoughPreviewState {
    requestId: number;
    blob: Blob | null;
    hasLines: boolean;
    usedSelectionMask: boolean;
}

export interface CleanRoughAppliedState {
    requestId: number;
    ok: boolean;
    reason?: "empty" | "maxLayers";
}

export interface CleanRoughModalProps {
    isOpen: boolean;
    activeLayerName: string;
    layersCount: number;
    hasSelectionMask: boolean;
    previewResult: CleanRoughPreviewState | null;
    appliedResult: CleanRoughAppliedState | null;
    onClose: () => void;
    onRequestPreview: (options: CleanRoughOptions, requestId: number) => void;
    onApply: (options: CleanRoughOptions, requestId: number) => void;
}

const PRESET_LIST: ReadonlyArray<{
    id: CleanRoughPreset;
    label: string;
}> = [
    { id: "light", label: "Light" },
    { id: "medium", label: "Medium" },
    { id: "strong", label: "Strong" },
];

/**
 * Checks whether the given options match one of the built-in presets.
 */
function detectPreset(options: CleanRoughOptions): CleanRoughPreset | null {
    for (const preset of PRESET_LIST) {
        const ref = CLEAN_ROUGH_PRESETS[preset.id];
        if (
            Math.abs(options.threshold - ref.threshold) < 1e-3 &&
            options.mergeRadius === ref.mergeRadius &&
            options.pruneLength === ref.pruneLength &&
            Math.abs(options.weightScale - ref.weightScale) < 1e-3
        ) {
            return preset.id;
        }
    }
    return null;
}

/**
 * Modal dialog for pure-algorithm rough line cleanup with Light/Medium/Strong presets,
 * adjustable sliders, live comparison preview, and non-destructive Apply workflow.
 */
export default function CleanRoughModal({
    isOpen,
    activeLayerName,
    layersCount,
    hasSelectionMask,
    previewResult,
    appliedResult,
    onClose,
    onRequestPreview,
    onApply,
}: CleanRoughModalProps) {
    const [options, setOptions] = useState<CleanRoughOptions>({
        ...CLEAN_ROUGH_PRESETS.medium,
    });
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [hasLines, setHasLines] = useState(false);
    const [usedSelectionMask, setUsedSelectionMask] = useState(false);
    const [isLoadingPreview, setIsLoadingPreview] = useState(false);
    const [isApplying, setIsApplying] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const requestIdRef = useRef(0);
    const latestPreviewReqIdRef = useRef(0);
    const latestApplyReqIdRef = useRef(0);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const previewUrlRef = useRef<string | null>(null);
    const onRequestPreviewRef = useRef(onRequestPreview);
    const onCloseRef = useRef(onClose);

    useEffect(() => {
        onRequestPreviewRef.current = onRequestPreview;
        onCloseRef.current = onClose;
    }, [onRequestPreview, onClose]);

    const clearDebounce = (): void => {
        if (debounceTimerRef.current !== null) {
            clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = null;
        }
    };

    const revokePreviewUrl = (): void => {
        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }
        setPreviewUrl(null);
    };

    const dispatchPreview = (nextOptions: CleanRoughOptions): void => {
        clearDebounce();
        const nextId = ++requestIdRef.current;
        latestPreviewReqIdRef.current = nextId;
        setIsLoadingPreview(true);
        setErrorMessage(null);
        onRequestPreviewRef.current(nextOptions, nextId);
    };

    // Trigger initial preview when modal opens; clean up ObjectURL & timers when closing
    useEffect(() => {
        if (!isOpen) {
            clearDebounce();
            revokePreviewUrl();
            setIsLoadingPreview(false);
            setIsApplying(false);
            setErrorMessage(null);
            return;
        }
        setIsApplying(false);
        setErrorMessage(null);
        const nextId = ++requestIdRef.current;
        latestPreviewReqIdRef.current = nextId;
        setIsLoadingPreview(true);
        onRequestPreviewRef.current(options, nextId);

        const onKeyDown = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopImmediatePropagation();
                onCloseRef.current();
            }
        };
        window.addEventListener("keydown", onKeyDown, { capture: true });
        return () => {
            clearDebounce();
            window.removeEventListener("keydown", onKeyDown, { capture: true });
        };
        // Intentionally run on open/close transitions using the current options snapshot
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    // Revoke any active preview ObjectURL on unmount
    useEffect(() => {
        return () => {
            clearDebounce();
            if (previewUrlRef.current) {
                URL.revokeObjectURL(previewUrlRef.current);
                previewUrlRef.current = null;
            }
        };
    }, []);

    // Handle preview responses from Worker
    useEffect(() => {
        if (!isOpen || !previewResult) return;
        if (previewResult.requestId !== latestPreviewReqIdRef.current) return;

        setIsLoadingPreview(false);
        setHasLines(previewResult.hasLines);
        setUsedSelectionMask(previewResult.usedSelectionMask);

        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = null;
        }
        if (previewResult.blob) {
            const url = URL.createObjectURL(previewResult.blob);
            previewUrlRef.current = url;
            setPreviewUrl(url);
        } else {
            setPreviewUrl(null);
        }
    }, [isOpen, previewResult]);

    // Handle apply responses from Worker
    useEffect(() => {
        if (!isOpen || !appliedResult) return;
        if (appliedResult.requestId !== latestApplyReqIdRef.current) return;

        setIsApplying(false);
        if (appliedResult.ok) {
            onCloseRef.current();
            return;
        }
        if (appliedResult.reason === "maxLayers") {
            setErrorMessage(
                `Layer limit (${MAX_LAYERS}) reached. Delete a layer before applying.`,
            );
        } else {
            setErrorMessage("No lines remaining to output with these settings.");
        }
    }, [isOpen, appliedResult]);

    if (!isOpen) return null;

    const isMaxLayers = layersCount >= MAX_LAYERS;
    const activePreset = detectPreset(options);

    const handleSelectPreset = (preset: CleanRoughPreset): void => {
        const nextOptions = { ...CLEAN_ROUGH_PRESETS[preset] };
        setOptions(nextOptions);
        dispatchPreview(nextOptions);
    };

    const handleSliderChange = (
        partial: Partial<CleanRoughOptions>,
    ): void => {
        const nextOptions: CleanRoughOptions = { ...options, ...partial };
        setOptions(nextOptions);
        clearDebounce();
        debounceTimerRef.current = setTimeout(() => {
            debounceTimerRef.current = null;
            dispatchPreview(nextOptions);
        }, 180);
    };

    const handleApplyClick = (): void => {
        if (isLoadingPreview || isApplying || !hasLines || isMaxLayers) return;
        const nextId = ++requestIdRef.current;
        latestApplyReqIdRef.current = nextId;
        setIsApplying(true);
        setErrorMessage(null);
        onApply(options, nextId);
    };

    return (
        <dialog
            open
            role="dialog"
            aria-label="Clean Rough"
            className="modal modal-open"
        >
            <div className="modal-box max-w-2xl bg-neutral-900 text-white border border-white/15 font-mono p-4">
                <div className="flex items-center justify-between pb-3 border-b border-white/10">
                    <div className="flex items-center gap-2 min-w-0">
                        <LuSparkles size={18} className="text-sky-400 shrink-0" />
                        <h3 className="text-base font-bold truncate">
                            Clean Rough Lines
                        </h3>
                        <span className="text-xs text-neutral-400 truncate">
                            ({activeLayerName})
                        </span>
                        {(hasSelectionMask || usedSelectionMask) && (
                            <span
                                data-selection-scoped="true"
                                className="px-1.5 py-0.5 rounded text-[10px] bg-sky-600/30 border border-sky-400/40 text-sky-200 shrink-0"
                            >
                                Selection Only
                            </span>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close Clean Rough"
                        className="btn btn-sm btn-circle btn-ghost text-white/70 hover:text-white"
                    >
                        <LuX size={16} />
                    </button>
                </div>

                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    {/* Preview pane */}
                    <div className="relative rounded border border-white/15 bg-neutral-950 flex items-center justify-center min-h-[240px] max-h-[50dvh] overflow-hidden p-2">
                        {previewUrl ? (
                            <img
                                src={previewUrl}
                                alt="Clean Rough Preview"
                                data-clean-rough-preview="true"
                                className="max-h-[46dvh] w-auto object-contain rounded-sm shadow"
                            />
                        ) : (
                            <span className="text-xs text-neutral-500">
                                Preparing preview...
                            </span>
                        )}

                        {(isLoadingPreview || isApplying) && (
                            <div
                                data-clean-rough-loading="true"
                                className="absolute inset-0 bg-neutral-950/65 flex flex-col items-center justify-center gap-2 text-xs text-sky-200"
                            >
                                <span className="loading loading-spinner loading-sm text-sky-400" />
                                <span>Cleaning...</span>
                            </div>
                        )}
                    </div>

                    {/* Controls pane */}
                    <div className="space-y-3 text-xs">
                        <div>
                            <div className="text-neutral-400 mb-1.5">
                                Preset
                            </div>
                            <div
                                role="group"
                                aria-label="Clean Rough Presets"
                                className="grid grid-cols-3 gap-1.5"
                            >
                                {PRESET_LIST.map((preset) => (
                                    <button
                                        key={preset.id}
                                        type="button"
                                        data-preset={preset.id}
                                        aria-pressed={activePreset === preset.id}
                                        onClick={() =>
                                            handleSelectPreset(preset.id)
                                        }
                                        className={`py-1.5 rounded border cursor-pointer transition ${
                                            activePreset === preset.id
                                                ? "bg-sky-600 border-sky-400 text-white"
                                                : "bg-white/5 border-white/15 hover:bg-white/15 text-neutral-200"
                                        }`}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-2.5 pt-1">
                            <label className="block">
                                <div className="flex justify-between text-neutral-300 mb-1">
                                    <span>Thin Line Cutoff</span>
                                    <span className="tabular-nums">
                                        {Math.round(options.threshold * 100)}%
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    aria-label="Thin Line Cutoff"
                                    min={10}
                                    max={75}
                                    step={1}
                                    value={Math.round(options.threshold * 100)}
                                    onChange={(e) =>
                                        handleSliderChange({
                                            threshold:
                                                Number(e.target.value) / 100,
                                        })
                                    }
                                    className="range range-xs w-full accent-sky-500 cursor-pointer"
                                />
                            </label>

                            <label className="block">
                                <div className="flex justify-between text-neutral-300 mb-1">
                                    <span>Merge Strays</span>
                                    <span className="tabular-nums">
                                        {options.mergeRadius}px
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    aria-label="Merge Strays"
                                    min={0}
                                    max={4}
                                    step={1}
                                    value={options.mergeRadius}
                                    onChange={(e) =>
                                        handleSliderChange({
                                            mergeRadius: Number(e.target.value),
                                        })
                                    }
                                    className="range range-xs w-full accent-sky-500 cursor-pointer"
                                />
                            </label>

                            <label className="block">
                                <div className="flex justify-between text-neutral-300 mb-1">
                                    <span>Prune Spurs</span>
                                    <span className="tabular-nums">
                                        {options.pruneLength}px
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    aria-label="Prune Spurs"
                                    min={0}
                                    max={36}
                                    step={1}
                                    value={options.pruneLength}
                                    onChange={(e) =>
                                        handleSliderChange({
                                            pruneLength: Number(e.target.value),
                                        })
                                    }
                                    className="range range-xs w-full accent-sky-500 cursor-pointer"
                                />
                            </label>

                            <label className="block">
                                <div className="flex justify-between text-neutral-300 mb-1">
                                    <span>Line Weight</span>
                                    <span className="tabular-nums">
                                        {options.weightScale.toFixed(2)}x
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    aria-label="Line Weight"
                                    min={50}
                                    max={200}
                                    step={5}
                                    value={Math.round(
                                        options.weightScale * 100,
                                    )}
                                    onChange={(e) =>
                                        handleSliderChange({
                                            weightScale:
                                                Number(e.target.value) / 100,
                                        })
                                    }
                                    className="range range-xs w-full accent-sky-500 cursor-pointer"
                                />
                            </label>
                        </div>

                        <p className="text-[11px] text-neutral-400 leading-relaxed pt-1 border-t border-white/10">
                            Outputs cleaned lines onto a new &quot;Clean&quot;
                            layer above and lowers the rough layer opacity to
                            25%.
                        </p>

                        {!isLoadingPreview && !hasLines && (
                            <div
                                data-clean-rough-empty="true"
                                className="rounded bg-amber-500/15 border border-amber-400/30 px-2.5 py-1.5 text-[11px] text-amber-200"
                            >
                                No lines detected on the active layer for the
                                current settings.
                            </div>
                        )}

                        {(isMaxLayers || errorMessage) && (
                            <div
                                data-clean-rough-error="true"
                                className="rounded bg-red-500/15 border border-red-400/30 px-2.5 py-1.5 text-[11px] text-red-200"
                            >
                                {errorMessage ??
                                    `Layer limit (${MAX_LAYERS}) reached. Delete a layer before applying.`}
                            </div>
                        )}
                    </div>
                </div>

                <div className="modal-action mt-4 pt-3 border-t border-white/10">
                    <button
                        type="button"
                        onClick={onClose}
                        className="btn btn-sm bg-white/10 hover:bg-white/20 text-white border-white/15"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleApplyClick}
                        disabled={
                            isLoadingPreview ||
                            isApplying ||
                            !hasLines ||
                            isMaxLayers
                        }
                        aria-label="Apply Clean Rough"
                        className="btn btn-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white border-sky-400"
                    >
                        {isApplying ? "Cleaning..." : "Apply"}
                    </button>
                </div>
            </div>
            <div className="modal-backdrop" onClick={onClose} />
        </dialog>
    );
}
