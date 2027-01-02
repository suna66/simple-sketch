import { useEffect, useRef, useState } from "react";

/**
 * Manages open/close state for toolbar dropdowns and popovers,
 * closing automatically on outside pointerdown or Escape key.
 */
export function useDropdown() {
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!isOpen) return;

        /**
         * Closes the dropdown when a pointerdown event occurs outside the container.
         */
        const handlePointerDown = (e: PointerEvent): void => {
            if (
                e.target instanceof Node &&
                containerRef.current &&
                !containerRef.current.contains(e.target)
            ) {
                setIsOpen(false);
            }
        };

        /**
         * Closes the dropdown when the Escape key is pressed and prevents global Escape shortcuts from firing simultaneously.
         */
        const handleKeyDown = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                e.stopImmediatePropagation();
                setIsOpen(false);
            }
        };

        window.addEventListener("pointerdown", handlePointerDown);
        window.addEventListener("keydown", handleKeyDown, { capture: true });
        return () => {
            window.removeEventListener("pointerdown", handlePointerDown);
            window.removeEventListener("keydown", handleKeyDown, {
                capture: true,
            });
        };
    }, [isOpen]);

    /**
     * Toggles the dropdown open/closed state.
     */
    const toggle = (): void => setIsOpen((prev) => !prev);
    /**
     * Closes the dropdown.
     */
    const close = (): void => setIsOpen(false);

    return { isOpen, toggle, close, containerRef };
}
