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

        const handlePointerDown = (e: PointerEvent): void => {
            if (
                e.target instanceof Node &&
                containerRef.current &&
                !containerRef.current.contains(e.target)
            ) {
                setIsOpen(false);
            }
        };

        const handleKeyDown = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                setIsOpen(false);
            }
        };

        window.addEventListener("pointerdown", handlePointerDown);
        window.addEventListener("keydown", handleKeyDown);
        return () => {
            window.removeEventListener("pointerdown", handlePointerDown);
            window.removeEventListener("keydown", handleKeyDown);
        };
    }, [isOpen]);

    const toggle = (): void => setIsOpen((prev) => !prev);
    const close = (): void => setIsOpen(false);

    return { isOpen, toggle, close, containerRef };
}
