type Point = { x: number; y: number };
type InteractionMode =
    | "none"
    | "draw"
    | "pan"
    | "gesture"
    | "three-finger"
    | "eyedropper"
    | "fill-tap";

/**
 * Handles canvas pointer, multi-touch gesture, and wheel events, translating them into worker messages.
 */
export default class BrushEvent {
    private _canvas: HTMLCanvasElement;
    private _cursor: HTMLDivElement;
    private _sender: (message: object, transfer?: Transferable[]) => void;
    private _onEyedropperStateChange?: (picking: boolean) => void;
    private _onEyedropperComplete?: () => void;

    private _activePointers = new Map<number, Point>();
    private _activePointerId = 0;
    private _activePointerType = "";
    private _cachedRect: DOMRect;

    private _mode: InteractionMode = "none";
    private _isMultiTouchLocked = false;
    private _isSpacePressed = false;
    private _isAltPressed = false;
    private _isEyedropperTool = false;
    private _eyedropperStartedByTool = false;
    private _isFillTool = false;
    private _fillTapStart: Point = { x: 0, y: 0 };

    private _lastPanX = 0;
    private _lastPanY = 0;

    private _lastGestureMid: Point = { x: 0, y: 0 };
    private _lastGestureDist = 0;
    private _lastGestureAngle = 0;

    private _threeFingerStartPoints = new Map<number, Point>();
    private _isThreeFingerMoved = false;
    private static readonly TAP_MOVE_THRESHOLD = 15;

    private _holdTimer: ReturnType<typeof setTimeout> | null = null;
    private _holdAnchor: Point = { x: 0, y: 0 };
    private _isShapeSnapped = false;
    private static readonly HOLD_DELAY_MS = 500;
    private static readonly HOLD_MOVE_TOLERANCE_PX = 6;

    /**
     * Cancels any active QuickShape hold timer.
     */
    private clearHoldTimer(): void {
        if (this._holdTimer !== null) {
            clearTimeout(this._holdTimer);
            this._holdTimer = null;
        }
    }

    /**
     * Resets the QuickShape stationary hold timer anchored at (clientX, clientY).
     */
    private scheduleHoldTimer(clientX: number, clientY: number): void {
        this.clearHoldTimer();
        this._holdAnchor = { x: clientX, y: clientY };
        this._holdTimer = setTimeout(() => {
            this._holdTimer = null;
            if (this._mode === "draw" && !this._isShapeSnapped) {
                this._isShapeSnapped = true;
                this._sender({ type: "snapShape" });
            }
        }, BrushEvent.HOLD_DELAY_MS);
    }

    /**
     * Creates a BrushEvent controller bound to the canvas, cursor overlay, and worker sender.
     */
    constructor(
        canvas: HTMLCanvasElement,
        cursor: HTMLDivElement,
        sender: (message: object, transfer?: Transferable[]) => void,
        onEyedropperStateChange?: (picking: boolean) => void,
        onEyedropperComplete?: () => void,
    ) {
        this._canvas = canvas;
        this._cursor = cursor;
        this._sender = sender;
        this._onEyedropperStateChange = onEyedropperStateChange;
        this._onEyedropperComplete = onEyedropperComplete;
        this._cachedRect = canvas.getBoundingClientRect();
    }

    /**
     * Updates whether the Space key is held down for canvas panning.
     */
    public set isSpacePressed(pressed: boolean) {
        this._isSpacePressed = pressed;
    }

    /**
     * Updates whether the Alt/Option key is held down for temporary eyedropper sampling.
     */
    public set isAltPressed(pressed: boolean) {
        this._isAltPressed = pressed;
        if (
            !pressed &&
            this._mode === "eyedropper" &&
            !this._eyedropperStartedByTool
        ) {
            this._mode = "none";
            this._activePointerId = 0;
            this._onEyedropperStateChange?.(false);
        }
    }

    /**
     * Updates whether one-shot eyedropper mode (via tool menu or 'I' shortcut) is active.
     */
    public set isEyedropperTool(active: boolean) {
        this._isEyedropperTool = active;
        if (
            !active &&
            this._mode === "eyedropper" &&
            this._eyedropperStartedByTool
        ) {
            this._mode = "none";
            this._activePointerId = 0;
            this._eyedropperStartedByTool = false;
            this._onEyedropperStateChange?.(false);
        }
    }

    /**
     * Updates whether the shortcut-only bucket fill tool (G) is currently active.
     */
    public set isFillTool(active: boolean) {
        this._isFillTool = active;
        if (!active && this._mode === "fill-tap") {
            this._mode = "none";
            this._activePointerId = 0;
        }
    }

    /**
     * Computes midpoint, distance, and angle between two active touch points.
     */
    private getGestureMetrics(p1: Point, p2: Point) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        return {
            mid: { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 },
            dist: Math.hypot(dx, dy),
            angle: Math.atan2(dy, dx),
        };
    }

    /**
     * Packs coalesced pointer samples into a transferable Float32Array and posts them to the worker.
     */
    private sendEvents = (e: PointerEvent, phase: 0 | 1 | 2): void => {
        if (this._cachedRect.width === 0 || this._cachedRect.height === 0)
            return;

        const events =
            phase === 1 && e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        const buffer = new Float32Array(events.length * 6);

        events.forEach((pt, idx) => {
            const offset = idx * 6;
            buffer[offset] = phase;
            buffer[offset + 1] = pt.clientX - this._cachedRect.left;
            buffer[offset + 2] = pt.clientY - this._cachedRect.top;
            buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 0.8;
            buffer[offset + 4] = e.pointerType !== "touch" ? pt.tiltX : 0;
            buffer[offset + 5] = e.pointerType !== "touch" ? pt.tiltY : 0;
        });

        this._sender({ type: "pointer", data: buffer }, [buffer.buffer]);
    };

    /**
     * Sends a single-point color sampling request for the given pointer event.
     */
    private sendPickColor = (e: PointerEvent): void => {
        if (this._cachedRect.width === 0 || this._cachedRect.height === 0)
            return;

        this._sender({
            type: "pickColor",
            screenX: e.clientX - this._cachedRect.left,
            screenY: e.clientY - this._cachedRect.top,
        });
    };

    /**
     * Handles pointer-down input, transitioning between drawing, panning, eyedropper, two-finger gestures, and three-finger tap undo.
     */
    private onPointerDown = (e: PointerEvent): void => {
        if (
            document.activeElement instanceof HTMLElement &&
            document.activeElement !== document.body &&
            document.activeElement !== this._canvas
        ) {
            document.activeElement.blur();
        }

        if (
            this._mode === "draw" &&
            this._activePointerType === "pen" &&
            e.pointerType === "touch"
        ) {
            return;
        }

        this._canvas.setPointerCapture(e.pointerId);
        this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        const count = this._activePointers.size;

        if (count === 3) {
            this.clearHoldTimer();
            this._isShapeSnapped = false;
            this._mode = "three-finger";
            this._isMultiTouchLocked = true;
            this._isThreeFingerMoved = false;
            this._threeFingerStartPoints = new Map(this._activePointers);
            return;
        }

        if (count === 2) {
            this.clearHoldTimer();
            this._isShapeSnapped = false;
            if (this._mode === "draw") {
                this._sender({ type: "cancelStroke" });
                this._activePointerId = 0;
                this._activePointerType = "";
            } else if (this._mode === "eyedropper") {
                this._activePointerId = 0;
                this._onEyedropperStateChange?.(false);
            } else if (this._mode === "fill-tap") {
                this._activePointerId = 0;
            }

            this._mode = "gesture";
            this._isMultiTouchLocked = true;
            this._cachedRect = this._canvas.getBoundingClientRect();

            const [p1, p2] = Array.from(this._activePointers.values());
            const metrics = this.getGestureMetrics(p1, p2);
            this._lastGestureMid = metrics.mid;
            this._lastGestureDist = metrics.dist;
            this._lastGestureAngle = metrics.angle;
            return;
        }

        if (count === 1 && !this._isMultiTouchLocked) {
            this._cachedRect = this._canvas.getBoundingClientRect();

            if (e.button === 1 || this._isSpacePressed) {
                this._mode = "pan";
                this._lastPanX = e.clientX;
                this._lastPanY = e.clientY;
                return;
            }

            if (
                e.button === 0 &&
                (this._isAltPressed || e.altKey || this._isEyedropperTool)
            ) {
                this._mode = "eyedropper";
                this._activePointerId = e.pointerId;
                this._eyedropperStartedByTool =
                    this._isEyedropperTool && !this._isAltPressed && !e.altKey;
                this._onEyedropperStateChange?.(true);
                this.sendPickColor(e);
                return;
            }

            if (e.button === 0 && this._isFillTool) {
                this._mode = "fill-tap";
                this._activePointerId = e.pointerId;
                this._fillTapStart = { x: e.clientX, y: e.clientY };
                return;
            }

            if (e.button === 0) {
                this._mode = "draw";
                this._activePointerId = e.pointerId;
                this._activePointerType = e.pointerType;
                this._isShapeSnapped = false;
                this.sendEvents(e, 0);
                this.scheduleHoldTimer(e.clientX, e.clientY);
            }
        }
    };

    /**
     * Handles pointer-move input, updating the cursor overlay and dispatching draw, pan, or gesture commands.
     */
    private onPointerMove = (e: PointerEvent): void => {
        if (this._activePointers.has(e.pointerId)) {
            this._activePointers.set(e.pointerId, {
                x: e.clientX,
                y: e.clientY,
            });
        }

        if (
            this._mode === "draw" ||
            this._mode === "eyedropper" ||
            this._mode === "fill-tap" ||
            this._activePointers.size === 0
        ) {
            const x = e.clientX - this._cachedRect.left;
            const y = e.clientY - this._cachedRect.top;

            if (this._cursor) {
                this._cursor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
            }
        }

        if (this._mode === "three-finger") {
            const startPt = this._threeFingerStartPoints.get(e.pointerId);
            if (
                startPt &&
                Math.hypot(e.clientX - startPt.x, e.clientY - startPt.y) >
                    BrushEvent.TAP_MOVE_THRESHOLD
            ) {
                this._isThreeFingerMoved = true;
            }
            return;
        }

        if (this._mode === "gesture" && this._activePointers.size === 2) {
            const [p1, p2] = Array.from(this._activePointers.values());
            const metrics = this.getGestureMetrics(p1, p2);

            const deltaX = metrics.mid.x - this._lastGestureMid.x;
            const deltaY = metrics.mid.y - this._lastGestureMid.y;
            const factor =
                this._lastGestureDist > 0
                    ? metrics.dist / this._lastGestureDist
                    : 1;

            let deltaRad = metrics.angle - this._lastGestureAngle;
            if (deltaRad > Math.PI) deltaRad -= Math.PI * 2;
            if (deltaRad < -Math.PI) deltaRad += Math.PI * 2;

            const screenX = metrics.mid.x - this._cachedRect.left;
            const screenY = metrics.mid.y - this._cachedRect.top;

            if (deltaX !== 0 || deltaY !== 0) {
                this._sender({
                    type: "panBy",
                    deltaX,
                    deltaY,
                });
            }

            if (factor !== 1) {
                this._sender({
                    type: "zoomAt",
                    factor,
                    screenX,
                    screenY,
                });
            }

            if (deltaRad !== 0) {
                const centerX = this._cachedRect.width * 0.5;
                const centerY = this._cachedRect.height * 0.5;
                const rx = screenX - centerX;
                const ry = screenY - centerY;
                const cos = Math.cos(deltaRad);
                const sin = Math.sin(deltaRad);

                this._sender({
                    type: "panBy",
                    deltaX: rx - (rx * cos - ry * sin),
                    deltaY: ry - (rx * sin + ry * cos),
                });

                this._sender({
                    type: "rotateBy",
                    deltaRad,
                });
            }

            this._lastGestureMid = metrics.mid;
            this._lastGestureDist = metrics.dist;
            this._lastGestureAngle = metrics.angle;
            return;
        }

        if (this._mode === "pan") {
            const deltaX = e.clientX - this._lastPanX;
            const deltaY = e.clientY - this._lastPanY;
            this._lastPanX = e.clientX;
            this._lastPanY = e.clientY;

            this._sender({
                type: "panBy",
                deltaX,
                deltaY,
            });
            return;
        }

        if (
            this._mode === "eyedropper" &&
            this._activePointerId === e.pointerId
        ) {
            if (
                !this._isEyedropperTool &&
                !this._isAltPressed &&
                !e.altKey
            ) {
                this._activePointerId = 0;
                this._mode = "none";
                this._eyedropperStartedByTool = false;
                this._onEyedropperStateChange?.(false);
                return;
            }
            this.sendPickColor(e);
            return;
        }

        if (this._mode === "draw" && this._activePointerId === e.pointerId) {
            if (
                !this._isShapeSnapped &&
                Math.hypot(
                    e.clientX - this._holdAnchor.x,
                    e.clientY - this._holdAnchor.y,
                ) > BrushEvent.HOLD_MOVE_TOLERANCE_PX
            ) {
                this.scheduleHoldTimer(e.clientX, e.clientY);
            }
            this.sendEvents(e, 1);
        }
    };

    /**
     * Handles pointer-up and pointer-cancel events, finalizing strokes or triggering three-finger undo.
     */
    private onPointerUp = (e: PointerEvent): void => {
        if (!this._activePointers.has(e.pointerId)) return;
        this._activePointers.delete(e.pointerId);

        const remaining = this._activePointers.size;

        if (this._mode === "three-finger") {
            if (!this._isThreeFingerMoved) {
                this._sender({ type: "undo" });
            }
            this._mode = "none";
            return;
        }

        if (this._mode === "gesture" && remaining < 2) {
            this._mode = "none";
        }

        if (this._mode === "pan" && remaining === 0) {
            this._mode = "none";
        }

        if (
            this._mode === "eyedropper" &&
            this._activePointerId === e.pointerId
        ) {
            const shouldAutoReturn =
                this._eyedropperStartedByTool && e.type === "pointerup";
            this._activePointerId = 0;
            this._mode = "none";
            this._eyedropperStartedByTool = false;
            this._onEyedropperStateChange?.(false);
            if (shouldAutoReturn) {
                this._isEyedropperTool = false;
                this._onEyedropperComplete?.();
            }
        }

        if (
            this._mode === "fill-tap" &&
            this._activePointerId === e.pointerId
        ) {
            this._activePointerId = 0;
            this._mode = "none";
            if (
                e.type === "pointerup" &&
                this._cachedRect.width > 0 &&
                this._cachedRect.height > 0 &&
                Math.hypot(
                    e.clientX - this._fillTapStart.x,
                    e.clientY - this._fillTapStart.y,
                ) <= BrushEvent.TAP_MOVE_THRESHOLD
            ) {
                this._sender({
                    type: "floodFill",
                    screenX: e.clientX - this._cachedRect.left,
                    screenY: e.clientY - this._cachedRect.top,
                });
            }
        }

        if (this._mode === "draw" && this._activePointerId === e.pointerId) {
            this.clearHoldTimer();
            this._isShapeSnapped = false;
            this._activePointerId = 0;
            this._activePointerType = "";
            this._mode = "none";
            this.sendEvents(e, 2);
        }

        if (remaining === 0) {
            this._isMultiTouchLocked = false;
            this._mode = "none";
        }
    };

    /**
     * Handles mouse wheel input to zoom the canvas anchored at the cursor position.
     */
    private onWheel = (e: WheelEvent): void => {
        e.preventDefault();
        if (this._cachedRect.width === 0 || this._cachedRect.height === 0)
            return;

        const screenX = e.clientX - this._cachedRect.left;
        const screenY = e.clientY - this._cachedRect.top;
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;

        this._sender({
            type: "zoomAt",
            factor,
            screenX,
            screenY,
        });
    };

    /**
     * Registers pointer and wheel event listeners on the canvas element.
     */
    public init() {
        this._canvas.addEventListener("pointerdown", this.onPointerDown);
        this._canvas.addEventListener("pointermove", this.onPointerMove);
        this._canvas.addEventListener("pointerup", this.onPointerUp);
        this._canvas.addEventListener("pointercancel", this.onPointerUp);
        this._canvas.addEventListener("wheel", this.onWheel, {
            passive: false,
        });
    }

    /**
     * Removes all pointer and wheel event listeners from the canvas element.
     */
    public dispose() {
        this.clearHoldTimer();
        this._canvas.removeEventListener("pointerdown", this.onPointerDown);
        this._canvas.removeEventListener("pointermove", this.onPointerMove);
        this._canvas.removeEventListener("pointerup", this.onPointerUp);
        this._canvas.removeEventListener("pointercancel", this.onPointerUp);
        this._canvas.removeEventListener("wheel", this.onWheel);
    }
}
