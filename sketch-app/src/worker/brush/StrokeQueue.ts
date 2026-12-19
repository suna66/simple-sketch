import type * as THREE from "three/webgpu";
import {
    MAX_STAMPS_PER_FRAME,
    POINTER_STRIDE,
    STAMP_STRIDE,
    type PointerPoint,
} from "./types";
import { TileHistoryManager } from "./TileHistoryManager";
import Material from "../materials/Material";
import type { MaterialStamp } from "../materials/Material";

/**
 * Manages stroke interpolation and a zero-allocation fixed-length stamp queue.
 */
export class StrokeQueue {
    private _material: Material | null = null;

    private isDrawing = false;
    private lastPoint: PointerPoint | null = null;
    private _tileHistoryManager: TileHistoryManager | null = null;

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
    ): Promise<void> {
        for (let i = 0; i < buffer.length; i += POINTER_STRIDE) {
            const phase = buffer[i];
            const x = buffer[i + 1];
            const y = buffer[i + 2];
            const pressure = buffer[i + 3] || 0.5;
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
                this.isDrawing = true;
                this.lastPoint = { x, y, pressure, tiltX, tiltY };
                this._tileHistoryManager?.beginStroke(layerTarget);
            } else if (phase === 1 && this.isDrawing && this.lastPoint) {
                const current = { x, y, pressure, tiltX, tiltY };
                await this.enqueueSegment(
                    this.lastPoint,
                    current,
                    flushCurrentStamps,
                );
                this.lastPoint = current;
            } else if (phase === 2) {
                if (this.isDrawing) {
                    if (this.lastPoint) {
                        const current = { x, y, pressure, tiltX, tiltY };
                        await this.enqueueSegment(
                            this.lastPoint,
                            current,
                            flushCurrentStamps,
                        );
                    }
                    this.isDrawing = false;
                    this.lastPoint = null;
                    await flushCurrentStamps();
                    this._tileHistoryManager?.commitStroke(
                        layerId,
                        layerTarget,
                        onHistoryUpdated,
                    );
                }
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
        const avgSize = this._material.toolSize * (0.3 + avgPressure * 0.7);
        const step = Math.max(0.8, avgSize * 0.18);
        const materialStamp: MaterialStamp = {
            size: 0,
            sizeX: 0,
            sizeY: 0,
            pressure: 0,
            stampX: 0,
            stampY: 0,
            rotation: 0,
        };

        for (let d = 0; d < dist; d += step) {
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

            if (sizeX <= 0 || sizeY <= 0 || materialStamp.pressure <= 0) {
                continue;
            }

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
