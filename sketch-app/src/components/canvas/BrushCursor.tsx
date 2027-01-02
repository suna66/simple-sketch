import type { Ref } from "react";
import { LuPaintBucket, LuWandSparkles } from "react-icons/lu";

export interface BrushCursorProps {
    size: number;
    isEyedropper?: boolean;
    isPickingColor?: boolean;
    isFillTool?: boolean;
    isSelectTool?: boolean;
    previewColor?: string;
    ref?: Ref<HTMLDivElement>;
}

/**
 * Non-interactive cursor overlay scaled to the active tool size, switched to
 * an eyedropper crosshair with a live sampled-color preview ring while Alt/Option is held,
 * a bucket fill reticle when Bucket Fill (G) is active, or a selection reticle when
 * Selection Mask (M) is active.
 * The outer wrapper omits `transform` from React styles so BrushEvent's direct DOM
 * `translate3d(...)` updates persist smoothly across React state changes.
 */
export const BrushCursor = ({
    size,
    isEyedropper = false,
    isPickingColor = false,
    isFillTool = false,
    isSelectTool = false,
    previewColor = "#222226",
    ref,
}: BrushCursorProps) => {
    const showFillReticle = isFillTool && !isEyedropper;
    const showSelectReticle = isSelectTool && !isEyedropper && !showFillReticle;
    const isCustomReticle =
        isEyedropper || showFillReticle || showSelectReticle;

    return (
        <div
            ref={ref}
            data-eyedropper={isEyedropper ? "true" : "false"}
            data-fill-tool={showFillReticle ? "true" : "false"}
            data-select-tool={showSelectReticle ? "true" : "false"}
            style={{
                position: "absolute",
                left: 0,
                top: 0,
                pointerEvents: "none",
                willChange: "transform",
                zIndex: isCustomReticle ? 20 : 10,
                mixBlendMode: isCustomReticle ? "normal" : "difference",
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
            ) : showFillReticle ? (
                <div
                    style={{
                        position: "relative",
                        width: "24px",
                        height: "24px",
                    }}
                >
                    <LuPaintBucket
                        size={20}
                        style={{
                            position: "absolute",
                            left: "4px",
                            top: "-2px",
                            color: "#ffffff",
                            filter: "drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.95)) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.75))",
                        }}
                    />
                    <span
                        style={{
                            position: "absolute",
                            left: "9px",
                            top: "9px",
                            width: "6px",
                            height: "6px",
                            borderRadius: "50%",
                            backgroundColor: previewColor,
                            border: "1.5px solid #ffffff",
                            boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.85)",
                        }}
                    />
                </div>
            ) : showSelectReticle ? (
                <div
                    style={{
                        position: "relative",
                        width: "24px",
                        height: "24px",
                    }}
                >
                    <LuWandSparkles
                        size={18}
                        style={{
                            position: "absolute",
                            left: "6px",
                            top: "-2px",
                            color: "#ffffff",
                            filter: "drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.95)) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.75))",
                        }}
                    />
                    <span
                        style={{
                            position: "absolute",
                            left: "10px",
                            top: "10px",
                            width: "4px",
                            height: "4px",
                            borderRadius: "50%",
                            backgroundColor: "#38bdf8",
                            border: "1px solid #ffffff",
                            boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.85)",
                        }}
                    />
                </div>
            ) : (
                <div
                    data-cursor-circle="true"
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
