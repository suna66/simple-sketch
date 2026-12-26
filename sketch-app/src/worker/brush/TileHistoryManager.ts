import * as THREE from "three/webgpu";
import { texture, uv } from "three/tsl";
import {
    extractRgbaRegion,
    isRgbaEqual,
    encodeRgba,
    type EncodedRgba,
    decodeRgba,
} from "../storage/utility";

const TILE_SIZE = 256;
const DEFAULT_MAX_HISTORY = 50;
const DEFAULT_MAX_HISTORY_BYTES = 256 * 1024 * 1024;

export interface TilePatch {
    readonly tx: number;
    readonly ty: number;

    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;

    readonly before: EncodedRgba;
    readonly after: EncodedRgba;
}

export interface PixelPatchCommand {
    readonly type: "pixelPatch";
    readonly layerId: string;
    readonly tiles: readonly TilePatch[];
    readonly byteLength: number;
}

interface StrokeBounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    hasPoints: boolean;
}

interface TileRange {
    readonly startTx: number;
    readonly startTy: number;
    readonly endTx: number;
    readonly endTy: number;
}

interface PixelRegion {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly pixels: Uint8Array;
}

export interface TileHistoryManagerOptions {
    /**
     * Maximum number of undo history entries.
     *
     * Default: 50
     */
    readonly maxHistory?: number;

    /**
     * Maximum total byte size for undo/redo history.
     *
     * Default: 256 MiB
     */
    readonly maxHistoryBytes?: number;

    /**
     * Callback invoked when an asynchronous operation fails.
     */
    readonly onError?: (error: unknown) => void;
}

/**
 * Creates an empty bounding box representing no stroke points.
 */
const createEmptyBounds = (): StrokeBounds => ({
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
    hasPoints: false,
});

/**
 * Returns the byte size of an encoded RGBA buffer.
 */
const getEncodedByteLength = (encoded: EncodedRgba): number =>
    encoded.data.byteLength;

/**
 * Returns the combined byte size of before/after snapshots in a tile patch.
 */
const getTilePatchByteLength = (patch: TilePatch): number =>
    getEncodedByteLength(patch.before) + getEncodedByteLength(patch.after);

/**
 * Manages tile-based undo/redo history for GPU RenderTarget layers using
 * shadow snapshots and RLE-compressed pixel patches.
 */
export class TileHistoryManager {
    private readonly renderer: THREE.WebGPURenderer;
    private readonly docWidth: number;
    private readonly docHeight: number;

    private readonly maxHistory: number;
    private readonly maxHistoryBytes: number;

    private readonly onError?: (error: unknown) => void;

    /**
     * RenderTarget storing a full-layer snapshot captured before each stroke.
     */
    private readonly shadowTarget: THREE.RenderTarget;

    private readonly orthoCamera: THREE.OrthographicCamera;
    private readonly blitScene: THREE.Scene;
    private readonly blitMesh: THREE.Mesh;
    private readonly blitMat: THREE.MeshBasicNodeMaterial;
    private lastBlitTexture: THREE.Texture | null = null;

    private readonly isWebGLBackend: boolean;

    private readonly undoStack: PixelPatchCommand[] = [];
    private readonly redoStack: PixelPatchCommand[] = [];

    /**
     * Total byte size across both undoStack and redoStack.
     */
    private historyBytes = 0;

    private currentBounds: StrokeBounds = createEmptyBounds();

    /**
     * Sequential promise chain serializing history commit operations.
     * Errors are caught at the tail so subsequent operations continue running.
     */
    private commitQueue: Promise<void> = Promise.resolve();

    /**
     * Promise resolving once the pre-stroke shadow snapshot is ready.
     */
    private strokeReady: Promise<void> = Promise.resolve();

    private strokeActive = false;
    private disposed = false;

    /**
     * Creates a TileHistoryManager for the specified renderer and document dimensions.
     */
    public constructor(
        renderer: THREE.WebGPURenderer,
        docWidth: number,
        docHeight: number,
        options: TileHistoryManagerOptions = {},
    ) {
        if (
            !Number.isInteger(docWidth) ||
            !Number.isInteger(docHeight) ||
            docWidth <= 0 ||
            docHeight <= 0
        ) {
            throw new Error("Document size must be positive integers.");
        }

        this.renderer = renderer;
        this.docWidth = docWidth;
        this.docHeight = docHeight;

        this.maxHistory = Math.max(
            1,
            Math.floor(options.maxHistory ?? DEFAULT_MAX_HISTORY),
        );

        this.maxHistoryBytes = Math.max(
            1,
            Math.floor(options.maxHistoryBytes ?? DEFAULT_MAX_HISTORY_BYTES),
        );

        this.onError = options.onError;

        this.isWebGLBackend =
            "isWebGLBackend" in renderer.backend &&
            Boolean(renderer.backend.isWebGLBackend);

        this.shadowTarget = new THREE.RenderTarget(docWidth, docHeight, {
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
            depthBuffer: false,
            stencilBuffer: false,
        });

        this.shadowTarget.texture.generateMipmaps = false;

        this.orthoCamera = new THREE.OrthographicCamera(
            0,
            docWidth,
            0,
            docHeight,
            -1,
            1,
        );

        this.blitMat = new THREE.MeshBasicNodeMaterial({
            transparent: false,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NoBlending,
        });

        this.blitMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            this.blitMat,
        );

        this.blitScene = new THREE.Scene();
        this.blitScene.add(this.blitMesh);
    }

    /**
     * Begins a stroke by scheduling a non-blocking copy of the active layer
     * into shadowTarget after any pending commit finishes.
     */
    public beginStroke(activeLayerTarget: THREE.RenderTarget): void {
        this.assertNotDisposed();

        if (this.strokeActive) {
            throw new Error("A stroke is already active.");
        }

        this.strokeActive = true;
        this.currentBounds = createEmptyBounds();

        // Chain after the current commitQueue so prior readbacks complete first
        const previousCommit = this.commitQueue;

        this.strokeReady = previousCommit.then(() => {
            this.assertNotDisposed();

            this.copyFullTarget(activeLayerTarget, this.shadowTarget);
        });

        // Prevent unhandled rejection if waitUntilStrokeReady() is never called
        void this.strokeReady.catch((error: unknown) => {
            this.reportError(error);
        });
    }

    /**
     * Waits until the pre-stroke shadow snapshot has been captured.
     * Call before rendering stamps to the active RenderTarget.
     */
    public async waitUntilStrokeReady(): Promise<void> {
        this.assertNotDisposed();

        if (!this.strokeActive) {
            throw new Error("No active stroke.");
        }

        await this.strokeReady;

        this.assertNotDisposed();
    }

    /**
     * Expands the dirty bounding box for the current stroke.
     */
    public expandBounds(x: number, y: number, radius: number): void {
        this.assertNotDisposed();

        if (!this.strokeActive) {
            throw new Error("No active stroke.");
        }

        const pad = Math.max(0, radius) + 2;

        this.currentBounds.minX = Math.min(this.currentBounds.minX, x - pad);

        this.currentBounds.minY = Math.min(this.currentBounds.minY, y - pad);

        this.currentBounds.maxX = Math.max(this.currentBounds.maxX, x + pad);

        this.currentBounds.maxY = Math.max(this.currentBounds.maxY, y + pad);

        this.currentBounds.hasPoints = true;
    }

    /**
     * Ends the active stroke state without recording a history entry.
     * Note: pixels already drawn to the layer are not reverted.
     */
    public cancelStroke(): void {
        this.assertNotDisposed();

        this.currentBounds = createEmptyBounds();
        this.strokeActive = false;
        this.strokeReady = Promise.resolve();
    }

    /**
     * Cancels the active stroke and restores the active layer from the pre-stroke
     * shadow snapshot without recording a history entry.
     * @returns True if an active stroke was reverted.
     */
    public async revertStroke(
        activeLayerTarget: THREE.RenderTarget,
    ): Promise<boolean> {
        this.assertNotDisposed();

        if (!this.strokeActive) {
            return false;
        }

        const ready = this.strokeReady;
        this.currentBounds = createEmptyBounds();
        this.strokeActive = false;
        this.strokeReady = Promise.resolve();

        await ready;

        if (this.disposed) {
            return false;
        }

        this.copyFullTarget(this.shadowTarget, activeLayerTarget);
        return true;
    }

    /**
     * Restores activeLayerTarget from shadowTarget and resets dirty bounds while
     * keeping the stroke active for QuickShape redraw and live drag adjustments.
     */
    public async restoreActiveLayerFromShadow(
        activeLayerTarget: THREE.RenderTarget,
    ): Promise<boolean> {
        this.assertNotDisposed();

        if (!this.strokeActive) {
            return false;
        }

        await this.strokeReady;

        if (this.disposed || !this.strokeActive) {
            return false;
        }

        this.currentBounds = createEmptyBounds();
        this.copyFullTarget(this.shadowTarget, activeLayerTarget);
        return true;
    }

    /**
     * Finalizes the active stroke and enqueues diff-based tile patch generation.
     * All queued stamps must be flushed before calling this method.
     */
    public commitStroke(
        layerId: string,
        activeLayerTarget: THREE.RenderTarget,
        onHistoryUpdated?: () => void,
    ): void {
        this.assertNotDisposed();

        if (!this.strokeActive) {
            throw new Error("No active stroke.");
        }

        // Snapshot stroke bounds and readiness for the async commit task
        const bounds: StrokeBounds = {
            ...this.currentBounds,
        };

        const ready = this.strokeReady;

        // Reset stroke state immediately so the next stroke can begin
        this.currentBounds = createEmptyBounds();
        this.strokeActive = false;
        this.strokeReady = Promise.resolve();

        if (!bounds.hasPoints) {
            return;
        }

        const minX = Math.max(0, Math.floor(bounds.minX));

        const minY = Math.max(0, Math.floor(bounds.minY));

        const maxX = Math.min(this.docWidth, Math.ceil(bounds.maxX));

        const maxY = Math.min(this.docHeight, Math.ceil(bounds.maxY));

        if (minX >= maxX || minY >= maxY) {
            return;
        }

        const tileRange = this.getTileRange(minX, minY, maxX, maxY);

        this.enqueueHistoryOperation(async (): Promise<void> => {
            await ready;

            if (this.disposed) {
                return;
            }

            const patches = await this.createTilePatches(
                this.shadowTarget,
                activeLayerTarget,
                tileRange,
            );

            if (this.disposed || patches.length === 0) {
                return;
            }

            const byteLength = patches.reduce(
                (total, patch) => total + getTilePatchByteLength(patch),
                0,
            );

            const command: PixelPatchCommand = {
                type: "pixelPatch",
                layerId,
                tiles: patches,
                byteLength,
            };

            // Discard redo history after a new edit is committed
            this.clearRedoStack();

            this.undoStack.push(command);
            this.historyBytes += command.byteLength;

            this.trimUndoStack();

            onHistoryUpdated?.();
        });
    }

    /**
     * Reverts the most recent history entry onto the target layer.
     */
    public async undo(
        getLayerTarget: (layerId: string) => THREE.RenderTarget | undefined,
    ): Promise<boolean> {
        this.assertNotDisposed();

        // Disallow undo while a stroke is actively being drawn
        if (this.strokeActive) {
            return false;
        }

        // Wait for any pending commit operations to complete first
        await this.commitQueue;

        this.assertNotDisposed();

        const command = this.undoStack.pop();

        if (!command) {
            return false;
        }

        const target = getLayerTarget(command.layerId);

        if (!target) {
            // Restore command if target layer no longer exists
            this.undoStack.push(command);
            return false;
        }

        try {
            this.applyTilePatches(target, command.tiles, "before");
        } catch (error: unknown) {
            this.undoStack.push(command);
            this.reportError(error);

            return false;
        }

        this.redoStack.push(command);

        return true;
    }

    /**
     * Reapplies the most recently undone history entry onto the target layer.
     */
    public async redo(
        getLayerTarget: (layerId: string) => THREE.RenderTarget | undefined,
    ): Promise<boolean> {
        this.assertNotDisposed();

        if (this.strokeActive) {
            return false;
        }

        await this.commitQueue;

        this.assertNotDisposed();

        const command = this.redoStack.pop();

        if (!command) {
            return false;
        }

        const target = getLayerTarget(command.layerId);

        if (!target) {
            this.redoStack.push(command);
            return false;
        }

        try {
            this.applyTilePatches(target, command.tiles, "after");
        } catch (error: unknown) {
            this.redoStack.push(command);
            this.reportError(error);

            return false;
        }

        this.undoStack.push(command);

        return true;
    }

    /**
     * Returns true if an undo operation can currently be performed.
     */
    public get canUndo(): boolean {
        return !this.strokeActive && this.undoStack.length > 0;
    }

    /**
     * Returns true if a redo operation can currently be performed.
     */
    public get canRedo(): boolean {
        return !this.strokeActive && this.redoStack.length > 0;
    }

    /**
     * Returns true if a stroke is currently active.
     */
    public get isStrokeActive(): boolean {
        return this.strokeActive;
    }

    /**
     * Returns the number of entries in the undo stack.
     */
    public get undoCount(): number {
        return this.undoStack.length;
    }

    /**
     * Returns the number of entries in the redo stack.
     */
    public get redoCount(): number {
        return this.redoStack.length;
    }

    /**
     * Returns the total memory bytes used by stored history entries.
     */
    public get historyByteLength(): number {
        return this.historyBytes;
    }

    /**
     * Waits until all queued asynchronous history operations have completed.
     */
    public async flush(): Promise<void> {
        this.assertNotDisposed();

        await this.commitQueue;
    }

    /**
     * Clears all undo and redo history entries.
     */
    public clearHistory(): void {
        this.assertNotDisposed();

        if (this.strokeActive) {
            throw new Error("Cannot clear history during an active stroke.");
        }

        this.undoStack.length = 0;
        this.redoStack.length = 0;
        this.historyBytes = 0;
    }

    /**
     * Removes all undo and redo history entries associated with a deleted layer
     * and recalculates total stored history bytes.
     */
    public removeLayerHistory(layerId: string): void {
        this.assertNotDisposed();

        const keep = (cmd: PixelPatchCommand): boolean =>
            cmd.layerId !== layerId;

        const nextUndo = this.undoStack.filter(keep);
        const nextRedo = this.redoStack.filter(keep);

        this.undoStack.length = 0;
        this.undoStack.push(...nextUndo);

        this.redoStack.length = 0;
        this.redoStack.push(...nextRedo);

        let totalBytes = 0;
        for (const cmd of this.undoStack) {
            totalBytes += cmd.byteLength;
        }
        for (const cmd of this.redoStack) {
            totalBytes += cmd.byteLength;
        }
        this.historyBytes = totalBytes;
    }

    /**
     * Disposes GPU resources and clears all stored history.
     */
    public async dispose(): Promise<void> {
        if (this.disposed) {
            return;
        }

        // Prevent any new operations from being scheduled
        this.disposed = true;
        this.strokeActive = false;

        // Wait for in-flight GPU readbacks or commits to finish before disposing
        await Promise.allSettled([this.strokeReady, this.commitQueue]);

        this.undoStack.length = 0;
        this.redoStack.length = 0;
        this.historyBytes = 0;

        this.shadowTarget.dispose();
        this.blitMesh.geometry.dispose();
        this.blitMat.dispose();
        this.lastBlitTexture = null;
    }

    /**
     * Serializes history operations onto commitQueue, recovering errors at the tail
     * so subsequent operations do not stall.
     */
    private enqueueHistoryOperation(
        operation: () => Promise<void> | void,
    ): void {
        this.commitQueue = this.commitQueue
            .then(async (): Promise<void> => {
                if (this.disposed) {
                    return;
                }

                await operation();
            })
            .catch((error: unknown): void => {
                this.reportError(error);
            });
    }

    /**
     * Forwards errors to the configured onError callback or logs to console.
     */
    private reportError(error: unknown): void {
        if (this.onError) {
            this.onError(error);
            return;
        }

        console.error("TileHistoryManager operation failed:", error);
    }

    /**
     * Throws if this manager has already been disposed.
     */
    private assertNotDisposed(): void {
        if (this.disposed) {
            throw new Error("TileHistoryManager has been disposed.");
        }
    }

    /**
     * Converts pixel bounds into inclusive tile grid coordinates.
     */
    private getTileRange(
        minX: number,
        minY: number,
        maxX: number,
        maxY: number,
    ): TileRange {
        return {
            startTx: Math.floor(minX / TILE_SIZE),
            startTy: Math.floor(minY / TILE_SIZE),
            endTx: Math.floor((maxX - 1) / TILE_SIZE),
            endTy: Math.floor((maxY - 1) / TILE_SIZE),
        };
    }

    /**
     * Reads the bounding region covering all affected tiles once for before/after
     * targets and builds compressed TilePatch entries for modified tiles.
     */
    private async createTilePatches(
        beforeTarget: THREE.RenderTarget,
        afterTarget: THREE.RenderTarget,
        tileRange: TileRange,
    ): Promise<TilePatch[]> {
        const readX = tileRange.startTx * TILE_SIZE;

        const readY = tileRange.startTy * TILE_SIZE;

        const readMaxX = Math.min(
            (tileRange.endTx + 1) * TILE_SIZE,
            this.docWidth,
        );

        const readMaxY = Math.min(
            (tileRange.endTy + 1) * TILE_SIZE,
            this.docHeight,
        );

        const readWidth = readMaxX - readX;
        const readHeight = readMaxY - readY;

        // Execute readbacks sequentially on the shared renderer for WebGPU/WebGL stability
        const beforeRegion = await this.readPixelRegion(
            beforeTarget,
            readX,
            readY,
            readWidth,
            readHeight,
        );

        const afterRegion = await this.readPixelRegion(
            afterTarget,
            readX,
            readY,
            readWidth,
            readHeight,
        );

        const patches: TilePatch[] = [];

        for (let ty = tileRange.startTy; ty <= tileRange.endTy; ty++) {
            for (let tx = tileRange.startTx; tx <= tileRange.endTx; tx++) {
                const tileX = tx * TILE_SIZE;
                const tileY = ty * TILE_SIZE;

                const tileWidth = Math.min(TILE_SIZE, this.docWidth - tileX);

                const tileHeight = Math.min(TILE_SIZE, this.docHeight - tileY);

                const offsetX = tileX - beforeRegion.x;

                const offsetY = this.isWebGLBackend
                    ? beforeRegion.height - (tileY - beforeRegion.y + tileHeight)
                    : tileY - beforeRegion.y;

                const beforeRaw = extractRgbaRegion(
                    beforeRegion.pixels,
                    beforeRegion.width,
                    offsetX,
                    offsetY,
                    tileWidth,
                    tileHeight,
                );

                const afterRaw = extractRgbaRegion(
                    afterRegion.pixels,
                    afterRegion.width,
                    offsetX,
                    offsetY,
                    tileWidth,
                    tileHeight,
                );

                // Skip tiles whose pixels did not change
                if (isRgbaEqual(beforeRaw, afterRaw)) {
                    continue;
                }

                patches.push({
                    tx,
                    ty,
                    x: tileX,
                    y: tileY,
                    width: tileWidth,
                    height: tileHeight,
                    before: encodeRgba(beforeRaw),
                    after: encodeRgba(afterRaw),
                });
            }
        }

        return patches;
    }

    /**
     * Copies the entire contents of one RenderTarget into another.
     */
    private copyFullTarget(
        source: THREE.RenderTarget,
        destination: THREE.RenderTarget,
    ): void {
        if (this.lastBlitTexture !== source.texture) {
            this.blitMat.colorNode = texture(source.texture, uv());
            this.blitMat.needsUpdate = true;
            this.lastBlitTexture = source.texture;
        }

        this.blitMesh.position.set(
            this.docWidth * 0.5,
            this.docHeight * 0.5,
            0,
        );

        this.blitMesh.scale.set(
            this.docWidth,
            this.isWebGLBackend ? -this.docHeight : this.docHeight,
            1,
        );

        const previousTarget = this.renderer.getRenderTarget();

        const previousAutoClear = this.renderer.autoClear;

        try {
            this.renderer.setRenderTarget(destination);

            this.renderer.autoClear = false;

            this.renderer.render(this.blitScene, this.orthoCamera);
        } finally {
            this.renderer.setRenderTarget(previousTarget);

            this.renderer.autoClear = previousAutoClear;
        }
    }

    /**
     * Reads a rectangular RGBA pixel region asynchronously from a RenderTarget.
     */
    private async readPixelRegion(
        target: THREE.RenderTarget,
        x: number,
        y: number,
        width: number,
        height: number,
    ): Promise<PixelRegion> {
        const readY = this.isWebGLBackend ? this.docHeight - (y + height) : y;

        const raw = await this.renderer.readRenderTargetPixelsAsync(
            target,
            x,
            readY,
            width,
            height,
        );

        const expectedByteLength = width * height * 4;

        if (raw.byteLength < expectedByteLength) {
            throw new Error(
                `Readback buffer is too small: ` +
                    `expected=${expectedByteLength}, ` +
                    `actual=${raw.byteLength}`,
            );
        }

        // Copy only the required slice so the backend buffer is not retained
        const pixels = new Uint8Array(
            raw.buffer,
            raw.byteOffset,
            expectedByteLength,
        ).slice();

        return {
            x,
            y,
            width,
            height,
            pixels,
        };
    }

    /**
     * Applies decoded tile patches (either "before" or "after") to the target RenderTarget.
     */
    private applyTilePatches(
        target: THREE.RenderTarget,
        tiles: readonly TilePatch[],
        direction: "before" | "after",
    ): void {
        const previousTarget = this.renderer.getRenderTarget();

        const previousAutoClear = this.renderer.autoClear;

        try {
            this.renderer.setRenderTarget(target);
            this.renderer.autoClear = false;

            for (const tile of tiles) {
                const encoded =
                    direction === "before" ? tile.before : tile.after;

                const rgba = decodeRgba(encoded, tile.width * tile.height);

                const tileTexture = new THREE.DataTexture(
                    rgba,
                    tile.width,
                    tile.height,
                    THREE.RGBAFormat,
                    THREE.UnsignedByteType,
                );

                tileTexture.minFilter = THREE.NearestFilter;

                tileTexture.magFilter = THREE.NearestFilter;

                tileTexture.generateMipmaps = false;

                tileTexture.needsUpdate = true;

                try {
                    this.lastBlitTexture = null;
                    this.blitMat.colorNode = texture(tileTexture, uv());

                    this.blitMat.needsUpdate = true;

                    this.blitMesh.position.set(
                        tile.x + tile.width * 0.5,
                        tile.y + tile.height * 0.5,
                        0,
                    );

                    this.blitMesh.scale.set(
                        tile.width,
                        this.isWebGLBackend ? -tile.height : tile.height,
                        1,
                    );

                    this.renderer.render(this.blitScene, this.orthoCamera);
                } finally {
                    tileTexture.dispose();
                }
            }
        } finally {
            this.renderer.setRenderTarget(previousTarget);

            this.renderer.autoClear = previousAutoClear;
        }
    }

    /**
     * Clears the redo stack when a new edit is committed.
     */
    private clearRedoStack(): void {
        for (const command of this.redoStack) {
            this.historyBytes -= command.byteLength;
        }

        this.redoStack.length = 0;
        this.normalizeHistoryBytes();
    }

    /**
     * Evicts the oldest undo entries when count or byte limits are exceeded.
     */
    private trimUndoStack(): void {
        while (
            this.undoStack.length > this.maxHistory ||
            this.historyBytes > this.maxHistoryBytes
        ) {
            const removed = this.undoStack.shift();

            if (!removed) {
                break;
            }

            this.historyBytes -= removed.byteLength;
        }

        this.normalizeHistoryBytes();
    }

    /**
     * Clamps historyBytes to non-negative values.
     */
    private normalizeHistoryBytes(): void {
        if (this.historyBytes < 0) {
            this.historyBytes = 0;
        }
    }
}
