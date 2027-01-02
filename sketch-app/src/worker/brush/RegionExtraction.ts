import type * as THREE from "three/webgpu";
import type { LayerEntry } from "./LayerManager";

export const PAPER_R = 248;
export const PAPER_G = 247;
export const PAPER_B = 243;

export const COLOR_TOLERANCE = 32; // Max per-channel RGB difference
export const GAP_CLOSE_RADIUS = 2; // Closes openings up to 3px (and 4px) wide
export const AREA_EXPAND_PX = 1; // +1px expansion to suppress anti-aliased halos
export const MAX_POCKET_PIXELS = 4096; // Cap for tiny isolated <= 4px corner pockets

export const EDGE_SNAP_RADIUS_PX = 10; // Document-pixel search radius for automatic edge snapping
const EDGE_GRADIENT_THRESHOLD = 28; // Minimum smoothed RGB gradient to treat as a color boundary
const RESAMPLE_MAX_STEP_PX = 4.0; // Max spacing along raw selection polygon before edge snapping

export interface IntRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Point2D {
    x: number;
    y: number;
}

export interface ExtractedRegion {
    mask: Uint8Array;
    bbox: IntRect;
}

/**
 * Vertically flips an RGBA pixel buffer in place to convert between WebGL
 * bottom-up framebuffer row order and upright top-down document order.
 */
export function flipRowsInPlace(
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
 * Composites all visible layers over the base paper color (#f8f7f3) in upright
 * top-down document order (docWidth x docHeight x 4 RGBA Uint8Array).
 */
export async function buildVisibleComposite(
    renderer: THREE.WebGPURenderer,
    layers: readonly LayerEntry[],
    docWidth: number,
    docHeight: number,
    isWebGLBackend: boolean,
): Promise<Uint8Array> {
    const total = docWidth * docHeight;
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
        const raw = await renderer.readRenderTargetPixelsAsync(
            layer.renderTarget,
            0,
            0,
            docWidth,
            docHeight,
        );
        const layerRgba = new Uint8Array(
            raw.buffer,
            raw.byteOffset,
            expectedBytes,
        ).slice();

        if (isWebGLBackend) {
            flipRowsInPlace(layerRgba, docWidth, docHeight);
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

        while (
            lx > 0 &&
            barrier[rowOff + lx - 1] === 0 &&
            filled[rowOff + lx - 1] === 0
        ) {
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
                const canFill =
                    barrier[upOff + x] === 0 && filled[upOff + x] === 0;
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
 * Extracts a gap-closing (<= 3px) flood-fill binary mask (0/1) and tight bounding box
 * from an upright RGBA composite image, shared by Bucket Fill and Magic Wand selection.
 */
export function extractFloodFillRegion(
    composite: Uint8Array,
    width: number,
    height: number,
    seedX: number,
    seedY: number,
): ExtractedRegion | null {
    if (seedX < 0 || seedX >= width || seedY < 0 || seedY >= height) {
        return null;
    }

    const total = width * height;
    const seedOff = (seedY * width + seedX) * 4;
    const seedR = composite[seedOff];
    const seedG = composite[seedOff + 1];
    const seedB = composite[seedOff + 2];

    // 1. Build barrier mask (pixels differing from seed beyond COLOR_TOLERANCE)
    const originalBarrier = new Uint8Array(total);
    for (let p = 0, o = 0; p < total; p++, o += 4) {
        const dr = Math.abs(composite[o] - seedR);
        const dg = Math.abs(composite[o + 1] - seedG);
        const db = Math.abs(composite[o + 2] - seedB);
        if (
            dr > COLOR_TOLERANCE ||
            dg > COLOR_TOLERANCE ||
            db > COLOR_TOLERANCE
        ) {
            originalBarrier[p] = 1;
        }
    }

    // 2. Close gaps <= 3px wide using separable dilation (radius = 2px)
    const dilatedBarrier = dilateBinaryMaskSeparable(
        originalBarrier,
        width,
        height,
        GAP_CLOSE_RADIUS,
    );

    // 3. Non-recursive scanline flood fill (with narrow-corner seed fallback)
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
        return null;
    }

    // 4. Recover gap-closing margin within originalBarrier === 0 without crossing closed gaps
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

    // 5. Expand +1px into anti-aliased line edges to avoid white halos
    for (let pass = 0; pass < AREA_EXPAND_PX; pass++) {
        const step = dilateFilledOnePass(filled, null, width, height, bbox);
        filled = step.mask;
        bbox = step.bbox;
    }

    return { mask: filled, bbox };
}

/**
 * Resamples a closed polygon so consecutive vertices are separated by at most `maxStep` px,
 * ensuring long straight segments can also snap accurately to nearby color boundaries.
 */
function resampleClosedPolygon(
    polygon: readonly Point2D[],
    maxStep: number,
): Point2D[] {
    const n = polygon.length;
    if (n < 3) return polygon.map((p) => ({ x: p.x, y: p.y }));

    const out: Point2D[] = [];
    for (let i = 0; i < n; i++) {
        const a = polygon[i];
        const b = polygon[(i + 1) % n];
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const steps = Math.max(1, Math.ceil(dist / maxStep));
        for (let s = 0; s < steps; s++) {
            const t = s / steps;
            out.push({
                x: a.x + (b.x - a.x) * t,
                y: a.y + (b.y - a.y) * t,
            });
        }
    }
    return out;
}

/**
 * Automatically snaps vertices of a closed freehand selection polygon to nearby color
 * boundaries within `radiusPx` document pixels (default 10px) using a 3x3 Gaussian-smoothed
 * local RGB gradient map. Vertices without a strong boundary within `radiusPx` remain unchanged.
 */
export function snapPolygonToColorEdges(
    polygon: readonly Point2D[],
    composite: Uint8Array,
    docWidth: number,
    docHeight: number,
    radiusPx = EDGE_SNAP_RADIUS_PX,
): Point2D[] {
    if (polygon.length < 3 || radiusPx <= 0) {
        return polygon.map((p) => ({ x: p.x, y: p.y }));
    }

    const resampled = resampleClosedPolygon(polygon, RESAMPLE_MAX_STEP_PX);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of resampled) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
    }

    const pad = Math.ceil(radiusPx) + 3;
    const rx0 = Math.max(0, Math.floor(minX) - pad);
    const ry0 = Math.max(0, Math.floor(minY) - pad);
    const rx1 = Math.min(docWidth - 1, Math.ceil(maxX) + pad);
    const ry1 = Math.min(docHeight - 1, Math.ceil(maxY) + pad);

    if (rx0 >= rx1 || ry0 >= ry1) {
        return resampled;
    }

    const rw = rx1 - rx0 + 1;
    const rh = ry1 - ry0 + 1;
    const localCount = rw * rh;

    // 1. 3x3 Gaussian blur [1 2 1; 2 4 2; 1 2 1] / 16 to suppress paper-grain noise
    const blurR = new Uint8Array(localCount);
    const blurG = new Uint8Array(localCount);
    const blurB = new Uint8Array(localCount);

    for (let ly = 0; ly < rh; ly++) {
        const y = ry0 + ly;
        const ym = y > 0 ? y - 1 : 0;
        const yp = y + 1 < docHeight ? y + 1 : docHeight - 1;
        const rowM = ym * docWidth;
        const row0 = y * docWidth;
        const rowP = yp * docWidth;
        const dstRow = ly * rw;

        for (let lx = 0; lx < rw; lx++) {
            const x = rx0 + lx;
            const xm = x > 0 ? x - 1 : 0;
            const xp = x + 1 < docWidth ? x + 1 : docWidth - 1;

            const oTL = (rowM + xm) * 4;
            const oTC = (rowM + x) * 4;
            const oTR = (rowM + xp) * 4;
            const oML = (row0 + xm) * 4;
            const oMC = (row0 + x) * 4;
            const oMR = (row0 + xp) * 4;
            const oBL = (rowP + xm) * 4;
            const oBC = (rowP + x) * 4;
            const oBR = (rowP + xp) * 4;

            const dIdx = dstRow + lx;
            blurR[dIdx] =
                (composite[oTL] +
                    2 * composite[oTC] +
                    composite[oTR] +
                    2 * composite[oML] +
                    4 * composite[oMC] +
                    2 * composite[oMR] +
                    composite[oBL] +
                    2 * composite[oBC] +
                    composite[oBR] +
                    8) >>
                4;
            blurG[dIdx] =
                (composite[oTL + 1] +
                    2 * composite[oTC + 1] +
                    composite[oTR + 1] +
                    2 * composite[oML + 1] +
                    4 * composite[oMC + 1] +
                    2 * composite[oMR + 1] +
                    composite[oBL + 1] +
                    2 * composite[oBC + 1] +
                    composite[oBR + 1] +
                    8) >>
                4;
            blurB[dIdx] =
                (composite[oTL + 2] +
                    2 * composite[oTC + 2] +
                    composite[oTR + 2] +
                    2 * composite[oML + 2] +
                    4 * composite[oMC + 2] +
                    2 * composite[oMR + 2] +
                    composite[oBL + 2] +
                    2 * composite[oBC + 2] +
                    composite[oBR + 2] +
                    8) >>
                4;
        }
    }

    // 2. Local RGB gradient magnitude (max channel central difference norm)
    const edgeMag = new Float32Array(localCount);
    for (let ly = 1; ly < rh - 1; ly++) {
        const rowOff = ly * rw;
        for (let lx = 1; lx < rw - 1; lx++) {
            const idx = rowOff + lx;
            const gxR = blurR[idx + 1] - blurR[idx - 1];
            const gyR = blurR[idx + rw] - blurR[idx - rw];
            const gxG = blurG[idx + 1] - blurG[idx - 1];
            const gyG = blurG[idx + rw] - blurG[idx - rw];
            const gxB = blurB[idx + 1] - blurB[idx - 1];
            const gyB = blurB[idx + rw] - blurB[idx - rw];

            const magSq = Math.max(
                gxR * gxR + gyR * gyR,
                gxG * gxG + gyG * gyG,
                gxB * gxB + gyB * gyB,
            );
            if (magSq >= EDGE_GRADIENT_THRESHOLD * EDGE_GRADIENT_THRESHOLD) {
                edgeMag[idx] = Math.sqrt(magSq);
            }
        }
    }

    // 3. Snap each vertex to the best color boundary within Euclidean radius `radiusPx`
    const intRadius = Math.floor(radiusPx);
    const radiusSq = radiusPx * radiusPx;
    const snapped: Point2D[] = new Array(resampled.length);
    const wasSnapped = new Uint8Array(resampled.length);

    for (let i = 0; i < resampled.length; i++) {
        const pt = resampled[i];
        const cx = Math.round(pt.x) - rx0;
        const cy = Math.round(pt.y) - ry0;

        let bestScore = 0;
        let bestX = pt.x;
        let bestY = pt.y;

        const sy0 = Math.max(1, cy - intRadius);
        const sy1 = Math.min(rh - 2, cy + intRadius);
        const sx0 = Math.max(1, cx - intRadius);
        const sx1 = Math.min(rw - 2, cx + intRadius);

        for (let sy = sy0; sy <= sy1; sy++) {
            const dy = sy - cy;
            const dySq = dy * dy;
            const rowOff = sy * rw;
            for (let sx = sx0; sx <= sx1; sx++) {
                const dx = sx - cx;
                const dSq = dx * dx + dySq;
                if (dSq > radiusSq) continue;

                const mag = edgeMag[rowOff + sx];
                if (mag <= 0) continue;

                const dist = Math.sqrt(dSq);
                const score = mag / (1 + dist * 0.25);
                if (score > bestScore) {
                    bestScore = score;
                    bestX = rx0 + sx + 0.5;
                    bestY = ry0 + sy + 0.5;
                }
            }
        }

        if (bestScore > 0) {
            snapped[i] = { x: bestX, y: bestY };
            wasSnapped[i] = 1;
        } else {
            snapped[i] = { x: pt.x, y: pt.y };
        }
    }

    // 4. Light 1-pass smoothing on snapped vertices to remove single-pixel jitter
    const n = snapped.length;
    const smoothed: Point2D[] = new Array(n);
    for (let i = 0; i < n; i++) {
        if (!wasSnapped[i]) {
            smoothed[i] = snapped[i];
            continue;
        }
        const prev = snapped[(i - 1 + n) % n];
        const curr = snapped[i];
        const next = snapped[(i + 1) % n];
        smoothed[i] = {
            x: prev.x * 0.2 + curr.x * 0.6 + next.x * 0.2,
            y: prev.y * 0.2 + curr.y * 0.6 + next.y * 0.2,
        };
    }

    return smoothed;
}
