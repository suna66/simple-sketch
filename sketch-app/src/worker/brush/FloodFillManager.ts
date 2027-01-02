import * as THREE from "three/webgpu";
import {
    dot,
    float,
    floor,
    fract,
    mix,
    positionWorld,
    sin,
    texture,
    uniform,
    uv,
    vec2,
} from "three/tsl";
import type { LayerEntry } from "./LayerManager";
import type { TileHistoryManager } from "./TileHistoryManager";
import type { LassoFillGrainConfig } from "./LassoSelectionManager";
import {
    buildVisibleComposite,
    extractFloodFillRegion,
    flipRowsInPlace,
} from "./RegionExtraction";

/**
 * Executes gap-closing (<= 3px) flood fill using all visible layers composited over
 * paper as boundary reference, and blits the result onto the active layer RenderTarget
 * with optional brush paperGrain modulation.
 */
export class FloodFillManager {
    private readonly renderer: THREE.WebGPURenderer;
    private readonly bakeCamera: THREE.OrthographicCamera;
    private readonly docWidth: number;
    private readonly docHeight: number;
    private readonly isWebGLBackend: boolean;

    private readonly blitGeo: THREE.PlaneGeometry;
    private readonly blitMat: THREE.MeshBasicNodeMaterial;
    private readonly blitMesh: THREE.Mesh;
    private readonly blitScene: THREE.Scene;
    private readonly grainEnabledUniform: THREE.UniformNode<"float", number>;
    private readonly grainScaleUniform: THREE.UniformNode<"float", number>;
    private readonly grainMinUniform: THREE.UniformNode<"float", number>;
    private disposed = false;

    constructor(
        renderer: THREE.WebGPURenderer,
        bakeCamera: THREE.OrthographicCamera,
        docWidth: number,
        docHeight: number,
    ) {
        this.renderer = renderer;
        this.bakeCamera = bakeCamera;
        this.docWidth = docWidth;
        this.docHeight = docHeight;
        this.isWebGLBackend =
            "isWebGLBackend" in renderer.backend &&
            Boolean(renderer.backend.isWebGLBackend);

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
     * Performs a gap-closing flood fill seeded at integer document coordinates (seedX, seedY).
     * Returns true if pixels were rendered onto activeLayer.
     */
    public async executeFill(
        seedX: number,
        seedY: number,
        layers: readonly LayerEntry[],
        activeLayer: LayerEntry,
        tileHistoryManager: TileHistoryManager,
        brushColor: number,
        brushAlpha: number,
        paperGrain: LassoFillGrainConfig | undefined,
        onCommitted: () => void,
        selectionMask: Uint8Array | null = null,
    ): Promise<boolean> {
        if (this.disposed) return false;
        if (
            seedX < 0 ||
            seedX >= this.docWidth ||
            seedY < 0 ||
            seedY >= this.docHeight
        ) {
            return false;
        }

        if (selectionMask && selectionMask[seedY * this.docWidth + seedX] === 0) {
            return false;
        }

        const clampedAlpha = Math.min(1, Math.max(0, brushAlpha));
        if (clampedAlpha <= 0) {
            return false;
        }

        // When a selection mask is active and the user clicks inside it, fill the active
        // selection mask directly so textured/paperGrain or already-painted selections fill cleanly.
        let filled: Uint8Array;
        let bbox: { x: number; y: number; width: number; height: number };
        const width = this.docWidth;
        const height = this.docHeight;

        if (selectionMask) {
            let minX = width;
            let minY = height;
            let maxX = -1;
            let maxY = -1;
            for (let y = 0; y < height; y++) {
                const rowOff = y * width;
                for (let x = 0; x < width; x++) {
                    if (selectionMask[rowOff + x] !== 0) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            if (maxX < minX || maxY < minY) {
                return false;
            }
            filled = selectionMask;
            bbox = {
                x: minX,
                y: minY,
                width: maxX - minX + 1,
                height: maxY - minY + 1,
            };
        } else {
            // 1. Composite all visible layers over paper #f8f7f3 in upright document order
            const composite = await buildVisibleComposite(
                this.renderer,
                layers,
                width,
                height,
                this.isWebGLBackend,
            );
            if (this.disposed) return false;

            // 2. Extract gap-closing (<= 3px) region mask and tight bounding box
            const region = extractFloodFillRegion(
                composite,
                width,
                height,
                seedX,
                seedY,
            );
            if (!region) {
                return false;
            }
            filled = region.mask;
            bbox = region.bbox;
        }

        // 3. Build tight-bbox RGBA buffer for GPU blit
        const r = (brushColor >> 16) & 0xff;
        const g = (brushColor >> 8) & 0xff;
        const b = brushColor & 0xff;
        const alphaByte = Math.round(clampedAlpha * 255);

        const rgba = new Uint8Array(bbox.width * bbox.height * 4);
        let writtenPixels = 0;
        for (let row = 0; row < bbox.height; row++) {
            const srcRowOff = (bbox.y + row) * width + bbox.x;
            const dstRowOff = row * bbox.width * 4;
            for (let col = 0; col < bbox.width; col++) {
                const maskIdx = srcRowOff + col;
                if (filled[maskIdx] !== 0) {
                    const o = dstRowOff + col * 4;
                    rgba[o] = r;
                    rgba[o + 1] = g;
                    rgba[o + 2] = b;
                    rgba[o + 3] = alphaByte;
                    writtenPixels++;
                }
            }
        }

        if (writtenPixels === 0) {
            return false;
        }

        if (this.isWebGLBackend) {
            flipRowsInPlace(rgba, bbox.width, bbox.height);
        }

        // 4. Snapshot shadowTarget, blit with active brush paperGrain, and record 1 Undo step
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
     * Disposes reusable GPU resources held by this manager.
     */
    public dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.blitGeo.dispose();
        this.blitMat.dispose();
    }
}
