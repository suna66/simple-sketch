import * as THREE from "three/webgpu";
import { uniform } from "three/tsl";
import { MAX_TOOL_SIZE, MIN_TOOL_SIZE } from "../brush/types";
import type { PencilGrade, PointerPoint } from "../brush/types";

export interface MaterialStamp {
    size: number;
    sizeX: number;
    sizeY: number;
    pressure: number;
    stampX: number;
    stampY: number;
    rotation: number;
}

/**
 * Abstract base class for brush and eraser materials, managing shader material,
 * color uniform, tool size, and per-stamp parameter computation.
 */
export default abstract class Material {
    protected _material!: THREE.Material;
    protected _colorUniform: THREE.UniformNode<"color", THREE.Color>;
    protected _alphaUniform: THREE.UniformNode<"float", number>;
    private _textures: THREE.Texture[];
    private _toolSize: number = 0;
    protected _grade: PencilGrade = "HB";

    /**
     * Initializes the material with an initial hex color and alpha.
     */
    constructor(
        initialColor = 0x222226,
        deferCreate = false,
        initialAlpha = 1.0,
    ) {
        this._textures = [];
        this._colorUniform = uniform(new THREE.Color(initialColor));
        this._alphaUniform = uniform(Math.min(1, Math.max(0, initialAlpha)));
        if (!deferCreate) {
            this._material = this.createMaterial();
        }
    }

    /**
     * Tracks a GPU texture owned by this material so it is disposed with the material.
     */
    protected registerTexture<T extends THREE.Texture>(tex: T): T {
        this._textures.push(tex);
        return tex;
    }

    /**
     * Returns the underlying Three.js material instance.
     */
    public get material(): THREE.Material {
        return this._material;
    }

    /**
     * Returns the color uniform node bound to the shader.
     */
    public get colorUniform(): THREE.UniformNode<"color", THREE.Color> {
        return this._colorUniform;
    }

    /**
     * Updates the brush color uniform from a hex number.
     */
    public set colorUniform(value: number) {
        if (this._colorUniform) this._colorUniform.value.setHex(value);
    }

    /**
     * Returns the alpha uniform node bound to the shader.
     */
    public get alphaUniform(): THREE.UniformNode<"float", number> {
        return this._alphaUniform;
    }

    /**
     * Updates the brush alpha uniform, clamped between 0 and 1.
     */
    public set alphaUniform(value: number) {
        if (this._alphaUniform) {
            this._alphaUniform.value = Math.min(1, Math.max(0, value));
        }
    }

    /**
     * Sets the base tool size, clamped between MIN_TOOL_SIZE and MAX_TOOL_SIZE.
     */
    public set toolSize(value: number) {
        const clamped = Math.min(MAX_TOOL_SIZE, Math.max(MIN_TOOL_SIZE, value));
        this._toolSize = clamped;
    }

    /**
     * Returns the current base tool size in pixels.
     */
    public get toolSize(): number {
        return this._toolSize;
    }

    /**
     * set pencil grade
     */
    public set grade(pencilGrade: PencilGrade) {
        this._grade = pencilGrade;
    }

    /**
     * Returns the desired pixel spacing between consecutive stamps for the given pressure.
     */
    public getStampSpacing(pressure: number): number {
        const avgSize = this._toolSize * (0.3 + pressure * 0.7);
        return Math.max(0.8, avgSize * 0.18);
    }

    /**
     * Creates and configures the Three.js material for this tool.
     */
    protected abstract createMaterial(): THREE.Material;

    /**
     * Computes position, size, pressure, and rotation for an interpolated stamp.
     */
    public abstract applyStamp(
        idx: number,
        dist: number,
        p1: PointerPoint,
        p2: PointerPoint,
        stamp: MaterialStamp,
    ): void;

    /**
     * Disposes GPU resources owned by this material, including registered textures.
     */
    public dispose(): void {
        if (this._material) {
            this._material.dispose();
        }
        for (const tex of this._textures) {
            tex.dispose();
        }
        this._textures.length = 0;
    }
}
