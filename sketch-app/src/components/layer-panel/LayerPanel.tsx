import {
    LuArrowDown,
    LuArrowUp,
    LuEye,
    LuEyeOff,
    LuLayers,
    LuPlus,
    LuSparkles,
    LuTrash2,
} from "react-icons/lu";
import { MAX_LAYERS, type LayerMeta } from "../../worker/brush/types";
import { useDropdown } from "../../hooks/useDropdown";

export interface LayerPanelProps {
    layers: readonly LayerMeta[];
    activeLayerId: string;
    onAddLayer: () => void;
    onOpenCleanRough: () => void;
    onDeleteLayer: (layerId: string) => void;
    onSelectLayer: (layerId: string) => void;
    onReorderLayer: (layerId: string, toIndex: number) => void;
    onSetLayerOpacity: (layerId: string, opacity: number) => void;
    onSetLayerVisible: (layerId: string, visible: boolean) => void;
}

/**
 * Top-right round button that opens a layer management popup.
 * Displays layers top-to-bottom (front-to-back) with add, select, visibility,
 * reorder, delete, and active-layer opacity controls.
 */
export default function LayerPanel({
    layers,
    activeLayerId,
    onAddLayer,
    onOpenCleanRough,
    onDeleteLayer,
    onSelectLayer,
    onReorderLayer,
    onSetLayerOpacity,
    onSetLayerVisible,
}: LayerPanelProps) {
    const { isOpen, toggle, close, containerRef } = useDropdown();

    const activeLayer =
        layers.find((l) => l.id === activeLayerId) ?? layers[0] ?? null;
    const opacityPercent = Math.round((activeLayer?.opacity ?? 1) * 100);

    // Display front-most layer at top, back-most layer at bottom
    const displayList = layers
        .map((layer, index) => ({ layer, index }))
        .reverse();

    return (
        <div ref={containerRef} className="fixed top-1.5 right-4 z-20">
            <button
                type="button"
                onClick={toggle}
                className={`h-9 w-9 rounded-full border shadow-xl flex items-center justify-center cursor-pointer transition-colors ${
                    isOpen
                        ? "bg-sky-600 border-sky-400 text-white"
                        : "bg-neutral-950/85 hover:bg-neutral-900 border-white/15 text-white"
                }`}
                title="Layers"
                aria-label="Layers"
                aria-haspopup="dialog"
                aria-expanded={isOpen}
            >
                <LuLayers size={14} />
            </button>

            {isOpen && (
                <div
                    role="dialog"
                    aria-label="Layers"
                    className="absolute right-0 top-full mt-2 w-60 max-h-[70vh] flex flex-col rounded bg-neutral-950/95 text-white text-xs font-mono border border-white/15 shadow-2xl"
                >
                    <div className="flex items-center justify-between px-2.5 py-2 border-b border-white/10">
                        <div className="flex items-center gap-1.5 text-neutral-200">
                            <LuLayers size={15} />
                            <span className="font-semibold">Layers</span>
                        </div>
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={() => {
                                    close();
                                    onOpenCleanRough();
                                }}
                                className="h-7 w-7 rounded bg-white/10 hover:bg-sky-600/70 text-sky-300 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                                title="Clean Rough Lines"
                                aria-label="Clean Rough Lines"
                            >
                                <LuSparkles size={14} />
                            </button>
                            <button
                                type="button"
                                onClick={onAddLayer}
                                disabled={layers.length >= MAX_LAYERS}
                                className="h-7 w-7 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
                                title="Add Layer"
                                aria-label="Add Layer"
                            >
                                <LuPlus size={15} />
                            </button>
                        </div>
                    </div>

                    <div className="px-2.5 py-2 border-b border-white/10 flex flex-col gap-1">
                        <div className="flex items-center justify-between text-[11px] text-neutral-300">
                            <span>Opacity</span>
                            <span className="tabular-nums">
                                {opacityPercent}%
                            </span>
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={100}
                            value={opacityPercent}
                            disabled={!activeLayer}
                            aria-label="Layer Opacity"
                            onChange={(e) => {
                                if (!activeLayer) return;
                                onSetLayerOpacity(
                                    activeLayer.id,
                                    Number(e.target.value) / 100,
                                );
                            }}
                            className="range range-xs w-full accent-sky-500 cursor-pointer"
                        />
                    </div>

                    <ul
                        className="flex-1 overflow-y-auto p-1.5 space-y-1"
                        role="listbox"
                        aria-label="Layer List"
                    >
                        {displayList.map(({ layer, index }) => {
                            const isActive = layer.id === activeLayerId;
                            const canMoveUp = index < layers.length - 1;
                            const canMoveDown = index > 0;
                            const canDelete = layers.length > 1;

                            return (
                                <li
                                    key={layer.id}
                                    role="option"
                                    aria-selected={isActive}
                                    data-layer-id={layer.id}
                                    onClick={() => onSelectLayer(layer.id)}
                                    className={`flex items-center gap-1 px-1.5 py-1.5 rounded border cursor-pointer transition-colors ${
                                        isActive
                                            ? "bg-sky-600/25 border-sky-400/60"
                                            : "bg-white/5 border-transparent hover:bg-white/10"
                                    }`}
                                >
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onSetLayerVisible(
                                                layer.id,
                                                !layer.visible,
                                            );
                                        }}
                                        className="h-6 w-6 shrink-0 rounded hover:bg-white/15 flex items-center justify-center cursor-pointer text-neutral-200"
                                        title={
                                            layer.visible
                                                ? "Hide Layer"
                                                : "Show Layer"
                                        }
                                        aria-label={
                                            layer.visible
                                                ? "Hide Layer"
                                                : "Show Layer"
                                        }
                                    >
                                        {layer.visible ? (
                                            <LuEye size={13} />
                                        ) : (
                                            <LuEyeOff
                                                size={13}
                                                className="text-neutral-500"
                                            />
                                        )}
                                    </button>

                                    <span
                                        className={`flex-1 truncate ${
                                            layer.visible
                                                ? "text-neutral-100"
                                                : "text-neutral-500 line-through"
                                        }`}
                                        title={layer.name}
                                    >
                                        {layer.name}
                                    </span>

                                    <span className="text-[10px] text-neutral-400 tabular-nums shrink-0 mr-0.5">
                                        {Math.round(layer.opacity * 100)}%
                                    </span>

                                    <button
                                        type="button"
                                        disabled={!canMoveUp}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onReorderLayer(layer.id, index + 1);
                                        }}
                                        className="h-6 w-5 shrink-0 rounded hover:bg-white/15 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
                                        title="Move Layer Up"
                                        aria-label="Move Layer Up"
                                    >
                                        <LuArrowUp size={12} />
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!canMoveDown}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onReorderLayer(layer.id, index - 1);
                                        }}
                                        className="h-6 w-5 shrink-0 rounded hover:bg-white/15 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
                                        title="Move Layer Down"
                                        aria-label="Move Layer Down"
                                    >
                                        <LuArrowDown size={12} />
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!canDelete}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onDeleteLayer(layer.id);
                                        }}
                                        className="h-6 w-5 shrink-0 rounded hover:bg-red-500/30 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer text-neutral-300 hover:text-red-300"
                                        title="Delete Layer"
                                        aria-label="Delete Layer"
                                    >
                                        <LuTrash2 size={12} />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}
        </div>
    );
}
