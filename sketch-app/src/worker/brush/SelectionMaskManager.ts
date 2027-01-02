import * as THREE from "three/webgpu";
import {
    dot,
    float,
    floor,
    fract,
    max,
    min,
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
import {
    POINTER_STRIDE,
    type SelectionCombineMode,
} from "./types";
import type { LayerEntry } from "./LayerManager";
import type { TileHistoryManager } from "./TileHistoryManager";
import type { LassoFillGrainConfig } from "./LassoSelectionManager";
import {
    buildVisibleComposite,
    EDGE_SNAP_RADIUS_PX,
    extractFloodFillRegion,
    flipRowsInPlace,
    snapPolygonToColorEdges,
    type IntRect,
    type Point2D,
} from "./RegionExtraction";

export interface SelectionMaskBinding {
    texture: THREE.DataTexture;
    enabledUniform: THREE.UniformNode<"float", number>;
    docSizeUniform: THREE.UniformNode<"vec2", THREE.Vector2>;
}

type SelectGestureState = "idle" | "pending" | "drawing";

const TAP_MOVE_THRESHOLD_SCREEN_PX = 8.0;
const MIN_POINT_DIST_SQ = 4.0; // 2px decimation in document coordinates
const MAX_POLYGON_POINTS = 2048;
const MIN_POLYGON_EXTENT = 4; // px

/**
 * Manages the document-resolution selection mask (Uint8Array + GPU DataTexture),
 * full-canvas marching-ants boundary overlay, freehand selection with automatic 10px
 * color-edge snapping, tap magic-wand auto-selection, and one-button masked fill.
 */
export class SelectionMaskManager {
    private readonly renderer: THREE.WebGPURenderer;
    private readonly canvasGroup: THREE.Group;
    private readonly bakeCamera: THREE.OrthographicCamera;
    private readonly docWidth: number;
    private readonly docHeight: number;
    private readonly isWebGLBackend: boolean;

    // CPU & GPU selection mask storage (0 = unselected, 255 = selected)
    private readonly mask: Uint8Array;
    private readonly maskRgba: Uint8Array;
    private readonly maskTexture: THREE.DataTexture;
    private readonly maskEnabledUniform: THREE.UniformNode<"float", number>;
    private readonly docSizeUniform: THREE.UniformNode<"vec2", THREE.Vector2>;
    private readonly overlayDashPhaseUniform: THREE.UniformNode<
        "float",
        number
    >;
    private readonly overlayZoomUniform: THREE.UniformNode<"float", number>;

    // Full-canvas marching-ants boundary overlay
    private readonly overlayGeo: THREE.PlaneGeometry;
    private readonly overlayMat: THREE.MeshBasicNodeMaterial;
    private readonly overlayMesh: THREE.Mesh;

    // Freehand drag preview polyline
    private readonly previewPositions: Float32Array;
    private readonly previewPositionAttr: THREE.BufferAttribute;
    private readonly previewGeo: THREE.BufferGeometry;
    private readonly previewMat: THREE.LineBasicNodeMaterial;
    private readonly previewLine: THREE.Line;

    // Reusable quad resources for one-button selection fill with brush paperGrain
    private readonly blitGeo: THREE.PlaneGeometry;
    private readonly blitMat: THREE.MeshBasicNodeMaterial;
    private readonly blitMesh: THREE.Mesh;
    private readonly blitScene: THREE.Scene;
    private readonly grainEnabledUniform: THREE.UniformNode<"float", number>;
    private readonly grainScaleUniform: THREE.UniformNode<"float", number>;
    private readonly grainMinUniform: THREE.UniformNode<"float", number>;

    private combineMode: SelectionCombineMode = "add";
    private hasSelection = false;
    private bounds: IntRect | null = null;
    private gestureState: SelectGestureState = "idle";
    private startPoint: Point2D | null = null;
    private polygon: Point2D[] = [];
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

        const total = docWidth * docHeight;
        this.mask = new Uint8Array(total);
        this.maskRgba = new Uint8Array(total * 4);

        this.maskTexture = new THREE.DataTexture(
            this.maskRgba,
            docWidth,
            docHeight,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        this.maskTexture.minFilter = THREE.NearestFilter;
        this.maskTexture.magFilter = THREE.NearestFilter;
        this.maskTexture.wrapS = THREE.ClampToEdgeWrapping;
        this.maskTexture.wrapT = THREE.ClampToEdgeWrapping;
        this.maskTexture.generateMipmaps = false;
        this.maskTexture.needsUpdate = true;

        this.maskEnabledUniform = uniform(0.0);
        this.docSizeUniform = uniform(new THREE.Vector2(docWidth, docHeight));
        this.overlayDashPhaseUniform = uniform(0.0);
        this.overlayZoomUniform = uniform(1.0);

        // Full-canvas marching-ants overlay shader (supports holes, islands, and document edges)
        this.overlayGeo = new THREE.PlaneGeometry(docWidth, docHeight);
        const curUv = uv();
        const centerVal = texture(this.maskTexture, curUv).r;
        const stepPx = max(float(1.0), float(1.5).div(this.overlayZoomUniform));
        const stepUvX = stepPx.div(this.docSizeUniform.x);
        const stepUvY = stepPx.div(this.docSizeUniform.y);

        const leftU = curUv.x.sub(stepUvX);
        const rightU = curUv.x.add(stepUvX);
        const upV = curUv.y.sub(stepUvY);
        const downV = curUv.y.add(stepUvY);

        const leftVal = step(float(0.0), leftU).mul(
            texture(this.maskTexture, vec2(max(float(0.0), leftU), curUv.y)).r,
        );
        const rightVal = step(rightU, float(1.0)).mul(
            texture(this.maskTexture, vec2(min(float(1.0), rightU), curUv.y)).r,
        );
        const upVal = step(float(0.0), upV).mul(
            texture(this.maskTexture, vec2(curUv.x, max(float(0.0), upV))).r,
        );
        const downVal = step(downV, float(1.0)).mul(
            texture(this.maskTexture, vec2(curUv.x, min(float(1.0), downV))).r,
        );

        const minNeighbor = min(min(leftVal, rightVal), min(upVal, downVal));
        const isEdge = step(float(0.5), centerVal).mul(
            step(minNeighbor, float(0.5)),
        );

        const docPx = curUv.mul(this.docSizeUniform);
        const dashPhase = fract(
            docPx.x
                .add(docPx.y)
                .mul(this.overlayZoomUniform)
                .div(float(12.0))
                .sub(this.overlayDashPhaseUniform),
        );
        const isWhiteDash = step(float(0.5), dashPhase);
        const antsColor = mix(
            vec3(0.067, 0.094, 0.153), // dark charcoal (#111827)
            vec3(1.0, 1.0, 1.0), // white (#ffffff)
            isWhiteDash,
        );

        this.overlayMat = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        this.overlayMat.colorNode = antsColor;
        this.overlayMat.opacityNode = isEdge
            .mul(float(0.95))
            .mul(this.maskEnabledUniform);

        this.overlayMesh = new THREE.Mesh(this.overlayGeo, this.overlayMat);
        this.overlayMesh.visible = false;
        this.overlayMesh.frustumCulled = false;
        this.overlayMesh.renderOrder = 995;
        this.overlayMesh.position.set(0, 0, 0.18);
        this.canvasGroup.add(this.overlayMesh);

        // Pre-allocated freehand drag preview line
        this.previewPositions = new Float32Array((MAX_POLYGON_POINTS + 1) * 3);
        this.previewPositionAttr = new THREE.BufferAttribute(
            this.previewPositions,
            3,
        );
        this.previewPositionAttr.setUsage(THREE.DynamicDrawUsage);
        this.previewGeo = new THREE.BufferGeometry();
        this.previewGeo.setAttribute("position", this.previewPositionAttr);
        this.previewGeo.setDrawRange(0, 0);
        this.previewMat = new THREE.LineBasicNodeMaterial({
            color: 0x0ea5e9,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            opacity: 0.95,
        });
        this.previewLine = new THREE.Line(this.previewGeo, this.previewMat);
        this.previewLine.visible = false;
        this.previewLine.frustumCulled = false;
        this.previewLine.renderOrder = 1004;
        this.previewLine.position.set(0, 0, 0.24);
        this.canvasGroup.add(this.previewLine);

        // Reusable blit quad for one-button selection fill
        this.grainEnabledUniform = uniform(0.0);
        this.grainScaleUniform = uniform(1.0);
        this.grainMinUniform = uniform(1.0);
        this.blitGeo = new THREE.PlaneGeometry(1, 1);
        this.blitMat = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NormalBlending,
        });
        this.blitMesh = new THREE.Mesh(this.blitGeo, this.blitMat);
        this.blitScene = new THREE.Scene();
        this.blitScene.add(this.blitMesh);
    }

    /**
     * Exposes the shared GPU mask texture and uniforms for brush/eraser materials.
     */
    public getMaskBinding(): SelectionMaskBinding {
        return {
            texture: this.maskTexture,
            enabledUniform: this.maskEnabledUniform,
            docSizeUniform: this.docSizeUniform,
        };
    }

    /**
     * Returns whether an active non-empty selection mask exists.
     */
    public isActive(): boolean {
        return this.hasSelection;
    }

    /**
     * Returns true while a freehand drag or tap gesture is in progress.
     */
    public isGestureInProgress(): boolean {
        return this.gestureState !== "idle";
    }

    /**
     * Updates how subsequent selections combine with the existing mask.
     */
    public setCombineMode(mode: SelectionCombineMode): void {
        this.combineMode = mode;
    }

    /**
     * Returns the current selection combine mode.
     */
    public getCombineMode(): SelectionCombineMode {
        return this.combineMode;
    }

    /**
     * Advances the marching-ants animation when a selection mask is active.
     */
    public updateAnimation(timeSec: number, zoom: number): boolean {
        if (this.disposed || !this.hasSelection) {
            return false;
        }
        this.overlayZoomUniform.value = Math.max(0.1, zoom);
        this.overlayDashPhaseUniform.value = (timeSec * 2.0) % 1.0;
        return true;
    }

    /**
     * Processes a pointer batch (in document coordinates) for the unified select tool:
     * short tap (<= 8 screen px) triggers gap-closing Magic Wand auto-selection;
     * drag (> 8 screen px) triggers freehand selection with automatic 10px edge snapping.
     */
    public async processPointerBuffer(
        buffer: Float32Array,
        layers: readonly LayerEntry[],
        zoom: number,
        onSelectionChanged: (hasSelection: boolean) => void,
    ): Promise<boolean> {
        if (this.disposed || buffer.length < POINTER_STRIDE) {
            return false;
        }

        const safeZoom = Math.max(0.05, zoom);
        let dirty = false;

        for (let i = 0; i < buffer.length; i += POINTER_STRIDE) {
            const phase = buffer[i];
            const x = buffer[i + 1];
            const y = buffer[i + 2];

            if (phase === 0) {
                this.gestureState = "pending";
                this.startPoint = { x, y };
                this.polygon = [{ x, y }];
                this.hidePreviewLine();
                dirty = true;
            } else if (phase === 1) {
                if (this.gestureState === "pending" && this.startPoint) {
                    const screenDist =
                        Math.hypot(
                            x - this.startPoint.x,
                            y - this.startPoint.y,
                        ) * safeZoom;
                    if (screenDist > TAP_MOVE_THRESHOLD_SCREEN_PX) {
                        this.gestureState = "drawing";
                        this.appendPreviewPoint(x, y);
                        dirty = true;
                    }
                } else if (this.gestureState === "drawing") {
                    if (this.appendPreviewPoint(x, y)) {
                        dirty = true;
                    }
                }
            } else if (phase === 2) {
                if (this.gestureState === "pending" && this.startPoint) {
                    const seedX = Math.floor(x);
                    const seedY = Math.floor(y);
                    this.resetGesture();
                    const changed = await this.applyMagicWandAt(
                        seedX,
                        seedY,
                        layers,
                        onSelectionChanged,
                    );
                    if (changed) dirty = true;
                } else if (this.gestureState === "drawing") {
                    const rawPolygon = this.polygon.slice();
                    this.resetGesture();
                    dirty = true;
                    await this.applyFreehandPolygon(
                        rawPolygon,
                        layers,
                        onSelectionChanged,
                    );
                }
            }
        }

        return dirty;
    }

    /**
     * Aborts an in-progress selection drag/tap (e.g., 2-finger gesture or Esc during drag)
     * without clearing any already established selection mask.
     */
    public cancelActiveGesture(): boolean {
        if (this.gestureState === "idle") {
            return false;
        }
        this.resetGesture();
        return true;
    }

    /**
     * Fills the active selection mask on `activeLayer` with the current brush color,
     * alpha, and optional brush paperGrain, recording 1 Undo step while keeping
     * the selection mask active.
     */
    public async fillSelection(
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
        brushColor: number,
        brushAlpha: number,
        paperGrain: LassoFillGrainConfig | undefined,
        onCommitted: () => void,
    ): Promise<boolean> {
        if (this.disposed || !this.hasSelection || !this.bounds) {
            return false;
        }

        const clampedAlpha = Math.min(1, Math.max(0, brushAlpha));
        if (clampedAlpha <= 0) {
            return false;
        }

        const bbox = this.bounds;
        const r = (brushColor >> 16) & 0xff;
        const g = (brushColor >> 8) & 0xff;
        const b = brushColor & 0xff;
        const alphaByte = Math.round(clampedAlpha * 255);

        const rgba = new Uint8Array(bbox.width * bbox.height * 4);
        let selectedPixels = 0;
        for (let row = 0; row < bbox.height; row++) {
            const srcRowOff = (bbox.y + row) * this.docWidth + bbox.x;
            const dstRowOff = row * bbox.width * 4;
            for (let col = 0; col < bbox.width; col++) {
                if (this.mask[srcRowOff + col] !== 0) {
                    const o = dstRowOff + col * 4;
                    rgba[o] = r;
                    rgba[o + 1] = g;
                    rgba[o + 2] = b;
                    rgba[o + 3] = alphaByte;
                    selectedPixels++;
                }
            }
        }

        if (selectedPixels === 0) {
            return false;
        }

        if (this.isWebGLBackend) {
            flipRowsInPlace(rgba, bbox.width, bbox.height);
        }

        tileHistoryManager.beginStroke(activeLayer.renderTarget);
        await tileHistoryManager.waitUntilStrokeReady();
        if (this.disposed) {
            return false;
        }

        const fillTex = new THREE.DataTexture(
            rgba,
            bbox.width,
            bbox.height,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        fillTex.minFilter = THREE.NearestFilter;
        fillTex.magFilter = THREE.NearestFilter;
        fillTex.generateMipmaps = false;
        fillTex.needsUpdate = true;

        const prevTarget = this.renderer.getRenderTarget();
        const prevAutoClear = this.renderer.autoClear;
        const scaleY = this.isWebGLBackend ? -bbox.height : bbox.height;

        this.grainEnabledUniform.value = paperGrain?.enabled ? 1.0 : 0.0;
        this.grainScaleUniform.value = paperGrain?.scale ?? 1.0;
        this.grainMinUniform.value = paperGrain?.min ?? 1.0;

        try {
            const fillSample = texture(fillTex, uv());
            const paperCell = floor(
                positionWorld.xy.mul(this.grainScaleUniform),
            );
            const paperHash = fract(
                sin(dot(paperCell, vec2(127.1, 311.7))).mul(43758.5453123),
            );
            const paper = mix(this.grainMinUniform, float(1.0), paperHash);
            const grainFactor = mix(
                float(1.0),
                paper,
                this.grainEnabledUniform,
            );

            this.blitMat.colorNode = fillSample.rgb;
            this.blitMat.opacityNode = fillSample.a.mul(grainFactor);
            this.blitMat.needsUpdate = true;

            this.blitMesh.position.set(
                bbox.x + bbox.width * 0.5,
                bbox.y + bbox.height * 0.5,
                0,
            );
            this.blitMesh.scale.set(bbox.width, scaleY, 1);

            this.renderer.setRenderTarget(activeLayer.renderTarget);
            this.renderer.autoClear = false;
            this.renderer.render(this.blitScene, this.bakeCamera);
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

        return true;
    }

    /**
     * Inverts all pixels in the current selection mask.
     */
    public invertSelection(
        onSelectionChanged: (hasSelection: boolean) => void,
    ): boolean {
        if (this.disposed || !this.hasSelection) {
            return false;
        }
        for (let i = 0; i < this.mask.length; i++) {
            this.mask[i] = this.mask[i] !== 0 ? 0 : 255;
        }
        this.syncMaskToGpu(onSelectionChanged);
        return true;
    }

    /**
     * Clears the selection mask, hides the marching-ants overlay, and aborts any active gesture.
     */
    public clearSelection(
        onSelectionChanged?: (hasSelection: boolean) => void,
    ): boolean {
        const hadSomething = this.hasSelection || this.gestureState !== "idle";
        this.resetGesture();
        if (!this.hasSelection) {
            return hadSomething;
        }
        this.mask.fill(0);
        this.maskRgba.fill(0);
        this.bounds = null;
        this.hasSelection = false;
        this.maskEnabledUniform.value = 0.0;
        this.overlayMesh.visible = false;
        this.maskTexture.needsUpdate = true;
        onSelectionChanged?.(false);
        return true;
    }

    /**
     * Disposes all GPU resources owned by this manager.
     */
    public dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.canvasGroup.remove(this.overlayMesh);
        this.canvasGroup.remove(this.previewLine);
        this.maskTexture.dispose();
        this.overlayGeo.dispose();
        this.overlayMat.dispose();
        this.previewGeo.dispose();
        this.previewMat.dispose();
        this.blitGeo.dispose();
        this.blitMat.dispose();
    }

    private async applyMagicWandAt(
        seedX: number,
        seedY: number,
        layers: readonly LayerEntry[],
        onSelectionChanged: (hasSelection: boolean) => void,
    ): Promise<boolean> {
        if (
            seedX < 0 ||
            seedX >= this.docWidth ||
            seedY < 0 ||
            seedY >= this.docHeight
        ) {
            return false;
        }

        const composite = await buildVisibleComposite(
            this.renderer,
            layers,
            this.docWidth,
            this.docHeight,
            this.isWebGLBackend,
        );
        if (this.disposed) return false;

        const region = extractFloodFillRegion(
            composite,
            this.docWidth,
            this.docHeight,
            seedX,
            seedY,
        );
        if (!region) {
            return false;
        }

        this.combineBinaryRegion(region.mask, onSelectionChanged);
        return true;
    }

    private async applyFreehandPolygon(
        rawPolygon: readonly Point2D[],
        layers: readonly LayerEntry[],
        onSelectionChanged: (hasSelection: boolean) => void,
    ): Promise<boolean> {
        if (rawPolygon.length < 3) {
            return false;
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const pt of rawPolygon) {
            if (pt.x < minX) minX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y > maxY) maxY = pt.y;
        }
        if (
            maxX - minX < MIN_POLYGON_EXTENT &&
            maxY - minY < MIN_POLYGON_EXTENT
        ) {
            return false;
        }

        // Composite all visible layers and apply always-on 10px color-edge snapping
        const composite = await buildVisibleComposite(
            this.renderer,
            layers,
            this.docWidth,
            this.docHeight,
            this.isWebGLBackend,
        );
        if (this.disposed) return false;

        const snappedPolygon = snapPolygonToColorEdges(
            rawPolygon,
            composite,
            this.docWidth,
            this.docHeight,
            EDGE_SNAP_RADIUS_PX,
        );

        let sMinX = Infinity;
        let sMinY = Infinity;
        let sMaxX = -Infinity;
        let sMaxY = -Infinity;
        for (const pt of snappedPolygon) {
            if (pt.x < sMinX) sMinX = pt.x;
            if (pt.y < sMinY) sMinY = pt.y;
            if (pt.x > sMaxX) sMaxX = pt.x;
            if (pt.y > sMaxY) sMaxY = pt.y;
        }

        const x0 = Math.max(0, Math.floor(sMinX));
        const y0 = Math.max(0, Math.floor(sMinY));
        const x1 = Math.min(this.docWidth, Math.ceil(sMaxX));
        const y1 = Math.min(this.docHeight, Math.ceil(sMaxY));
        if (x0 >= x1 || y0 >= y1) {
            return false;
        }

        const bw = x1 - x0;
        const bh = y1 - y0;
        const rasterCanvas = new OffscreenCanvas(bw, bh);
        const ctx = rasterCanvas.getContext("2d");
        if (!ctx) {
            return false;
        }

        ctx.beginPath();
        for (let i = 0; i < snappedPolygon.length; i++) {
            const lx = snappedPolygon[i].x - x0;
            const ly = snappedPolygon[i].y - y0;
            if (i === 0) {
                ctx.moveTo(lx, ly);
            } else {
                ctx.lineTo(lx, ly);
            }
        }
        ctx.closePath();
        ctx.fillStyle = "#ffffff";
        ctx.fill("nonzero");

        const data = ctx.getImageData(0, 0, bw, bh).data;
        const regionMask = new Uint8Array(this.docWidth * this.docHeight);
        let anyPixel = false;
        for (let row = 0; row < bh; row++) {
            const dstRow = (y0 + row) * this.docWidth + x0;
            const srcRow = row * bw * 4;
            for (let col = 0; col < bw; col++) {
                if (data[srcRow + col * 4 + 3] >= 128) {
                    regionMask[dstRow + col] = 1;
                    anyPixel = true;
                }
            }
        }

        if (!anyPixel) {
            return false;
        }

        this.combineBinaryRegion(regionMask, onSelectionChanged);
        return true;
    }

    private combineBinaryRegion(
        binaryRegion: Uint8Array,
        onSelectionChanged: (hasSelection: boolean) => void,
    ): void {
        const total = this.mask.length;
        if (this.combineMode === "replace" || !this.hasSelection) {
            if (this.combineMode === "subtract" && !this.hasSelection) {
                return;
            }
            for (let i = 0; i < total; i++) {
                this.mask[i] = binaryRegion[i] !== 0 ? 255 : 0;
            }
        } else if (this.combineMode === "add") {
            for (let i = 0; i < total; i++) {
                if (binaryRegion[i] !== 0) {
                    this.mask[i] = 255;
                }
            }
        } else if (this.combineMode === "subtract") {
            for (let i = 0; i < total; i++) {
                if (binaryRegion[i] !== 0) {
                    this.mask[i] = 0;
                }
            }
        }

        this.syncMaskToGpu(onSelectionChanged);
    }

    private syncMaskToGpu(
        onSelectionChanged: (hasSelection: boolean) => void,
    ): void {
        const width = this.docWidth;
        const height = this.docHeight;
        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;

        for (let y = 0; y < height; y++) {
            const rowOff = y * width;
            for (let x = 0; x < width; x++) {
                const idx = rowOff + x;
                const val = this.mask[idx];
                const o = idx * 4;
                this.maskRgba[o] = val;
                this.maskRgba[o + 1] = val;
                this.maskRgba[o + 2] = val;
                this.maskRgba[o + 3] = val;
                if (val !== 0) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }

        const prevHasSelection = this.hasSelection;
        if (maxX >= minX && maxY >= minY) {
            this.bounds = {
                x: minX,
                y: minY,
                width: maxX - minX + 1,
                height: maxY - minY + 1,
            };
            this.hasSelection = true;
            this.maskEnabledUniform.value = 1.0;
            this.overlayMesh.visible = true;
        } else {
            this.bounds = null;
            this.hasSelection = false;
            this.maskEnabledUniform.value = 0.0;
            this.overlayMesh.visible = false;
        }

        this.maskTexture.needsUpdate = true;
        if (prevHasSelection !== this.hasSelection) {
            onSelectionChanged(this.hasSelection);
        }
    }

    private appendPreviewPoint(x: number, y: number): boolean {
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
        this.updatePreviewLine();
        return true;
    }

    private updatePreviewLine(): void {
        const count = this.polygon.length;
        if (count < 2) {
            this.hidePreviewLine();
            return;
        }
        const halfW = this.docWidth * 0.5;
        const halfH = this.docHeight * 0.5;
        for (let i = 0; i < count; i++) {
            const idx = i * 3;
            this.previewPositions[idx] = this.polygon[i].x - halfW;
            this.previewPositions[idx + 1] = this.polygon[i].y - halfH;
            this.previewPositions[idx + 2] = 0;
        }
        this.previewPositionAttr.needsUpdate = true;
        this.previewGeo.setDrawRange(0, count);
        this.previewLine.visible = true;
    }

    private hidePreviewLine(): void {
        this.previewGeo.setDrawRange(0, 0);
        this.previewLine.visible = false;
    }

    private resetGesture(): void {
        this.gestureState = "idle";
        this.startPoint = null;
        this.polygon = [];
        this.hidePreviewLine();
    }
}
