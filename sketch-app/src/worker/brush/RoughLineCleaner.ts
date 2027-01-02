import type { CleanRoughOptions } from "./types";
import { PAPER_B, PAPER_G, PAPER_R, type IntRect } from "./RegionExtraction";

interface WeightedPoint {
    x: number;
    y: number;
    width: number;
}

export interface CleanedRoughResult {
    hasLines: boolean;
    bbox: IntRect | null;
    rgba: Uint8Array | null;
}

const MAX_THINNING_ITERATIONS = 64;
const MAX_PRUNE_ROUNDS = 6;
const RDP_EPSILON = 1.1;
const MIN_LINE_WIDTH = 1.3;
const MAX_LINE_WIDTH = 14.0;
const PREVIEW_MAX_EDGE = 560;

// 8-connected neighbor offsets in clockwise order starting from North (p2..p9)
const DX8 = [0, 1, 1, 1, 0, -1, -1, -1] as const;
const DY8 = [-1, -1, 0, 1, 1, 1, 0, -1] as const;

/**
 * Separable 1D box dilation (Chebyshev radius) on a binary 0/1 mask.
 */
function dilateBinary(
    src: Uint8Array,
    w: number,
    h: number,
    radius: number,
): Uint8Array {
    if (radius <= 0) return new Uint8Array(src);
    const total = w * h;
    const horiz = new Uint8Array(total);
    const dst = new Uint8Array(total);

    for (let y = 0; y < h; y++) {
        const rowOff = y * w;
        let sum = 0;
        const initEnd = Math.min(w - 1, radius);
        for (let x = 0; x <= initEnd; x++) sum += src[rowOff + x];
        for (let x = 0; x < w; x++) {
            if (sum > 0) horiz[rowOff + x] = 1;
            const leave = x - radius;
            if (leave >= 0) sum -= src[rowOff + leave];
            const enter = x + radius + 1;
            if (enter < w) sum += src[rowOff + enter];
        }
    }

    const colSum = new Uint16Array(w);
    const initEndY = Math.min(h - 1, radius);
    for (let y = 0; y <= initEndY; y++) {
        const rowOff = y * w;
        for (let x = 0; x < w; x++) colSum[x] += horiz[rowOff + x];
    }
    for (let y = 0; y < h; y++) {
        const rowOff = y * w;
        for (let x = 0; x < w; x++) {
            if (colSum[x] > 0) dst[rowOff + x] = 1;
        }
        const leaveY = y - radius;
        if (leaveY >= 0) {
            const lo = leaveY * w;
            for (let x = 0; x < w; x++) colSum[x] -= horiz[lo + x];
        }
        const enterY = y + radius + 1;
        if (enterY < h) {
            const eo = enterY * w;
            for (let x = 0; x < w; x++) colSum[x] += horiz[eo + x];
        }
    }

    return dst;
}

/**
 * Separable 1D box erosion (Chebyshev radius) on a binary 0/1 mask.
 */
function erodeBinary(
    src: Uint8Array,
    w: number,
    h: number,
    radius: number,
): Uint8Array {
    if (radius <= 0) return new Uint8Array(src);
    const total = w * h;
    const inv = new Uint8Array(total);
    for (let i = 0; i < total; i++) inv[i] = src[i] ? 0 : 1;
    const dilatedInv = dilateBinary(inv, w, h, radius);
    const dst = new Uint8Array(total);
    for (let i = 0; i < total; i++) dst[i] = dilatedInv[i] ? 0 : 1;
    return dst;
}

/**
 * Computes approximate Euclidean distance to the nearest 0-pixel inside a binary mask
 * using a two-pass 3-4 Chamfer distance transform (returns half-width in pixels).
 */
function computeChamferDistance(
    binary: Uint8Array,
    w: number,
    h: number,
): Float32Array {
    const INF = 1e6;
    const dist = new Float32Array(w * h);
    for (let i = 0; i < binary.length; i++) {
        dist[i] = binary[i] ? INF : 0;
    }

    // Forward pass (top-left to bottom-right)
    for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const idx = row + x;
            let d = dist[idx];
            if (d === 0) continue;
            if (x > 0) d = Math.min(d, dist[idx - 1] + 3);
            if (y > 0) {
                const up = idx - w;
                d = Math.min(d, dist[up] + 3);
                if (x > 0) d = Math.min(d, dist[up - 1] + 4);
                if (x + 1 < w) d = Math.min(d, dist[up + 1] + 4);
            }
            dist[idx] = d;
        }
    }

    // Backward pass (bottom-right to top-left)
    for (let y = h - 1; y >= 0; y--) {
        const row = y * w;
        for (let x = w - 1; x >= 0; x--) {
            const idx = row + x;
            let d = dist[idx];
            if (d === 0) continue;
            if (x + 1 < w) d = Math.min(d, dist[idx + 1] + 3);
            if (y + 1 < h) {
                const down = idx + w;
                d = Math.min(d, dist[down] + 3);
                if (x > 0) d = Math.min(d, dist[down - 1] + 4);
                if (x + 1 < w) d = Math.min(d, dist[down + 1] + 4);
            }
            dist[idx] = d;
        }
    }

    for (let i = 0; i < dist.length; i++) {
        dist[i] = dist[i] >= INF ? 0 : dist[i] / 3.0;
    }
    return dist;
}

/**
 * Non-recursive Zhang-Suen thinning with an explicit iteration cap to produce a
 * 1px-wide topology-preserving skeleton.
 */
function zhangSuenThinning(
    binary: Uint8Array,
    w: number,
    h: number,
): Uint8Array {
    const img = new Uint8Array(binary);
    const toRemove = new Uint8Array(w * h);

    for (let iter = 0; iter < MAX_THINNING_ITERATIONS; iter++) {
        let changed = false;

        for (let step = 0; step < 2; step++) {
            toRemove.fill(0);
            let stepCount = 0;

            for (let y = 1; y < h - 1; y++) {
                const row = y * w;
                for (let x = 1; x < w - 1; x++) {
                    const idx = row + x;
                    if (img[idx] === 0) continue;

                    const p2 = img[idx - w];
                    const p3 = img[idx - w + 1];
                    const p4 = img[idx + 1];
                    const p5 = img[idx + w + 1];
                    const p6 = img[idx + w];
                    const p7 = img[idx + w - 1];
                    const p8 = img[idx - 1];
                    const p9 = img[idx - w - 1];

                    const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
                    if (b < 2 || b > 6) continue;

                    const a =
                        (p2 === 0 && p3 === 1 ? 1 : 0) +
                        (p3 === 0 && p4 === 1 ? 1 : 0) +
                        (p4 === 0 && p5 === 1 ? 1 : 0) +
                        (p5 === 0 && p6 === 1 ? 1 : 0) +
                        (p6 === 0 && p7 === 1 ? 1 : 0) +
                        (p7 === 0 && p8 === 1 ? 1 : 0) +
                        (p8 === 0 && p9 === 1 ? 1 : 0) +
                        (p9 === 0 && p2 === 1 ? 1 : 0);
                    if (a !== 1) continue;

                    if (step === 0) {
                        if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
                    } else {
                        if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
                    }

                    toRemove[idx] = 1;
                    stepCount++;
                }
            }

            if (stepCount > 0) {
                changed = true;
                for (let i = 0; i < img.length; i++) {
                    if (toRemove[i]) img[i] = 0;
                }
            }
        }

        if (!changed) break;
    }

    return img;
}

/**
 * Counts 8-connected skeleton neighbors around (x, y).
 */
function countNeighbors8(
    skel: Uint8Array,
    w: number,
    h: number,
    x: number,
    y: number,
): number {
    let count = 0;
    for (let d = 0; d < 8; d++) {
        const nx = x + DX8[d];
        const ny = y + DY8[d];
        if (nx >= 0 && nx < w && ny >= 0 && ny < h && skel[ny * w + nx]) {
            count++;
        }
    }
    return count;
}

/**
 * Iteratively prunes short terminal spurs hanging off junctions and removes tiny
 * isolated stray components shorter than `pruneLength`.
 */
function pruneSkeleton(
    skel: Uint8Array,
    w: number,
    h: number,
    pruneLength: number,
): void {
    if (pruneLength <= 0) return;

    // 1. Prune short spurs attached to junctions
    for (let round = 0; round < MAX_PRUNE_ROUNDS; round++) {
        let removedAny = false;

        for (let y = 1; y < h - 1; y++) {
            const row = y * w;
            for (let x = 1; x < w - 1; x++) {
                const startIdx = row + x;
                if (!skel[startIdx]) continue;
                if (countNeighbors8(skel, w, h, x, y) !== 1) continue;

                const branch: number[] = [startIdx];
                let prevIdx = -1;
                let currX = x;
                let currY = y;
                let currIdx = startIdx;
                let hitJunction = false;

                while (branch.length <= pruneLength) {
                    let nextX = -1;
                    let nextY = -1;
                    let deg = 0;
                    for (let d = 0; d < 8; d++) {
                        const nx = currX + DX8[d];
                        const ny = currY + DY8[d];
                        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                        const nIdx = ny * w + nx;
                        if (!skel[nIdx]) continue;
                        deg++;
                        if (nIdx !== prevIdx && nextX < 0) {
                            nextX = nx;
                            nextY = ny;
                        }
                    }

                    if (currIdx !== startIdx && deg >= 3) {
                        hitJunction = true;
                        break;
                    }
                    if (nextX < 0) break;

                    prevIdx = currIdx;
                    currX = nextX;
                    currY = nextY;
                    currIdx = currY * w + currX;
                    if (countNeighbors8(skel, w, h, currX, currY) >= 3) {
                        hitJunction = true;
                        break;
                    }
                    branch.push(currIdx);
                }

                if (hitJunction && branch.length <= pruneLength) {
                    for (const bIdx of branch) {
                        skel[bIdx] = 0;
                    }
                    removedAny = true;
                }
            }
        }

        if (!removedAny) break;
    }

    // 2. Remove tiny isolated components (specks / stray tick marks)
    const minComponentPixels = Math.max(4, Math.floor(pruneLength * 0.75));
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);

    for (let i = 0; i < skel.length; i++) {
        if (!skel[i] || visited[i]) continue;
        let head = 0;
        let tail = 0;
        queue[tail++] = i;
        visited[i] = 1;

        while (head < tail) {
            const idx = queue[head++];
            const y = Math.floor(idx / w);
            const x = idx - y * w;
            for (let d = 0; d < 8; d++) {
                const nx = x + DX8[d];
                const ny = y + DY8[d];
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                const nIdx = ny * w + nx;
                if (skel[nIdx] && !visited[nIdx]) {
                    visited[nIdx] = 1;
                    queue[tail++] = nIdx;
                }
            }
        }

        if (tail < minComponentPixels) {
            for (let k = 0; k < tail; k++) {
                skel[queue[k]] = 0;
            }
        }
    }
}

/**
 * Samples local stroke half-width around (lx, ly), falling back to a neighborhood max
 * when a merged skeleton pixel lies in the gap between two merged stray strokes.
 */
function sampleLocalHalfWidth(
    baseDist: Float32Array,
    w: number,
    h: number,
    lx: number,
    ly: number,
    searchRadius: number,
): number {
    const direct = baseDist[ly * w + lx];
    if (direct > 0.5) return direct;

    let best = 0;
    const r = Math.max(1, searchRadius + 1);
    const y0 = Math.max(0, ly - r);
    const y1 = Math.min(h - 1, ly + r);
    const x0 = Math.max(0, lx - r);
    const x1 = Math.min(w - 1, lx + r);
    for (let y = y0; y <= y1; y++) {
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
            const v = baseDist[row + x];
            if (v > best) best = v;
        }
    }
    return best > 0 ? best : 1.0;
}

/**
 * Extracts ordered continuous polylines from a 1px skeleton, attaching local stroke widths.
 */
function traceSkeletonPolylines(
    skel: Uint8Array,
    baseDist: Float32Array,
    w: number,
    h: number,
    offsetX: number,
    offsetY: number,
    mergeRadius: number,
    weightScale: number,
): WeightedPoint[][] {
    const visited = new Uint8Array(w * h);
    const polylines: WeightedPoint[][] = [];

    const makePoint = (lx: number, ly: number): WeightedPoint => {
        const halfW = sampleLocalHalfWidth(
            baseDist,
            w,
            h,
            lx,
            ly,
            mergeRadius,
        );
        const width = Math.min(
            MAX_LINE_WIDTH,
            Math.max(MIN_LINE_WIDTH, halfW * 2.0 * weightScale),
        );
        return {
            x: offsetX + lx + 0.5,
            y: offsetY + ly + 0.5,
            width,
        };
    };

    const traceFrom = (startX: number, startY: number): void => {
        const startIdx = startY * w + startX;
        if (!skel[startIdx] || visited[startIdx]) return;

        const path: WeightedPoint[] = [makePoint(startX, startY)];
        visited[startIdx] = 1;

        let currX = startX;
        let currY = startY;
        let prevDx = 0;
        let prevDy = 0;

        while (true) {
            // Prefer 4-connected or direction-aligned unvisited neighbors for smooth traversal
            let bestX = -1;
            let bestY = -1;
            let bestScore = -Infinity;

            for (let d = 0; d < 8; d++) {
                const dx = DX8[d];
                const dy = DY8[d];
                const nx = currX + dx;
                const ny = currY + dy;
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                const nIdx = ny * w + nx;
                if (!skel[nIdx] || visited[nIdx]) continue;

                const isCardinal = dx === 0 || dy === 0;
                const align = dx * prevDx + dy * prevDy;
                const score = align * 2 + (isCardinal ? 0.5 : 0);
                if (score > bestScore) {
                    bestScore = score;
                    bestX = nx;
                    bestY = ny;
                }
            }

            if (bestX < 0) break;

            prevDx = bestX - currX;
            prevDy = bestY - currY;
            currX = bestX;
            currY = bestY;
            visited[currY * w + currX] = 1;
            path.push(makePoint(currX, currY));
        }

        // If end is adjacent to start and path is long enough, close the loop cleanly
        if (path.length >= 6) {
            const dxClose = currX - startX;
            const dyClose = currY - startY;
            if (Math.abs(dxClose) <= 1 && Math.abs(dyClose) <= 1) {
                path.push({ ...path[0] });
            }
        }

        if (path.length >= 2) {
            polylines.push(path);
        }
    };

    // Pass 1: start from endpoints (degree === 1) for cleanest full-stroke chains
    for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const idx = row + x;
            if (
                skel[idx] &&
                !visited[idx] &&
                countNeighbors8(skel, w, h, x, y) === 1
            ) {
                traceFrom(x, y);
            }
        }
    }

    // Pass 2: trace remaining closed loops or junction branches
    for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const idx = row + x;
            if (skel[idx] && !visited[idx]) {
                traceFrom(x, y);
            }
        }
    }

    return polylines;
}

/**
 * Iterative Ramer-Douglas-Peucker simplification preserving local stroke width.
 */
function simplifyWeightedRdp(
    points: readonly WeightedPoint[],
    epsilon: number,
): WeightedPoint[] {
    if (points.length <= 2) return points.map((p) => ({ ...p }));

    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;

    const stack: Array<[number, number]> = [[0, points.length - 1]];
    const epsSq = epsilon * epsilon;

    while (stack.length > 0) {
        const [s, e] = stack.pop()!;
        if (e - s <= 1) continue;

        const a = points[s];
        const b = points[e];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const lenSq = abx * abx + aby * aby;

        let maxDistSq = -1;
        let maxIdx = s;

        for (let i = s + 1; i < e; i++) {
            const p = points[i];
            let distSq: number;
            if (lenSq < 1e-6) {
                const dx = p.x - a.x;
                const dy = p.y - a.y;
                distSq = dx * dx + dy * dy;
            } else {
                const t = Math.max(
                    0,
                    Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq),
                );
                const px = a.x + abx * t;
                const py = a.y + aby * t;
                const dx = p.x - px;
                const dy = p.y - py;
                distSq = dx * dx + dy * dy;
            }
            if (distSq > maxDistSq) {
                maxDistSq = distSq;
                maxIdx = i;
            }
        }

        if (maxDistSq > epsSq) {
            keep[maxIdx] = 1;
            stack.push([s, maxIdx], [maxIdx, e]);
        }
    }

    const out: WeightedPoint[] = [];
    for (let i = 0; i < points.length; i++) {
        if (keep[i]) out.push({ ...points[i] });
    }
    return out;
}

/**
 * Applies Chaikin corner-cutting subdivision to smooth both coordinates and stroke width.
 */
function smoothWeightedChaikin(
    points: readonly WeightedPoint[],
    passes: number,
): WeightedPoint[] {
    if (points.length <= 2) return points.map((p) => ({ ...p }));

    const isClosed =
        points.length >= 4 &&
        Math.hypot(
            points[0].x - points[points.length - 1].x,
            points[0].y - points[points.length - 1].y,
        ) < 1.5;

    let current: WeightedPoint[] = points.map((p) => ({ ...p }));

    for (let pass = 0; pass < passes; pass++) {
        const next: WeightedPoint[] = [];
        if (isClosed) {
            const m = current.length - 1;
            for (let i = 0; i < m; i++) {
                const a = current[i];
                const b = current[(i + 1) % m];
                next.push({
                    x: a.x * 0.75 + b.x * 0.25,
                    y: a.y * 0.75 + b.y * 0.25,
                    width: a.width * 0.75 + b.width * 0.25,
                });
                next.push({
                    x: a.x * 0.25 + b.x * 0.75,
                    y: a.y * 0.25 + b.y * 0.75,
                    width: a.width * 0.25 + b.width * 0.75,
                });
            }
            if (next.length > 0) next.push({ ...next[0] });
        } else {
            next.push({ ...current[0] });
            for (let i = 0; i < current.length - 1; i++) {
                const a = current[i];
                const b = current[i + 1];
                next.push({
                    x: a.x * 0.75 + b.x * 0.25,
                    y: a.y * 0.75 + b.y * 0.25,
                    width: a.width * 0.75 + b.width * 0.25,
                });
                next.push({
                    x: a.x * 0.25 + b.x * 0.75,
                    y: a.y * 0.25 + b.y * 0.75,
                    width: a.width * 0.25 + b.width * 0.75,
                });
            }
            next.push({ ...current[current.length - 1] });
        }
        current = next;
    }

    // Extra width smoothing pass for gradual stroke tapering
    if (current.length >= 3) {
        const widths = current.map((p) => p.width);
        for (let i = 1; i < current.length - 1; i++) {
            current[i].width =
                widths[i - 1] * 0.25 + widths[i] * 0.5 + widths[i + 1] * 0.25;
        }
    }

    return current;
}

/**
 * Pure algorithm rough-sketch line cleanup pipeline:
 * 1. 3x3 Gaussian smoothing + threshold cutoff for faint construction lines & paper grain
 * 2. Local Chamfer distance transform for stroke weight preservation
 * 3. Morphological closing to merge nearby parallel stray strokes
 * 4. Non-recursive Zhang-Suen thinning + spur pruning + speck removal
 * 5. Polyline tracing, RDP simplification, Chaikin smoothing, and antialiased variable-width redraw
 */
export function cleanRoughSketchPixels(
    sourceRgba: Uint8Array,
    docWidth: number,
    docHeight: number,
    options: CleanRoughOptions,
    brushColor: number,
    selectionMask: Uint8Array | null,
): CleanedRoughResult {
    const threshold = Math.min(0.85, Math.max(0.05, options.threshold));
    const mergeRadius = Math.min(6, Math.max(0, Math.round(options.mergeRadius)));
    const pruneLength = Math.min(
        48,
        Math.max(0, Math.round(options.pruneLength)),
    );
    const weightScale = Math.min(2.5, Math.max(0.4, options.weightScale));

    // 1. Find tight bounding box of non-empty pixels (respecting selectionMask if active)
    let minX = docWidth;
    let minY = docHeight;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < docHeight; y++) {
        const rowOff = y * docWidth;
        for (let x = 0; x < docWidth; x++) {
            const idx = rowOff + x;
            if (selectionMask && selectionMask[idx] === 0) continue;
            const alpha = sourceRgba[idx * 4 + 3];
            if (alpha > 8) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    if (maxX < minX || maxY < minY) {
        return { hasLines: false, bbox: null, rgba: null };
    }

    const pad = mergeRadius + 4;
    const rx0 = Math.max(0, minX - pad);
    const ry0 = Math.max(0, minY - pad);
    const rx1 = Math.min(docWidth - 1, maxX + pad);
    const ry1 = Math.min(docHeight - 1, maxY + pad);
    const rw = rx1 - rx0 + 1;
    const rh = ry1 - ry0 + 1;
    const localTotal = rw * rh;

    // 2. Build local ink intensity map [0..1]
    const ink = new Float32Array(localTotal);
    for (let ly = 0; ly < rh; ly++) {
        const docRow = (ry0 + ly) * docWidth + rx0;
        const dstRow = ly * rw;
        for (let lx = 0; lx < rw; lx++) {
            const docIdx = docRow + lx;
            if (selectionMask && selectionMask[docIdx] === 0) continue;
            ink[dstRow + lx] = sourceRgba[docIdx * 4 + 3] / 255;
        }
    }

    // 3. 3x3 Gaussian blur to bridge paper-grain micro-holes, then threshold faint stray lines
    const rawBinary = new Uint8Array(localTotal);
    let anyInk = false;
    for (let ly = 0; ly < rh; ly++) {
        const ym = ly > 0 ? ly - 1 : 0;
        const yp = ly + 1 < rh ? ly + 1 : rh - 1;
        const rM = ym * rw;
        const r0 = ly * rw;
        const rP = yp * rw;
        for (let lx = 0; lx < rw; lx++) {
            const xm = lx > 0 ? lx - 1 : 0;
            const xp = lx + 1 < rw ? lx + 1 : rw - 1;
            const smoothed =
                (ink[rM + xm] +
                    2 * ink[rM + lx] +
                    ink[rM + xp] +
                    2 * ink[r0 + xm] +
                    4 * ink[r0 + lx] +
                    2 * ink[r0 + xp] +
                    ink[rP + xm] +
                    2 * ink[rP + lx] +
                    ink[rP + xp]) /
                16;
            if (smoothed >= threshold) {
                rawBinary[r0 + lx] = 1;
                anyInk = true;
            }
        }
    }

    if (!anyInk) {
        return { hasLines: false, bbox: null, rgba: null };
    }

    // 4. Preserve original stroke thickness (variation) via distance transform before merging
    const baseDist = computeChamferDistance(rawBinary, rw, rh);

    // 5. Morphological closing to merge nearby parallel stray lines
    let merged: Uint8Array = rawBinary;
    if (mergeRadius > 0) {
        const dilated = dilateBinary(rawBinary, rw, rh, mergeRadius);
        const closed = erodeBinary(dilated, rw, rh, mergeRadius);
        for (let i = 0; i < localTotal; i++) {
            if (rawBinary[i]) closed[i] = 1;
        }
        merged = closed;
    }

    // 6. Zhang-Suen thinning + spur pruning & speck removal
    const skeleton = zhangSuenThinning(merged, rw, rh);
    pruneSkeleton(skeleton, rw, rh, pruneLength);

    // 7. Trace polylines, simplify, and Chaikin-smooth with local widths
    const rawPolylines = traceSkeletonPolylines(
        skeleton,
        baseDist,
        rw,
        rh,
        rx0,
        ry0,
        mergeRadius,
        weightScale,
    );

    if (rawPolylines.length === 0) {
        return { hasLines: false, bbox: null, rgba: null };
    }

    const smoothedPolylines = rawPolylines.map((poly) =>
        smoothWeightedChaikin(simplifyWeightedRdp(poly, RDP_EPSILON), 2),
    );

    // 8. Compute output tight bbox including maximum line width padding
    let outMinX = Infinity;
    let outMinY = Infinity;
    let outMaxX = -Infinity;
    let outMaxY = -Infinity;
    let maxW = MIN_LINE_WIDTH;

    for (const poly of smoothedPolylines) {
        for (const pt of poly) {
            if (pt.x < outMinX) outMinX = pt.x;
            if (pt.y < outMinY) outMinY = pt.y;
            if (pt.x > outMaxX) outMaxX = pt.x;
            if (pt.y > outMaxY) outMaxY = pt.y;
            if (pt.width > maxW) maxW = pt.width;
        }
    }

    const strokePad = Math.ceil(maxW * 0.5) + 2;
    const bx0 = Math.max(0, Math.floor(outMinX) - strokePad);
    const by0 = Math.max(0, Math.floor(outMinY) - strokePad);
    const bx1 = Math.min(docWidth, Math.ceil(outMaxX) + strokePad);
    const by1 = Math.min(docHeight, Math.ceil(outMaxY) + strokePad);

    if (bx0 >= bx1 || by0 >= by1) {
        return { hasLines: false, bbox: null, rgba: null };
    }

    const bw = bx1 - bx0;
    const bh = by1 - by0;
    const outCanvas = new OffscreenCanvas(bw, bh);
    const ctx = outCanvas.getContext("2d");
    if (!ctx) {
        return { hasLines: false, bbox: null, rgba: null };
    }

    const r = (brushColor >> 16) & 0xff;
    const g = (brushColor >> 8) & 0xff;
    const b = brushColor & 0xff;
    const strokeCss = `rgb(${r}, ${g}, ${b})`;

    ctx.strokeStyle = strokeCss;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const poly of smoothedPolylines) {
        for (let i = 1; i < poly.length; i++) {
            const a = poly[i - 1];
            const c = poly[i];
            ctx.lineWidth = (a.width + c.width) * 0.5;
            ctx.beginPath();
            ctx.moveTo(a.x - bx0, a.y - by0);
            ctx.lineTo(c.x - bx0, c.y - by0);
            ctx.stroke();
        }
    }

    const outRgba = new Uint8Array(ctx.getImageData(0, 0, bw, bh).data);

    // Enforce strict selection mask clipping if a selection mask is active
    let anyOutputPixel = false;
    if (selectionMask) {
        for (let row = 0; row < bh; row++) {
            const maskRow = (by0 + row) * docWidth + bx0;
            const pxRow = row * bw * 4;
            for (let col = 0; col < bw; col++) {
                if (selectionMask[maskRow + col] === 0) {
                    outRgba[pxRow + col * 4 + 3] = 0;
                } else if (outRgba[pxRow + col * 4 + 3] > 0) {
                    anyOutputPixel = true;
                }
            }
        }
    } else {
        for (let o = 3; o < outRgba.length; o += 4) {
            if (outRgba[o] > 0) {
                anyOutputPixel = true;
                break;
            }
        }
    }

    if (!anyOutputPixel) {
        return { hasLines: false, bbox: null, rgba: null };
    }

    return {
        hasLines: true,
        bbox: { x: bx0, y: by0, width: bw, height: bh },
        rgba: outRgba,
    };
}

/**
 * Generates a compact PNG preview Blob showing the faint original rough layer (25%)
 * underneath the cleaned line output on paper background (#f8f7f3).
 */
export async function renderCleanRoughPreviewBlob(
    sourceRgba: Uint8Array,
    cleaned: CleanedRoughResult,
    docWidth: number,
    docHeight: number,
): Promise<Blob | null> {
    const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(docWidth, docHeight));
    const pw = Math.max(1, Math.round(docWidth * scale));
    const ph = Math.max(1, Math.round(docHeight * scale));

    const previewCanvas = new OffscreenCanvas(pw, ph);
    const ctx = previewCanvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = `rgb(${PAPER_R}, ${PAPER_G}, ${PAPER_B})`;
    ctx.fillRect(0, 0, pw, ph);

    // Draw faint original rough layer (25% opacity) as comparison underlay
    const srcCanvas = new OffscreenCanvas(docWidth, docHeight);
    const srcCtx = srcCanvas.getContext("2d");
    if (srcCtx) {
        const srcImg = srcCtx.createImageData(docWidth, docHeight);
        srcImg.data.set(sourceRgba);
        srcCtx.putImageData(srcImg, 0, 0);
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.drawImage(srcCanvas, 0, 0, pw, ph);
        ctx.restore();
    }

    // Draw cleaned lines on top at full opacity
    if (cleaned.hasLines && cleaned.bbox && cleaned.rgba) {
        const { bbox, rgba } = cleaned;
        const cleanCanvas = new OffscreenCanvas(bbox.width, bbox.height);
        const cleanCtx = cleanCanvas.getContext("2d");
        if (cleanCtx) {
            const imgData = cleanCtx.createImageData(bbox.width, bbox.height);
            imgData.data.set(rgba);
            cleanCtx.putImageData(imgData, 0, 0);
            ctx.drawImage(
                cleanCanvas,
                bbox.x * scale,
                bbox.y * scale,
                bbox.width * scale,
                bbox.height * scale,
            );
        }
    }

    return await previewCanvas.convertToBlob({ type: "image/png" });
}
