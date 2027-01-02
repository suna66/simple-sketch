import * as THREE from "three/webgpu";
import { texture, uv } from "three/tsl";
import {
    deleteProject as deleteOpfsProject,
    exportAsPNG,
    exportAsPSD,
    listProjects as listOpfsProjects,
    loadData,
    loadLastOpenedProjectId,
    saveData,
    saveLastOpenedProjectId,
    type AutosaveMetadata,
} from "../storage/dataFile";
import Material from "../materials/Material";
import { StrokeQueue } from "./StrokeQueue";
import {
    DEFAULT_ERASER_SIZE,
    DEFAULT_PENCIL_SIZE,
    MAX_LAYERS,
    MAX_STAMPS_PER_FRAME,
    PENCIL_GRADE_LIST,
    POINTER_STRIDE,
    type CleanRoughOptions,
    type LassoMode,
    type PaperType,
    type PencilGrade,
    type RestoredAppState,
    type SelectionCombineMode,
    type ToolType,
    type WorkerOutMessage,
} from "./types";
import { ViewTransformController } from "./ViewTransformController";
import { TileHistoryManager } from "./TileHistoryManager";
import { LayerManager } from "./LayerManager";
import { LassoSelectionManager } from "./LassoSelectionManager";
import { FloodFillManager } from "./FloodFillManager";
import { SelectionMaskManager } from "./SelectionMaskManager";
import { flipRowsInPlace, type IntRect } from "./RegionExtraction";
import {
    cleanRoughSketchPixels,
    renderCleanRoughPreviewBlob,
} from "./RoughLineCleaner";
import { PaperMaterial } from "../papers/PaperMaterial";
import PluginMaterial from "../materials/PluginMaterial";
import { PluginRegistry } from "../plugins/PluginRegistry";
import {
    BUILTIN_BRUSH_PLUGIN_ID,
    BUILTIN_ERASER_PLUGIN_ID,
} from "../plugins/types";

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
 * Formats a Date into a human-readable project title (e.g. "Sketch 2026-12-06 17:05").
 */
const formatProjectTitle = (date = new Date()): string => {
    const yyyy = date.getFullYear();
    const MM = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `Sketch ${yyyy}-${MM}-${dd} ${hh}:${mm}`;
};

/**
 * Generates a unique OPFS-safe project directory identifier.
 */
const createProjectId = (): string => {
    const suffix = Math.random().toString(36).slice(2, 8);
    return `proj_${Date.now()}_${suffix}`;
};

/**
 * Coordinates the WebGPU brush rendering lifecycle, scenes, tools, history, and exports.
 */
export class BrushEngine {
    private renderer: THREE.WebGPURenderer | null = null;
    private layerManager: LayerManager | null = null;
    private lassoManager: LassoSelectionManager | null = null;
    private floodFillManager: FloodFillManager | null = null;
    private selectionMaskManager: SelectionMaskManager | null = null;
    private displayCamera: THREE.OrthographicCamera | null = null;
    private bakeCamera: THREE.OrthographicCamera | null = null;
    private bakeScene: THREE.Scene | null = null;
    private displayScene: THREE.Scene | null = null;
    private canvasGroup: THREE.Group | null = null;
    private stampMesh: THREE.InstancedMesh | null = null;
    private pressureAttr: THREE.InstancedBufferAttribute | null = null;
    private paperMaterial: PaperMaterial | null = null;
    private paperPlaneGeo: THREE.PlaneGeometry | null = null;

    private readonly pluginRegistry = new PluginRegistry();
    private _materialMap = new Map<string, Material>();
    private _currentMaterial: Material | null | undefined = null;
    private activeBrushPluginId = BUILTIN_BRUSH_PLUGIN_ID;
    private activeEraserPluginId = BUILTIN_ERASER_PLUGIN_ID;
    private activePluginId = BUILTIN_BRUSH_PLUGIN_ID;
    private activeToolCategory: ToolType = "brush";
    private brushSize = DEFAULT_PENCIL_SIZE;
    private eraserSize = DEFAULT_ERASER_SIZE;
    private readonly pluginSizes = new Map<string, number>([
        [BUILTIN_BRUSH_PLUGIN_ID, DEFAULT_PENCIL_SIZE],
        [BUILTIN_ERASER_PLUGIN_ID, DEFAULT_ERASER_SIZE],
    ]);

    private viewWidth = 1024;
    private viewHeight = 1024;
    private docWidth = 1200;
    private docHeight = 1697;
    private isInitialized = false;
    private isDisplayDirty = true;
    private gpuQueue: Promise<void> = Promise.resolve();
    private pendingGpuTasks = 0;
    private pendingPickDocPos: { docX: number; docY: number } | null = null;
    private isPickQueued = false;

    private currentProjectId = createProjectId();
    private currentProjectTitle = formatProjectTitle();
    private hasSavedOrDrawn = false;
    private isSaveDirty = false;
    private saveCountSinceThumbnail = 0;
    private brushColor = 0x222226;
    private brushAlpha = 1.0;
    private paperType: PaperType = "plain";
    private pencilGrade: PencilGrade = "HB";

    private static readonly THUMBNAIL_SAVE_INTERVAL = 15;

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

        // Display scene holding the transformable paper, drawing layers, and selection overlays
        this.displayScene = new THREE.Scene();
        this.canvasGroup = new THREE.Group();

        // Selection mask manager (must initialize before brush/eraser materials bind the mask texture)
        this.selectionMaskManager = new SelectionMaskManager(
            this.renderer,
            this.canvasGroup,
            docWidth,
            docHeight,
        );

        await this.pluginRegistry.initialize();

        const defaultBrush = await this.getOrCreatePluginMaterial(
            this.activeBrushPluginId,
        );
        if (!defaultBrush) {
            throw new Error("Built-in brush plugin failed to initialize");
        }
        this._currentMaterial = defaultBrush;
        this.strokeQueue.material = this._currentMaterial;

        this.stampMesh = new THREE.InstancedMesh(
            stampGeo,
            defaultBrush.material,
            MAX_STAMPS_PER_FRAME,
        );
        this.stampMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.stampMesh.frustumCulled = false;
        this.stampMesh.count = 0;
        this.bakeScene.add(this.stampMesh);

        // 1. Paper background plane
        this.paperMaterial = new PaperMaterial({
            type: "plain",
        });
        this.paperPlaneGeo = new THREE.PlaneGeometry(docWidth, docHeight);
        const paperPlane = new THREE.Mesh(
            this.paperPlaneGeo,
            this.paperMaterial.material,
        );
        paperPlane.position.set(0, 0, -0.1);
        paperPlane.renderOrder = 0;
        this.canvasGroup.add(paperPlane);

        // 2. Drawing layers
        this.layerManager = new LayerManager(
            this.renderer,
            this.canvasGroup,
            docWidth,
            docHeight,
        );
        this.layerManager.initDefaultLayer();

        // 3. Lasso selection overlay & pixel mover
        this.lassoManager = new LassoSelectionManager(
            this.renderer,
            this.canvasGroup,
            this.bakeCamera,
            docWidth,
            docHeight,
        );

        // 4. Gap-closing flood fill manager
        this.floodFillManager = new FloodFillManager(
            this.renderer,
            this.bakeCamera,
            docWidth,
            docHeight,
        );

        this.displayScene.add(this.canvasGroup);
        this.viewTransform.attachGroup(this.canvasGroup);
        this.viewTransform.setZoom(height / docHeight);
        this.viewTransform.apply();

        this.renderer.setSize(this.viewWidth, this.viewHeight, false);
        this.displayCamera.right = this.viewWidth;
        this.displayCamera.bottom = this.viewHeight;
        this.displayCamera.updateProjectionMatrix();

        this.strokeQueue.tileHistoryManager = new TileHistoryManager(
            this.renderer,
            docWidth,
            docHeight,
        );
        await this.restoreLastOpenedProject();
        this.isInitialized = true;
        this.postHistoryChanged();
        this.postLayersChanged();
        this.postPluginsUpdated();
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
            const { tiltX, tiltY } = this.viewTransform.screenTiltToCanvas(
                buffer[i + 4],
                buffer[i + 5],
            );
            buffer[i + 1] = x;
            buffer[i + 2] = y;
            buffer[i + 4] = tiltX;
            buffer[i + 5] = tiltY;
        }

        this.enqueueGpuTask(async () => {
            const activeLayer = this.layerManager?.getActiveLayer();
            if (!activeLayer) return;

            if (this.activeToolCategory === "lasso" && this.lassoManager) {
                const history = this.strokeQueue.tileHistoryManager;
                if (!history) return;
                const activeBrushRecord = this.pluginRegistry.getPlugin(
                    this.activeBrushPluginId,
                );
                const dirty = await this.lassoManager.processPointerBuffer(
                    buffer,
                    activeLayer,
                    history,
                    this.brushColor,
                    this.brushAlpha,
                    activeBrushRecord?.manifest.shader.paperGrain,
                    this.viewTransform.getState().zoom,
                    () => {
                        this.postHistoryChanged();
                        this.markProjectDirty();
                    },
                    () => {
                        this.postHistoryChanged();
                    },
                    this.selectionMaskManager?.getActiveMask() ?? null,
                );
                if (dirty) {
                    this.isDisplayDirty = true;
                }
                return;
            }

            if (
                this.activeToolCategory === "select" &&
                this.selectionMaskManager &&
                this.layerManager
            ) {
                const dirty =
                    await this.selectionMaskManager.processPointerBuffer(
                        buffer,
                        this.layerManager.getLayers(),
                        this.viewTransform.getState().zoom,
                        (hasSelection) => {
                            this.postSelectionMaskChanged(hasSelection);
                        },
                    );
                if (dirty) {
                    this.isDisplayDirty = true;
                }
                return;
            }

            if (this.activeToolCategory === "fill") {
                return;
            }

            await this.strokeQueue.processCanvasPointerBuffer(
                buffer,
                activeLayer.renderTarget,
                activeLayer.meta.id,
                () => this.flushStampsAsync(),
                () => {
                    this.postHistoryChanged();
                    this.markProjectDirty();
                },
                this.viewTransform.getState().zoom,
            );
        });
    }

    /**
     * Returns an existing plugin material or lazily constructs one from the PluginRegistry.
     */
    private async getOrCreatePluginMaterial(
        pluginId: string,
    ): Promise<Material | undefined> {
        const existing = this._materialMap.get(pluginId);
        if (existing) return existing;

        const record = this.pluginRegistry.getPlugin(pluginId);
        if (!record) return undefined;

        const initialColor =
            record.manifest.category === "brush" ? this.brushColor : 0;
        const initialAlpha =
            record.manifest.category === "brush" ? this.brushAlpha : 1.0;
        const stampPngBytes =
            await this.pluginRegistry.resolveStampPngBytes(pluginId);
        const mat = await PluginMaterial.create(
            record.manifest,
            stampPngBytes,
            initialColor,
            initialAlpha,
            this.selectionMaskManager?.getMaskBinding() ?? null,
        );
        mat.grade = this.pencilGrade;
        const storedSize = this.pluginSizes.get(pluginId);
        if (storedSize !== undefined) {
            mat.toolSize = storedSize;
        } else if (pluginId === BUILTIN_BRUSH_PLUGIN_ID) {
            mat.toolSize = this.brushSize;
            this.pluginSizes.set(pluginId, mat.toolSize);
        } else if (pluginId === BUILTIN_ERASER_PLUGIN_ID) {
            mat.toolSize = this.eraserSize;
            this.pluginSizes.set(pluginId, mat.toolSize);
        } else {
            this.pluginSizes.set(pluginId, mat.toolSize);
        }
        this._materialMap.set(pluginId, mat);
        return mat;
    }

    /**
     * Executes a gap-closing (<= 3px) flood fill seeded at screen coordinates
     * using all visible layers as reference and rendering onto the active layer.
     */
    floodFillAt(screenX: number, screenY: number): void {
        if (!this.isInitialized) return;
        const local = this.viewTransform.screenToCanvas(screenX, screenY);
        const seedX = Math.floor(local.x);
        const seedY = Math.floor(local.y);
        if (
            !Number.isFinite(seedX) ||
            !Number.isFinite(seedY) ||
            seedX < 0 ||
            seedX >= this.docWidth ||
            seedY < 0 ||
            seedY >= this.docHeight
        ) {
            return;
        }

        this.enqueueGpuTask(async () => {
            if (!this.layerManager || !this.floodFillManager) return;
            const activeLayer = this.layerManager.getActiveLayer();
            const history = this.strokeQueue.tileHistoryManager;
            if (!activeLayer || !history) return;

            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();

            const activeBrushRecord = this.pluginRegistry.getPlugin(
                this.activeBrushPluginId,
            );
            const filled = await this.floodFillManager.executeFill(
                seedX,
                seedY,
                this.layerManager.getLayers(),
                activeLayer,
                history,
                this.brushColor,
                this.brushAlpha,
                activeBrushRecord?.manifest.shader.paperGrain,
                () => {
                    this.postHistoryChanged();
                    this.markProjectDirty();
                },
                this.selectionMaskManager?.getActiveMask() ?? null,
            );
            if (filled) {
                this.isDisplayDirty = true;
            }
        });
    }

    /**
     * Switches the active drawing tool category (or lasso / bucket fill tool).
     */
    setTool(tool: ToolType): void {
        if (!this.isInitialized) return;
        if (tool === "lasso") {
            this.enqueueGpuTask(async () => {
                await this.flushStampsAsync();
                this.activeToolCategory = "lasso";
            });
            return;
        }
        if (tool === "fill") {
            this.enqueueGpuTask(async () => {
                await this.commitActiveLassoIfNeeded();
                await this.flushStampsAsync();
                this.activeToolCategory = "fill";
            });
            return;
        }
        if (tool === "select") {
            this.enqueueGpuTask(async () => {
                await this.commitActiveLassoIfNeeded();
                await this.flushStampsAsync();
                this.activeToolCategory = "select";
            });
            return;
        }
        const targetPluginId =
            tool === "eraser"
                ? this.activeEraserPluginId
                : this.activeBrushPluginId;
        this.setPlugin(targetPluginId);
    }

    /**
     * Switches the active lasso mode ("cut", "copy", or "fill"), committing any pending
     * floating cut/copy transform when transitioning away from it.
     */
    setLassoMode(mode: LassoMode): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.lassoManager) return;
            const prevMode = this.lassoManager.getMode();
            if (prevMode === mode) return;
            if (
                (prevMode === "cut" || prevMode === "copy") &&
                this.lassoManager.isActive()
            ) {
                await this.commitActiveLassoIfNeeded();
            } else if (prevMode === "fill" && this.lassoManager.isActive()) {
                await this.lassoManager.cancel(
                    this.layerManager?.getActiveLayer(),
                    this.strokeQueue.tileHistoryManager,
                );
                this.isDisplayDirty = true;
                this.postHistoryChanged();
            }
            this.lassoManager.setMode(mode);
        });
    }

    /**
     * Updates how subsequent selection mask operations combine with the active mask.
     */
    setSelectionCombineMode(mode: SelectionCombineMode): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(() => {
            this.selectionMaskManager?.setCombineMode(mode);
        });
    }

    /**
     * Inverts the active selection mask.
     */
    invertSelection(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(() => {
            if (!this.selectionMaskManager) return;
            const changed = this.selectionMaskManager.invertSelection(
                (hasSelection) => {
                    this.postSelectionMaskChanged(hasSelection);
                },
            );
            if (changed) {
                this.isDisplayDirty = true;
            }
        });
    }

    /**
     * Clears the active selection mask and hides its boundary overlay.
     */
    clearSelectionMask(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(() => {
            if (!this.selectionMaskManager) return;
            const changed = this.selectionMaskManager.clearSelection(
                (hasSelection) => {
                    this.postSelectionMaskChanged(hasSelection);
                },
            );
            if (changed) {
                this.isDisplayDirty = true;
            }
        });
    }

    /**
     * Generates a PNG preview of the algorithm-based rough line cleanup on the active layer
     * (clipped to the active selection mask when present) without mutating any layers.
     */
    previewCleanRough(options: CleanRoughOptions, requestId: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.renderer || !this.layerManager) return;
            const activeLayer = this.layerManager.getActiveLayer();
            if (!activeLayer) {
                this.postMessage({
                    type: "cleanRoughPreview",
                    requestId,
                    blob: null,
                    hasLines: false,
                    usedSelectionMask: false,
                });
                return;
            }

            await this.flushStampsAsync();

            const sourceRgba = await this.readLayerUprightRgba(
                activeLayer.renderTarget,
            );
            const maskBuffer =
                this.selectionMaskManager?.getMaskBuffer() ?? null;
            const cleaned = cleanRoughSketchPixels(
                sourceRgba,
                this.docWidth,
                this.docHeight,
                options,
                this.brushColor,
                maskBuffer,
            );
            const blob = await renderCleanRoughPreviewBlob(
                sourceRgba,
                cleaned,
                this.docWidth,
                this.docHeight,
            );
            this.postMessage({
                type: "cleanRoughPreview",
                requestId,
                blob,
                hasLines: cleaned.hasLines,
                usedSelectionMask: maskBuffer !== null,
            });
        });
    }

    /**
     * Applies rough line cleanup non-destructively: creates a new "Clean N" layer directly
     * above the active layer with the cleaned strokes and lowers the source rough layer opacity to 25%.
     */
    applyCleanRough(options: CleanRoughOptions, requestId: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.renderer || !this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();

            if (this.layerManager.getLayers().length >= MAX_LAYERS) {
                this.postMessage({
                    type: "cleanRoughApplied",
                    requestId,
                    ok: false,
                    reason: "maxLayers",
                });
                return;
            }

            const sourceLayer = this.layerManager.getActiveLayer();
            if (!sourceLayer) {
                this.postMessage({
                    type: "cleanRoughApplied",
                    requestId,
                    ok: false,
                    reason: "empty",
                });
                return;
            }

            const sourceRgba = await this.readLayerUprightRgba(
                sourceLayer.renderTarget,
            );
            const maskBuffer =
                this.selectionMaskManager?.getMaskBuffer() ?? null;
            const cleaned = cleanRoughSketchPixels(
                sourceRgba,
                this.docWidth,
                this.docHeight,
                options,
                this.brushColor,
                maskBuffer,
            );
            if (!cleaned.hasLines || !cleaned.bbox || !cleaned.rgba) {
                this.postMessage({
                    type: "cleanRoughApplied",
                    requestId,
                    ok: false,
                    reason: "empty",
                });
                return;
            }

            const sourceLayerId = sourceLayer.meta.id;
            const cleanLayer = this.layerManager.addLayer("Clean");
            if (!cleanLayer) {
                this.postMessage({
                    type: "cleanRoughApplied",
                    requestId,
                    ok: false,
                    reason: "maxLayers",
                });
                return;
            }

            this.blitRgbaRegionToTarget(
                cleanLayer.renderTarget,
                cleaned.rgba,
                cleaned.bbox,
            );
            this.layerManager.setLayerOpacity(sourceLayerId, 0.25);

            this.isDisplayDirty = true;
            this.postLayersChanged();
            this.markProjectDirty();
            this.postMessage({
                type: "cleanRoughApplied",
                requestId,
                ok: true,
            });
        });
    }

    /**
     * Reads a full layer RenderTarget into an upright top-down RGBA Uint8Array.
     */
    private async readLayerUprightRgba(
        target: THREE.RenderTarget,
    ): Promise<Uint8Array> {
        if (!this.renderer) {
            return new Uint8Array(this.docWidth * this.docHeight * 4);
        }
        const isWebGLBackend =
            "isWebGLBackend" in this.renderer.backend &&
            Boolean(this.renderer.backend.isWebGLBackend);
        const raw = await this.renderer.readRenderTargetPixelsAsync(
            target,
            0,
            0,
            this.docWidth,
            this.docHeight,
        );
        const expectedBytes = this.docWidth * this.docHeight * 4;
        const rgba = new Uint8Array(
            raw.buffer,
            raw.byteOffset,
            expectedBytes,
        ).slice();
        if (isWebGLBackend) {
            flipRowsInPlace(rgba, this.docWidth, this.docHeight);
        }
        return rgba;
    }

    /**
     * Blits an upright RGBA pixel region onto the specified RenderTarget with proper
     * WebGL2/WebGPU Y-orientation handling and immediate GPU resource disposal.
     */
    private blitRgbaRegionToTarget(
        target: THREE.RenderTarget,
        uprightRgba: Uint8Array,
        bbox: IntRect,
    ): void {
        if (!this.renderer || !this.bakeCamera) return;

        const isWebGLBackend =
            "isWebGLBackend" in this.renderer.backend &&
            Boolean(this.renderer.backend.isWebGLBackend);
        const uploadRgba = new Uint8Array(uprightRgba);
        if (isWebGLBackend) {
            flipRowsInPlace(uploadRgba, bbox.width, bbox.height);
        }

        const dataTex = new THREE.DataTexture(
            uploadRgba,
            bbox.width,
            bbox.height,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        dataTex.minFilter = THREE.NearestFilter;
        dataTex.magFilter = THREE.NearestFilter;
        dataTex.generateMipmaps = false;
        dataTex.needsUpdate = true;

        const geo = new THREE.PlaneGeometry(1, 1);
        const mat = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NormalBlending,
        });
        const sample = texture(dataTex, uv());
        mat.colorNode = sample.rgb;
        mat.opacityNode = sample.a;

        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(
            bbox.x + bbox.width * 0.5,
            bbox.y + bbox.height * 0.5,
            0,
        );
        mesh.scale.set(
            bbox.width,
            isWebGLBackend ? -bbox.height : bbox.height,
            1,
        );

        const scene = new THREE.Scene();
        scene.add(mesh);

        const prevTarget = this.renderer.getRenderTarget();
        const prevAutoClear = this.renderer.autoClear;
        try {
            this.renderer.setRenderTarget(target);
            this.renderer.autoClear = false;
            this.renderer.render(scene, this.bakeCamera);
        } finally {
            this.renderer.setRenderTarget(prevTarget);
            this.renderer.autoClear = prevAutoClear;
            dataTex.dispose();
            geo.dispose();
            mat.dispose();
        }
    }

    /**
     * Updates the Shift key state used for free-aspect lasso corner resizing.
     */
    setShiftPressed(pressed: boolean): void {
        this.lassoManager?.setShiftPressed(pressed);
    }

    /**
     * Switches the active drawing material to the specified plugin ID.
     */
    setPlugin(pluginId: string): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await this.commitActiveLassoIfNeeded();

            const record = this.pluginRegistry.getPlugin(pluginId);
            if (!record) return;

            const nextMaterial = await this.getOrCreatePluginMaterial(pluginId);
            if (!nextMaterial) return;

            if (record.manifest.category === "eraser") {
                this.activeEraserPluginId = pluginId;
            } else {
                this.activeBrushPluginId = pluginId;
            }
            this.activePluginId = pluginId;
            this.activeToolCategory = record.manifest.category;

            if (this._currentMaterial !== nextMaterial) {
                await this.flushStampsAsync();
                this._currentMaterial = nextMaterial;
                if (this.stampMesh) {
                    this.stampMesh.material = this._currentMaterial.material;
                }
                this.strokeQueue.material = this._currentMaterial;
            }
            this.postPluginsUpdated();
        });
    }

    /**
     * Posts the current list of registered plugins to the main thread.
     */
    listPlugins(): void {
        if (!this.isInitialized) return;
        this.postPluginsUpdated();
    }

    /**
     * Imports a plugin ZIP archive into OPFS and refreshes active materials if overwritten.
     */
    importPlugin(zipBuffer: ArrayBuffer): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            const { result, record } =
                await this.pluginRegistry.importFromZip(zipBuffer);
            if (result.ok && record) {
                const oldMat = this._materialMap.get(record.manifest.id);
                if (oldMat) {
                    oldMat.dispose();
                    this._materialMap.delete(record.manifest.id);
                }
                this.pluginSizes.set(
                    record.manifest.id,
                    record.manifest.defaultSize,
                );
                if (this.activePluginId === record.manifest.id) {
                    await this.flushStampsAsync();
                    const nextMat = await this.getOrCreatePluginMaterial(
                        record.manifest.id,
                    );
                    if (nextMat) {
                        this._currentMaterial = nextMat;
                        if (this.stampMesh) {
                            this.stampMesh.material = nextMat.material;
                        }
                        this.strokeQueue.material = nextMat;
                    }
                }
            }
            this.postPluginsUpdated();
            this.postMessage({ type: "pluginImportResult", result });
        });
    }

    /**
     * Deletes an external plugin and falls back to built-in tools if currently active.
     */
    deletePlugin(pluginId: string): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            const deleted = await this.pluginRegistry.deletePlugin(pluginId);
            if (!deleted) return;

            const oldMat = this._materialMap.get(pluginId);
            if (oldMat) {
                oldMat.dispose();
                this._materialMap.delete(pluginId);
            }
            this.pluginSizes.delete(pluginId);

            if (this.activeBrushPluginId === pluginId) {
                this.activeBrushPluginId = BUILTIN_BRUSH_PLUGIN_ID;
            }
            if (this.activeEraserPluginId === pluginId) {
                this.activeEraserPluginId = BUILTIN_ERASER_PLUGIN_ID;
            }
            if (this.activePluginId === pluginId) {
                await this.flushStampsAsync();
                const fallbackId = this.pluginRegistry.getPlugin(
                    this.activeBrushPluginId,
                )
                    ? this.activeBrushPluginId
                    : BUILTIN_BRUSH_PLUGIN_ID;
                this.activePluginId = fallbackId;
                const fallbackMat =
                    await this.getOrCreatePluginMaterial(fallbackId);
                if (fallbackMat) {
                    this._currentMaterial = fallbackMat;
                    if (this.stampMesh) {
                        this.stampMesh.material = fallbackMat.material;
                    }
                    this.strokeQueue.material = fallbackMat;
                }
            }
            this.postPluginsUpdated();
        });
    }

    /**
     * Samples the composited visible RGB color (all visible layers over paper #f8f7f3)
     * at the specified screen coordinates, coalescing rapid drag requests to the latest point.
     * Out-of-document coordinates are ignored; brushAlpha, active tool, and undo history are preserved.
     */
    pickColorAt(screenX: number, screenY: number): void {
        if (!this.isInitialized) return;
        const local = this.viewTransform.screenToCanvas(screenX, screenY);
        const docX = Math.floor(local.x);
        const docY = Math.floor(local.y);
        if (
            !Number.isFinite(docX) ||
            !Number.isFinite(docY) ||
            docX < 0 ||
            docX >= this.docWidth ||
            docY < 0 ||
            docY >= this.docHeight
        ) {
            return;
        }

        this.pendingPickDocPos = { docX, docY };
        if (!this.isPickQueued) {
            this.schedulePendingColorPick();
        }
    }

    /**
     * Schedules a single GPU readback task for the latest pending eyedropper coordinate.
     */
    private schedulePendingColorPick(): void {
        if (this.isPickQueued || !this.pendingPickDocPos) return;
        this.isPickQueued = true;
        this.enqueueGpuTask(async () => {
            const targetPos = this.pendingPickDocPos;
            this.pendingPickDocPos = null;
            this.isPickQueued = false;

            if (!targetPos || !this.renderer || !this.layerManager) {
                return;
            }

            await this.flushStampsAsync();

            const isWebGLBackend =
                "isWebGLBackend" in this.renderer.backend &&
                Boolean(this.renderer.backend.isWebGLBackend);
            const readY = isWebGLBackend
                ? this.docHeight - 1 - targetPos.docY
                : targetPos.docY;

            // Paper base color #f8f7f3
            let r = 248;
            let g = 247;
            let b = 243;

            for (const layer of this.layerManager.getLayers()) {
                if (!layer.meta.visible || layer.meta.opacity <= 0) {
                    continue;
                }
                const raw = await this.renderer.readRenderTargetPixelsAsync(
                    layer.renderTarget,
                    targetPos.docX,
                    readY,
                    1,
                    1,
                );
                const sr = raw[0] ?? 0;
                const sg = raw[1] ?? 0;
                const sb = raw[2] ?? 0;
                const sa = (raw[3] ?? 0) / 255;
                const effA = sa * layer.meta.opacity;
                if (effA > 0) {
                    r = sr * effA + r * (1 - effA);
                    g = sg * effA + g * (1 - effA);
                    b = sb * effA + b * (1 - effA);
                }
            }

            const rr = Math.min(255, Math.max(0, Math.round(r)));
            const gg = Math.min(255, Math.max(0, Math.round(g)));
            const bb = Math.min(255, Math.max(0, Math.round(b)));
            const pickedColor = (rr << 16) | (gg << 8) | bb;

            this.brushColor = pickedColor;
            for (const [id, mat] of this._materialMap.entries()) {
                const record = this.pluginRegistry.getPlugin(id);
                if (record?.manifest.category === "brush") {
                    mat.colorUniform = pickedColor;
                }
            }
            if (this.hasSavedOrDrawn) {
                this.setSaveDirty(true);
            }
            this.postMessage({ type: "colorPicked", color: pickedColor });

            // Process any newer coordinate that arrived while reading back
            if (this.pendingPickDocPos) {
                this.schedulePendingColorPick();
            }
        });
    }

    /**
     * Sets the active brush color and optional alpha after flushing any pending stamps.
     */
    setColor(hexColor: number, alpha?: number): void {
        if (!this.isInitialized) return;
        this.brushColor = hexColor;
        const nextAlpha =
            alpha !== undefined && Number.isFinite(alpha)
                ? Math.min(1, Math.max(0, alpha))
                : this.brushAlpha;
        this.brushAlpha = nextAlpha;
        this.enqueueGpuTask(async () => {
            await this.flushStampsAsync();
            for (const [id, mat] of this._materialMap.entries()) {
                const record = this.pluginRegistry.getPlugin(id);
                if (record?.manifest.category === "brush") {
                    mat.colorUniform = hexColor;
                    mat.alphaUniform = nextAlpha;
                }
            }
            if (this.hasSavedOrDrawn) {
                this.setSaveDirty(true);
            }
        });
    }

    /**
     * Sets the tool size for the target (or active) plugin material after flushing any pending stamps.
     */
    setToolSize(size: number, tool?: ToolType, pluginId?: string): void {
        if (
            !this.isInitialized ||
            tool === "lasso" ||
            tool === "fill" ||
            tool === "select"
        )
            return;
        this.enqueueGpuTask(async () => {
            await this.flushStampsAsync();
            const targetPluginId =
                pluginId ??
                (tool === "brush"
                    ? this.activeBrushPluginId
                    : tool === "eraser"
                      ? this.activeEraserPluginId
                      : this.activePluginId);

            this.pluginSizes.set(targetPluginId, size);
            const target = this._materialMap.get(targetPluginId);
            if (target) {
                target.toolSize = size;
            } else if (!pluginId && !tool && this._currentMaterial) {
                this._currentMaterial.toolSize = size;
            }

            if (targetPluginId === BUILTIN_BRUSH_PLUGIN_ID) {
                this.brushSize = size;
            } else if (targetPluginId === BUILTIN_ERASER_PLUGIN_ID) {
                this.eraserSize = size;
            }

            if (this.hasSavedOrDrawn) {
                this.setSaveDirty(true);
            }
        });
    }

    /**
     * Sets pencil grade.
     */
    setPencilGrade(idx: number): void {
        if (!this.isInitialized) return;
        const nextGrade = PENCIL_GRADE_LIST[idx] ?? "HB";
        this.pencilGrade = nextGrade;
        this.enqueueGpuTask(async () => {
            await this.flushStampsAsync();
            for (const mat of this._materialMap.values()) {
                mat.grade = nextGrade;
            }
            if (this.hasSavedOrDrawn) {
                this.setSaveDirty(true);
            }
        });
    }

    /**
     * Switches the background paper pattern and marks the display dirty.
     */
    setPaperType(paperType: PaperType): void {
        if (!this.isInitialized || !this.paperMaterial) return;
        this.paperType = paperType;
        this.paperMaterial.setType(paperType);
        this.isDisplayDirty = true;
        if (this.hasSavedOrDrawn) {
            this.setSaveDirty(true);
        }
    }

    /**
     * Reverts the most recent stroke from history and refreshes the display.
     * If a floating lasso selection is active, cancels the selection without
     * consuming the undo stack.
     */
    undo(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (this.lassoManager?.isActive()) {
                const activeLayer = this.layerManager?.getActiveLayer();
                const history = this.strokeQueue.tileHistoryManager;
                const cancelled = await this.lassoManager.cancel(
                    activeLayer,
                    history,
                );
                if (cancelled) {
                    this.isDisplayDirty = true;
                    this.postHistoryChanged();
                }
                return;
            }

            const history = this.strokeQueue.tileHistoryManager;
            if (!history) return;
            const changed = await history.undo(
                (layerId) => this.layerManager?.getLayer(layerId)?.renderTarget,
            );
            if (changed) {
                this.isDisplayDirty = true;
                this.postHistoryChanged();
                this.markProjectDirty();
            }
        });
    }

    /**
     * Reapplies the most recently undone stroke and refreshes the display.
     */
    redo(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (this.lassoManager?.isActive()) return;
            const history = this.strokeQueue.tileHistoryManager;
            if (!history) return;
            const changed = await history.redo(
                (layerId) => this.layerManager?.getLayer(layerId)?.renderTarget,
            );
            if (changed) {
                this.isDisplayDirty = true;
                this.postHistoryChanged();
                this.markProjectDirty();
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
            if (
                this.activeToolCategory === "lasso" &&
                this.lassoManager?.isActive()
            ) {
                const activeLayer = this.layerManager?.getActiveLayer();
                const history = this.strokeQueue.tileHistoryManager;
                const cancelled = await this.lassoManager.cancelActiveGesture(
                    activeLayer,
                    history,
                );
                if (cancelled) {
                    this.isDisplayDirty = true;
                    this.postHistoryChanged();
                }
                return;
            }

            if (
                this.activeToolCategory === "select" &&
                this.selectionMaskManager?.isGestureInProgress()
            ) {
                if (this.selectionMaskManager.cancelActiveGesture()) {
                    this.isDisplayDirty = true;
                }
                return;
            }

            this.strokeQueue.clear();
            const history = this.strokeQueue.tileHistoryManager;
            const activeLayer = this.layerManager?.getActiveLayer();
            if (history?.isStrokeActive && activeLayer) {
                const reverted = await history.revertStroke(
                    activeLayer.renderTarget,
                );
                if (reverted) {
                    this.isDisplayDirty = true;
                }
            }
        });
    }

    /**
     * Snaps the active brush stroke into a clean geometric shape (QuickShape)
     * when the pointer is held stationary. Disabled for eraser and lasso tools.
     */
    snapShape(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (
                this.activeToolCategory === "lasso" ||
                this.activeToolCategory === "fill" ||
                this.activeToolCategory === "select"
            )
                return;
            const activeLayer = this.layerManager?.getActiveLayer();
            if (!activeLayer) return;
            const activeRecord = this.pluginRegistry.getPlugin(
                this.activePluginId,
            );
            const isBrushTool =
                !activeRecord || activeRecord.manifest.category === "brush";
            const snapped = await this.strokeQueue.snapActiveStroke(
                activeLayer.renderTarget,
                () => this.flushStampsAsync(),
                isBrushTool,
            );
            if (snapped) {
                this.isDisplayDirty = true;
            }
        });
    }

    /**
     * Commits any active floating lasso selection onto the active layer.
     */
    commitSelection(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await this.commitActiveLassoIfNeeded();
        });
    }

    /**
     * Cancels any active floating lasso selection and restores pre-move pixels.
     */
    cancelSelection(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (this.lassoManager?.isActive()) {
                const activeLayer = this.layerManager?.getActiveLayer();
                const history = this.strokeQueue.tileHistoryManager;
                const cancelled = await this.lassoManager.cancel(
                    activeLayer,
                    history,
                );
                if (cancelled) {
                    this.isDisplayDirty = true;
                    this.postHistoryChanged();
                }
                return;
            }

            if (this.selectionMaskManager?.isGestureInProgress()) {
                if (this.selectionMaskManager.cancelActiveGesture()) {
                    this.isDisplayDirty = true;
                }
                return;
            }

            if (this.selectionMaskManager?.isActive()) {
                const cleared = this.selectionMaskManager.clearSelection(
                    (hasSelection) => {
                        this.postSelectionMaskChanged(hasSelection);
                    },
                );
                if (cleared) {
                    this.isDisplayDirty = true;
                }
            }
        });
    }

    /**
     * Resets all layers back to a single blank default layer and clears undo/redo history.
     */
    clearLayer(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            const history = this.strokeQueue.tileHistoryManager;
            if (this.lassoManager?.isActive()) {
                await this.lassoManager.cancel(
                    this.layerManager?.getActiveLayer(),
                    history,
                );
            }
            this.selectionMaskManager?.clearSelection((hasSelection) => {
                this.postSelectionMaskChanged(hasSelection);
            });
            if (history?.isStrokeActive) {
                history.cancelStroke();
            }
            await history?.flush();
            this.strokeQueue.clear();
            this.layerManager?.initDefaultLayer();
            this.isDisplayDirty = true;
            if (history && !history.isStrokeActive) {
                history.clearHistory();
                this.postHistoryChanged();
            }
            this.postLayersChanged();
            if (this.hasSavedOrDrawn) {
                this.setSaveDirty(true);
            }
        });
    }

    /**
     * Inserts a new transparent layer above the active layer and selects it.
     */
    addLayer(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();
            const added = this.layerManager.addLayer();
            if (added) {
                this.isDisplayDirty = true;
                this.postLayersChanged();
                if (this.hasSavedOrDrawn) {
                    this.setSaveDirty(true);
                }
            }
        });
    }

    /**
     * Deletes the specified layer, disposes its GPU resources, and purges its history.
     */
    deleteLayer(layerId: string): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();
            const history = this.strokeQueue.tileHistoryManager;
            await history?.flush();
            const deleted = this.layerManager.deleteLayer(layerId);
            if (deleted) {
                history?.removeLayerHistory(layerId);
                this.isDisplayDirty = true;
                this.postLayersChanged();
                this.postHistoryChanged();
                if (this.hasSavedOrDrawn) {
                    this.setSaveDirty(true);
                }
            }
        });
    }

    /**
     * Switches the active drawing layer.
     */
    selectLayer(layerId: string): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();
            if (this.layerManager.selectLayer(layerId)) {
                this.postLayersChanged();
                if (this.hasSavedOrDrawn) {
                    this.setSaveDirty(true);
                }
            }
        });
    }

    /**
     * Changes the stack order of the specified layer.
     */
    reorderLayer(layerId: string, toIndex: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();
            if (this.layerManager.reorderLayer(layerId, toIndex)) {
                this.isDisplayDirty = true;
                this.postLayersChanged();
                if (this.hasSavedOrDrawn) {
                    this.setSaveDirty(true);
                }
            }
        });
    }

    /**
     * Updates the opacity of the specified layer.
     */
    setLayerOpacity(layerId: string, opacity: number): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(() => {
            if (!this.layerManager) return;
            if (this.layerManager.setLayerOpacity(layerId, opacity)) {
                this.isDisplayDirty = true;
                this.postLayersChanged();
                if (this.hasSavedOrDrawn) {
                    this.setSaveDirty(true);
                }
            }
        });
    }

    /**
     * Updates the visibility of the specified layer.
     */
    setLayerVisible(layerId: string, visible: boolean): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(() => {
            if (!this.layerManager) return;
            if (this.layerManager.setLayerVisible(layerId, visible)) {
                this.isDisplayDirty = true;
                this.postLayersChanged();
                if (this.hasSavedOrDrawn) {
                    this.setSaveDirty(true);
                }
            }
        });
    }

    /**
     * Immediately saves pending changes to OPFS.
     */
    saveNow(forceThumbnail = false): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await this.performSave(forceThumbnail, true);
        });
    }

    /**
     * Saves the active project (if non-empty) and switches to a fresh blank canvas project.
     */
    newProject(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (!this.hasSavedOrDrawn) {
                return;
            }
            await this.performSave(true, false);
            this.resetToNewBlankProject();
            await saveLastOpenedProjectId(null);
            this.postRestoredState();
        });
    }

    /**
     * Saves pending edits if needed and returns all OPFS projects sorted by recency.
     */
    listProjects(): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (
                this.hasSavedOrDrawn &&
                (this.isSaveDirty || this.saveCountSinceThumbnail === 0)
            ) {
                await this.performSave(true, false);
            }
            const projects = await listOpfsProjects();
            this.postMessage({ type: "projectsListed", projects });
        });
    }

    /**
     * Saves the current project (if modified) and loads the specified project from OPFS.
     */
    loadProject(projectId: string): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            if (projectId === this.currentProjectId && this.hasSavedOrDrawn) {
                return;
            }
            if (
                this.hasSavedOrDrawn &&
                (this.isSaveDirty || this.saveCountSinceThumbnail === 0)
            ) {
                await this.performSave(true, false);
            }
            const loaded = await loadData(projectId);
            if (!loaded) return;
            if (
                loaded.metadata.docWidth !== this.docWidth ||
                loaded.metadata.docHeight !== this.docHeight
            ) {
                console.warn("[OPFS] Document dimensions mismatch:", projectId);
                return;
            }

            const history = this.strokeQueue.tileHistoryManager;
            if (this.lassoManager?.isActive()) {
                await this.lassoManager.cancel(
                    this.layerManager?.getActiveLayer(),
                    history,
                );
            }
            this.selectionMaskManager?.clearSelection((hasSelection) => {
                this.postSelectionMaskChanged(hasSelection);
            });
            if (history?.isStrokeActive) {
                history.cancelStroke();
            }
            this.strokeQueue.clear();
            this.layerManager?.restoreLayers(
                loaded.layers,
                loaded.metadata.activeLayerId,
                (target, rgba) => this.restoreRgbaToTarget(target, rgba),
            );
            this.isDisplayDirty = true;
            this.applyRestoredMetadata(loaded.metadata);
            if (history && !history.isStrokeActive) {
                history.clearHistory();
                this.postHistoryChanged();
            }
            await saveLastOpenedProjectId(projectId);
            this.postRestoredState();
            this.postLayersChanged();
        });
    }

    /**
     * Deletes a saved project from OPFS. If the active project is deleted,
     * automatically creates and displays a new blank project.
     */
    deleteProject(projectId: string): void {
        if (!this.isInitialized) return;
        this.enqueueGpuTask(async () => {
            await deleteOpfsProject(projectId);

            if (projectId === this.currentProjectId) {
                this.resetToNewBlankProject();
                await saveLastOpenedProjectId(null);
                this.postRestoredState();
                this.postLayersChanged();
            }

            this.postMessage({ type: "projectDeleted", projectId });
            const projects = await listOpfsProjects();
            this.postMessage({ type: "projectsListed", projects });
        });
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
            if (!this.renderer || !this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();
            await this.strokeQueue.tileHistoryManager?.flush();
            const blob = await exportAsPNG(
                this.renderer,
                this.layerManager.getLayers(),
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
            if (!this.renderer || !this.layerManager) return;
            await this.commitActiveLassoIfNeeded();
            await this.flushStampsAsync();
            await this.strokeQueue.tileHistoryManager?.flush();
            const blob = await exportAsPSD(
                this.renderer,
                this.layerManager.getLayers(),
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
        this.floodFillManager?.dispose();
        this.floodFillManager = null;
        this.selectionMaskManager?.dispose();
        this.selectionMaskManager = null;
        this.lassoManager?.dispose();
        this.lassoManager = null;
        this.layerManager?.dispose();
        this.layerManager = null;
        this.stampMesh?.geometry.dispose();
        this.stampMesh?.dispose();
        this.stampMesh = null;
        this.paperPlaneGeo?.dispose();
        this.paperPlaneGeo = null;

        void this.strokeQueue.tileHistoryManager?.dispose();
        for (const material of this._materialMap.values()) {
            material.dispose();
        }
        this._materialMap.clear();
        this.paperMaterial?.dispose();
        this.paperMaterial = null;

        if (this.renderer) {
            this.renderer.setAnimationLoop(null);
            this.renderer.dispose();
            this.renderer = null;
        }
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
     * Updates the unsaved-changes flag and notifies the UI when it changes.
     */
    private setSaveDirty(dirty: boolean): void {
        if (this.isSaveDirty === dirty) return;
        this.isSaveDirty = dirty;
        this.postMessage({ type: "saveDirtyChanged", isDirty: dirty });
    }

    /**
     * Marks the active project as containing unsaved content.
     */
    private markProjectDirty(): void {
        this.hasSavedOrDrawn = true;
        this.setSaveDirty(true);
    }

    /**
     * Executes an OPFS save on the serialized GPU queue with throttled thumbnail updates.
     */
    private async performSave(
        forceThumbnail: boolean,
        notifyToast: boolean,
    ): Promise<void> {
        if (!this.renderer || !this.layerManager) return;
        await this.commitActiveLassoIfNeeded();
        const history = this.strokeQueue.tileHistoryManager;
        if (history?.isStrokeActive) {
            return;
        }

        await this.flushStampsAsync();
        await history?.flush();

        if (!this.hasSavedOrDrawn) return;
        if (!this.isSaveDirty && !forceThumbnail) return;

        const shouldIncludeThumb =
            forceThumbnail ||
            this.saveCountSinceThumbnail === 0 ||
            this.saveCountSinceThumbnail >= BrushEngine.THUMBNAIL_SAVE_INTERVAL;

        const brushSize =
            this._materialMap.get(this.activeBrushPluginId)?.toolSize ??
            this.brushSize;
        const eraserSize =
            this._materialMap.get(this.activeEraserPluginId)?.toolSize ??
            this.eraserSize;
        const savedAt = Date.now();

        const metadata: AutosaveMetadata = {
            projectId: this.currentProjectId,
            title: this.currentProjectTitle,
            docWidth: this.docWidth,
            docHeight: this.docHeight,
            brushColor: this.brushColor,
            brushAlpha: this.brushAlpha,
            brushSize,
            eraserSize,
            paperType: this.paperType,
            pencilGrade: this.pencilGrade,
            layers: this.layerManager.getLayerMetas(),
            activeLayerId: this.layerManager.getActiveLayerId(),
            savedAt,
        };

        const ok = await saveData(
            this.currentProjectId,
            this.renderer,
            this.layerManager.getLayers(),
            metadata,
            shouldIncludeThumb,
        );

        if (ok) {
            this.setSaveDirty(false);
            this.saveCountSinceThumbnail = shouldIncludeThumb
                ? 1
                : this.saveCountSinceThumbnail + 1;
            await saveLastOpenedProjectId(this.currentProjectId);
            if (notifyToast) {
                this.postMessage({
                    type: "saveStatus",
                    status: "saved",
                    savedAt,
                });
            }
        } else if (notifyToast) {
            this.postMessage({ type: "saveStatus", status: "error" });
        }
    }

    /**
     * Restores the last opened project from OPFS during engine initialization, if available.
     */
    private async restoreLastOpenedProject(): Promise<void> {
        const lastId = await loadLastOpenedProjectId();
        if (!lastId) {
            this.postRestoredState();
            return;
        }

        const loaded = await loadData(lastId);
        if (
            !loaded ||
            loaded.metadata.docWidth !== this.docWidth ||
            loaded.metadata.docHeight !== this.docHeight
        ) {
            this.postRestoredState();
            return;
        }

        this.layerManager?.restoreLayers(
            loaded.layers,
            loaded.metadata.activeLayerId,
            (target, rgba) => this.restoreRgbaToTarget(target, rgba),
        );
        this.isDisplayDirty = true;
        this.applyRestoredMetadata(loaded.metadata);
        this.postRestoredState();
    }

    /**
     * Applies restored project metadata to internal tool and paper materials.
     */
    private applyRestoredMetadata(metadata: AutosaveMetadata): void {
        this.currentProjectId = metadata.projectId;
        this.currentProjectTitle = metadata.title;
        this.hasSavedOrDrawn = true;
        this.setSaveDirty(false);
        this.saveCountSinceThumbnail = 1;

        this.brushColor = metadata.brushColor;
        this.brushAlpha =
            metadata.brushAlpha !== undefined
                ? Math.min(1, Math.max(0, metadata.brushAlpha))
                : 1.0;
        this.brushSize = metadata.brushSize;
        this.eraserSize = metadata.eraserSize;
        this.pluginSizes.set(BUILTIN_BRUSH_PLUGIN_ID, this.brushSize);
        this.pluginSizes.set(BUILTIN_ERASER_PLUGIN_ID, this.eraserSize);
        this.paperType = metadata.paperType ?? "plain";
        this.pencilGrade = metadata.pencilGrade ?? "HB";

        for (const [id, mat] of this._materialMap.entries()) {
            const record = this.pluginRegistry.getPlugin(id);
            mat.grade = this.pencilGrade;
            if (id === BUILTIN_ERASER_PLUGIN_ID) {
                mat.toolSize = this.eraserSize;
            } else if (id === BUILTIN_BRUSH_PLUGIN_ID) {
                mat.colorUniform = this.brushColor;
                mat.alphaUniform = this.brushAlpha;
                mat.toolSize = this.brushSize;
            } else if (record?.manifest.category === "brush") {
                mat.colorUniform = this.brushColor;
                mat.alphaUniform = this.brushAlpha;
            }
        }

        this.paperMaterial?.setType(this.paperType);
        this.isDisplayDirty = true;
    }

    /**
     * Resets engine state and layer contents to a new unsaved blank project.
     */
    private resetToNewBlankProject(): void {
        const history = this.strokeQueue.tileHistoryManager;
        if (this.lassoManager?.isActive()) {
            void this.lassoManager.cancel(
                this.layerManager?.getActiveLayer(),
                history,
            );
        }
        this.selectionMaskManager?.clearSelection((hasSelection) => {
            this.postSelectionMaskChanged(hasSelection);
        });
        if (history?.isStrokeActive) {
            history.cancelStroke();
        }
        this.strokeQueue.clear();
        this.layerManager?.initDefaultLayer();
        this.isDisplayDirty = true;
        if (history && !history.isStrokeActive) {
            history.clearHistory();
            this.postHistoryChanged();
        }

        this.currentProjectId = createProjectId();
        this.currentProjectTitle = formatProjectTitle();
        this.hasSavedOrDrawn = false;
        this.setSaveDirty(false);
        this.saveCountSinceThumbnail = 0;
    }

    /**
     * Uploads an upright RGBA pixel buffer onto a target RenderTarget using a temporary DataTexture.
     */
    private restoreRgbaToTarget(
        target: THREE.RenderTarget,
        rgba: Uint8Array,
    ): void {
        if (!this.renderer || !this.bakeCamera) return;

        const isWebGLBackend =
            "isWebGLBackend" in this.renderer.backend &&
            Boolean(this.renderer.backend.isWebGLBackend);

        const dataTex = new THREE.DataTexture(
            rgba,
            this.docWidth,
            this.docHeight,
            THREE.RGBAFormat,
            THREE.UnsignedByteType,
        );
        dataTex.minFilter = THREE.NearestFilter;
        dataTex.magFilter = THREE.NearestFilter;
        dataTex.generateMipmaps = false;
        dataTex.needsUpdate = true;

        const geo = new THREE.PlaneGeometry(1, 1);
        const mat = new THREE.MeshBasicNodeMaterial({
            transparent: false,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.NoBlending,
        });
        mat.colorNode = texture(dataTex, uv());

        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(this.docWidth * 0.5, this.docHeight * 0.5, 0);
        mesh.scale.set(
            this.docWidth,
            isWebGLBackend ? -this.docHeight : this.docHeight,
            1,
        );

        const scene = new THREE.Scene();
        scene.add(mesh);

        try {
            this.renderer.setRenderTarget(target);
            this.renderer.autoClear = false;
            this.renderer.render(scene, this.bakeCamera);
            this.renderer.setRenderTarget(null);
            this.isDisplayDirty = true;
        } finally {
            dataTex.dispose();
            geo.dispose();
            mat.dispose();
        }
    }

    /**
     * Posts the current project ID and tool/paper settings to synchronize the UI.
     */
    private postRestoredState(): void {
        const state: RestoredAppState = {
            brushColor: this.brushColor,
            brushAlpha: this.brushAlpha,
            brushSize:
                this._materialMap.get(this.activeBrushPluginId)?.toolSize ??
                this.brushSize,
            eraserSize:
                this._materialMap.get(this.activeEraserPluginId)?.toolSize ??
                this.eraserSize,
            paperType: this.paperType,
            pencilGrade: this.pencilGrade,
        };
        this.postMessage({
            type: "restored",
            projectId: this.currentProjectId,
            state,
        });
    }

    /**
     * Notifies the main thread of registered plugins, active selections, and per-plugin sizes.
     */
    private postPluginsUpdated(): void {
        const summaries = this.pluginRegistry.getSummaries();
        const pluginSizes: Record<string, number> = {};
        for (const summary of summaries) {
            const matSize = this._materialMap.get(summary.id)?.toolSize;
            const savedSize = this.pluginSizes.get(summary.id);
            pluginSizes[summary.id] = Math.round(
                matSize ?? savedSize ?? summary.defaultSize,
            );
        }
        this.postMessage({
            type: "pluginsUpdated",
            plugins: summaries,
            activeBrushPluginId: this.activeBrushPluginId,
            activeEraserPluginId: this.activeEraserPluginId,
            activePluginId: this.activePluginId,
            pluginSizes,
        });
    }

    /**
     * Commits any active floating lasso selection before tool/layer/project switches or saves.
     */
    private async commitActiveLassoIfNeeded(): Promise<void> {
        if (!this.lassoManager?.isActive()) return;
        const activeLayer = this.layerManager?.getActiveLayer();
        const history = this.strokeQueue.tileHistoryManager;
        await this.lassoManager.commit(activeLayer, history, () => {
            this.postHistoryChanged();
            this.markProjectDirty();
        });
        this.isDisplayDirty = true;
        this.postHistoryChanged();
    }

    /**
     * Notifies the main thread whether a non-empty selection mask is active.
     */
    private postSelectionMaskChanged(hasSelection: boolean): void {
        this.postMessage({ type: "selectionMaskChanged", hasSelection });
    }

    /**
     * Notifies the main thread of updated undo/redo availability.
     */
    private postHistoryChanged(): void {
        const history = this.strokeQueue.tileHistoryManager;
        const lassoActive = this.lassoManager?.isActive() ?? false;
        this.postMessage({
            type: "historyChanged",
            canUndo: (history?.canUndo ?? false) || lassoActive,
            canRedo: (history?.canRedo ?? false) && !lassoActive,
        });
    }

    /**
     * Notifies the main thread of updated layer metadata and active layer ID.
     */
    private postLayersChanged(): void {
        if (!this.layerManager) return;
        this.postMessage({
            type: "layersChanged",
            layers: this.layerManager.getLayerMetas(),
            activeLayerId: this.layerManager.getActiveLayerId(),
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
     * Synchronously renders queued stamps onto the active drawing layer target.
     */
    private flushStamps(): void {
        const activeLayer = this.layerManager?.getActiveLayer();
        if (
            !this.renderer ||
            !activeLayer ||
            !this.bakeScene ||
            !this.bakeCamera ||
            !this.stampMesh ||
            !this.pressureAttr
        ) {
            return;
        }
        const flushed = this.strokeQueue.flushToLayer(
            this.renderer,
            activeLayer.renderTarget,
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

        const nowSec = performance.now() * 0.001;
        const currentZoom = this.viewTransform.getState().zoom;
        if (this.lassoManager?.updateAnimation(nowSec, currentZoom)) {
            this.isDisplayDirty = true;
        }
        if (this.selectionMaskManager?.updateAnimation(nowSec, currentZoom)) {
            this.isDisplayDirty = true;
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
