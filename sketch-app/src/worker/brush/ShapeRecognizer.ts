import type { PointerPoint } from "./types";

export interface Point2D {
    x: number;
    y: number;
}

export type RecognizedShape =
    | {
          kind: "line";
          start: Point2D;
          end: Point2D;
      }
    | {
          kind: "ellipse";
          center: Point2D;
          rx: number;
          ry: number;
          rotation: number;
      }
    | {
          kind: "triangle" | "rectangle";
          center: Point2D;
          vertices: Point2D[];
      };

const MIN_STROKE_LENGTH = 24;
const MIN_BBOX_DIAG = 16;

/**
 * Computes distance from a point p to the line segment (a, b).
 */
function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    if (lenSq < 1e-6) {
        return Math.hypot(p.x - a.x, p.y - a.y);
    }
    const t = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq),
    );
    const projX = a.x + abx * t;
    const projY = a.y + aby * t;
    return Math.hypot(p.x - projX, p.y - projY);
}

/**
 * Resamples a polyline into N uniformly spaced points by arc length.
 */
function resamplePolyline(points: readonly Point2D[], count: number): Point2D[] {
    if (points.length === 0) return [];
    if (points.length === 1 || count <= 1) return [{ ...points[0] }];

    const cumDist: number[] = [0];
    for (let i = 1; i < points.length; i++) {
        const d = Math.hypot(
            points[i].x - points[i - 1].x,
            points[i].y - points[i - 1].y,
        );
        cumDist.push(cumDist[i - 1] + d);
    }

    const totalLen = cumDist[cumDist.length - 1];
    if (totalLen < 1e-6) return [{ ...points[0] }];

    const out: Point2D[] = [{ ...points[0] }];
    let segIdx = 1;
    for (let k = 1; k < count; k++) {
        const target = (totalLen * k) / (count - 1);
        while (segIdx < cumDist.length - 1 && cumDist[segIdx] < target) {
            segIdx++;
        }
        const prevDist = cumDist[segIdx - 1];
        const segLen = cumDist[segIdx] - prevDist;
        const t = segLen > 1e-6 ? (target - prevDist) / segLen : 0;
        const a = points[segIdx - 1];
        const b = points[segIdx];
        out.push({
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
        });
    }
    return out;
}

/**
 * Ramer-Douglas-Peucker polyline simplification.
 */
function simplifyRdp(points: readonly Point2D[], epsilon: number): Point2D[] {
    if (points.length <= 2) return points.map((p) => ({ ...p }));

    const first = points[0];
    const last = points[points.length - 1];
    let maxDist = -1;
    let maxIdx = 0;

    for (let i = 1; i < points.length - 1; i++) {
        const d = pointToSegmentDist(points[i], first, last);
        if (d > maxDist) {
            maxDist = d;
            maxIdx = i;
        }
    }

    if (maxDist > epsilon) {
        const left = simplifyRdp(points.slice(0, maxIdx + 1), epsilon);
        const right = simplifyRdp(points.slice(maxIdx), epsilon);
        return [...left.slice(0, -1), ...right];
    }

    return [{ ...first }, { ...last }];
}

/**
 * Computes centroid of a set of 2D points.
 */
function computeCentroid(points: readonly Point2D[]): Point2D {
    let sx = 0;
    let sy = 0;
    for (const p of points) {
        sx += p.x;
        sy += p.y;
    }
    return { x: sx / points.length, y: sy / points.length };
}

/**
 * Removes redundant nearly-collinear vertices or micro-edges from a closed polygon.
 */
function cleanClosedPolygon(
    rawVerts: readonly Point2D[],
    minEdgeLen: number,
): Point2D[] {
    let verts = rawVerts.map((v) => ({ ...v }));
    if (
        verts.length > 1 &&
        Math.hypot(
            verts[0].x - verts[verts.length - 1].x,
            verts[0].y - verts[verts.length - 1].y,
        ) < minEdgeLen
    ) {
        verts.pop();
    }

    let changed = true;
    while (changed && verts.length > 3) {
        changed = false;
        for (let i = 0; i < verts.length; i++) {
            const prev = verts[(i - 1 + verts.length) % verts.length];
            const curr = verts[i];
            const next = verts[(i + 1) % verts.length];

            const dPrev = Math.hypot(curr.x - prev.x, curr.y - prev.y);
            const dNext = Math.hypot(next.x - curr.x, next.y - curr.y);
            if (dPrev < minEdgeLen || dNext < minEdgeLen) {
                verts.splice(i, 1);
                changed = true;
                break;
            }

            const v1x = (prev.x - curr.x) / dPrev;
            const v1y = (prev.y - curr.y) / dPrev;
            const v2x = (next.x - curr.x) / dNext;
            const v2y = (next.y - curr.y) / dNext;
            const dot = Math.max(-1, Math.min(1, v1x * v2x + v1y * v2y));
            const angleDeg = (Math.acos(dot) * 180) / Math.PI;
            if (angleDeg > 152) {
                verts.splice(i, 1);
                changed = true;
                break;
            }
        }
    }
    return verts;
}

/**
 * Evaluates RMSE and maximum distance from sampled points to a closed polygon's edges.
 */
function evaluatePolygonFit(
    samples: readonly Point2D[],
    verts: readonly Point2D[],
): { rmse: number; maxDist: number } {
    let sumSq = 0;
    let maxDist = 0;
    for (const p of samples) {
        let best = Infinity;
        for (let i = 0; i < verts.length; i++) {
            const a = verts[i];
            const b = verts[(i + 1) % verts.length];
            const d = pointToSegmentDist(p, a, b);
            if (d < best) best = d;
        }
        sumSq += best * best;
        if (best > maxDist) maxDist = best;
    }
    return {
        rmse: Math.sqrt(sumSq / samples.length),
        maxDist,
    };
}

/**
 * Fits an ellipse (snapping near-circular shapes to a circle) using covariance eigenvectors.
 */
function fitEllipse(samples: readonly Point2D[]): {
    center: Point2D;
    rx: number;
    ry: number;
    rotation: number;
    meanNormErr: number;
    rmse: number;
} {
    const center = computeCentroid(samples);
    let cxx = 0;
    let cxy = 0;
    let cyy = 0;

    for (const p of samples) {
        const dx = p.x - center.x;
        const dy = p.y - center.y;
        cxx += dx * dx;
        cxy += dx * dy;
        cyy += dy * dy;
    }
    cxx /= samples.length;
    cxy /= samples.length;
    cyy /= samples.length;

    const trace = cxx + cyy;
    const diff = cxx - cyy;
    const disc = Math.sqrt(diff * diff + 4 * cxy * cxy);
    const lambda1 = Math.max(1e-3, (trace + disc) * 0.5);
    const lambda2 = Math.max(1e-3, (trace - disc) * 0.5);

    let rx = Math.sqrt(2 * lambda1);
    let ry = Math.sqrt(2 * lambda2);
    let rotation = 0.5 * Math.atan2(2 * cxy, diff);

    // Snap nearly circular shapes to a clean circle
    if (rx / ry < 1.18) {
        const r = (rx + ry) * 0.5;
        rx = r;
        ry = r;
        rotation = 0;
    }

    const cos = Math.cos(-rotation);
    const sin = Math.sin(-rotation);
    let normErrSum = 0;
    let distSqSum = 0;
    const avgR = (rx + ry) * 0.5;

    for (const p of samples) {
        const dx = p.x - center.x;
        const dy = p.y - center.y;
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        const radial = Math.hypot(lx / rx, ly / ry);
        const normErr = Math.abs(radial - 1);
        normErrSum += normErr;
        const approxDist = normErr * avgR;
        distSqSum += approxDist * approxDist;
    }

    return {
        center,
        rx,
        ry,
        rotation,
        meanNormErr: normErrSum / samples.length,
        rmse: Math.sqrt(distSqSum / samples.length),
    };
}

/**
 * Recognizes a freehand stroke as a clean line, circle/ellipse, triangle, or rectangle.
 * Returns null if the stroke is too short or does not cleanly match any supported shape.
 */
export function recognizeShape(
    points: readonly PointerPoint[],
): RecognizedShape | null {
    if (points.length < 2) return null;

    let totalLength = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
        if (i > 0) {
            totalLength += Math.hypot(
                p.x - points[i - 1].x,
                p.y - points[i - 1].y,
            );
        }
    }

    const diag = Math.hypot(maxX - minX, maxY - minY);
    if (totalLength < MIN_STROKE_LENGTH || diag < MIN_BBOX_DIAG) {
        return null;
    }

    const first = points[0];
    const last = points[points.length - 1];
    const endDist = Math.hypot(last.x - first.x, last.y - first.y);

    // 1. Open straight line check
    if (endDist >= Math.max(20, diag * 0.35)) {
        let maxLineDev = 0;
        for (const p of points) {
            const d = pointToSegmentDist(p, first, last);
            if (d > maxLineDev) maxLineDev = d;
        }
        const lineTol = Math.max(12, endDist * 0.12);
        if (maxLineDev <= lineTol && totalLength <= endDist * 1.28) {
            return {
                kind: "line",
                start: { x: first.x, y: first.y },
                end: { x: last.x, y: last.y },
            };
        }
    }

    // 2. Closed shape check (circle/ellipse, triangle, rectangle)
    const isClosed =
        endDist <= Math.max(36, diag * 0.38) && totalLength >= diag * 1.6;
    if (!isClosed) {
        return null;
    }

    const resampled = resamplePolyline(points, 64);
    const centroid = computeCentroid(resampled);

    // Rotate loop to start at the point farthest from centroid to avoid seam artifacts
    let farIdx = 0;
    let farDist = -1;
    for (let i = 0; i < resampled.length; i++) {
        const d = Math.hypot(
            resampled[i].x - centroid.x,
            resampled[i].y - centroid.y,
        );
        if (d > farDist) {
            farDist = d;
            farIdx = i;
        }
    }
    const rotated = [
        ...resampled.slice(farIdx),
        ...resampled.slice(0, farIdx),
        { ...resampled[farIdx] },
    ];

    const rdpRaw = simplifyRdp(rotated, Math.max(6, diag * 0.065));
    const polyVerts = cleanClosedPolygon(rdpRaw, Math.max(12, diag * 0.16));
    const ellipse = fitEllipse(resampled);

    if (polyVerts.length === 3 || polyVerts.length === 4) {
        const polyFit = evaluatePolygonFit(resampled, polyVerts);
        const polyNormRmse = polyFit.rmse / diag;
        const polyNormMax = polyFit.maxDist / diag;

        const isBetterThanEllipse =
            polyFit.rmse < ellipse.rmse * 0.9 || ellipse.meanNormErr > 0.12;

        if (
            polyNormRmse < 0.065 &&
            polyNormMax < 0.16 &&
            isBetterThanEllipse
        ) {
            return {
                kind: polyVerts.length === 3 ? "triangle" : "rectangle",
                center: computeCentroid(polyVerts),
                vertices: polyVerts,
            };
        }
    }

    if (ellipse.meanNormErr < 0.18 && ellipse.ry >= 6) {
        return {
            kind: "ellipse",
            center: ellipse.center,
            rx: ellipse.rx,
            ry: ellipse.ry,
            rotation: ellipse.rotation,
        };
    }

    return null;
}

/**
 * Transforms a snapped shape in real time as the user drags after holding.
 * Lines move their endpoint; closed shapes scale and rotate around their center.
 */
export function transformSnappedShape(
    baseShape: RecognizedShape,
    anchor: Point2D,
    current: Point2D,
): RecognizedShape {
    if (baseShape.kind === "line") {
        return {
            kind: "line",
            start: { ...baseShape.start },
            end: { x: current.x, y: current.y },
        };
    }

    const cx = baseShape.center.x;
    const cy = baseShape.center.y;
    const anchorDx = anchor.x - cx;
    const anchorDy = anchor.y - cy;
    const anchorDist = Math.hypot(anchorDx, anchorDy);
    const currDx = current.x - cx;
    const currDy = current.y - cy;
    const currDist = Math.hypot(currDx, currDy);

    if (anchorDist < 4 || currDist < 4) {
        return baseShape;
    }

    const scale = Math.max(0.15, Math.min(8.0, currDist / anchorDist));
    const deltaAngle =
        Math.atan2(currDy, currDx) - Math.atan2(anchorDy, anchorDx);

    if (baseShape.kind === "ellipse") {
        return {
            kind: "ellipse",
            center: { ...baseShape.center },
            rx: baseShape.rx * scale,
            ry: baseShape.ry * scale,
            rotation: baseShape.rotation + deltaAngle,
        };
    }

    const cos = Math.cos(deltaAngle);
    const sin = Math.sin(deltaAngle);
    return {
        kind: baseShape.kind,
        center: { ...baseShape.center },
        vertices: baseShape.vertices.map((v) => {
            const dx = (v.x - cx) * scale;
            const dy = (v.y - cy) * scale;
            return {
                x: cx + dx * cos - dy * sin,
                y: cy + dx * sin + dy * cos,
            };
        }),
    };
}

/**
 * Generates an ordered polyline of PointerPoints representing the snapped shape
 * for rendering through StrokeQueue with the active brush material.
 */
export function generateShapePoints(
    shape: RecognizedShape,
    template: { pressure: number; tiltX: number; tiltY: number },
): PointerPoint[] {
    const makePt = (x: number, y: number): PointerPoint => ({
        x,
        y,
        pressure: template.pressure,
        tiltX: template.tiltX,
        tiltY: template.tiltY,
    });

    if (shape.kind === "line") {
        return [
            makePt(shape.start.x, shape.start.y),
            makePt(shape.end.x, shape.end.y),
        ];
    }

    if (shape.kind === "ellipse") {
        const approxPerimeter =
            Math.PI *
            (3 * (shape.rx + shape.ry) -
                Math.sqrt(
                    (3 * shape.rx + shape.ry) * (shape.rx + 3 * shape.ry),
                ));
        const segments = Math.max(
            36,
            Math.min(180, Math.round(approxPerimeter / 4)),
        );
        const cos = Math.cos(shape.rotation);
        const sin = Math.sin(shape.rotation);
        const pts: PointerPoint[] = [];

        for (let i = 0; i <= segments; i++) {
            const theta = (i / segments) * Math.PI * 2;
            const lx = Math.cos(theta) * shape.rx;
            const ly = Math.sin(theta) * shape.ry;
            pts.push(
                makePt(
                    shape.center.x + lx * cos - ly * sin,
                    shape.center.y + lx * sin + ly * cos,
                ),
            );
        }
        return pts;
    }

    const pts = shape.vertices.map((v) => makePt(v.x, v.y));
    if (pts.length > 0) {
        pts.push({ ...pts[0] });
    }
    return pts;
}
