import type { Ref } from "react";

export interface BrushCursorProps {
    size: number;
    ref?: Ref<HTMLDivElement>;
}

/**
 * Non-interactive circular brush cursor overlay scaled to the active tool size.
 */
export const BrushCursor = ({ size, ref }: BrushCursorProps) => {
    return (
        <div
            ref={ref}
            style={{
                position: "absolute",
                left: 0,
                top: 0,
                width: `${size}px`,
                height: `${size}px`,
                border: "1px solid white",
                borderRadius: "50%",
                boxSizing: "border-box",
                pointerEvents: "none",
                transform: "translate(-50%, -50%)",
                willChange: "transform",
                zIndex: 10,
                mixBlendMode: "difference",
            }}
        />
    );
};
