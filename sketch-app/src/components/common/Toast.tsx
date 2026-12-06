import { LuCheck } from "react-icons/lu";
import type { SaveStatus } from "../../worker/brush.worker";

export interface ToastProps {
    status: SaveStatus | null;
    visible: boolean;
}

/**
 * Non-interactive top-right toast displaying English autosave status feedback.
 */
export default function Toast({ status, visible }: ToastProps) {
    if (!status) return null;

    const isError = status === "error";
    const message = isError ? "Failed to save" : "Saved";

    return (
        <div
            role="status"
            aria-live="polite"
            className={`fixed top-16 right-4 z-30 pointer-events-none transition-opacity duration-300 ${
                visible ? "opacity-100" : "opacity-0"
            }`}
        >
            <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded border text-xs font-mono shadow-lg ${
                    isError
                        ? "bg-red-950/90 border-red-500/40 text-red-200"
                        : "bg-neutral-950/90 border-white/15 text-neutral-100"
                }`}
            >
                {!isError && <LuCheck size={14} className="text-emerald-400" />}
                <span>{message}</span>
            </div>
        </div>
    );
}
