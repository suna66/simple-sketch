import * as THREE from "three/webgpu";
import {
    attribute,
    dot,
    float,
    floor,
    fract,
    mix,
    positionWorld,
    sin,
    step,
    texture,
    uniform,
    uv,
    vec2,
    vec3,
} from "three/tsl";
import { POINTER_STRIDE, type LassoMode } from "./types";
import type { LayerEntry } from "./LayerManager";
import type { TileHistoryManager } from "./TileHistoryManager";

export type LassoState =
    | "idle"
    | "drawing"
    | "selected"
    | "moving"
    | "resizing";

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const HANDLE_ORDER: readonly ResizeHandle[] = [
    "nw",
    "n",
    "ne",
    "e",
    "se",
    "s",
    "sw",
    "w",
];

export interface LassoFillGrainConfig {
    enabled: boolean;
    scale: number;
    min: number;
}

interface Point2D {
    x: number;
    y: number;
}

interface IntRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

const MIN_POINT_DIST_SQ = 4.0; // 2px decimation threshold
const MAX_POLYGON_POINTS = 2048;
const MIN_SELECTION_EXTENT = 8; // px (cut/copy)
const MIN_FILL_EXTENT = 4; // px (fill)
const MIN_TRANSFORM_SIZE = 8; // px minimum width/height during resize
const HANDLE_VISUAL_BORDER_PX = 11;
const HANDLE_VISUAL_FILL_PX = 7.5;
const HANDLE_HIT_RADIUS_PX = 14;

/**
 * Vertically flips an RGBA pixel buffer in place to convert between WebGL
 * bottom-up framebuffer row order and upright top-down 2D canvas order.
 */
function flipRowsInPlace(
    rgba: Uint8Array,
    width: number,
    height: number,
): void {
    const rowBytes = width * 4;
    const temp = new Uint8Array(rowBytes);
    const half = Math.floor(height / 2);
    for (let y = 0; y < half; y++) {
        const top = y * rowBytes;
        const bottom = (height - 1 - y) * rowBytes;
        temp.set(rgba.subarray(top, top + rowBytes));
        rgba.copyWithin(top, bottom, bottom + rowBytes);
        rgba.set(temp, bottom);
    }
}

/**
 * Even-odd ray-casting point-in-polygon test in document coordinates.
 */
export function isPointInPolygon(
    x: number,
    y: number,
    polygon: readonly Point2D[],
): boolean {
    const n = polygon.length;
    if (n < 3) return false;

    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = polygon[i].x;
        const yi = polygon[i].y;
        const xj = polygon[j].x;
        const yj = polygon[j].y;

        const intersects =
            yi > y !== yj > y &&
            x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
        if (intersects) {
            inside = !inside;
        }
    }
    return inside;
}

/**
 * Computes the 8 resize handle positions (4 corners + 4 edge midpoints) for a rectangle.
 */
function getHandlePosition(rect: Rect, handle: ResizeHandle): Point2D {
    const left = rect.x;
    const right = rect.x + rect.width;
    const top = rect.y;
    const bottom = rect.y + rect.height;
    const midX = rect.x + rect.width * 0.5;
    const midY = rect.y + rect.height * 0.5;

    switch (handle) {
        case "nw":
            return { x: left, y: top };
        case "n":
            return { x: midX, y: top };
        case "ne":
            return { x: right, y: top };
        case "e":
            return { x: right, y: midY };
        case "se":
            return { x: right, y: bottom };
        case "s":
            return { x: midX, y: bottom };
        case "sw":
            return { x: left, y: bottom };
        case "w":
            return { x: left, y: midY };
    }
}

/**
 * Manages freehand lasso polygon selection (cut, copy, fill), 8-handle bounding-box
 * scaling and across-edge flipping directly on the active layer RenderTarget,
 * and single-step Undo commit/cancel lifecycle.
 */
export class LassoSelectionManager {
    private readonly renderer: THREE.WebGPURenderer;
    private readonly canvasGroup: THREE.Group;
    private readonly bakeCamera: THREE.OrthographicCamera;
    private readonly docWidth: number;
    private readonly docHeight: number;
    private readonly isWebGLBackend: boolean;

    // Outline overlay rendered on top of layers inside canvasGroup
    private readonly outlinePositions: Float32Array;
    private readonly outlinePositionAttr: THREE.BufferAttribute;
    private readonly outlineDistances: Float32Array;
    private readonly outlineDistAttr: THREE.BufferAttribute;
    private readonly outlineGeo: THREE.BufferGeometry;
    private readonly outlineMat: THREE.LineBasicNodeMaterial;
    private readonly outlineLine: THREE.Line;
    private readonly outlineDashPhaseUniform: THREE.UniformNode<"float", number>;
    private readonly outlineDashPeriodUniform: THREE.UniformNode<
        "float",
        number
    >;
    private readonly outlineAnimatedUniform: THREE.UniformNode<"float", number>;

    // Bounding-box frame and 8 zoom-invariant resize handles
    private readonly boxPositions: Float32Array;
    private readonly boxPositionAttr: THREE.BufferAttribute;
    private readonly boxGeo: THREE.BufferGeometry;
    private readonly boxMat: THREE.LineBasicNodeMaterial;
    private readonly boxLine: THREE.Line;
    private readonly handleGeo: THREE.PlaneGeometry;
    private readonly handleBorderMat: THREE.MeshBasicNodeMaterial;
    private readonly handleFillMat: THREE.MeshBasicNodeMaterial;
    private readonly handleGroup: THREE.Group;
    private readonly handleBorderMeshes: THREE.Mesh[] = [];
    private readonly handleFillMeshes: THREE.Mesh[] = [];

    // Reusable quad resources for blitting cutBase, floating, and fill textures onto RenderTarget
    private readonly blitGeo: THREE.PlaneGeometry;
    private readonly blitCutMat: THREE.MeshBasicNodeMaterial;
    private readonly blitCutMesh: THREE.Mesh;
    private readonly blitCutScene: THREE.Scene;
    private readonly blitFloatMat: THREE.MeshBasicNodeMaterial;
    private readonly blitFloatMesh: THREE.Mesh;
    private readonly blitFloatScene: THREE.Scene;
    private readonly blitFillMat: THREE.MeshBasicNodeMaterial;
    private readonly blitFillMesh: THREE.Mesh;
    private readonly blitFillScene: THREE.Scene;
    private readonly fillGrainEnabledUniform: THREE.UniformNode<
        "float",
        number
    >;
    private readonly fillGrainScaleUniform: THREE.UniformNode<"float", number>;
    private readonly fillGrainMinUniform: THREE.UniformNode<"float", number>;

    private mode: LassoMode = "cut";
    private state: LassoState = "idle";
    private polygon: Point2D[] = [];
    private bbox: IntRect | null = null;
    private baseRect: Rect | null = null;
    private currentRect: Rect | null = null;
    private flipX = false;
    private flipY = false;
    private hasLifted = false;
    private cutBaseTex: THREE.DataTexture | null = null;
    private floatingTex: THREE.DataTexture | null = null;

    private activeHandle: ResizeHandle | null = null;
    private dragStartX = 0;
    private dragStartY = 0;
    private dragStartRect: Rect | null = null;
    private dragStartFlipX = false;
    private dragStartFlipY = false;
    private shiftPressed = false;
    private lastZoom = 1.0;
    private suppressUntilUp = false;
    private disposed = false;

    constructor(
        renderer: THREE.WebGPURenderer,
        canvasGroup: THREE.Group,
        bakeCamera: THREE.OrthographicCamera,
        docWidth: number,
        docHeight: number,
    ) {
        this.renderer = renderer;
        this.canvasGroup = canvasGroup;
        this.bakeCamera = bakeCamera;
        this.docWidth = docWidth;
        this.docHeight = docHeight;
        this.isWebGLBackend =
            "isWebGLBackend" in renderer.backend &&
            Boolean(renderer.backend.isWebGLBackend);

        // Pre-allocate outline geometry (+1 vertex to close the loop)
        this.outlinePositions = new Float32Array((MAX_POLYGON_POINTS + 1) * 3);
        this.outlinePositionAttr = new THREE.BufferAttribute(
            this.outlinePositions,
            3,
        );
        this.outlinePositionAttr.setUsage(THREE.DynamicDrawUsage);

        this.outlineDistances = new Float32Array(MAX_POLYGON_POINTS + 1);
        this.outlineDistAttr = new THREE.BufferAttribute(
            this.outlineDistances,
            1,
        );
        this.outlineDistAttr.setUsage(THREE.DynamicDrawUsage);

        this.outlineGeo = new THREE.BufferGeometry();
        this.outlineGeo.setAttribute("position", this.outlinePositionAttr);
        this.outlineGeo.setAttribute("aLineDist", this.outlineDistAttr);
        this.outlineGeo.setDrawRange(0, 0);

        this.outlineDashPhaseUniform = uniform(0.0);
        this.outlineDashPeriodUniform = uniform(12.0);
        this.outlineAnimatedUniform = uniform(0.0);

        const vLineDist = attribute("aLineDist", "float");
        const dashPhase = fract(
            vLineDist
                .div(this.outlineDashPeriodUniform)
                .sub(this.outlineDashPhaseUniform),
        );
        const isWhiteDash = step(float(0.5), dashPhase);
        const marchingAntsColor = mix(
            vec3(0.067, 0.094, 0.153), // dark charcoal (#111827)
            vec3(1.0, 1.0, 1.0), // white (#ffffff)
            isWhiteDash,
        );

        this.outlineMat = new THREE.LineBasicNodeMaterial({
            depthTest: false,
            depthWrite: false,
            transparent: true,
            opacity: 0.95,
        });
        this.outlineMat.colorNode = mix(
            vec3(0.055, 0.647, 0.914), // solid sky-blue (#0ea5e9) while drawing
            marchingAntsColor,
            this.outlineAnimatedUniform,
        );

        this.outlineLine = new THREE.Line(this.outlineGeo, this.outlineMat);
        this.outlineLine.visible = false;
        this.outlineLine.frustumCulled = false;
        this.outlineLine.renderOrder = 1000;
        this.outlineLine.position.set(0, 0, 0.2);
        this.canvasGroup.add(this.outlineLine);

        // Pre-allocate bounding box frame (5 vertices for closed rectangle)
        this.boxPositions = new Float32Array(5 * 3);
        this.boxPositionAttr = new THREE.BufferAttribute(this.boxPositions, 3);
        this.boxPositionAttr.setUsage(THREE.DynamicDrawUsage);
        this.boxGeo = new THREE.BufferGeometry();
        this.boxGeo.setAttribute("position", this.boxPositionAttr);
        this.boxMat = new THREE.LineBasicNodeMaterial({
            color: 0x38bdf8,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            opacity: 0.9,
        });
        this.boxLine = new THREE.Line(this.boxGeo, this.boxMat);
        this.boxLine.visible = false;
        this.boxLine.frustumCulled = false;
        this.boxLine.renderOrder = 1001;
        this.boxLine.position.set(0, 0, 0.21);
        this.canvasGroup.add(this.boxLine);

        // Pre-allocate 8 resize handles (border + inner white square)
        this.handleGeo = new THREE.PlaneGeometry(1, 1);
        this.handleBorderMat = new THREE.MeshBasicNodeMaterial({
            color: 0x0284c7,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.handleFillMat = new THREE.MeshBasicNodeMaterial({
            color: 0xffffff,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.handleGroup = new THREE.Group();
        this.handleGroup.visible = false;
        for (let i = 0; i < HANDLE_ORDER.length; i++) {
            const borderMesh = new THREE.Mesh(
                this.handleGeo,
                this.handleBorderMat,
            );
            borderMesh.frustumCulled = false;
            borderMesh.renderOrder = 1002;
            const fillMesh = new THREE.Mesh(this.handleGeo, this.handleFillMat);
            fillMesh.frustumCulled = false;
            fillMesh.renderOrder = 1003;
            this.handleGroup.add(borderMesh);
            this.handleGroup.add(fillMesh);
            this.handleBorderMeshes.push(borderMesh);
            this.handleFillMeshes.push(fillMesh);
        }
        this.canvasGroup.add(this.handleGroup);

        // Reusable blit meshes for cutBase (NoBlending), floating (NormalBlending), and fill
        this.blitGeo = new THREE.PlaneGeometry(1, 1);

        this.blitCutMat = new THREE.MeshBasicNodeMaterial({
            transparent: false,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NoBlending,
        });
        this.blitCutMesh = new THREE.Mesh(this.blitGeo, this.blitCutMat);
        this.blitCutScene = new THREE.Scene();
        this.blitCutScene.add(this.blitCutMesh);

        this.blitFloatMat = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NormalBlending,
        });
        this.blitFloatMesh = new THREE.Mesh(this.blitGeo, this.blitFloatMat);
        this.blitFloatScene = new THREE.Scene();
        this.blitFloatScene.add(this.blitFloatMesh);

        this.fillGrainEnabledUniform = uniform(0.0);
        this.fillGrainScaleUniform = uniform(1.0);
        this.fillGrainMinUniform = uniform(1.0);
        this.blitFillMat = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NormalBlending,
        });
        this.blitFillMesh = new THREE.Mesh(this.blitGeo, this.blitFillMat);
        this.blitFillScene = new THREE.Scene();
        this.blitFillScene.add(this.blitFillMesh);
    }

    /**
     * Returns the current lasso mode ("cut", "copy", or "fill").
     */
    public getMode(): LassoMode {
        return this.mode;
    }

    /**
     * Switches the active lasso mode ("cut", "copy", or "fill").
     */
    public setMode(mode: LassoMode): void {
        this.mode = mode;
        this.suppressUntilUp = false;
    }

    /**
     * Updates the Shift key state used for free-aspect corner handle resizing.
     */
    public setShiftPressed(pressed: boolean): void {
        this.shiftPressed = pressed;
    }

    /**
     * Advances the marching-ants dash animation and keeps handle overlay sizes
     * zoom-invariant while a cut/copy selection is active.
     */
    public updateAnimation(timeSec: number, zoom: number): boolean {
        if (
            this.disposed ||
            this.mode === "fill" ||
            (this.state !== "selected" &&
                this.state !== "moving" &&
                this.state !== "resizing")
        ) {
            return false;
        }
        const safeZoom = Math.max(0.1, zoom);
        if (Math.abs(safeZoom - this.lastZoom) > 1e-4) {
            this.lastZoom = safeZoom;
            this.updateTransformOverlay();
        }
        this.outlineDashPeriodUniform.value = 12.0 / safeZoom;
        this.outlineDashPhaseUniform.value = (timeSec * 2.0) % 1.0;
        this.outlineAnimatedUniform.value = 1.0;
        return true;
    }

    /**
     * Returns true when a selection exists or is actively being drawn/moved/resized.
     */
    public isActive(): boolean {
        return this.state !== "idle";
    }

    /**
     * Returns the current state machine value.
     */
    public getState(): LassoState {
        return this.state;
    }

    /**
     * Processes a pointer batch (already converted to document coordinates).
     * Returns true if the display scene needs to be re-rendered.
     */
    public async processPointerBuffer(
        buffer: Float32Array,
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
        brushColor: number,
        brushAlpha: number,
        paperGrain: LassoFillGrainConfig | undefined,
        zoom: number,
        onCommitted: () => void,
        onSelectionStateChanged: () => void,
        selectionMask: Uint8Array | null = null,
    ): Promise<boolean> {
        if (this.disposed || buffer.length < POINTER_STRIDE) {
            return false;
        }

        this.lastZoom = Math.max(0.1, zoom);

        if (this.mode === "fill") {
            return this.processFillPointerBuffer(
                buffer,
                activeLayer,
                tileHistoryManager,
                brushColor,
                brushAlpha,
                paperGrain,
                onCommitted,
                onSelectionStateChanged,
                selectionMask,
            );
        }

        let dirty = false;
        let pendingDragPoint: Point2D | null = null;

        const flushPendingDrag = async (): Promise<void> => {
            if (!pendingDragPoint) return;
            const pt = pendingDragPoint;
            pendingDragPoint = null;

            if (this.state === "moving" && this.dragStartRect && this.currentRect) {
                const nextX = Math.round(
                    this.dragStartRect.x + (pt.x - this.dragStartX),
                );
                const nextY = Math.round(
                    this.dragStartRect.y + (pt.y - this.dragStartY),
                );
                if (
                    nextX !== this.currentRect.x ||
                    nextY !== this.currentRect.y
                ) {
                    this.currentRect = {
                        ...this.currentRect,
                        x: nextX,
                        y: nextY,
                    };
                    this.updateOutlineGeometry(true);
                    this.updateTransformOverlay();
                    if (this.hasLifted) {
                        await this.renderFloatingPreview(
                            activeLayer,
                            tileHistoryManager,
                        );
                    }
                    dirty = true;
                }
            } else if (
                this.state === "resizing" &&
                this.activeHandle &&
                this.dragStartRect
            ) {
                const changed = this.applyHandleDrag(pt.x, pt.y);
                if (changed) {
                    this.updateOutlineGeometry(true);
                    this.updateTransformOverlay();
                    if (this.hasLifted) {
                        await this.renderFloatingPreview(
                            activeLayer,
                            tileHistoryManager,
                        );
                    }
                    dirty = true;
                }
            }
        };

        for (let i = 0; i < buffer.length; i += POINTER_STRIDE) {
            const phase = buffer[i];
            const x = buffer[i + 1];
            const y = buffer[i + 2];

            if (this.suppressUntilUp) {
                if (phase === 2) {
                    this.suppressUntilUp = false;
                }
                continue;
            }

            if (phase === 0) {
                await flushPendingDrag();

                if (this.state === "moving" || this.state === "resizing") {
                    this.state = "selected";
                    this.activeHandle = null;
                }

                if (this.state === "idle" || this.state === "drawing") {
                    this.startDrawing(x, y);
                    dirty = true;
                } else if (this.state === "selected" && this.currentRect) {
                    const hitHandle = this.hitTestHandle(x, y);
                    if (hitHandle) {
                        this.state = "resizing";
                        this.activeHandle = hitHandle;
                        this.dragStartX = x;
                        this.dragStartY = y;
                        this.dragStartRect = { ...this.currentRect };
                        this.dragStartFlipX = this.flipX;
                        this.dragStartFlipY = this.flipY;

                        if (!this.hasLifted && this.bbox) {
                            await this.liftSelectedPixels(
                                activeLayer,
                                tileHistoryManager,
                            );
                            onSelectionStateChanged();
                        }
                    } else if (this.isPointInsideTransformedPolygon(x, y)) {
                        this.state = "moving";
                        this.activeHandle = null;
                        this.dragStartX = x;
                        this.dragStartY = y;
                        this.dragStartRect = { ...this.currentRect };
                        this.dragStartFlipX = this.flipX;
                        this.dragStartFlipY = this.flipY;

                        if (!this.hasLifted && this.bbox) {
                            await this.liftSelectedPixels(
                                activeLayer,
                                tileHistoryManager,
                            );
                            onSelectionStateChanged();
                        }
                    } else {
                        // Tap outside handles and polygon commits selection and returns to idle
                        await this.commit(
                            activeLayer,
                            tileHistoryManager,
                            onCommitted,
                        );
                        onSelectionStateChanged();
                        this.suppressUntilUp = true;
                        dirty = true;
                    }
                }
            } else if (phase === 1) {
                if (this.state === "drawing") {
                    if (this.appendDrawingPoint(x, y)) {
                        dirty = true;
                    }
                } else if (
                    this.state === "moving" ||
                    this.state === "resizing"
                ) {
                    pendingDragPoint = { x, y };
                }
            } else if (phase === 2) {
                await flushPendingDrag();

                if (this.state === "drawing") {
                    this.finishDrawing();
                    onSelectionStateChanged();
                    dirty = true;
                } else if (
                    this.state === "moving" ||
                    this.state === "resizing"
                ) {
                    // Stay in uncommitted "selected" state for further adjustments
                    this.state = "selected";
                    this.activeHandle = null;
                    dirty = true;
                }
            }
        }

        await flushPendingDrag();
        return dirty;
    }

    /**
     * Commits any active floating selection onto the active layer as a single Undo step,
     * then disposes temporary selection textures and returns to idle.
     */
    public async commit(
        activeLayer: LayerEntry | undefined,
        tileHistoryManager: TileHistoryManager | null,
        onCommitted?: () => void,
    ): Promise<boolean> {
        if (this.state === "idle") {
            return false;
        }

        const wasLifted = this.hasLifted;
        const bbox = this.bbox;
        const rect = this.currentRect;
        const isIdentity = this.isIdentityTransform();

        let committedMove = false;

        if (wasLifted && activeLayer && tileHistoryManager && bbox && rect) {
            if (isIdentity) {
                // No net transform: restore pristine shadow without recording history
                await tileHistoryManager.revertStroke(activeLayer.renderTarget);
            } else {
                await this.renderFloatingPreview(
                    activeLayer,
                    tileHistoryManager,
                );
                if (this.mode === "cut") {
                    tileHistoryManager.expandBounds(bbox.x, bbox.y, 0);
                    tileHistoryManager.expandBounds(
                        bbox.x + bbox.width,
                        bbox.y + bbox.height,
                        0,
                    );
                }
                const pad = 2;
                const destMinX = Math.max(0, Math.floor(rect.x) - pad);
                const destMinY = Math.max(0, Math.floor(rect.y) - pad);
                const destMaxX = Math.min(
                    this.docWidth,
                    Math.ceil(rect.x + rect.width) + pad,
                );
                const destMaxY = Math.min(
                    this.docHeight,
                    Math.ceil(rect.y + rect.height) + pad,
                );
                if (destMinX < destMaxX && destMinY < destMaxY) {
                    tileHistoryManager.expandBounds(destMinX, destMinY, 0);
                    tileHistoryManager.expandBounds(destMaxX, destMaxY, 0);
                }
                tileHistoryManager.commitStroke(
                    activeLayer.meta.id,
                    activeLayer.renderTarget,
                    onCommitted,
                );
                committedMove = true;
            }
        }

        this.resetState();
        return committedMove;
    }

    /**
     * Discards the current selection and restores the pre-move layer snapshot if pixels
     * had been lifted, without pushing or popping undo history.
     */
    public async cancel(
        activeLayer: LayerEntry | undefined,
        tileHistoryManager: TileHistoryManager | null,
    ): Promise<boolean> {
        if (this.state === "idle") {
            return false;
        }

        const wasLifted = this.hasLifted;
        if (wasLifted && activeLayer && tileHistoryManager) {
            await tileHistoryManager.revertStroke(activeLayer.renderTarget);
        }

        this.resetState();
        return true;
    }

    /**
     * Handles touch gesture cancellation (e.g. 2-finger pinch/pan detected).
     * Aborts an in-progress lasso draw, or reverts only the current drag increment
     * back to its pre-drag transform while preserving the floating selection.
     */
    public async cancelActiveGesture(
        activeLayer: LayerEntry | undefined,
        tileHistoryManager: TileHistoryManager | null,
    ): Promise<boolean> {
        if (this.state === "drawing") {
            this.resetState();
            return true;
        }
        if (
            (this.state === "moving" || this.state === "resizing") &&
            this.dragStartRect
        ) {
            this.state = "selected";
            this.activeHandle = null;
            this.currentRect = { ...this.dragStartRect };
            this.flipX = this.dragStartFlipX;
            this.flipY = this.dragStartFlipY;
            this.updateOutlineGeometry(true);
            this.updateTransformOverlay();
            if (this.hasLifted && activeLayer && tileHistoryManager) {
                await this.renderFloatingPreview(
                    activeLayer,
                    tileHistoryManager,
                );
            }
            return true;
        }
        return false;
    }

    /**
     * Disposes all GPU resources held by this manager.
     */
    public dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.disposeSelectionTextures();
        this.canvasGroup.remove(this.outlineLine);
        this.canvasGroup.remove(this.boxLine);
        this.canvasGroup.remove(this.handleGroup);
        this.outlineGeo.dispose();
        this.outlineMat.dispose();
        this.boxGeo.dispose();
        this.boxMat.dispose();
        this.handleGeo.dispose();
        this.handleBorderMat.dispose();
        this.handleFillMat.dispose();
        this.blitGeo.dispose();
        this.blitCutMat.dispose();
        this.blitFloatMat.dispose();
        this.blitFillMat.dispose();
    }

    private isIdentityTransform(): boolean {
        if (!this.bbox || !this.currentRect) return true;
        return (
            !this.flipX &&
            !this.flipY &&
            Math.abs(this.currentRect.x - this.bbox.x) < 0.5 &&
            Math.abs(this.currentRect.y - this.bbox.y) < 0.5 &&
            Math.abs(this.currentRect.width - this.bbox.width) < 0.5 &&
            Math.abs(this.currentRect.height - this.bbox.height) < 0.5
        );
    }

    private hitTestHandle(docX: number, docY: number): ResizeHandle | null {
        if (!this.currentRect) return null;
        const hitRadius = HANDLE_HIT_RADIUS_PX / Math.max(0.1, this.lastZoom);
        const hitRadiusSq = hitRadius * hitRadius;

        let bestHandle: ResizeHandle | null = null;
        let bestDistSq = hitRadiusSq;

        for (const handle of HANDLE_ORDER) {
            const pos = getHandlePosition(this.currentRect, handle);
            const dx = docX - pos.x;
            const dy = docY - pos.y;
            const distSq = dx * dx + dy * dy;
            if (distSq <= bestDistSq) {
                bestDistSq = distSq;
                bestHandle = handle;
            }
        }
        return bestHandle;
    }

    private isPointInsideTransformedPolygon(docX: number, docY: number): boolean {
        if (!this.baseRect || !this.currentRect) return false;
        if (this.currentRect.width <= 0 || this.currentRect.height <= 0) {
            return false;
        }
        const fu = (docX - this.currentRect.x) / this.currentRect.width;
        const fv = (docY - this.currentRect.y) / this.currentRect.height;
        const u = this.flipX ? 1 - fu : fu;
        const v = this.flipY ? 1 - fv : fv;
        const localX = this.baseRect.x + u * this.baseRect.width;
        const localY = this.baseRect.y + v * this.baseRect.height;
        return isPointInPolygon(localX, localY, this.polygon);
    }

    /**
     * Applies an 8-handle drag update from dragStartRect, supporting corner aspect-ratio
     * locking (Shift overrides to free scaling), 1-axis edge resizing, minimum 8px clamping,
     * and across-anchor flipping on horizontal, vertical, or both axes.
     */
    private applyHandleDrag(px: number, py: number): boolean {
        const handle = this.activeHandle;
        const r = this.dragStartRect;
        if (!handle || !r) return false;

        const hasLeft = handle === "nw" || handle === "w" || handle === "sw";
        const hasRight = handle === "ne" || handle === "e" || handle === "se";
        const hasTop = handle === "nw" || handle === "n" || handle === "ne";
        const hasBottom = handle === "sw" || handle === "s" || handle === "se";
        const isCorner = (hasLeft || hasRight) && (hasTop || hasBottom);

        const left = r.x;
        const right = r.x + r.width;
        const top = r.y;
        const bottom = r.y + r.height;

        let nextX = r.x;
        let nextY = r.y;
        let nextW = r.width;
        let nextH = r.height;
        let nextFlipX = this.dragStartFlipX;
        let nextFlipY = this.dragStartFlipY;

        if (isCorner) {
            const anchorX = hasLeft ? right : left;
            const anchorY = hasTop ? bottom : top;
            const initDirX = hasLeft ? -1 : 1;
            const initDirY = hasTop ? -1 : 1;

            const signedDx = (px - anchorX) * initDirX;
            const signedDy = (py - anchorY) * initDirY;
            const crossedX = signedDx < 0;
            const crossedY = signedDy < 0;
            const rawW = Math.abs(signedDx);
            const rawH = Math.abs(signedDy);

            nextFlipX = crossedX ? !this.dragStartFlipX : this.dragStartFlipX;
            nextFlipY = crossedY ? !this.dragStartFlipY : this.dragStartFlipY;

            const finalDirX = crossedX ? -initDirX : initDirX;
            const finalDirY = crossedY ? -initDirY : initDirY;

            if (this.shiftPressed) {
                nextW = Math.max(MIN_TRANSFORM_SIZE, rawW);
                nextH = Math.max(MIN_TRANSFORM_SIZE, rawH);
            } else {
                const origW = Math.max(1, r.width);
                const origH = Math.max(1, r.height);
                const minScale = Math.max(
                    MIN_TRANSFORM_SIZE / origW,
                    MIN_TRANSFORM_SIZE / origH,
                );
                const scale = Math.max(minScale, rawW / origW, rawH / origH);
                nextW = origW * scale;
                nextH = origH * scale;
            }

            nextX = finalDirX > 0 ? anchorX : anchorX - nextW;
            nextY = finalDirY > 0 ? anchorY : anchorY - nextH;
        } else if (hasLeft || hasRight) {
            const anchorX = hasLeft ? right : left;
            const initDirX = hasLeft ? -1 : 1;
            const signedDx = (px - anchorX) * initDirX;
            const crossedX = signedDx < 0;
            const rawW = Math.abs(signedDx);

            nextFlipX = crossedX ? !this.dragStartFlipX : this.dragStartFlipX;
            const finalDirX = crossedX ? -initDirX : initDirX;
            nextW = Math.max(MIN_TRANSFORM_SIZE, rawW);
            nextX = finalDirX > 0 ? anchorX : anchorX - nextW;
        } else if (hasTop || hasBottom) {
            const anchorY = hasTop ? bottom : top;
            const initDirY = hasTop ? -1 : 1;
            const signedDy = (py - anchorY) * initDirY;
            const crossedY = signedDy < 0;
            const rawH = Math.abs(signedDy);

            nextFlipY = crossedY ? !this.dragStartFlipY : this.dragStartFlipY;
            const finalDirY = crossedY ? -initDirY : initDirY;
            nextH = Math.max(MIN_TRANSFORM_SIZE, rawH);
            nextY = finalDirY > 0 ? anchorY : anchorY - nextH;
        }

        const prev = this.currentRect;
        if (
            prev &&
            Math.abs(prev.x - nextX) < 0.01 &&
            Math.abs(prev.y - nextY) < 0.01 &&
            Math.abs(prev.width - nextW) < 0.01 &&
            Math.abs(prev.height - nextH) < 0.01 &&
            this.flipX === nextFlipX &&
            this.flipY === nextFlipY
        ) {
            return false;
        }

        this.currentRect = {
            x: nextX,
            y: nextY,
            width: nextW,
            height: nextH,
        };
        this.flipX = nextFlipX;
        this.flipY = nextFlipY;
        return true;
    }

    private async processFillPointerBuffer(
        buffer: Float32Array,
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
        brushColor: number,
        brushAlpha: number,
        paperGrain: LassoFillGrainConfig | undefined,
        onCommitted: () => void,
        onSelectionStateChanged: () => void,
        selectionMask: Uint8Array | null = null,
    ): Promise<boolean> {
        let dirty = false;

        for (let i = 0; i < buffer.length; i += POINTER_STRIDE) {
            const phase = buffer[i];
            const x = buffer[i + 1];
            const y = buffer[i + 2];

            if (phase === 0) {
                this.startDrawing(x, y);
                dirty = true;
            } else if (phase === 1) {
                if (this.state === "drawing" && this.appendDrawingPoint(x, y)) {
                    dirty = true;
                }
            } else if (phase === 2) {
                if (this.state === "drawing") {
                    await this.finishFillDrawing(
                        activeLayer,
                        tileHistoryManager,
                        brushColor,
                        brushAlpha,
                        paperGrain,
                        onCommitted,
                        selectionMask,
                    );
                    onSelectionStateChanged();
                    dirty = true;
                }
            }
        }

        return dirty;
    }

    private async finishFillDrawing(
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
        brushColor: number,
        brushAlpha: number,
        paperGrain: LassoFillGrainConfig | undefined,
        onCommitted: () => void,
        selectionMask: Uint8Array | null = null,
    ): Promise<void> {
        if (this.polygon.length < 3) {
            this.resetState();
            return;
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const pt of this.polygon) {
            if (pt.x < minX) minX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y > maxY) maxY = pt.y;
        }

        if (maxX - minX < MIN_FILL_EXTENT && maxY - minY < MIN_FILL_EXTENT) {
            this.resetState();
            return;
        }

        const clampedMinX = Math.max(0, Math.floor(minX));
        const clampedMinY = Math.max(0, Math.floor(minY));
        const clampedMaxX = Math.min(this.docWidth, Math.ceil(maxX));
        const clampedMaxY = Math.min(this.docHeight, Math.ceil(maxY));

        if (clampedMinX >= clampedMaxX || clampedMinY >= clampedMaxY) {
            this.resetState();
            return;
        }

        const clampedAlpha = Math.min(1, Math.max(0, brushAlpha));
        if (clampedAlpha <= 0) {
            this.resetState();
            return;
        }

        const bbox: IntRect = {
            x: clampedMinX,
            y: clampedMinY,
            width: clampedMaxX - clampedMinX,
            height: clampedMaxY - clampedMinY,
        };

        const fillCanvas = new OffscreenCanvas(bbox.width, bbox.height);
        const ctx = fillCanvas.getContext("2d");
        if (!ctx) {
            this.resetState();
            return;
        }

        const r = (brushColor >> 16) & 0xff;
        const g = (brushColor >> 8) & 0xff;
        const b = brushColor & 0xff;

        ctx.beginPath();
        for (let i = 0; i < this.polygon.length; i++) {
            const lx = this.polygon[i].x - bbox.x;
            const ly = this.polygon[i].y - bbox.y;
            if (i === 0) {
                ctx.moveTo(lx, ly);
            } else {
                ctx.lineTo(lx, ly);
            }
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
        ctx.fill("nonzero");

        const rgba = new Uint8Array(
            ctx.getImageData(0, 0, bbox.width, bbox.height).data,
        );
        if (selectionMask) {
            let writtenPixels = 0;
            for (let row = 0; row < bbox.height; row++) {
                const maskRowOff = (bbox.y + row) * this.docWidth + bbox.x;
                const rgbaRowOff = row * bbox.width * 4;
                for (let col = 0; col < bbox.width; col++) {
                    const o = rgbaRowOff + col * 4;
                    if (selectionMask[maskRowOff + col] === 0) {
                        rgba[o + 3] = 0;
                    } else if (rgba[o + 3] > 0) {
                        writtenPixels++;
                    }
                }
            }
            if (writtenPixels === 0) {
                this.resetState();
                return;
            }
        }
        if (this.isWebGLBackend) {
            flipRowsInPlace(rgba, bbox.width, bbox.height);
        }

        tileHistoryManager.beginStroke(activeLayer.renderTarget);
        await tileHistoryManager.waitUntilStrokeReady();
        if (this.disposed) {
            return;
        }

        const fillTex = this.createPixelTexture(rgba, bbox.width, bbox.height);
        const prevTarget = this.renderer.getRenderTarget();
        const prevAutoClear = this.renderer.autoClear;
        const scaleY = this.isWebGLBackend ? -bbox.height : bbox.height;

        const useGrain = Boolean(paperGrain?.enabled);
        this.fillGrainEnabledUniform.value = useGrain ? 1.0 : 0.0;
        this.fillGrainScaleUniform.value = paperGrain?.scale ?? 1.0;
        this.fillGrainMinUniform.value = paperGrain?.min ?? 1.0;

        try {
            const fillSample = texture(fillTex, uv());
            const paperCell = floor(
                positionWorld.xy.mul(this.fillGrainScaleUniform),
            );
            const paperHash = fract(
                sin(dot(paperCell, vec2(127.1, 311.7))).mul(43758.5453123),
            );
            const paper = mix(
                this.fillGrainMinUniform,
                float(1.0),
                paperHash,
            );
            const grainFactor = mix(
                float(1.0),
                paper,
                this.fillGrainEnabledUniform,
            );

            this.blitFillMat.colorNode = fillSample.rgb;
            this.blitFillMat.opacityNode = fillSample.a.mul(grainFactor);
            this.blitFillMat.needsUpdate = true;

            this.blitFillMesh.position.set(
                bbox.x + bbox.width * 0.5,
                bbox.y + bbox.height * 0.5,
                0,
            );
            this.blitFillMesh.scale.set(bbox.width, scaleY, 1);

            this.renderer.setRenderTarget(activeLayer.renderTarget);
            this.renderer.autoClear = false;
            this.renderer.render(this.blitFillScene, this.bakeCamera);
        } finally {
            this.renderer.setRenderTarget(prevTarget);
            this.renderer.autoClear = prevAutoClear;
            fillTex.dispose();
        }

        tileHistoryManager.expandBounds(bbox.x, bbox.y, 0);
        tileHistoryManager.expandBounds(
            bbox.x + bbox.width,
            bbox.y + bbox.height,
            0,
        );
        tileHistoryManager.commitStroke(
            activeLayer.meta.id,
            activeLayer.renderTarget,
            onCommitted,
        );

        this.resetState();
    }

    private startDrawing(x: number, y: number): void {
        this.disposeSelectionTextures();
        this.state = "drawing";
        this.polygon = [{ x, y }];
        this.bbox = null;
        this.baseRect = null;
        this.currentRect = null;
        this.flipX = false;
        this.flipY = false;
        this.hasLifted = false;
        this.activeHandle = null;
        this.dragStartRect = null;
        this.boxLine.visible = false;
        this.handleGroup.visible = false;
        this.outlineLine.position.set(0, 0, 0.2);
        this.outlineAnimatedUniform.value = 0.0;
        this.updateOutlineGeometry(false);
    }

    private appendDrawingPoint(x: number, y: number): boolean {
        if (this.polygon.length >= MAX_POLYGON_POINTS) {
            return false;
        }
        const prev = this.polygon[this.polygon.length - 1];
        if (prev) {
            const dx = x - prev.x;
            const dy = y - prev.y;
            if (dx * dx + dy * dy < MIN_POINT_DIST_SQ) {
                return false;
            }
        }
        this.polygon.push({ x, y });
        this.updateOutlineGeometry(false);
        return true;
    }

    private finishDrawing(): void {
        if (this.polygon.length < 3) {
            this.resetState();
            return;
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const pt of this.polygon) {
            if (pt.x < minX) minX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y > maxY) maxY = pt.y;
        }

        if (
            maxX - minX < MIN_SELECTION_EXTENT &&
            maxY - minY < MIN_SELECTION_EXTENT
        ) {
            this.resetState();
            return;
        }

        // Clamp extraction bounding box to document pixel bounds
        const clampedMinX = Math.max(0, Math.floor(minX));
        const clampedMinY = Math.max(0, Math.floor(minY));
        const clampedMaxX = Math.min(this.docWidth, Math.ceil(maxX));
        const clampedMaxY = Math.min(this.docHeight, Math.ceil(maxY));

        if (clampedMinX < clampedMaxX && clampedMinY < clampedMaxY) {
            this.bbox = {
                x: clampedMinX,
                y: clampedMinY,
                width: clampedMaxX - clampedMinX,
                height: clampedMaxY - clampedMinY,
            };
            this.baseRect = { ...this.bbox };
            this.currentRect = { ...this.bbox };
        } else {
            // Selection lies completely outside document bounds; allow empty transform
            this.bbox = null;
            this.baseRect = {
                x: minX,
                y: minY,
                width: Math.max(MIN_TRANSFORM_SIZE, maxX - minX),
                height: Math.max(MIN_TRANSFORM_SIZE, maxY - minY),
            };
            this.currentRect = { ...this.baseRect };
        }

        this.flipX = false;
        this.flipY = false;
        this.state = "selected";
        this.outlineAnimatedUniform.value = 1.0;
        this.updateOutlineGeometry(true);
        this.updateTransformOverlay();
    }

    private mapPolygonPoint(pt: Point2D): Point2D {
        if (
            !this.baseRect ||
            !this.currentRect ||
            this.baseRect.width <= 0 ||
            this.baseRect.height <= 0
        ) {
            return pt;
        }
        const u = (pt.x - this.baseRect.x) / this.baseRect.width;
        const v = (pt.y - this.baseRect.y) / this.baseRect.height;
        const fu = this.flipX ? 1 - u : u;
        const fv = this.flipY ? 1 - v : v;
        return {
            x: this.currentRect.x + fu * this.currentRect.width,
            y: this.currentRect.y + fv * this.currentRect.height,
        };
    }

    private updateOutlineGeometry(closed: boolean): void {
        const count = this.polygon.length;
        if (count < 2) {
            this.outlineGeo.setDrawRange(0, 0);
            this.outlineLine.visible = false;
            return;
        }

        const halfW = this.docWidth * 0.5;
        const halfH = this.docHeight * 0.5;
        let accumDist = 0;
        let prevMapped: Point2D | null = null;
        let firstMapped: Point2D | null = null;

        for (let i = 0; i < count; i++) {
            const pt = closed
                ? this.mapPolygonPoint(this.polygon[i])
                : this.polygon[i];
            if (i === 0) {
                firstMapped = pt;
            }
            if (prevMapped) {
                accumDist += Math.hypot(pt.x - prevMapped.x, pt.y - prevMapped.y);
            }
            const idx = i * 3;
            this.outlinePositions[idx] = pt.x - halfW;
            this.outlinePositions[idx + 1] = pt.y - halfH;
            this.outlinePositions[idx + 2] = 0;
            this.outlineDistances[i] = accumDist;
            prevMapped = pt;
        }

        let drawCount = count;
        if (closed && firstMapped && prevMapped) {
            accumDist += Math.hypot(
                firstMapped.x - prevMapped.x,
                firstMapped.y - prevMapped.y,
            );
            const idx = count * 3;
            this.outlinePositions[idx] = firstMapped.x - halfW;
            this.outlinePositions[idx + 1] = firstMapped.y - halfH;
            this.outlinePositions[idx + 2] = 0;
            this.outlineDistances[count] = accumDist;
            drawCount = count + 1;
        }

        this.outlinePositionAttr.needsUpdate = true;
        this.outlineDistAttr.needsUpdate = true;
        this.outlineGeo.setDrawRange(0, drawCount);
        this.outlineLine.visible = true;
    }

    private updateTransformOverlay(): void {
        const showTransform =
            this.mode !== "fill" &&
            this.currentRect !== null &&
            (this.state === "selected" ||
                this.state === "moving" ||
                this.state === "resizing");

        if (!showTransform || !this.currentRect) {
            this.boxLine.visible = false;
            this.handleGroup.visible = false;
            return;
        }

        const halfW = this.docWidth * 0.5;
        const halfH = this.docHeight * 0.5;
        const r = this.currentRect;
        const x0 = r.x - halfW;
        const y0 = r.y - halfH;
        const x1 = r.x + r.width - halfW;
        const y1 = r.y + r.height - halfH;

        const corners: [number, number][] = [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
            [x0, y0],
        ];
        for (let i = 0; i < corners.length; i++) {
            const idx = i * 3;
            this.boxPositions[idx] = corners[i][0];
            this.boxPositions[idx + 1] = corners[i][1];
            this.boxPositions[idx + 2] = 0;
        }
        this.boxPositionAttr.needsUpdate = true;
        this.boxLine.visible = true;

        const safeZoom = Math.max(0.1, this.lastZoom);
        const borderSize = HANDLE_VISUAL_BORDER_PX / safeZoom;
        const fillSize = HANDLE_VISUAL_FILL_PX / safeZoom;

        for (let i = 0; i < HANDLE_ORDER.length; i++) {
            const pos = getHandlePosition(r, HANDLE_ORDER[i]);
            const hx = pos.x - halfW;
            const hy = pos.y - halfH;

            const borderMesh = this.handleBorderMeshes[i];
            borderMesh.position.set(hx, hy, 0.22);
            borderMesh.scale.set(borderSize, borderSize, 1);

            const fillMesh = this.handleFillMeshes[i];
            fillMesh.position.set(hx, hy, 0.23);
            fillMesh.scale.set(fillSize, fillSize, 1);
        }
        this.handleGroup.visible = true;
    }

    private async liftSelectedPixels(
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
    ): Promise<void> {
        const bbox = this.bbox;
        if (!bbox) return;

        // Snapshot full active layer to shadowTarget before mutating pixels
        tileHistoryManager.beginStroke(activeLayer.renderTarget);
        await tileHistoryManager.waitUntilStrokeReady();

        if (this.disposed) return;

        // Read bbox region in upright top-down document orientation
        const uprightRgba = await this.readRegionUpright(
            activeLayer.renderTarget,
            bbox,
        );

        const srcCanvas = new OffscreenCanvas(bbox.width, bbox.height);
        const srcCtx = srcCanvas.getContext("2d");
        if (!srcCtx) {
            await tileHistoryManager.revertStroke(activeLayer.renderTarget);
            return;
        }
        const srcImageData = srcCtx.createImageData(bbox.width, bbox.height);
        srcImageData.data.set(uprightRgba);
        srcCtx.putImageData(srcImageData, 0, 0);

        const traceLocalPolygon = (
            ctx: OffscreenCanvasRenderingContext2D,
        ): void => {
            ctx.beginPath();
            for (let i = 0; i < this.polygon.length; i++) {
                const lx = this.polygon[i].x - bbox.x;
                const ly = this.polygon[i].y - bbox.y;
                if (i === 0) {
                    ctx.moveTo(lx, ly);
                } else {
                    ctx.lineTo(lx, ly);
                }
            }
            ctx.closePath();
        };

        // 1. Extract floating pixels clipped strictly inside the polygon
        const floatCanvas = new OffscreenCanvas(bbox.width, bbox.height);
        const floatCtx = floatCanvas.getContext("2d");
        if (!floatCtx) {
            await tileHistoryManager.revertStroke(activeLayer.renderTarget);
            return;
        }

        floatCtx.save();
        traceLocalPolygon(floatCtx);
        floatCtx.clip();
        floatCtx.drawImage(srcCanvas, 0, 0);
        floatCtx.restore();

        const floatingRgba = new Uint8Array(
            floatCtx.getImageData(0, 0, bbox.width, bbox.height).data,
        );

        let cutBaseRgba: Uint8Array | null = null;
        if (this.mode === "cut") {
            // 2. Build cut-base region with the polygon interior punched out
            const cutCanvas = new OffscreenCanvas(bbox.width, bbox.height);
            const cutCtx = cutCanvas.getContext("2d");
            if (!cutCtx) {
                await tileHistoryManager.revertStroke(activeLayer.renderTarget);
                return;
            }
            cutCtx.drawImage(srcCanvas, 0, 0);
            cutCtx.globalCompositeOperation = "destination-out";
            traceLocalPolygon(cutCtx);
            cutCtx.fillStyle = "#000000";
            cutCtx.fill();

            cutBaseRgba = new Uint8Array(
                cutCtx.getImageData(0, 0, bbox.width, bbox.height).data,
            );
        }

        // Convert back to backend row order so blit scale matches TileHistoryManager
        if (this.isWebGLBackend) {
            flipRowsInPlace(floatingRgba, bbox.width, bbox.height);
            if (cutBaseRgba) {
                flipRowsInPlace(cutBaseRgba, bbox.width, bbox.height);
            }
        }

        this.disposeSelectionTextures();

        if (cutBaseRgba) {
            this.cutBaseTex = this.createPixelTexture(
                cutBaseRgba,
                bbox.width,
                bbox.height,
            );
            this.blitCutMat.colorNode = texture(this.cutBaseTex, uv());
            this.blitCutMat.needsUpdate = true;
        }

        this.floatingTex = this.createPixelTexture(
            floatingRgba,
            bbox.width,
            bbox.height,
        );
        const floatSample = texture(this.floatingTex, uv());
        this.blitFloatMat.colorNode = floatSample.rgb;
        this.blitFloatMat.opacityNode = floatSample.a;
        this.blitFloatMat.needsUpdate = true;

        this.hasLifted = true;
    }

    private async renderFloatingPreview(
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
    ): Promise<void> {
        const bbox = this.bbox;
        const rect = this.currentRect;
        if (!bbox || !rect || !this.floatingTex) {
            return;
        }

        const restored = await tileHistoryManager.restoreActiveLayerFromShadow(
            activeLayer.renderTarget,
        );
        if (!restored || this.disposed) {
            return;
        }

        // Non-destructive filter selection: Nearest at 1:1 scale, Linear when scaled
        const isScaled =
            Math.abs(rect.width - bbox.width) > 0.01 ||
            Math.abs(rect.height - bbox.height) > 0.01;
        const nextFilter = isScaled ? THREE.LinearFilter : THREE.NearestFilter;
        if (
            this.floatingTex.minFilter !== nextFilter ||
            this.floatingTex.magFilter !== nextFilter
        ) {
            this.floatingTex.minFilter = nextFilter;
            this.floatingTex.magFilter = nextFilter;
            this.floatingTex.needsUpdate = true;
            this.blitFloatMat.needsUpdate = true;
        }

        const prevTarget = this.renderer.getRenderTarget();
        const prevAutoClear = this.renderer.autoClear;

        try {
            this.renderer.setRenderTarget(activeLayer.renderTarget);
            this.renderer.autoClear = false;

            // 1. Cut mode only: overwrite original bbox with the cut-out base (NoBlending)
            if (this.mode === "cut" && this.cutBaseTex) {
                const cutScaleY = this.isWebGLBackend
                    ? -bbox.height
                    : bbox.height;
                this.blitCutMesh.position.set(
                    bbox.x + bbox.width * 0.5,
                    bbox.y + bbox.height * 0.5,
                    0,
                );
                this.blitCutMesh.scale.set(bbox.width, cutScaleY, 1);
                this.renderer.render(this.blitCutScene, this.bakeCamera);
            }

            // 2. Alpha-composite lifted pixels with current rect, scale, and flip
            const signedScaleX = this.flipX ? -rect.width : rect.width;
            const baseScaleY = this.isWebGLBackend ? -rect.height : rect.height;
            const signedScaleY = this.flipY ? -baseScaleY : baseScaleY;

            this.blitFloatMesh.position.set(
                rect.x + rect.width * 0.5,
                rect.y + rect.height * 0.5,
                0,
            );
            this.blitFloatMesh.scale.set(signedScaleX, signedScaleY, 1);
            this.renderer.render(this.blitFloatScene, this.bakeCamera);
        } finally {
            this.renderer.setRenderTarget(prevTarget);
            this.renderer.autoClear = prevAutoClear;
        }
    }

    private async readRegionUpright(
        target: THREE.RenderTarget,
        bbox: IntRect,
    ): Promise<Uint8Array> {
        const readY = this.isWebGLBackend
            ? this.docHeight - (bbox.y + bbox.height)
            : bbox.y;
        const raw = await this.renderer.readRenderTargetPixelsAsync(
            target,
            bbox.x,
            readY,
            bbox.width,
            bbox.height,
        );
        const expectedBytes = bbox.width * bbox.height * 4;
        const rgba = new Uint8Array(
            raw.buffer,
            raw.byteOffset,
            expectedBytes,
        ).slice();

        if (this.isWebGLBackend) {
            flipRowsInPlace(rgba, bbox.width, bbox.height);
        }
        return rgba;
    }

    private createPixelTexture(
        rgba: Uint8Array,
        width: number,
        height: number,
    ): THREE.DataTexture {
        const tex = new THREE.DataTexture(
            rgba,
            width,
            height,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        tex.minFilter = THREE.NearestFilter;
        tex.magFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
    }

    private disposeSelectionTextures(): void {
        if (this.cutBaseTex) {
            this.cutBaseTex.dispose();
            this.cutBaseTex = null;
        }
        if (this.floatingTex) {
            this.floatingTex.dispose();
            this.floatingTex = null;
        }
    }

    private resetState(): void {
        this.disposeSelectionTextures();
        this.state = "idle";
        this.polygon = [];
        this.bbox = null;
        this.baseRect = null;
        this.currentRect = null;
        this.flipX = false;
        this.flipY = false;
        this.hasLifted = false;
        this.activeHandle = null;
        this.dragStartRect = null;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.dragStartFlipX = false;
        this.dragStartFlipY = false;
        this.outlineLine.visible = false;
        this.outlineLine.position.set(0, 0, 0.2);
        this.outlineGeo.setDrawRange(0, 0);
        this.outlineAnimatedUniform.value = 0.0;
        this.boxLine.visible = false;
        this.handleGroup.visible = false;
    }
}
