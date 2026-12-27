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

export type LassoState = "idle" | "drawing" | "selected" | "moving";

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

const MIN_POINT_DIST_SQ = 4.0; // 2px decimation threshold
const MAX_POLYGON_POINTS = 2048;
const MIN_SELECTION_EXTENT = 8; // px (cut/move)
const MIN_FILL_EXTENT = 4; // px (fill)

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
 * Manages freehand lasso polygon selection, pixel lifting/compositing preview
 * directly onto the active layer RenderTarget, and commit/cancel lifecycle.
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
    private readonly outlineDashPeriodUniform: THREE.UniformNode<"float", number>;
    private readonly outlineAnimatedUniform: THREE.UniformNode<"float", number>;

    // Reusable quad resources for blitting cutBase and floating textures onto RenderTarget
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
    private readonly fillGrainEnabledUniform: THREE.UniformNode<"float", number>;
    private readonly fillGrainScaleUniform: THREE.UniformNode<"float", number>;
    private readonly fillGrainMinUniform: THREE.UniformNode<"float", number>;

    private mode: LassoMode = "cut";
    private state: LassoState = "idle";
    private polygon: Point2D[] = [];
    private bbox: IntRect | null = null;
    private hasLifted = false;
    private cutBaseTex: THREE.DataTexture | null = null;
    private floatingTex: THREE.DataTexture | null = null;

    private offsetX = 0;
    private offsetY = 0;
    private dragStartX = 0;
    private dragStartY = 0;
    private dragBaseOffsetX = 0;
    private dragBaseOffsetY = 0;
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

        // Reusable blit meshes for cutBase (NoBlending) and floating (NormalBlending)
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
     * Returns the current lasso mode ("cut" or "fill").
     */
    public getMode(): LassoMode {
        return this.mode;
    }

    /**
     * Switches the active lasso mode ("cut" or "fill").
     */
    public setMode(mode: LassoMode): void {
        this.mode = mode;
        this.suppressUntilUp = false;
    }

    /**
     * Advances the marching-ants dash animation while a cut selection is active.
     * Returns true when the display scene should be re-rendered.
     */
    public updateAnimation(timeSec: number, zoom: number): boolean {
        if (
            this.disposed ||
            this.mode !== "cut" ||
            (this.state !== "selected" && this.state !== "moving")
        ) {
            return false;
        }
        const safeZoom = Math.max(0.1, zoom);
        this.outlineDashPeriodUniform.value = 12.0 / safeZoom;
        this.outlineDashPhaseUniform.value = (timeSec * 2.0) % 1.0;
        this.outlineAnimatedUniform.value = 1.0;
        return true;
    }

    /**
     * Returns true when a selection exists or is actively being drawn/moved.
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
        onCommitted: () => void,
        onSelectionStateChanged: () => void,
    ): Promise<boolean> {
        if (this.disposed || buffer.length < POINTER_STRIDE) {
            return false;
        }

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
            );
        }

        let dirty = false;
        let pendingMovePoint: Point2D | null = null;

        const flushPendingMove = async (): Promise<void> => {
            if (!pendingMovePoint || this.state !== "moving") {
                pendingMovePoint = null;
                return;
            }
            const nextOffsetX = Math.round(
                this.dragBaseOffsetX + (pendingMovePoint.x - this.dragStartX),
            );
            const nextOffsetY = Math.round(
                this.dragBaseOffsetY + (pendingMovePoint.y - this.dragStartY),
            );
            pendingMovePoint = null;

            if (nextOffsetX !== this.offsetX || nextOffsetY !== this.offsetY) {
                this.offsetX = nextOffsetX;
                this.offsetY = nextOffsetY;
                this.outlineLine.position.set(this.offsetX, this.offsetY, 0.2);
                if (this.hasLifted) {
                    await this.renderFloatingPreview(
                        activeLayer,
                        tileHistoryManager,
                    );
                }
                dirty = true;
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
                await flushPendingMove();

                if (this.state === "moving") {
                    this.state = "selected";
                }

                if (this.state === "idle" || this.state === "drawing") {
                    this.startDrawing(x, y);
                    dirty = true;
                } else if (this.state === "selected") {
                    const localX = x - this.offsetX;
                    const localY = y - this.offsetY;
                    if (isPointInPolygon(localX, localY, this.polygon)) {
                        this.state = "moving";
                        this.dragStartX = x;
                        this.dragStartY = y;
                        this.dragBaseOffsetX = this.offsetX;
                        this.dragBaseOffsetY = this.offsetY;

                        if (!this.hasLifted && this.bbox) {
                            await this.liftSelectedPixels(
                                activeLayer,
                                tileHistoryManager,
                            );
                            onSelectionStateChanged();
                        }
                    } else {
                        // Tap outside polygon commits selection and returns to idle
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
                } else if (this.state === "moving") {
                    pendingMovePoint = { x, y };
                }
            } else if (phase === 2) {
                await flushPendingMove();

                if (this.state === "drawing") {
                    this.finishDrawing();
                    onSelectionStateChanged();
                    dirty = true;
                } else if (this.state === "moving") {
                    // Stay in uncommitted "selected" state for further adjustments
                    this.state = "selected";
                    dirty = true;
                }
            }
        }

        await flushPendingMove();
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
        const dx = this.offsetX;
        const dy = this.offsetY;

        let committedMove = false;

        if (wasLifted && activeLayer && tileHistoryManager && bbox) {
            if (dx === 0 && dy === 0) {
                // No net displacement: restore pristine shadow without recording history
                await tileHistoryManager.revertStroke(activeLayer.renderTarget);
            } else {
                // Ensure the latest offset is rendered and bounds cover both source & dest
                await this.renderFloatingPreview(
                    activeLayer,
                    tileHistoryManager,
                );
                tileHistoryManager.expandBounds(bbox.x, bbox.y, 0);
                tileHistoryManager.expandBounds(
                    bbox.x + bbox.width,
                    bbox.y + bbox.height,
                    0,
                );
                tileHistoryManager.expandBounds(bbox.x + dx, bbox.y + dy, 0);
                tileHistoryManager.expandBounds(
                    bbox.x + bbox.width + dx,
                    bbox.y + bbox.height + dy,
                    0,
                );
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
     * back to its pre-drag offset while preserving the floating selection.
     */
    public async cancelActiveGesture(
        activeLayer: LayerEntry | undefined,
        tileHistoryManager: TileHistoryManager | null,
    ): Promise<boolean> {
        if (this.state === "drawing") {
            this.resetState();
            return true;
        }
        if (this.state === "moving") {
            this.state = "selected";
            this.offsetX = this.dragBaseOffsetX;
            this.offsetY = this.dragBaseOffsetY;
            this.outlineLine.position.set(this.offsetX, this.offsetY, 0.2);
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
        this.outlineGeo.dispose();
        this.outlineMat.dispose();
        this.blitGeo.dispose();
        this.blitCutMat.dispose();
        this.blitFloatMat.dispose();
        this.blitFillMat.dispose();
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

        if (
            maxX - minX < MIN_FILL_EXTENT &&
            maxY - minY < MIN_FILL_EXTENT
        ) {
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
        this.hasLifted = false;
        this.offsetX = 0;
        this.offsetY = 0;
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
        } else {
            // Selection lies completely outside document bounds; allow empty drag
            this.bbox = null;
        }

        this.state = "selected";
        this.outlineAnimatedUniform.value = 1.0;
        this.updateOutlineGeometry(true);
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

        for (let i = 0; i < count; i++) {
            const pt = this.polygon[i];
            if (i > 0) {
                const prev = this.polygon[i - 1];
                accumDist += Math.hypot(pt.x - prev.x, pt.y - prev.y);
            }
            const idx = i * 3;
            this.outlinePositions[idx] = pt.x - halfW;
            this.outlinePositions[idx + 1] = pt.y - halfH;
            this.outlinePositions[idx + 2] = 0;
            this.outlineDistances[i] = accumDist;
        }

        let drawCount = count;
        if (closed) {
            const first = this.polygon[0];
            const last = this.polygon[count - 1];
            accumDist += Math.hypot(first.x - last.x, first.y - last.y);
            const idx = count * 3;
            this.outlinePositions[idx] = first.x - halfW;
            this.outlinePositions[idx + 1] = first.y - halfH;
            this.outlinePositions[idx + 2] = 0;
            this.outlineDistances[count] = accumDist;
            drawCount = count + 1;
        }

        this.outlinePositionAttr.needsUpdate = true;
        this.outlineDistAttr.needsUpdate = true;
        this.outlineGeo.setDrawRange(0, drawCount);
        this.outlineLine.visible = true;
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
        // 2. Build cut-base region with the polygon interior punched out
        const cutCanvas = new OffscreenCanvas(bbox.width, bbox.height);
        const cutCtx = cutCanvas.getContext("2d");
        if (!floatCtx || !cutCtx) {
            await tileHistoryManager.revertStroke(activeLayer.renderTarget);
            return;
        }

        floatCtx.save();
        traceLocalPolygon(floatCtx);
        floatCtx.clip();
        floatCtx.drawImage(srcCanvas, 0, 0);
        floatCtx.restore();

        cutCtx.drawImage(srcCanvas, 0, 0);
        cutCtx.globalCompositeOperation = "destination-out";
        traceLocalPolygon(cutCtx);
        cutCtx.fillStyle = "#000000";
        cutCtx.fill();

        const floatingRgba = new Uint8Array(
            floatCtx.getImageData(0, 0, bbox.width, bbox.height).data,
        );
        const cutBaseRgba = new Uint8Array(
            cutCtx.getImageData(0, 0, bbox.width, bbox.height).data,
        );

        // Convert back to backend row order so blit scale matches TileHistoryManager
        if (this.isWebGLBackend) {
            flipRowsInPlace(floatingRgba, bbox.width, bbox.height);
            flipRowsInPlace(cutBaseRgba, bbox.width, bbox.height);
        }

        this.disposeSelectionTextures();
        this.cutBaseTex = this.createPixelTexture(
            cutBaseRgba,
            bbox.width,
            bbox.height,
        );
        this.floatingTex = this.createPixelTexture(
            floatingRgba,
            bbox.width,
            bbox.height,
        );

        this.blitCutMat.colorNode = texture(this.cutBaseTex, uv());
        this.blitCutMat.needsUpdate = true;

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
        if (!bbox || !this.cutBaseTex || !this.floatingTex) {
            return;
        }

        const restored = await tileHistoryManager.restoreActiveLayerFromShadow(
            activeLayer.renderTarget,
        );
        if (!restored || this.disposed) {
            return;
        }

        const prevTarget = this.renderer.getRenderTarget();
        const prevAutoClear = this.renderer.autoClear;
        const scaleY = this.isWebGLBackend ? -bbox.height : bbox.height;

        try {
            this.renderer.setRenderTarget(activeLayer.renderTarget);
            this.renderer.autoClear = false;

            // 1. Overwrite original bbox with the cut-out base (NoBlending)
            this.blitCutMesh.position.set(
                bbox.x + bbox.width * 0.5,
                bbox.y + bbox.height * 0.5,
                0,
            );
            this.blitCutMesh.scale.set(bbox.width, scaleY, 1);
            this.renderer.render(this.blitCutScene, this.bakeCamera);

            // 2. Alpha-composite lifted pixels at the displaced position
            this.blitFloatMesh.position.set(
                bbox.x + this.offsetX + bbox.width * 0.5,
                bbox.y + this.offsetY + bbox.height * 0.5,
                0,
            );
            this.blitFloatMesh.scale.set(bbox.width, scaleY, 1);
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
        this.hasLifted = false;
        this.offsetX = 0;
        this.offsetY = 0;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.dragBaseOffsetX = 0;
        this.dragBaseOffsetY = 0;
        this.outlineLine.visible = false;
        this.outlineLine.position.set(0, 0, 0.2);
        this.outlineGeo.setDrawRange(0, 0);
        this.outlineAnimatedUniform.value = 0.0;
    }
}
