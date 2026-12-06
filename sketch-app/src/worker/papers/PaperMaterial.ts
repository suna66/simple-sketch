import * as THREE from "three/webgpu";
import { float, fract, min, mix, step, uniform, uv } from "three/tsl";
import type { PaperType } from "../brush/types";

export type { PaperType };

export interface PaperMaterialOptions {
    type?: PaperType;
    width?: number;
    height?: number;
    spacing?: number;
    lineWidth?: number;
    paperColor?: THREE.ColorRepresentation;
    lineColor?: THREE.ColorRepresentation;
}

/**
 * Procedural TSL paper background material supporting plain, ruled, and grid patterns.
 */
export class PaperMaterial {
    public readonly material: THREE.MeshBasicNodeMaterial;

    private readonly _paperSize;
    private readonly _spacing;
    private readonly _lineWidth;
    private readonly _paperColor;
    private readonly _lineColor;
    private readonly _mode;

    /**
     * Initializes paper uniforms and builds the procedural paper node material.
     */
    constructor(options: PaperMaterialOptions = {}) {
        const {
            type = "plain",

            width = 1200,
            height = 1697,

            spacing = 40,
            lineWidth = 1,

            paperColor = 0xf8f7f3,
            lineColor = 0xcbd8e6,
        } = options;

        /*
         * Uniform
         */

        this._paperSize = uniform(new THREE.Vector2(width, height));

        this._spacing = uniform(spacing);
        this._lineWidth = uniform(lineWidth);

        this._paperColor = uniform(new THREE.Color(paperColor));

        this._lineColor = uniform(new THREE.Color(lineColor));

        this._mode = uniform(this.typeToNumber(type));

        /*
         * Material
         */

        this.material = new THREE.MeshBasicNodeMaterial({
            side: THREE.DoubleSide,
        });

        this.createColorNode();
    }

    /**
     * Constructs the TSL color node that renders plain, ruled, or grid lines in paper coordinates.
     */
    private createColorNode(): void {
        /*
         * --------------------------------------------
         * Paper coordinate
         *
         * UV
         *  ↓
         * paper pixel coordinate
         *
         * (0, 0)
         *       +----------------+
         *       |                |
         *       |                |
         *       |                |
         *       +----------------+
         *                  (1200, 1697)
         * --------------------------------------------
         */

        const paperPosition = uv().mul(this._paperSize);

        /*
         * --------------------------------------------
         * Position within a cell
         *
         * When spacing = 40:
         *
         * 0 -------- 40 -------- 80
         *
         * fract() wraps the value into a repeating range:
         *
         * 0.0 ------ 1.0
         * --------------------------------------------
         */

        const cell = fract(paperPosition.div(this._spacing));

        /*
         * --------------------------------------------
         * Distance to cell borders
         *
         *     0
         *     |
         * ----+----
         *     |
         *
         * X -> Vertical lines
         * Y -> Horizontal lines
         * --------------------------------------------
         */

        const distanceX = min(cell.x, float(1).sub(cell.x));

        const distanceY = min(cell.y, float(1).sub(cell.y));

        /*
         * lineWidth is in paper-coordinate pixels.
         *
         * Example:
         *
         * spacing   = 40px
         * lineWidth = 1px
         *
         * threshold = 0.025
         */

        const threshold = this._lineWidth.div(this._spacing);

        /*
         * Vertical lines
         */

        const verticalLine = float(1).sub(step(threshold, distanceX));

        /*
         * Horizontal lines
         */

        const horizontalLine = float(1).sub(step(threshold, distanceY));

        /*
         * Grid
         *
         * vertical + horizontal
         *
         * Clamped to a maximum of 1.0
         */

        const gridLine = min(float(1), verticalLine.add(horizontalLine));

        /*
         * --------------------------------------------
         * Paper Type
         *
         * 0 = plain
         * 1 = ruled
         * 2 = grid
         * --------------------------------------------
         */

        const ruledMask = step(float(0.5), this._mode);

        const gridMask = step(float(1.5), this._mode);

        /*
         * ruled
         *
         * mode >= 1
         */

        const ruledLine = horizontalLine.mul(ruledMask);

        /*
         * grid
         *
         * When mode >= 2, replace ruledLine with gridLine.
         */

        const line = mix(ruledLine, gridLine, gridMask);

        /*
         * --------------------------------------------
         * Final color
         * --------------------------------------------
         */

        this.material.colorNode = mix(this._paperColor, this._lineColor, line);
    }

    /**
     * Maps a PaperType string to its numeric shader mode uniform value.
     */
    private typeToNumber(type: PaperType): number {
        switch (type) {
            case "plain":
                return 0;

            case "ruled":
                return 1;

            case "grid":
                return 2;
        }
    }

    /*
     * ============================================
     * Public API
     * ============================================
     */

    /**
     * Sets the background paper pattern type (`plain`, `ruled`, or `grid`).
     */
    public setType(type: PaperType): void {
        this._mode.value = this.typeToNumber(type);
    }

    /**
     * Sets the grid and ruled line spacing in paper pixels.
     */
    public setSpacing(spacing: number): void {
        this._spacing.value = spacing;
    }

    /**
     * Sets the grid and ruled line thickness in paper pixels.
     */
    public setLineWidth(width: number): void {
        this._lineWidth.value = width;
    }

    /**
     * Updates the base paper background color uniform.
     */
    public setPaperColor(color: THREE.ColorRepresentation): void {
        this._paperColor.value.set(color);
    }

    /**
     * Updates the grid/ruled line color uniform.
     */
    public setLineColor(color: THREE.ColorRepresentation): void {
        this._lineColor.value.set(color);
    }

    /**
     * Disposes the underlying Three.js material resources.
     */
    public dispose(): void {
        this.material.dispose();
    }
}
