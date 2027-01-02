import { useEffect, useRef } from "react";
import type { ToolType } from "../worker/brush.worker";

const DEG_15 = Math.PI / 12;

export interface KeyboardShortcutHandlers {
    onSpaceChange: (pressed: boolean) => void;
    onAltChange: (pressed: boolean) => void;
    onShiftChange: (pressed: boolean) => void;
    onUndo: () => void;
    onRedo: () => void;
    onAdjustToolSize: (delta: number) => void;
    onSelectTool: (tool: ToolType) => void;
    onActivateEyedropper: () => void;
    onSwapPreviousTool: () => void;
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

            if (e.key === "Alt") {
                e.preventDefault();
                handlersRef.current.onAltChange(true);
                return;
            }

            if (e.key === "Shift") {
                handlersRef.current.onShiftChange(true);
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
                if (document.querySelector("dialog[open]")) {
                    return;
                }
                handlersRef.current.onCancelSelection();
                return;
            }

            if (e.ctrlKey || e.metaKey || e.altKey) {
                return;
            }

            if (key === "e") {
                handlersRef.current.onSelectTool("eraser");
            } else if (key === "b") {
                handlersRef.current.onSelectTool("brush");
            } else if (key === "l") {
                handlersRef.current.onSelectTool("lasso");
            } else if (key === "g") {
                handlersRef.current.onSelectTool("fill");
            } else if (key === "m") {
                handlersRef.current.onSelectTool("select");
            } else if (key === "i") {
                handlersRef.current.onActivateEyedropper();
            } else if (key === "q") {
                handlersRef.current.onSwapPreviousTool();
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
         * Releases Space-key panning or Alt/Option eyedropper mode on key release.
         */
        const onKeyUp = (e: KeyboardEvent): void => {
            if (e.code === "Space") {
                if (!isEditableTarget(e.target)) {
                    e.preventDefault();
                }
                handlersRef.current.onSpaceChange(false);
            } else if (e.key === "Alt") {
                handlersRef.current.onAltChange(false);
            } else if (e.key === "Shift") {
                handlersRef.current.onShiftChange(false);
            }
        };

        /**
         * Resets held modifier states when window focus is lost or the tab hides.
         */
        const resetModifiers = (): void => {
            handlersRef.current.onSpaceChange(false);
            handlersRef.current.onAltChange(false);
            handlersRef.current.onShiftChange(false);
        };

        const onVisibilityChange = (): void => {
            if (document.visibilityState === "hidden") {
                resetModifiers();
            }
        };

        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        window.addEventListener("blur", resetModifiers);
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
            window.removeEventListener("blur", resetModifiers);
            document.removeEventListener(
                "visibilitychange",
                onVisibilityChange,
            );
        };
    }, []);
}
