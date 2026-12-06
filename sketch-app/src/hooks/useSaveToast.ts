import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveStatus } from "../worker/brush.worker";

const DEFAULT_TOAST_DISPLAY_MS = 1800;

export interface UseSaveToastResult {
    toastStatus: SaveStatus | null;
    toastVisible: boolean;
    showToast: (status: SaveStatus) => void;
}

/**
 * Manages autosave toast status, visibility, and auto-dismiss timer cleanup.
 */
export function useSaveToast(
    displayMs = DEFAULT_TOAST_DISPLAY_MS,
): UseSaveToastResult {
    const [toastStatus, setToastStatus] = useState<SaveStatus | null>(null);
    const [toastVisible, setToastVisible] = useState<boolean>(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    /**
     * Displays a toast for the given save status and resets the auto-hide timer.
     */
    const showToast = useCallback(
        (status: SaveStatus): void => {
            setToastStatus(status);
            setToastVisible(true);
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current);
            }
            timerRef.current = setTimeout(() => {
                setToastVisible(false);
                timerRef.current = null;
            }, displayMs);
        },
        [displayMs],
    );

    useEffect(() => {
        return () => {
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
    }, []);

    return { toastStatus, toastVisible, showToast };
}
