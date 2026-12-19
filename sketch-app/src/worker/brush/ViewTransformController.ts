import type * as THREE from "three/webgpu";
import type { ViewTransformState } from "./types";

/**
 * Manages canvas view transformations (zoom, rotation, horizontal flip, pan)
 * and inverse coordinate mapping from screen space to document space.
 */
export class ViewTransformController {
    private viewState: ViewTransformState = {
        zoom: 1.0,
        rotation: 0.0,
        flipX: false,
        panX: 0.0,
        panY: 0.0,
    };

    private viewWidth = 1024;
    private viewHeight = 1024;
    private docWidth = 1200;
    private docHeight = 1697;

    private targetGroup: THREE.Group | null = null;
    private onChange?: (state: ViewTransformState) => void;

    /**
     * Creates a ViewTransformController with an optional state change callback.
     */
    constructor(onChange?: (state: ViewTransformState) => void) {
        this.onChange = onChange;
    }

    /**
     * Updates the viewport and document dimensions used for coordinate transforms.
     */
    setCanvasSize(
        width: number,
        height: number,
        docWidth: number,
        docHeight: number,
    ): void {
        this.viewWidth = width;
        this.viewHeight = height;
        this.docWidth = docWidth;
        this.docHeight = docHeight;
    }

    /**
     * Attaches the Three.js group that represents the transformed canvas.
     */
    attachGroup(group: THREE.Group | null): void {
        this.targetGroup = group;
    }

    /**
     * Returns a shallow copy of the current view transform state.
     */
    getState(): ViewTransformState {
        return { ...this.viewState };
    }

    /**
     * Converts screen coordinates to document-local canvas coordinates.
     */
    screenToCanvas(screenX: number, screenY: number): { x: number; y: number } {
        const vCx = this.viewWidth * 0.5;
        const vCy = this.viewHeight * 0.5;
        const dCx = this.docWidth * 0.5;
        const dCy = this.docHeight * 0.5;

        // 1. Undo translation (viewport center + pan)
        const rx = screenX - (vCx + this.viewState.panX);
        const ry = screenY - (vCy + this.viewState.panY);

        // 2. Undo rotation (-rotation)
        const cos = Math.cos(this.viewState.rotation);
        const sin = Math.sin(this.viewState.rotation);
        const ux = rx * cos + ry * sin;
        const uy = -rx * sin + ry * cos;

        // 3. Undo zoom and horizontal flip
        const scaleX = (this.viewState.flipX ? -1 : 1) * this.viewState.zoom;
        const scaleY = this.viewState.zoom;

        return {
            x: dCx + ux / scaleX,
            y: dCy + uy / scaleY,
        };
    }

    /**
     * Sanitizes and inversely transforms screen-space stylus tilt angles (degrees)
     * into document-space tilt vectors using canvas rotation and horizontal flip.
     */
    screenTiltToCanvas(
        tiltX: number,
        tiltY: number,
    ): { tiltX: number; tiltY: number } {
        const safeX = Number.isFinite(tiltX)
            ? Math.max(-90, Math.min(90, tiltX))
            : 0;
        const safeY = Number.isFinite(tiltY)
            ? Math.max(-90, Math.min(90, tiltY))
            : 0;

        if (safeX === 0 && safeY === 0) {
            return { tiltX: 0, tiltY: 0 };
        }

        const cos = Math.cos(this.viewState.rotation);
        const sin = Math.sin(this.viewState.rotation);
        const ux = safeX * cos + safeY * sin;
        const uy = -safeX * sin + safeY * cos;

        return {
            tiltX: this.viewState.flipX ? -ux : ux,
            tiltY: uy,
        };
    }

    /**
     * Sets the zoom level of the canvas view.
     */
    setZoom(zoom: number) {
        this.viewState.zoom = zoom;
    }

    /**
     * Applies the current view state to the attached group and notifies listeners.
     */
    apply(): void {
        if (!this.targetGroup) return;

        const cx = this.viewWidth * 0.5;
        const cy = this.viewHeight * 0.5;

        this.targetGroup.position.set(
            cx + this.viewState.panX,
            cy + this.viewState.panY,
            0,
        );
        this.targetGroup.rotation.z = this.viewState.rotation;
        this.targetGroup.scale.set(
            (this.viewState.flipX ? -1 : 1) * this.viewState.zoom,
            this.viewState.zoom,
            1,
        );

        this.onChange?.({ ...this.viewState });
    }

    /**
     * Zooms toward or away from the specified screen coordinates, keeping the point anchored.
     */
    zoomAt(factor: number, screenX: number, screenY: number): void {
        const nextZoom = Math.min(
            10.0,
            Math.max(0.1, this.viewState.zoom * factor),
        );
        if (nextZoom === this.viewState.zoom) return;

        // Capture document-local coordinates under the cursor before zooming
        const local = this.screenToCanvas(screenX, screenY);
        this.viewState.zoom = nextZoom;

        // Recompute pan so the same document point stays under (screenX, screenY)
        const vCx = this.viewWidth * 0.5;
        const vCy = this.viewHeight * 0.5;
        const dCx = this.docWidth * 0.5;
        const dCy = this.docHeight * 0.5;
        const dx =
            (local.x - dCx) *
            (this.viewState.flipX ? -1 : 1) *
            this.viewState.zoom;
        const dy = (local.y - dCy) * this.viewState.zoom;
        const cos = Math.cos(this.viewState.rotation);
        const sin = Math.sin(this.viewState.rotation);
        const rx = dx * cos - dy * sin;
        const ry = dx * sin + dy * cos;

        this.viewState.panX = screenX - vCx - rx;
        this.viewState.panY = screenY - vCy - ry;

        this.apply();
    }

    /**
     * Translates the canvas view by the given screen-space delta.
     */
    panBy(deltaX: number, deltaY: number): void {
        this.viewState.panX += deltaX;
        this.viewState.panY += deltaY;
        this.apply();
    }

    /**
     * Rotates the canvas view by the specified angle in radians.
     */
    rotateBy(deltaRad: number): void {
        this.viewState.rotation += deltaRad;
        this.apply();
    }

    /**
     * Toggles horizontal mirroring of the canvas view.
     */
    toggleFlipX(): void {
        this.viewState.flipX = !this.viewState.flipX;
        this.apply();
    }

    /**
     * Resets zoom, rotation, flip, and pan to their default values.
     */
    reset(): void {
        this.viewState.zoom = 1.0;
        this.viewState.rotation = 0.0;
        this.viewState.flipX = false;
        this.viewState.panX = 0.0;
        this.viewState.panY = 0.0;
        this.apply();
    }
}
