import { useEffect, useRef } from "react";
import type { ToolType } from "../worker/brush.worker";

const DEG_15 = Math.PI / 12;

export interface KeyboardShortcutHandlers {
    onSpaceChange: (pressed: boolean) => void;
    onUndo: () => void;
    onRedo: () => void;
    onAdjustToolSize: (delta: number) => void;
    onSelectTool: (tool: ToolType) => void;
    onCancelSelection: () => void;
    onToggleFlipX: () => void;
    onRotateBy: (deltaRad: number) => void;
    onResetView: () => void;
    onZoomCenter: (factor: number) => void;
}

/**
 * Checks whether an event target is an editable form element that should capture key input.
 */
function isEditableTarget(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
    );
}

/**
 * Registers global keyboard shortcuts for tools, brush sizing, view transforms,
 * Space-key panning, and undo/redo history.
 */
export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers): void {
    const handlersRef = useRef<KeyboardShortcutHandlers>(handlers);

    useEffect(() => {
        handlersRef.current = handlers;
    }, [handlers]);

    useEffect(() => {
        /**
         * Dispatches global keydown shortcuts unless focus is inside an editable element.
         */
        const onKeyDown = (e: KeyboardEvent): void => {
            if (isEditableTarget(e.target)) {
                return;
            }

            if (e.code === "Space") {
                e.preventDefault();
                handlersRef.current.onSpaceChange(true);
                return;
            }

            const key = e.key.toLowerCase();

            if ((e.ctrlKey || e.metaKey) && key === "z") {
                e.preventDefault();
                if (e.shiftKey) {
                    handlersRef.current.onRedo();
                } else {
                    handlersRef.current.onUndo();
                }
                return;
            }
            if ((e.ctrlKey || e.metaKey) && key === "y") {
                e.preventDefault();
                handlersRef.current.onRedo();
                return;
            }

            if (e.key === "[" || e.key === "]") {
                handlersRef.current.onAdjustToolSize(e.key === "]" ? 2 : -2);
                return;
            }

            if (e.repeat) return;

            if (e.key === "Escape") {
                handlersRef.current.onCancelSelection();
                return;
            }

            if (key === "e") {
                handlersRef.current.onSelectTool("eraser");
            } else if (key === "b") {
                handlersRef.current.onSelectTool("brush");
            } else if (key === "l") {
                handlersRef.current.onSelectTool("lasso");
            } else if (key === "h") {
                handlersRef.current.onToggleFlipX();
            } else if (key === "r") {
                handlersRef.current.onRotateBy(e.shiftKey ? -DEG_15 : DEG_15);
            } else if (key === "0") {
                handlersRef.current.onResetView();
            } else if (key === "-" || key === "+") {
                handlersRef.current.onZoomCenter(key === "+" ? 1.12 : 1 / 1.12);
            }
        };

        /**
         * Releases Space-key panning mode when Space is released.
         */
        const onKeyUp = (e: KeyboardEvent): void => {
            if (e.code === "Space") {
                if (!isEditableTarget(e.target)) {
                    e.preventDefault();
                }
                handlersRef.current.onSpaceChange(false);
            }
        };

        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
        };
    }, []);
}
