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

const PAPER_R = 248;
const PAPER_G = 247;
const PAPER_B = 243;

const COLOR_TOLERANCE = 32; // Max per-channel RGB difference
const GAP_CLOSE_RADIUS = 2; // Closes openings up to 3px (and 4px) wide
const AREA_EXPAND_PX = 1; // +1px expansion to suppress anti-aliased halos
const MAX_POCKET_PIXELS = 4096; // Cap for tiny isolated <= 4px corner pockets

interface IntRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Vertically flips an RGBA pixel buffer in place to convert between WebGL
 * bottom-up framebuffer row order and upright top-down document order.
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
 * Performs a fast separable 1D box dilation (Chebyshev radius `radius`)
 * on a binary 0/1 mask in O(width * height) time with sequential row-major access.
 */
function dilateBinaryMaskSeparable(
    src: Uint8Array,
    width: number,
    height: number,
    radius: number,
): Uint8Array {
    const total = width * height;
    const horiz = new Uint8Array(total);
    const dst = new Uint8Array(total);

    // 1. Horizontal sliding-window pass
    for (let y = 0; y < height; y++) {
        const rowOff = y * width;
        let sum = 0;
        const initEnd = Math.min(width - 1, radius);
        for (let x = 0; x <= initEnd; x++) {
            sum += src[rowOff + x];
        }
        for (let x = 0; x < width; x++) {
            if (sum > 0) {
                horiz[rowOff + x] = 1;
            }
            const leave = x - radius;
            if (leave >= 0) {
                sum -= src[rowOff + leave];
            }
            const enter = x + radius + 1;
            if (enter < width) {
                sum += src[rowOff + enter];
            }
        }
    }

    // 2. Vertical sliding-window pass (row-major using a column sum buffer for cache locality)
    const colSum = new Uint16Array(width);
    const initEndY = Math.min(height - 1, radius);
    for (let y = 0; y <= initEndY; y++) {
        const rowOff = y * width;
        for (let x = 0; x < width; x++) {
            colSum[x] += horiz[rowOff + x];
        }
    }

    for (let y = 0; y < height; y++) {
        const rowOff = y * width;
        for (let x = 0; x < width; x++) {
            if (colSum[x] > 0) {
                dst[rowOff + x] = 1;
            }
        }
        const leaveY = y - radius;
        if (leaveY >= 0) {
            const leaveOff = leaveY * width;
            for (let x = 0; x < width; x++) {
                colSum[x] -= horiz[leaveOff + x];
            }
        }
        const enterY = y + radius + 1;
        if (enterY < height) {
            const enterOff = enterY * width;
            for (let x = 0; x < width; x++) {
                colSum[x] += horiz[enterOff + x];
            }
        }
    }

    return dst;
}

/**
 * Non-recursive scanline flood fill on `barrier === 0` pixels, writing 1 into `filled`.
 * Returns the tight bounding box of filled pixels, or null if zero pixels were filled.
 */
function scanlineFloodFill(
    barrier: Uint8Array,
    filled: Uint8Array,
    width: number,
    height: number,
    seedX: number,
    seedY: number,
    maxPixels = Infinity,
): IntRect | null {
    const startIdx = seedY * width + seedX;
    if (barrier[startIdx] !== 0 || filled[startIdx] !== 0) {
        return null;
    }

    let stackCap = 4096;
    let stack = new Int32Array(stackCap);
    let sp = 0;

    const push = (idx: number): void => {
        if (sp >= stackCap) {
            const nextCap = stackCap * 2;
            const grown = new Int32Array(nextCap);
            grown.set(stack);
            stack = grown;
            stackCap = nextCap;
        }
        stack[sp++] = idx;
    };

    push(startIdx);

    let minX = seedX;
    let maxX = seedX;
    let minY = seedY;
    let maxY = seedY;
    let filledCount = 0;

    while (sp > 0) {
        const idx = stack[--sp];
        if (filled[idx] !== 0 || barrier[idx] !== 0) continue;

        const y = Math.floor(idx / width);
        const rowOff = y * width;
        let lx = idx - rowOff;
        let rx = lx;

        while (lx > 0 && barrier[rowOff + lx - 1] === 0 && filled[rowOff + lx - 1] === 0) {
            lx--;
        }
        while (
            rx + 1 < width &&
            barrier[rowOff + rx + 1] === 0 &&
            filled[rowOff + rx + 1] === 0
        ) {
            rx++;
        }

        for (let x = lx; x <= rx; x++) {
            filled[rowOff + x] = 1;
            filledCount++;
            if (filledCount >= maxPixels) {
                if (lx < minX) minX = lx;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                return {
                    x: minX,
                    y: minY,
                    width: maxX - minX + 1,
                    height: maxY - minY + 1,
                };
            }
        }

        if (lx < minX) minX = lx;
        if (rx > maxX) maxX = rx;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        // Scan row above and row below for contiguous fillable spans
        if (y > 0) {
            const upOff = rowOff - width;
            let inSpan = false;
            for (let x = lx; x <= rx; x++) {
                const canFill = barrier[upOff + x] === 0 && filled[upOff + x] === 0;
                if (canFill && !inSpan) {
                    push(upOff + x);
                    inSpan = true;
                } else if (!canFill) {
                    inSpan = false;
                }
            }
        }
        if (y + 1 < height) {
            const downOff = rowOff + width;
            let inSpan = false;
            for (let x = lx; x <= rx; x++) {
                const canFill =
                    barrier[downOff + x] === 0 && filled[downOff + x] === 0;
                if (canFill && !inSpan) {
                    push(downOff + x);
                    inSpan = true;
                } else if (!canFill) {
                    inSpan = false;
                }
            }
        }
    }

    if (filledCount === 0) return null;
    return {
        x: minX,
        y: minY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
    };
}

/**
 * Searches within a small Manhattan radius inside `originalBarrier === 0`
 * for the nearest open pixel where `dilatedBarrier === 0`.
 */
function findNearbyOpenSeed(
    originalBarrier: Uint8Array,
    dilatedBarrier: Uint8Array,
    width: number,
    height: number,
    seedX: number,
    seedY: number,
    maxDist: number,
): { x: number; y: number } | null {
    const queueX: number[] = [seedX];
    const queueY: number[] = [seedY];
    const queueD: number[] = [0];
    const visited = new Set<number>([seedY * width + seedX]);

    for (let head = 0; head < queueX.length; head++) {
        const x = queueX[head];
        const y = queueY[head];
        const d = queueD[head];
        if (dilatedBarrier[y * width + x] === 0) {
            return { x, y };
        }
        if (d >= maxDist) continue;

        const neighbors: ReadonlyArray<readonly [number, number]> = [
            [x - 1, y],
            [x + 1, y],
            [x, y - 1],
            [x, y + 1],
        ];
        for (const [nx, ny] of neighbors) {
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const nIdx = ny * width + nx;
            if (visited.has(nIdx) || originalBarrier[nIdx] !== 0) continue;
            visited.add(nIdx);
            queueX.push(nx);
            queueY.push(ny);
            queueD.push(d + 1);
        }
    }
    return null;
}

/**
 * Runs one 4-connected dilation pass on `mask` within the given bounding box,
 * optionally constrained to pixels where `constraintBarrier === 0`.
 */
function dilateFilledOnePass(
    mask: Uint8Array,
    constraintBarrier: Uint8Array | null,
    width: number,
    height: number,
    bbox: IntRect,
): { mask: Uint8Array; bbox: IntRect } {
    const x0 = Math.max(0, bbox.x - 1);
    const y0 = Math.max(0, bbox.y - 1);
    const x1 = Math.min(width - 1, bbox.x + bbox.width);
    const y1 = Math.min(height - 1, bbox.y + bbox.height);

    const next = new Uint8Array(mask);
    let minX = bbox.x;
    let minY = bbox.y;
    let maxX = bbox.x + bbox.width - 1;
    let maxY = bbox.y + bbox.height - 1;

    for (let y = y0; y <= y1; y++) {
        const rowOff = y * width;
        for (let x = x0; x <= x1; x++) {
            const idx = rowOff + x;
            if (mask[idx] !== 0) continue;
            if (constraintBarrier && constraintBarrier[idx] !== 0) continue;

            const hasNeighbor =
                (x > 0 && mask[idx - 1] !== 0) ||
                (x + 1 < width && mask[idx + 1] !== 0) ||
                (y > 0 && mask[idx - width] !== 0) ||
                (y + 1 < height && mask[idx + width] !== 0);

            if (hasNeighbor) {
                next[idx] = 1;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    return {
        mask: next,
        bbox: {
            x: minX,
            y: minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
        },
    };
}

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

        const clampedAlpha = Math.min(1, Math.max(0, brushAlpha));
        if (clampedAlpha <= 0) {
            return false;
        }

        // 1. Composite all visible layers over paper #f8f7f3 in upright document order
        const composite = await this.buildVisibleComposite(layers);
        if (this.disposed) return false;

        const width = this.docWidth;
        const height = this.docHeight;
        const total = width * height;
        const seedOff = (seedY * width + seedX) * 4;
        const seedR = composite[seedOff];
        const seedG = composite[seedOff + 1];
        const seedB = composite[seedOff + 2];

        // 2. Build barrier mask (pixels differing from seed beyond COLOR_TOLERANCE)
        const originalBarrier = new Uint8Array(total);
        for (let p = 0, o = 0; p < total; p++, o += 4) {
            const dr = Math.abs(composite[o] - seedR);
            const dg = Math.abs(composite[o + 1] - seedG);
            const db = Math.abs(composite[o + 2] - seedB);
            if (dr > COLOR_TOLERANCE || dg > COLOR_TOLERANCE || db > COLOR_TOLERANCE) {
                originalBarrier[p] = 1;
            }
        }

        // 3. Close gaps <= 3px wide using separable dilation (radius = 2px)
        const dilatedBarrier = dilateBinaryMaskSeparable(
            originalBarrier,
            width,
            height,
            GAP_CLOSE_RADIUS,
        );

        // 4. Non-recursive scanline flood fill (with narrow-corner seed fallback)
        let filled: Uint8Array = new Uint8Array(total);
        let bbox: IntRect | null = null;
        let usedDilatedMask = true;

        if (dilatedBarrier[seedY * width + seedX] === 0) {
            bbox = scanlineFloodFill(
                dilatedBarrier,
                filled,
                width,
                height,
                seedX,
                seedY,
            );
        } else {
            const nearby = findNearbyOpenSeed(
                originalBarrier,
                dilatedBarrier,
                width,
                height,
                seedX,
                seedY,
                GAP_CLOSE_RADIUS + 1,
            );
            if (nearby) {
                bbox = scanlineFloodFill(
                    dilatedBarrier,
                    filled,
                    width,
                    height,
                    nearby.x,
                    nearby.y,
                );
            } else {
                // Tiny isolated pocket (< 4px wide): fill directly on original mask with cap
                usedDilatedMask = false;
                bbox = scanlineFloodFill(
                    originalBarrier,
                    filled,
                    width,
                    height,
                    seedX,
                    seedY,
                    MAX_POCKET_PIXELS,
                );
            }
        }

        if (!bbox) {
            return false;
        }

        // 5. Recover gap-closing margin within originalBarrier === 0 without crossing closed gaps
        if (usedDilatedMask) {
            for (let pass = 0; pass < GAP_CLOSE_RADIUS; pass++) {
                const step = dilateFilledOnePass(
                    filled,
                    originalBarrier,
                    width,
                    height,
                    bbox,
                );
                filled = step.mask;
                bbox = step.bbox;
            }
        }

        // 6. Expand +1px into anti-aliased line edges to avoid white halos
        for (let pass = 0; pass < AREA_EXPAND_PX; pass++) {
            const step = dilateFilledOnePass(
                filled,
                null,
                width,
                height,
                bbox,
            );
            filled = step.mask;
            bbox = step.bbox;
        }

        // 7. Build tight-bbox RGBA buffer for GPU blit
        const r = (brushColor >> 16) & 0xff;
        const g = (brushColor >> 8) & 0xff;
        const b = brushColor & 0xff;
        const alphaByte = Math.round(clampedAlpha * 255);

        const rgba = new Uint8Array(bbox.width * bbox.height * 4);
        for (let row = 0; row < bbox.height; row++) {
            const srcRowOff = (bbox.y + row) * width + bbox.x;
            const dstRowOff = row * bbox.width * 4;
            for (let col = 0; col < bbox.width; col++) {
                if (filled[srcRowOff + col] !== 0) {
                    const o = dstRowOff + col * 4;
                    rgba[o] = r;
                    rgba[o + 1] = g;
                    rgba[o + 2] = b;
                    rgba[o + 3] = alphaByte;
                }
            }
        }

        if (this.isWebGLBackend) {
            flipRowsInPlace(rgba, bbox.width, bbox.height);
        }

        // 8. Snapshot shadowTarget, blit with active brush paperGrain, and record 1 Undo step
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

    private async buildVisibleComposite(
        layers: readonly LayerEntry[],
    ): Promise<Uint8Array> {
        const total = this.docWidth * this.docHeight;
        const comp = new Uint8Array(total * 4);
        for (let o = 0; o < comp.length; o += 4) {
            comp[o] = PAPER_R;
            comp[o + 1] = PAPER_G;
            comp[o + 2] = PAPER_B;
            comp[o + 3] = 255;
        }

        const expectedBytes = total * 4;
        for (const layer of layers) {
            if (!layer.meta.visible || layer.meta.opacity <= 0) {
                continue;
            }
            const raw = await this.renderer.readRenderTargetPixelsAsync(
                layer.renderTarget,
                0,
                0,
                this.docWidth,
                this.docHeight,
            );
            const layerRgba = new Uint8Array(
                raw.buffer,
                raw.byteOffset,
                expectedBytes,
            ).slice();

            if (this.isWebGLBackend) {
                flipRowsInPlace(layerRgba, this.docWidth, this.docHeight);
            }

            const layerOpacity = layer.meta.opacity;
            for (let o = 0; o < expectedBytes; o += 4) {
                const sa = layerRgba[o + 3];
                if (sa === 0) continue;
                const effA = (sa / 255) * layerOpacity;
                const invA = 1 - effA;
                comp[o] = Math.round(layerRgba[o] * effA + comp[o] * invA);
                comp[o + 1] = Math.round(
                    layerRgba[o + 1] * effA + comp[o + 1] * invA,
                );
                comp[o + 2] = Math.round(
                    layerRgba[o + 2] * effA + comp[o + 2] * invA,
                );
            }
        }

        return comp;
    }
}
