import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";
import { MAX_LAYERS, type LayerMeta } from "./types";

export interface LayerEntry {
    meta: LayerMeta;
    renderTarget: THREE.RenderTarget;
    displayMaterial: THREE.MeshBasicNodeMaterial;
    displayMesh: THREE.Mesh;
    opacityUniform: THREE.UniformNode<"float", number>;
}

/**
 * Generates a unique layer identifier.
 */
const createLayerId = (): string => {
    const suffix = Math.random().toString(36).slice(2, 6);
    return `layer_${Date.now()}_${suffix}`;
};

/**
 * Manages multiple offscreen drawing RenderTargets, display meshes, ordering,
 * opacity, visibility, and GPU resource disposal within the Worker.
 */
export class LayerManager {
    private readonly renderer: THREE.WebGPURenderer;
    private readonly canvasGroup: THREE.Group;
    private readonly docWidth: number;
    private readonly docHeight: number;
    private readonly isWebGLBackend: boolean;
    private readonly layerPlaneGeo: THREE.PlaneGeometry;

    private layers: LayerEntry[] = [];
    private activeLayerId = "";
    private nextLayerNumber = 1;

    /**
     * Creates a LayerManager bound to the given renderer and display canvasGroup.
     */
    constructor(
        renderer: THREE.WebGPURenderer,
        canvasGroup: THREE.Group,
        docWidth: number,
        docHeight: number,
    ) {
        this.renderer = renderer;
        this.canvasGroup = canvasGroup;
        this.docWidth = docWidth;
        this.docHeight = docHeight;
        this.isWebGLBackend =
            "isWebGLBackend" in renderer.backend &&
            Boolean(renderer.backend.isWebGLBackend);
        this.layerPlaneGeo = new THREE.PlaneGeometry(docWidth, docHeight);
    }

    /**
     * Resets to a single blank default layer ("Layer 1").
     */
    initDefaultLayer(): LayerEntry {
        this.clearAllLayers();
        this.nextLayerNumber = 1;
        const entry = this.createLayerEntry({
            id: "layer_1",
            name: this.allocateLayerName(),
            opacity: 1.0,
            visible: true,
        });
        this.layers.push(entry);
        this.canvasGroup.add(entry.displayMesh);
        this.activeLayerId = entry.meta.id;
        this.updateRenderOrders();
        return entry;
    }

    /**
     * Inserts a new transparent layer directly above the active layer and selects it.
     * Returns null if MAX_LAYERS has been reached.
     */
    addLayer(namePrefix = "Layer"): LayerEntry | null {
        if (this.layers.length >= MAX_LAYERS) {
            return null;
        }
        const entry = this.createLayerEntry({
            id: createLayerId(),
            name:
                namePrefix === "Layer"
                    ? this.allocateLayerName()
                    : this.allocatePrefixedLayerName(namePrefix),
            opacity: 1.0,
            visible: true,
        });
        const activeIndex = this.layers.findIndex(
            (l) => l.meta.id === this.activeLayerId,
        );
        const insertIndex =
            activeIndex >= 0 ? activeIndex + 1 : this.layers.length;
        this.layers.splice(insertIndex, 0, entry);
        this.canvasGroup.add(entry.displayMesh);
        this.activeLayerId = entry.meta.id;
        this.updateRenderOrders();
        return entry;
    }

    /**
     * Deletes the specified layer and disposes its GPU resources.
     * Ignored when only one layer remains.
     */
    deleteLayer(layerId: string): boolean {
        if (this.layers.length <= 1) {
            return false;
        }
        const index = this.layers.findIndex((l) => l.meta.id === layerId);
        if (index < 0) {
            return false;
        }
        const [removed] = this.layers.splice(index, 1);
        this.disposeLayerEntry(removed);

        if (this.activeLayerId === layerId) {
            const nextIndex = Math.min(index, this.layers.length - 1);
            this.activeLayerId = this.layers[nextIndex].meta.id;
        }
        this.updateRenderOrders();
        return true;
    }

    /**
     * Switches the active drawing layer by ID.
     */
    selectLayer(layerId: string): boolean {
        if (!this.layers.some((l) => l.meta.id === layerId)) {
            return false;
        }
        if (this.activeLayerId === layerId) {
            return false;
        }
        this.activeLayerId = layerId;
        return true;
    }

    /**
     * Moves the specified layer to a new back-to-front stack index.
     */
    reorderLayer(layerId: string, toIndex: number): boolean {
        const fromIndex = this.layers.findIndex((l) => l.meta.id === layerId);
        if (fromIndex < 0) {
            return false;
        }
        const clampedTo = Math.max(
            0,
            Math.min(this.layers.length - 1, Math.round(toIndex)),
        );
        if (fromIndex === clampedTo) {
            return false;
        }
        const [moved] = this.layers.splice(fromIndex, 1);
        this.layers.splice(clampedTo, 0, moved);
        this.updateRenderOrders();
        return true;
    }

    /**
     * Updates the opacity (0.0..1.0) of the specified layer.
     */
    setLayerOpacity(layerId: string, opacity: number): boolean {
        const entry = this.getLayer(layerId);
        if (!entry) {
            return false;
        }
        const clamped = Math.min(1, Math.max(0, opacity));
        if (entry.meta.opacity === clamped) {
            return false;
        }
        entry.meta.opacity = clamped;
        entry.opacityUniform.value = clamped;
        return true;
    }

    /**
     * Updates the visibility of the specified layer.
     */
    setLayerVisible(layerId: string, visible: boolean): boolean {
        const entry = this.getLayer(layerId);
        if (!entry) {
            return false;
        }
        if (entry.meta.visible === visible) {
            return false;
        }
        entry.meta.visible = visible;
        entry.displayMesh.visible = visible;
        return true;
    }

    /**
     * Clears the specified layer's RenderTarget to transparent black.
     */
    clearLayerTarget(target: THREE.RenderTarget): void {
        const prevTarget = this.renderer.getRenderTarget();
        const prevAutoClear = this.renderer.autoClear;
        try {
            this.renderer.setRenderTarget(target);
            this.renderer.autoClear = true;
            this.renderer.setClearColor(0x000000, 0.0);
            this.renderer.clear();
        } finally {
            this.renderer.setRenderTarget(prevTarget);
            this.renderer.autoClear = prevAutoClear;
        }
    }

    /**
     * Restores a full list of layers and pixel buffers, replacing current layers.
     */
    restoreLayers(
        items: ReadonlyArray<{ meta: LayerMeta; rgba?: Uint8Array }>,
        activeLayerId: string | undefined,
        uploadRgba: (target: THREE.RenderTarget, rgba: Uint8Array) => void,
    ): void {
        if (items.length === 0) {
            this.initDefaultLayer();
            return;
        }

        this.clearAllLayers();
        const capped = items.slice(0, MAX_LAYERS);
        let maxNum = 0;

        for (const item of capped) {
            const entry = this.createLayerEntry(item.meta);
            if (item.rgba) {
                uploadRgba(entry.renderTarget, item.rgba);
            }
            this.layers.push(entry);
            this.canvasGroup.add(entry.displayMesh);

            const match = /^Layer\s+(\d+)$/.exec(item.meta.name);
            if (match) {
                maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
            }
        }

        this.nextLayerNumber = Math.max(maxNum + 1, this.layers.length + 1);
        const hasActive =
            activeLayerId &&
            this.layers.some((l) => l.meta.id === activeLayerId);
        this.activeLayerId = hasActive
            ? activeLayerId
            : this.layers[this.layers.length - 1].meta.id;
        this.updateRenderOrders();
    }

    /**
     * Returns the currently active LayerEntry.
     */
    getActiveLayer(): LayerEntry | undefined {
        return this.getLayer(this.activeLayerId) ?? this.layers[0];
    }

    /**
     * Returns the LayerEntry matching layerId, if present.
     */
    getLayer(layerId: string): LayerEntry | undefined {
        return this.layers.find((l) => l.meta.id === layerId);
    }

    /**
     * Returns all layers in back-to-front rendering order.
     */
    getLayers(): readonly LayerEntry[] {
        return this.layers;
    }

    /**
     * Returns cloned LayerMeta objects in back-to-front order for UI sync.
     */
    getLayerMetas(): LayerMeta[] {
        return this.layers.map((l) => ({ ...l.meta }));
    }

    /**
     * Returns the active layer ID.
     */
    getActiveLayerId(): string {
        return this.activeLayerId;
    }

    /**
     * Disposes all layer GPU resources and the shared plane geometry.
     */
    dispose(): void {
        this.clearAllLayers();
        this.layerPlaneGeo.dispose();
    }

    private allocateLayerName(): string {
        const existingNames = new Set(this.layers.map((l) => l.meta.name));
        while (existingNames.has(`Layer ${this.nextLayerNumber}`)) {
            this.nextLayerNumber++;
        }
        const name = `Layer ${this.nextLayerNumber}`;
        this.nextLayerNumber++;
        return name;
    }

    private allocatePrefixedLayerName(prefix: string): string {
        const existingNames = new Set(this.layers.map((l) => l.meta.name));
        let num = 1;
        while (existingNames.has(`${prefix} ${num}`)) {
            num++;
        }
        return `${prefix} ${num}`;
    }

    private createLayerEntry(metaInput: LayerMeta): LayerEntry {
        const meta: LayerMeta = {
            id: metaInput.id,
            name: metaInput.name,
            opacity: Math.min(1, Math.max(0, metaInput.opacity)),
            visible: metaInput.visible,
        };

        const renderTarget = new THREE.RenderTarget(
            this.docWidth,
            this.docHeight,
            {
                minFilter: THREE.LinearFilter,
                magFilter: THREE.LinearFilter,
                format: THREE.RGBAFormat,
                type: THREE.UnsignedByteType,
                depthBuffer: false,
                stencilBuffer: false,
            },
        );
        this.clearLayerTarget(renderTarget);

        const opacityUniform = uniform(meta.opacity);
        const displayMaterial = new THREE.MeshBasicNodeMaterial({
            map: renderTarget.texture,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        displayMaterial.opacityNode = opacityUniform;

        const displayMesh = new THREE.Mesh(this.layerPlaneGeo, displayMaterial);
        displayMesh.visible = meta.visible;
        if (this.isWebGLBackend) {
            displayMesh.scale.y = -1;
        }

        return {
            meta,
            renderTarget,
            displayMaterial,
            displayMesh,
            opacityUniform,
        };
    }

    private updateRenderOrders(): void {
        for (let i = 0; i < this.layers.length; i++) {
            this.layers[i].displayMesh.renderOrder = i + 1;
        }
    }

    private disposeLayerEntry(entry: LayerEntry): void {
        this.canvasGroup.remove(entry.displayMesh);
        entry.renderTarget.dispose();
        entry.displayMaterial.dispose();
    }

    private clearAllLayers(): void {
        for (const entry of this.layers) {
            this.disposeLayerEntry(entry);
        }
        this.layers = [];
        this.activeLayerId = "";
    }
}
