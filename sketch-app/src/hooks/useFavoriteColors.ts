import { useCallback, useEffect, useRef, useState } from "react";

export const FAVORITE_COLOR_SLOT_COUNT = 20;
export const FAVORITE_COLORS_STORAGE_KEY = "simple-sketch:favorite-colors:v1";

export const DEFAULT_PRESET_HEXES: readonly string[] = [
    "#222226",
    "#404044",
    "#66666c",
    "#8e8e93",
    "#b8b8be",
    "#e5e5ea",
    "#5c4033",
    "#8b5a2b",
    "#b54534",
    "#cc3322",
    "#d97706",
    "#2f6f4e",
    "#2563eb",
    "#4f46e5",
];

export interface FavoriteColor {
    hex: string;
    alpha: number;
}

export type FavoriteColorSlots = Array<FavoriteColor | null>;

export interface AddFavoriteResult {
    status: "added" | "duplicate" | "full" | "invalid";
    slotIndex: number;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Normalizes and validates a candidate hex color and alpha [0, 1] pair.
 */
export function normalizeFavoriteColor(
    hex: unknown,
    alpha: unknown,
): FavoriteColor | null {
    if (typeof hex !== "string" || !HEX_COLOR_RE.test(hex)) {
        return null;
    }
    if (
        typeof alpha !== "number" ||
        !Number.isFinite(alpha) ||
        alpha < 0 ||
        alpha > 1
    ) {
        return null;
    }
    return {
        hex: hex.toLowerCase(),
        alpha: Math.round(alpha * 100) / 100,
    };
}

/**
 * Returns true if two FavoriteColor values match in RGB hex and 2-decimal alpha.
 */
export function isSameFavoriteColor(
    a: FavoriteColor,
    b: FavoriteColor,
): boolean {
    return (
        a.hex.toLowerCase() === b.hex.toLowerCase() &&
        Math.round(a.alpha * 100) === Math.round(b.alpha * 100)
    );
}

/**
 * Builds the default 20-slot array (14 built-in presets at alpha 1.0 + 6 empty slots).
 */
export function createDefaultFavoriteSlots(): FavoriteColorSlots {
    const slots: FavoriteColorSlots = new Array<FavoriteColor | null>(
        FAVORITE_COLOR_SLOT_COUNT,
    ).fill(null);
    for (
        let i = 0;
        i < DEFAULT_PRESET_HEXES.length && i < FAVORITE_COLOR_SLOT_COUNT;
        i++
    ) {
        slots[i] = { hex: DEFAULT_PRESET_HEXES[i], alpha: 1 };
    }
    return slots;
}

/**
 * Strictly validates an unknown parsed JSON payload as a v1 20-slot favorite color store.
 */
function parseStoredFavoriteSlots(raw: unknown): FavoriteColorSlots | null {
    if (typeof raw !== "object" || raw === null) {
        return null;
    }
    const record = raw as { version?: unknown; slots?: unknown };
    if (record.version !== 1 || !Array.isArray(record.slots)) {
        return null;
    }
    if (record.slots.length !== FAVORITE_COLOR_SLOT_COUNT) {
        return null;
    }

    const parsed: FavoriteColorSlots = [];
    for (const entry of record.slots) {
        if (entry === null) {
            parsed.push(null);
            continue;
        }
        if (typeof entry !== "object" || entry === null) {
            return null;
        }
        const item = entry as { hex?: unknown; alpha?: unknown };
        const normalized = normalizeFavoriteColor(item.hex, item.alpha);
        if (!normalized) {
            return null;
        }
        parsed.push(normalized);
    }
    return parsed;
}

/**
 * Reads and validates favorite color slots from localStorage, falling back to defaults.
 */
function loadFavoriteSlots(): FavoriteColorSlots {
    try {
        const rawText = window.localStorage.getItem(
            FAVORITE_COLORS_STORAGE_KEY,
        );
        if (!rawText) {
            return createDefaultFavoriteSlots();
        }
        const parsedJson: unknown = JSON.parse(rawText);
        return (
            parseStoredFavoriteSlots(parsedJson) ?? createDefaultFavoriteSlots()
        );
    } catch {
        return createDefaultFavoriteSlots();
    }
}

/**
 * Persists favorite color slots to localStorage, ignoring storage restriction errors.
 */
function saveFavoriteSlots(slots: FavoriteColorSlots): void {
    try {
        window.localStorage.setItem(
            FAVORITE_COLORS_STORAGE_KEY,
            JSON.stringify({ version: 1, slots }),
        );
    } catch {
        // Ignore SecurityError / QuotaExceededError in restricted environments
    }
}

export interface UseFavoriteColorsResult {
    slots: readonly (FavoriteColor | null)[];
    filledCount: number;
    isFull: boolean;
    highlightedSlot: number | null;
    addCurrentColor: (hex: string, alpha: number) => AddFavoriteResult;
    setSlot: (index: number, hex: string, alpha: number) => void;
    removeSlot: (index: number) => void;
    resetSlots: () => void;
}

/**
 * Manages global 20-slot favorite colors (RGB + alpha) persisted immediately to localStorage.
 */
export function useFavoriteColors(): UseFavoriteColorsResult {
    const [slots, setSlots] = useState<FavoriteColorSlots>(() =>
        loadFavoriteSlots(),
    );
    const [highlightedSlot, setHighlightedSlot] = useState<number | null>(null);
    const slotsRef = useRef<FavoriteColorSlots>(slots);
    const highlightTimerRef = useRef<number | null>(null);

    useEffect(() => {
        slotsRef.current = slots;
    }, [slots]);

    useEffect(() => {
        return () => {
            if (highlightTimerRef.current !== null) {
                window.clearTimeout(highlightTimerRef.current);
            }
        };
    }, []);

    const triggerHighlight = useCallback((index: number): void => {
        if (highlightTimerRef.current !== null) {
            window.clearTimeout(highlightTimerRef.current);
        }
        setHighlightedSlot(index);
        highlightTimerRef.current = window.setTimeout(() => {
            setHighlightedSlot(null);
            highlightTimerRef.current = null;
        }, 1200);
    }, []);

    const commitSlots = useCallback((next: FavoriteColorSlots): void => {
        slotsRef.current = next;
        setSlots(next);
        saveFavoriteSlots(next);
    }, []);

    const addCurrentColor = useCallback(
        (hex: string, alpha: number): AddFavoriteResult => {
            const normalized = normalizeFavoriteColor(hex, alpha);
            if (!normalized) {
                return { status: "invalid", slotIndex: -1 };
            }
            const current = slotsRef.current;
            const existingIdx = current.findIndex(
                (item) =>
                    item !== null && isSameFavoriteColor(item, normalized),
            );
            if (existingIdx >= 0) {
                triggerHighlight(existingIdx);
                return { status: "duplicate", slotIndex: existingIdx };
            }
            const emptyIdx = current.findIndex((item) => item === null);
            if (emptyIdx < 0) {
                return { status: "full", slotIndex: -1 };
            }
            const next = [...current];
            next[emptyIdx] = normalized;
            commitSlots(next);
            return { status: "added", slotIndex: emptyIdx };
        },
        [commitSlots, triggerHighlight],
    );

    const setSlot = useCallback(
        (index: number, hex: string, alpha: number): void => {
            if (index < 0 || index >= FAVORITE_COLOR_SLOT_COUNT) return;
            const normalized = normalizeFavoriteColor(hex, alpha);
            if (!normalized) return;
            const next = [...slotsRef.current];
            next[index] = normalized;
            commitSlots(next);
        },
        [commitSlots],
    );

    const removeSlot = useCallback(
        (index: number): void => {
            if (index < 0 || index >= FAVORITE_COLOR_SLOT_COUNT) return;
            if (slotsRef.current[index] === null) return;
            const next = [...slotsRef.current];
            next[index] = null;
            commitSlots(next);
        },
        [commitSlots],
    );

    const resetSlots = useCallback((): void => {
        if (highlightTimerRef.current !== null) {
            window.clearTimeout(highlightTimerRef.current);
            highlightTimerRef.current = null;
        }
        setHighlightedSlot(null);
        commitSlots(createDefaultFavoriteSlots());
    }, [commitSlots]);

    const filledCount = slots.reduce(
        (acc, item) => (item !== null ? acc + 1 : acc),
        0,
    );

    return {
        slots,
        filledCount,
        isFull: filledCount >= FAVORITE_COLOR_SLOT_COUNT,
        highlightedSlot,
        addCurrentColor,
        setSlot,
        removeSlot,
        resetSlots,
    };
}
