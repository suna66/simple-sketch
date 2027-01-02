import type { ReactNode } from "react";
import { BsEraserFill } from "react-icons/bs";
import { FaPencil } from "react-icons/fa6";
import {
    LuCopy,
    LuLasso,
    LuLassoSelect,
    LuPaintBucket,
    LuPipette,
    LuWandSparkles,
} from "react-icons/lu";
import type {
    LassoMode,
    PluginSummary,
    ToolType,
} from "../../worker/brush.worker";

export interface ToolSnapshot {
    tool: ToolType;
    pluginId?: string;
    lassoMode?: LassoMode;
}

/**
 * Returns true if two ToolSnapshots represent the exact same tool, plugin, and lasso mode.
 */
export function isSameToolSnapshot(
    a: ToolSnapshot,
    b: ToolSnapshot,
): boolean {
    if (a.tool !== b.tool) return false;
    if (a.tool === "brush" || a.tool === "eraser") {
        return a.pluginId === b.pluginId;
    }
    if (a.tool === "lasso") {
        return (a.lassoMode ?? "cut") === (b.lassoMode ?? "cut");
    }
    return true;
}

/**
 * Returns a human-readable label with shortcut hint for a ToolSnapshot.
 */
export function getToolSnapshotLabel(
    snapshot: ToolSnapshot,
    plugins: readonly PluginSummary[],
): string {
    if (snapshot.tool === "brush") {
        const plugin = plugins.find((p) => p.id === snapshot.pluginId);
        return `${plugin?.name ?? "Pencil"} (B)`;
    }
    if (snapshot.tool === "eraser") {
        const plugin = plugins.find((p) => p.id === snapshot.pluginId);
        return `${plugin?.name ?? "Eraser"} (E)`;
    }
    if (snapshot.tool === "lasso") {
        if (snapshot.lassoMode === "fill") return "Lasso Fill (L)";
        if (snapshot.lassoMode === "copy") return "Lasso Copy (L)";
        return "Lasso Cut / Move (L)";
    }
    if (snapshot.tool === "select") {
        return "Selection Mask (M)";
    }
    return "Bucket Fill (G)";
}

/**
 * Renders the distinct icon for any of the tool visual states.
 */
export function renderToolIcon(
    tool: ToolType | "eyedropper",
    lassoMode: LassoMode | undefined,
    size: number,
    className?: string,
): ReactNode {
    if (tool === "eyedropper") {
        return <LuPipette size={size} className={className} />;
    }
    if (tool === "brush") {
        return <FaPencil size={size} className={className} />;
    }
    if (tool === "eraser") {
        return <BsEraserFill size={size} className={className} />;
    }
    if (tool === "lasso") {
        if (lassoMode === "fill") {
            return <LuLassoSelect size={size} className={className} />;
        }
        if (lassoMode === "copy") {
            return <LuCopy size={size} className={className} />;
        }
        return <LuLasso size={size} className={className} />;
    }
    if (tool === "select") {
        return <LuWandSparkles size={size} className={className} />;
    }
    return <LuPaintBucket size={size} className={className} />;
}
