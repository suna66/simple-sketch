import * as THREE from "three/webgpu";
import { exportAsPNG, exportAsPSD } from "../DataFile";
import Material from "../materials/Material";
import { StrokeQueue } from "./strokeQueue";
import {
    MAX_STAMPS_PER_FRAME,
    PENCIL_GRADE_LIST,
    POINTER_STRIDE,
    type PaperType,
    type ToolType,
    type WorkerOutMessage,
} from "./types";
import { ViewTransformController } from "./viewTransform";
import { TileHistoryManager } from "./TileHistoryManager";
import { PaperMaterial } from "../papers/PaperMaterial";
import PencilMaterial from "../materials/PencilMaterial";
import EraserMaterial from "../materials/EraserMaterial";
import TattooDotMaterial from "../materials/TattooDotMaterial";

const DEFAULT_LAYER_ID = "main";

/**
 * Formats a Date into a YYYYMMDD_HHmmss timestamp string for export filenames.
 */
const formatDateTime = (date = new Date()): string => {
    const yyyy = date.getFullYear();
    const MM = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const ss = String(date.getSeconds()).padStart(2, "0");

    return `${yyyy}${MM}${dd}_${hh}${mm}${ss}`;
};

/**
 * Coordinates the WebGPU brush rendering lifecycle, scenes, tools, history, and exports.
 */
export class BrushEngine {
    private renderer: THREE.WebGPURenderer | null = null;
    private layerTarget: THREE.RenderTarget | null = null;
    private displayCamera: THREE.OrthographicCamera | null = null;
    private bakeCamera: THREE.OrthographicCamera | null = null;
    private bakeScene: THREE.Scene | null = null;
    private displayScene: THREE.Scene | null = null;
    private canvasGroup: THREE.Group | null = null;
    private stampMesh: THREE.InstancedMesh | null = null;
    private pressureAttr: THREE.InstancedBufferAttribute | null = null;
    private paperMaterial: PaperMaterial | null = null;

    private _materialMap = new Map<ToolType, Material>();
    private _currentMaterial: Material | null | undefined = null;

    private viewWidth = 1024;
    private viewHeight = 1024;
    private docWidth = 1200;
    private docHeight = 1697;
    private isInitialized = false;
    private isDisplayDirty = true;
    private gpuQueue: Promise<void> = Promise.resolve();
    private pendingGpuTasks = 0;

    private readonly strokeQueue = new StrokeQueue();
    readonly viewTransform: ViewTransformController;
    private readonly postMessage: (msg: WorkerOutMessage) => void;

    /**
     * Creates a BrushEngine with a worker message posting callback.
     */
    constructor(postMessage: (msg: WorkerOutMessage) => void) {
        this.postMessage = postMessage;
        this.viewTransform = new ViewTransformController((state) => {
            this.isDisplayDirty = true;
            this.postMessage({ type: "viewChanged", state });
        });
    }

    /**
     * Initializes the WebGPU renderer, render targets, scenes, materials, and history manager.
     */
    async init(
        canvas: OffscreenCanvas,
        width: number,
        height: number,
        docWidth: number,
        docHeight: number,
    ): Promise<void> {
        this.viewWidth = width;
        this.viewHeight = height;
        this.docWidth = docWidth;
        this.docHeight = docHeight;
        this.viewTransform.setCanvasSize(width, height, docWidth, docHeight);

        this.renderer = new THREE.WebGPURenderer({
            canvas,
            antialias: false,
            alpha: false,
        });
        this.renderer.setSize(width, height, false);
        await this.renderer.init();

        // Offscreen render target accumulating strokes on the transparent layer
        this.layerTarget = new THREE.RenderTarget(docWidth, docHeight, {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
        });

        this.displayCamera = new THREE.OrthographicCamera(
            0,
            width,
            0,
            height,
            -1,
            1,
        );
        this.bakeCamera = new THREE.OrthographicCamera(
            0,
            docWidth,
            0,
            docHeight,
            -1,
            1,
        );

        this.bakeScene = new THREE.Scene();
        const stampGeo = new THREE.PlaneGeometry(1, 1);

        const pressures = new Float32Array(MAX_STAMPS_PER_FRAME);
        this.pressureAttr = new THREE.InstancedBufferAttribute(pressures, 1);
        this.pressureAttr.setUsage(THREE.DynamicDrawUsage);
        stampGeo.setAttribute("aPressure", this.pressureAttr);

        const pencil = new PencilMaterial(0x222226);
        const tattoo = new TattooDotMaterial(0x222226);
        const eraser = new EraserMaterial(0);
        this._materialMap.set("brush", pencil);
        this._materialMap.set("eraser", eraser);
        this._materialMap.set("tattoo", tattoo);
        this._currentMaterial = pencil;
        this.strokeQueue.material = this._currentMaterial;

        this.stampMesh = new THREE.InstancedMesh(
            stampGeo,
            pencil.material,
            MAX_STAMPS_PER_FRAME,
        );
        this.stampMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.stampMesh.frustumCulled = false;
        this.stampMesh.count = 0;
        this.bakeScene.add(this.stampMesh);

        // Display scene holding the transformable paper and drawing layer planes
        this.displayScene = new THREE.Scene();
        this.canvasGroup = new THREE.Group();

        // 1. Paper background plane
        // const paperMat = new THREE.MeshBasicNodeMaterial({
        //     color: 0xf8f7f3,
        //     side: THREE.DoubleSide,
        // });
        this.paperMaterial = new PaperMaterial({
            type: "plain",
        });
        const paperPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(docWidth, docHeight),
            this.paperMaterial.material,
        );
        paperPlane.position.set(0, 0, -0.1);
        this.canvasGroup.add(paperPlane);

        // 2. Drawing layer plane
        const layerMat = new THREE.MeshBasicNodeMaterial({
            map: this.layerTarget.texture,
            transparent: true,
            side: THREE.DoubleSide,
        });
        const layerPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(docWidth, docHeight),
            layerMat,
        );
        if (
            "isWebGLBackend" in this.renderer.backend &&
            this.renderer.backend.isWebGLBackend
        ) {
            layerPlane.scale.y = -1;
        }
        this.canvasGroup.add(layerPlane);

        this.displayScene.add(this.canvasGroup);
        this.viewTransform.attachGroup(this.canvasGroup);
        this.viewTransform.setZoom(height / docHeight);
        this.viewTransform.apply();

        this.renderer.setSize(this.viewWidth, this.viewHeight, false);
        this.displayCamera.right = this.viewWidth;
        this.displayCamera.bottom = this.viewHeight;
        this.displayCamera.updateProjectionMatrix();

        this.clearLayerImmediate();
        this.strokeQueue.tileHistoryManager = new TileHistoryManager(
            this.renderer,
            docWidth,
            docHeight,
        );
        this.isInitialized = true;
        this.postHistoryChanged();
        this.renderer.setAnimationLoop(this.tick);
    }

    /**
     * Converts screen coordinates in the pointer buffer to canvas coordinates
     * and enqueues stroke processing on the serialized GPU queue.
     */
    processPointer(buffer: Float32Array): void {
        if (!this.isInitialized) return;

        // Convert to canvas coordinates before awaiting so view changes do not shift points
        for (let i = 0; i < buffer.length; i += POINTER_STRIDE) {
            const { x, y } = this.viewTransform.screenToCanvas(
                buffer[i + 1],
                buffer[i + 2],
            );
            buffer[i + 1] = x;
            buffer[i + 2] = y;
        }

        this.enqueueGpuTask(async () => {
            if (!this.layerTarget) return;
            await this.strokeQueue.processCanvasPointerBuffer(
                buffer,
                this.layerTarget,
                DEFAULT_LAYER_ID,
                () => this.flushStampsAsync(),
                () => this.postHistoryChanged(),
            );
        });
    }

    /**
     * Switches the active drawing tool after flushing any pending stamps.
     */
    setTool(tool: ToolType): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            const nextMaterial = this._materialMap.get(tool);
            if (!nextMaterial) return;
            if (this._currentMaterial == nextMaterial) return;

            await this.flushStampsAsync();
            this._currentMaterial = nextMaterial;
            if (this.stampMesh) {
                this.stampMesh.material = this._currentMaterial.material;
            }
            this.strokeQueue.material = this._currentMaterial;
        });
    }

    /**
     * Sets the active material color after flushing any pending stamps.
     */
    setColor(hexColor: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await this.flushStampsAsync();
            if (this._currentMaterial) {
                this._currentMaterial.colorUniform = hexColor;
            }
        });
    }

    /**
     * Sets the active material size after flushing any pending stamps.
     */
    setToolSize(size: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await this.flushStampsAsync();
            if (this._currentMaterial) {
                this._currentMaterial.toolSize = size;
            }
        });
    }

    /**
     * Sets pencil grade
     */
    setPencilGrade(idx: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await this.flushStampsAsync();
            if (this._currentMaterial)
                this._currentMaterial.grade = PENCIL_GRADE_LIST[idx] ?? "HB";
        });
    }

    /**
     * Switches the background paper pattern and marks the display dirty.
     */
    setPaperType(paperType: PaperType): void {
        if (!this.isInitialized || !this.paperMaterial) return;
        this.paperMaterial.setType(paperType);
        this.isDisplayDirty = true;
    }

    /**
     * Reverts the most recent stroke from history and refreshes the display.
     */
    undo(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            const history = this.strokeQueue.tileHistoryManager;
            if (!history) return;
            const changed = await history.undo((layerId) =>
                layerId === DEFAULT_LAYER_ID && this.layerTarget
                    ? this.layerTarget
                    : undefined,
            );
            if (changed) {
                this.isDisplayDirty = true;
                this.postHistoryChanged();
            }
        });
    }

    /**
     * Reapplies the most recently undone stroke and refreshes the display.
     */
    redo(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            const history = this.strokeQueue.tileHistoryManager;
            if (!history) return;
            const changed = await history.redo((layerId) =>
                layerId === DEFAULT_LAYER_ID && this.layerTarget
                    ? this.layerTarget
                    : undefined,
            );
            if (changed) {
                this.isDisplayDirty = true;
                this.postHistoryChanged();
            }
        });
    }

    /**
     * Cancels the active stroke, discards queued stamps, and restores the layer
     * to its pre-stroke state without modifying undo/redo history.
     */
    cancelStroke(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            this.strokeQueue.clear();
            const history = this.strokeQueue.tileHistoryManager;
            if (history?.isStrokeActive && this.layerTarget) {
                const reverted = await history.revertStroke(this.layerTarget);
                if (reverted) {
                    this.isDisplayDirty = true;
                }
            }
        });
    }

    /**
     * Clears the drawing layer and resets the undo/redo history.
     */
    clearLayer(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(() => {
            const history = this.strokeQueue.tileHistoryManager;
            if (history?.isStrokeActive) {
                history.cancelStroke();
            }
            this.clearLayerImmediate();
            if (history && !history.isStrokeActive) {
                history.clearHistory();
                this.postHistoryChanged();
            }
        });
    }

    /**
     * Immediately clears the layer render target without touching history.
     */
    private clearLayerImmediate(): void {
        if (!this.renderer || !this.layerTarget) return;
        this.strokeQueue.clear();
        this.renderer.setRenderTarget(this.layerTarget);
        this.renderer.autoClear = true;
        this.renderer.setClearColor(0x000000, 0.0);
        this.renderer.clear();
        this.renderer.setRenderTarget(null);
        this.isDisplayDirty = true;
    }

    /**
     * Resizes the viewport renderer and display camera projection.
     */
    resizeViewport = (width: number, height: number): void => {
        if (width <= 0 || height <= 0) return;
        this.viewWidth = width;
        this.viewHeight = height;

        if (!this.renderer || !this.displayCamera) return;
        this.renderer.setSize(this.viewWidth, this.viewHeight, false);
        this.displayCamera.right = this.viewWidth;
        this.displayCamera.bottom = this.viewHeight;
        this.displayCamera.updateProjectionMatrix();

        this.viewTransform.setCanvasSize(
            this.viewWidth,
            this.viewHeight,
            this.docWidth,
            this.docHeight,
        );
        this.viewTransform.apply();
    };

    /**
     * Flushes pending work and exports the canvas as a PNG image.
     */
    async exportPng(includePaper: boolean): Promise<void> {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.renderer || !this.layerTarget) return;
            await this.flushStampsAsync();
            await this.strokeQueue.tileHistoryManager?.flush();
            const blob = await exportAsPNG(
                this.renderer,
                this.layerTarget,
                this.docWidth,
                this.docHeight,
                includePaper,
            );
            if (blob) {
                const filename = `sketch_${formatDateTime()}.png`;
                this.postMessage({ type: "exportedPng", blob, filename });
            }
        });
    }

    /**
     * Flushes pending work and exports the canvas as a multi-layer PSD file.
     */
    async exportAsPSD(): Promise<void> {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.renderer || !this.layerTarget) return;
            await this.flushStampsAsync();
            await this.strokeQueue.tileHistoryManager?.flush();
            const blob = await exportAsPSD(
                this.renderer,
                this.layerTarget,
                this.docWidth,
                this.docHeight,
            );
            if (blob) {
                const filename = `sketch_${formatDateTime()}.psd`;
                this.postMessage({ type: "exportedPsd", blob, filename });
            }
        });
    }

    /**
     * Stops the animation loop and disposes all GPU and history resources.
     */
    dispose(): void {
        this.isInitialized = false;
        if (this.renderer) {
            this.renderer.setAnimationLoop(null);
            this.renderer.dispose();
            this.renderer = null;
        }
        this.layerTarget?.dispose();
        this.stampMesh?.geometry.dispose();

        void this.strokeQueue.tileHistoryManager?.dispose();
        for (const material of this._materialMap.values()) {
            material.dispose();
        }
        this.paperMaterial?.material.dispose();
        this.paperMaterial = null;
    }

    /**
     * Serializes asynchronous GPU operations onto a single sequential promise chain.
     */
    private enqueueGpuTask(task: () => Promise<void> | void): void {
        this.pendingGpuTasks++;
        this.gpuQueue = this.gpuQueue
            .then(async () => {
                if (!this.isInitialized) return;
                await task();
            })
            .catch((error: unknown) => {
                console.error("BrushEngine GPU task failed:", error);
            })
            .finally(() => {
                this.pendingGpuTasks--;
            });
    }

    /**
     * Notifies the main thread of updated undo/redo availability.
     */
    private postHistoryChanged(): void {
        const history = this.strokeQueue.tileHistoryManager;
        this.postMessage({
            type: "historyChanged",
            canUndo: history?.canUndo ?? false,
            canRedo: history?.canRedo ?? false,
        });
    }

    /**
     * Waits until the active stroke backup is ready, then flushes queued stamps.
     */
    private async flushStampsAsync(): Promise<void> {
        if (!this.strokeQueue.hasQueuedStamps()) return;
        const history = this.strokeQueue.tileHistoryManager;
        if (history?.isStrokeActive) {
            await history.waitUntilStrokeReady();
        }
        this.flushStamps();
    }

    /**
     * Synchronously renders queued stamps onto the drawing layer target.
     */
    private flushStamps(): void {
        if (
            !this.renderer ||
            !this.layerTarget ||
            !this.bakeScene ||
            !this.bakeCamera ||
            !this.stampMesh ||
            !this.pressureAttr
        ) {
            return;
        }
        const flushed = this.strokeQueue.flushToLayer(
            this.renderer,
            this.layerTarget,
            this.bakeScene,
            this.bakeCamera,
            this.stampMesh,
            this.pressureAttr,
        );
        if (flushed) {
            this.isDisplayDirty = true;
        }
    }

    /**
     * Animation loop callback that flushes stamps and redraws the display scene when dirty.
     */
    private readonly tick = (): void => {
        if (!this.renderer || !this.displayScene || !this.displayCamera) return;

        if (this.pendingGpuTasks === 0 && this.strokeQueue.hasQueuedStamps()) {
            this.enqueueGpuTask(() => this.flushStampsAsync());
        }

        if (this.isDisplayDirty) {
            this.renderer.setRenderTarget(null);
            this.renderer.autoClear = true;
            // Workspace background color outside the paper area
            this.renderer.setClearColor(0x1e1e22, 1.0);
            this.renderer.render(this.displayScene, this.displayCamera);
            this.isDisplayDirty = false;
        }
    };
}
