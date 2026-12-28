import type { Ref } from "react";

export interface BrushCursorProps {
    size: number;
    isEyedropper?: boolean;
    isPickingColor?: boolean;
    previewColor?: string;
    ref?: Ref<HTMLDivElement>;
}

/**
 * Non-interactive cursor overlay scaled to the active tool size, or switched to
 * an eyedropper crosshair with a live sampled-color preview ring while Alt/Option is held.
 * The outer wrapper omits `transform` from React styles so BrushEvent's direct DOM
 * `translate3d(...)` updates persist smoothly across React state changes.
 */
export const BrushCursor = ({
    size,
    isEyedropper = false,
    isPickingColor = false,
    previewColor = "#222226",
    ref,
}: BrushCursorProps) => {
    return (
        <div
            ref={ref}
            data-eyedropper={isEyedropper ? "true" : "false"}
            style={{
                position: "absolute",
                left: 0,
                top: 0,
                pointerEvents: "none",
                willChange: "transform",
                zIndex: isEyedropper ? 20 : 10,
                mixBlendMode: isEyedropper ? "normal" : "difference",
            }}
        >
            {isEyedropper ? (
                <div
                    style={{
                        position: "relative",
                        width: "20px",
                        height: "20px",
                    }}
                >
                    <span
                        style={{
                            position: "absolute",
                            left: "9px",
                            top: 0,
                            width: "2px",
                            height: "20px",
                            backgroundColor: "#ffffff",
                            boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.75)",
                        }}
                    />
                    <span
                        style={{
                            position: "absolute",
                            left: 0,
                            top: "9px",
                            width: "20px",
                            height: "2px",
                            backgroundColor: "#ffffff",
                            boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.75)",
                        }}
                    />
                    {isPickingColor && (
                        <span
                            data-eyedropper-preview={previewColor}
                            style={{
                                position: "absolute",
                                left: "50%",
                                top: "-34px",
                                width: "28px",
                                height: "28px",
                                transform: "translateX(-50%)",
                                borderRadius: "50%",
                                backgroundColor: previewColor,
                                border: "2px solid #ffffff",
                                boxShadow:
                                    "0 0 0 1px rgba(0, 0, 0, 0.7), 0 4px 10px rgba(0, 0, 0, 0.45)",
                            }}
                        />
                    )}
                </div>
            ) : (
                <div
                    style={{
                        width: `${size}px`,
                        height: `${size}px`,
                        border: "1px solid white",
                        borderRadius: "50%",
                        boxSizing: "border-box",
                    }}
                />
            )}
        </div>
    );
};
