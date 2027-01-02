import type * as THREE from "three/webgpu";
import {
    MAX_STAMPS_PER_FRAME,
    POINTER_STRIDE,
    STAMP_STRIDE,
    type PointerPoint,
} from "./types";
import { TileHistoryManager } from "./TileHistoryManager";
import {
    generateShapePoints,
    recognizeShape,
    transformSnappedShape,
    type Point2D,
    type RecognizedShape,
} from "./ShapeRecognizer";
import Material from "../materials/Material";
import type { MaterialStamp } from "../materials/Material";

const MAX_RECORDED_STROKE_POINTS = 2048;
const MIN_RECORD_POINT_DIST = 2.0;
const SNAP_DRAG_DEADZONE_SCREEN_PX = 12.0;
const LIFT_STABILIZE_WINDOW_MS = 60;
const LIFT_MAX_JITTER_SCREEN_PX = 10.0;
const MAX_SNAP_DRAG_TRAIL = 32;

/**
 * Manages stroke interpolation, QuickShape stroke recording/snapping,
 * and a zero-allocation fixed-length stamp queue.
 */
export class StrokeQueue {
    private _material: Material | null = null;

    private isDrawing = false;
    private lastPoint: PointerPoint | null = null;
    private distanceSinceLastStamp = 0;
    private hasEmittedStrokeStamp = false;
    private _tileHistoryManager: TileHistoryManager | null = null;
    private rawPoints: PointerPoint[] = [];
    private snappedShape: RecognizedShape | null = null;
    private snapAnchor: Point2D | null = null;
    private isSnapDragging = false;
    private snapDragTrail: Array<{ x: number; y: number; timeMs: number }> = [];
    private snapTemplate: {
        pressure: number;
        tiltX: number;
        tiltY: number;
    } | null = null;

    private readonly queue = new Float32Array(
        MAX_STAMPS_PER_FRAME * STAMP_STRIDE,
    );
    private queuedCount = 0;

    /**
     * Sets the TileHistoryManager used to record undo/redo snapshots.
     */
    set tileHistoryManager(manager: TileHistoryManager | null) {
        this._tileHistoryManager = manager;
    }
    /**
     * Returns the attached TileHistoryManager, if any.
     */
    get tileHistoryManager(): TileHistoryManager | null {
        return this._tileHistoryManager;
    }

    /**
     * Sets the active brush or eraser material used for stamp generation.
     */
    set material(mat: Material | null) {
        this._material = mat;
    }
    /**
     * Returns the currently active material.
     */
    get material(): Material | null {
        return this._material;
    }

    /**
     * Updates the tool size on the active material.
     */
    setToolSize(size: number): void {
        if (this._material) {
            this._material.toolSize = size;
        }
    }

    /**
     * Resets the queued stamps and active drawing state.
     */
    clear(): void {
        this.queuedCount = 0;
        this.isDrawing = false;
        this.lastPoint = null;
        this.distanceSinceLastStamp = 0;
        this.hasEmittedStrokeStamp = false;
        this.resetShapeState();
    }

    /**
     * Clears recorded QuickShape points and active snapped shape state.
     */
    private resetShapeState(): void {
        this.rawPoints.length = 0;
        this.snappedShape = null;
        this.snapAnchor = null;
        this.isSnapDragging = false;
        this.snapDragTrail.length = 0;
        this.snapTemplate = null;
    }

    /**
     * Records a stroke point if it moved far enough and fits within the point cap.
     */
    private recordRawPoint(pt: PointerPoint): void {
        if (this.rawPoints.length >= MAX_RECORDED_STROKE_POINTS) return;
        const prev = this.rawPoints[this.rawPoints.length - 1];
        if (
            !prev ||
            Math.hypot(pt.x - prev.x, pt.y - prev.y) >= MIN_RECORD_POINT_DIST
        ) {
            this.rawPoints.push({ ...pt });
        }
    }

    /**
     * Enqueues all segments of a snapped geometric shape using the active brush material.
     */
    private async renderShapeToQueue(
        shape: RecognizedShape,
        flushCurrentStamps: () => Promise<void>,
    ): Promise<void> {
        if (!this.snapTemplate) return;
        this.distanceSinceLastStamp = 0;
        this.hasEmittedStrokeStamp = false;
        const pts = generateShapePoints(shape, this.snapTemplate);
        for (let i = 1; i < pts.length; i++) {
            await this.enqueueSegment(pts[i - 1], pts[i], flushCurrentStamps);
        }
    }

    /**
     * Recognizes the active stroke as a geometric shape, restores the layer from shadowTarget,
     * and redraws the clean shape with the active brush material.
     * @returns True if a shape was recognized and redrawn.
     */
    async snapActiveStroke(
        layerTarget: THREE.RenderTarget,
        flushCurrentStamps: () => Promise<void>,
        allowSnap: boolean,
    ): Promise<boolean> {
        if (
            !this.isDrawing ||
            !allowSnap ||
            this.snappedShape ||
            !this._tileHistoryManager
        ) {
            return false;
        }

        if (this.lastPoint) {
            const prev = this.rawPoints[this.rawPoints.length - 1];
            if (
                !prev ||
                Math.hypot(
                    this.lastPoint.x - prev.x,
                    this.lastPoint.y - prev.y,
                ) >= 0.5
            ) {
                this.rawPoints.push({ ...this.lastPoint });
            }
        }

        const shape = recognizeShape(this.rawPoints);
        if (!shape) return false;

        let sumPressure = 0;
        let sumTiltX = 0;
        let sumTiltY = 0;
        for (const p of this.rawPoints) {
            sumPressure += p.pressure;
            sumTiltX += p.tiltX;
            sumTiltY += p.tiltY;
        }
        const n = Math.max(1, this.rawPoints.length);

        this.queuedCount = 0;
        const restored =
            await this._tileHistoryManager.restoreActiveLayerFromShadow(
                layerTarget,
            );
        if (!restored) return false;

        const anchorPt =
            this.lastPoint ?? this.rawPoints[this.rawPoints.length - 1];
        this.snappedShape = shape;
        this.snapAnchor = { x: anchorPt.x, y: anchorPt.y };
        this.isSnapDragging = false;
        this.snapDragTrail.length = 0;
        this.snapTemplate = {
            pressure: sumPressure / n,
            tiltX: sumTiltX / n,
            tiltY: sumTiltY / n,
        };

        await this.renderShapeToQueue(shape, flushCurrentStamps);
        await flushCurrentStamps();
        return true;
    }

    /**
     * Returns true if there are un-flushed stamps in the queue.
     */
    hasQueuedStamps(): boolean {
        return this.queuedCount > 0;
    }

    /**
     * Processes a pointer buffer already transformed into canvas coordinates,
     * interpolating strokes into the stamp queue and synchronizing stroke
     * lifecycle with TileHistoryManager.
     */
    async processCanvasPointerBuffer(
        buffer: Float32Array,
        layerTarget: THREE.RenderTarget,
        layerId: string,
        flushCurrentStamps: () => Promise<void>,
        onHistoryUpdated?: () => void,
        zoom = 1.0,
    ): Promise<void> {
        const safeZoom = Math.max(0.1, zoom);
        const nowMs = performance.now();
        let pendingSnapDragPoint: Point2D | null = null;

        const isLiftJitterPressure = (rawPressure: number): boolean => {
            if (!this.snapTemplate || rawPressure <= 0) return false;
            const threshold = Math.min(0.12, this.snapTemplate.pressure * 0.25);
            return rawPressure < threshold;
        };

        const recordSnapDragPoint = (pt: Point2D): void => {
            this.snapDragTrail.push({ x: pt.x, y: pt.y, timeMs: nowMs });
            if (this.snapDragTrail.length > MAX_SNAP_DRAG_TRAIL) {
                this.snapDragTrail.shift();
            }
        };

        const resolveStabilizedReleasePoint = (): Point2D | null => {
            if (!this.isSnapDragging || this.snapDragTrail.length < 2) {
                return null;
            }
            const latest = this.snapDragTrail[this.snapDragTrail.length - 1];
            if (nowMs - latest.timeMs > LIFT_STABILIZE_WINDOW_MS) {
                return null;
            }
            const cutoff = nowMs - LIFT_STABILIZE_WINDOW_MS;
            let stable: { x: number; y: number; timeMs: number } | null = null;
            for (let k = this.snapDragTrail.length - 2; k >= 0; k--) {
                if (this.snapDragTrail[k].timeMs <= cutoff) {
                    stable = this.snapDragTrail[k];
                    break;
                }
            }
            if (!stable) {
                return null;
            }
            const screenDrift =
                Math.hypot(latest.x - stable.x, latest.y - stable.y) * safeZoom;
            if (screenDrift > 0.5 && screenDrift <= LIFT_MAX_JITTER_SCREEN_PX) {
                return { x: stable.x, y: stable.y };
            }
            return null;
        };

        for (let i = 0; i < buffer.length; i += POINTER_STRIDE) {
            const phase = buffer[i];
            const x = buffer[i + 1];
            const y = buffer[i + 2];
            const rawPressure = buffer[i + 3];
            const pressure = rawPressure || 0.5;
            const tiltX = Number.isFinite(buffer[i + 4]) ? buffer[i + 4] : 0;
            const tiltY = Number.isFinite(buffer[i + 5]) ? buffer[i + 5] : 0;

            if (phase === 0) {
                if (this.isDrawing) {
                    await flushCurrentStamps();
                    this._tileHistoryManager?.commitStroke(
                        layerId,
                        layerTarget,
                        onHistoryUpdated,
                    );
                }
                this.resetShapeState();
                this.isDrawing = true;
                this.distanceSinceLastStamp = 0;
                this.hasEmittedStrokeStamp = false;
                this.lastPoint = { x, y, pressure, tiltX, tiltY };
                this.recordRawPoint(this.lastPoint);
                this._tileHistoryManager?.beginStroke(layerTarget);
            } else if (phase === 1 && this.isDrawing && this.lastPoint) {
                const current = { x, y, pressure, tiltX, tiltY };
                if (this.snappedShape && this.snapAnchor) {
                    if (!isLiftJitterPressure(rawPressure)) {
                        if (!this.isSnapDragging) {
                            const screenDist =
                                Math.hypot(
                                    x - this.snapAnchor.x,
                                    y - this.snapAnchor.y,
                                ) * safeZoom;
                            if (screenDist > SNAP_DRAG_DEADZONE_SCREEN_PX) {
                                this.isSnapDragging = true;
                                if (this.snappedShape.kind !== "line") {
                                    // Re-anchor closed shapes at deadzone exit to avoid a sudden scale/rotation jump
                                    this.snapAnchor = { x, y };
                                }
                                recordSnapDragPoint({ x, y });
                                pendingSnapDragPoint = { x, y };
                            }
                        } else {
                            recordSnapDragPoint({ x, y });
                            pendingSnapDragPoint = { x, y };
                        }
                    }
                } else {
                    this.recordRawPoint(current);
                    await this.enqueueSegment(
                        this.lastPoint,
                        current,
                        flushCurrentStamps,
                    );
                }
                this.lastPoint = current;
            } else if (phase === 2) {
                if (this.isDrawing) {
                    const stabilizedPt =
                        this.snappedShape && this.snapAnchor
                            ? resolveStabilizedReleasePoint()
                            : null;
                    const finalSnapPoint = stabilizedPt ?? pendingSnapDragPoint;

                    if (
                        finalSnapPoint &&
                        this.isSnapDragging &&
                        this.snappedShape &&
                        this.snapAnchor
                    ) {
                        const transformed = transformSnappedShape(
                            this.snappedShape,
                            this.snapAnchor,
                            finalSnapPoint,
                        );
                        this.queuedCount = 0;
                        const restored =
                            await this._tileHistoryManager?.restoreActiveLayerFromShadow(
                                layerTarget,
                            );
                        if (restored) {
                            await this.renderShapeToQueue(
                                transformed,
                                flushCurrentStamps,
                            );
                        }
                        pendingSnapDragPoint = null;
                    } else if (!this.snappedShape && this.lastPoint) {
                        const current = { x, y, pressure, tiltX, tiltY };
                        await this.enqueueSegment(
                            this.lastPoint,
                            current,
                            flushCurrentStamps,
                        );
                    }
                    this.isDrawing = false;
                    this.lastPoint = null;
                    this.resetShapeState();
                    await flushCurrentStamps();
                    this._tileHistoryManager?.commitStroke(
                        layerId,
                        layerTarget,
                        onHistoryUpdated,
                    );
                }
            }
        }

        // Apply only the latest drag coordinate in this buffer for live QuickShape adjustment
        if (
            pendingSnapDragPoint &&
            this.isDrawing &&
            this.isSnapDragging &&
            this.snappedShape &&
            this.snapAnchor
        ) {
            const transformed = transformSnappedShape(
                this.snappedShape,
                this.snapAnchor,
                pendingSnapDragPoint,
            );
            this.queuedCount = 0;
            const restored =
                await this._tileHistoryManager?.restoreActiveLayerFromShadow(
                    layerTarget,
                );
            if (restored) {
                await this.renderShapeToQueue(transformed, flushCurrentStamps);
                await flushCurrentStamps();
            }
        }
    }

    /**
     * Interpolates stamps between two pointer points and enqueues them,
     * flushing mid-stroke if the fixed buffer reaches capacity.
     */
    private async enqueueSegment(
        p1: PointerPoint,
        p2: PointerPoint,
        flushCurrentStamps: () => Promise<void>,
    ): Promise<void> {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.01) return;
        if (!this._material) return;

        const avgPressure = (p1.pressure + p2.pressure) * 0.5;
        const step = this._material.getStampSpacing(avgPressure);
        const materialStamp: MaterialStamp = {
            size: 0,
            sizeX: 0,
            sizeY: 0,
            pressure: 0,
            stampX: 0,
            stampY: 0,
            rotation: 0,
        };

        let d = this.hasEmittedStrokeStamp
            ? Math.max(0, step - this.distanceSinceLastStamp)
            : 0;
        let emittedInSegment = false;
        let lastEmittedD = 0;

        while (d <= dist) {
            if (this.queuedCount >= MAX_STAMPS_PER_FRAME) {
                await flushCurrentStamps();
            }

            this._material.applyStamp(d, dist, p1, p2, materialStamp);

            const sizeX =
                materialStamp.sizeX > 0
                    ? materialStamp.sizeX
                    : materialStamp.size;
            const sizeY =
                materialStamp.sizeY > 0
                    ? materialStamp.sizeY
                    : materialStamp.size;

            if (sizeX > 0 && sizeY > 0 && materialStamp.pressure > 0) {
                const offset = this.queuedCount * STAMP_STRIDE;
                this.queue[offset] = materialStamp.stampX;
                this.queue[offset + 1] = materialStamp.stampY;
                this.queue[offset + 2] = sizeX;
                this.queue[offset + 3] = sizeY;
                this.queue[offset + 4] = materialStamp.rotation;
                this.queue[offset + 5] = materialStamp.pressure;
                this.queuedCount++;

                if (this._tileHistoryManager?.isStrokeActive) {
                    this._tileHistoryManager.expandBounds(
                        materialStamp.stampX,
                        materialStamp.stampY,
                        Math.max(sizeX, sizeY) * 0.75,
                    );
                }
            }

            emittedInSegment = true;
            lastEmittedD = d;
            this.hasEmittedStrokeStamp = true;
            d += step;
        }

        if (emittedInSegment) {
            this.distanceSinceLastStamp = Math.max(0, dist - lastEmittedD);
        } else {
            this.distanceSinceLastStamp += dist;
        }
    }

    /**
     * Uploads queued stamps to the InstancedMesh and renders them onto layerTarget.
     * @returns True if any stamps were flushed.
     */
    flushToLayer(
        renderer: THREE.WebGPURenderer,
        layerTarget: THREE.RenderTarget,
        bakeScene: THREE.Scene,
        orthoCamera: THREE.OrthographicCamera,
        stampMesh: THREE.InstancedMesh,
        pressureAttr: THREE.InstancedBufferAttribute,
    ): boolean {
        if (this.queuedCount === 0) return false;

        const matrixArray = stampMesh.instanceMatrix.array as Float32Array;
        const pressureArray = pressureAttr.array as Float32Array;

        for (let i = 0; i < this.queuedCount; i++) {
            const offset = i * STAMP_STRIDE;
            const x = this.queue[offset];
            const y = this.queue[offset + 1];
            const sizeX = this.queue[offset + 2];
            const sizeY = this.queue[offset + 3];
            const rot = this.queue[offset + 4];
            const pressure = this.queue[offset + 5];

            const cos = Math.cos(rot);
            const sin = Math.sin(rot);
            const mOffset = i * 16;

            matrixArray[mOffset] = cos * sizeX;
            matrixArray[mOffset + 1] = sin * sizeX;
            matrixArray[mOffset + 2] = 0;
            matrixArray[mOffset + 3] = 0;

            matrixArray[mOffset + 4] = -sin * sizeY;
            matrixArray[mOffset + 5] = cos * sizeY;
            matrixArray[mOffset + 6] = 0;
            matrixArray[mOffset + 7] = 0;

            matrixArray[mOffset + 8] = 0;
            matrixArray[mOffset + 9] = 0;
            matrixArray[mOffset + 10] = 1;
            matrixArray[mOffset + 11] = 0;

            matrixArray[mOffset + 12] = x;
            matrixArray[mOffset + 13] = y;
            matrixArray[mOffset + 14] = 0;
            matrixArray[mOffset + 15] = 1;

            pressureArray[i] = pressure;
        }

        stampMesh.count = this.queuedCount;

        stampMesh.instanceMatrix.clearUpdateRanges();
        stampMesh.instanceMatrix.addUpdateRange(0, this.queuedCount * 16);
        stampMesh.instanceMatrix.needsUpdate = true;

        pressureAttr.clearUpdateRanges();
        pressureAttr.addUpdateRange(0, this.queuedCount);
        pressureAttr.needsUpdate = true;

        renderer.setRenderTarget(layerTarget);
        renderer.autoClear = false;
        renderer.render(bakeScene, orthoCamera);

        stampMesh.count = 0;
        this.queuedCount = 0;
        return true;
    }
}
