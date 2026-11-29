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

export class PaperMaterial {
    public readonly material: THREE.MeshBasicNodeMaterial;

    private readonly _paperSize;
    private readonly _spacing;
    private readonly _lineWidth;
    private readonly _paperColor;
    private readonly _lineColor;
    private readonly _mode;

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
         * セル内の位置
         *
         * spacing = 40 の場合
         *
         * 0 -------- 40 -------- 80
         *
         * fract() によって
         *
         * 0.0 ------ 1.0
         *
         * の繰り返しになる。
         * --------------------------------------------
         */

        const cell = fract(paperPosition.div(this._spacing));

        /*
         * --------------------------------------------
         * セル境界までの距離
         *
         *     0
         *     |
         * ----+----
         *     |
         *
         * X → 縦線
         * Y → 横線
         * --------------------------------------------
         */

        const distanceX = min(cell.x, float(1).sub(cell.x));

        const distanceY = min(cell.y, float(1).sub(cell.y));

        /*
         * lineWidth は紙座標上のpixel数。
         *
         * 例
         *
         * spacing   = 40px
         * lineWidth = 1px
         *
         * threshold = 0.025
         */

        const threshold = this._lineWidth.div(this._spacing);

        /*
         * 縦線
         */

        const verticalLine = float(1).sub(step(threshold, distanceX));

        /*
         * 横線
         */

        const horizontalLine = float(1).sub(step(threshold, distanceY));

        /*
         * 方眼
         *
         * vertical + horizontal
         *
         * 最大1.0に制限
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
         * mode >= 2 の場合、
         * ruledLine から gridLine に置き換える。
         */

        const line = mix(ruledLine, gridLine, gridMask);

        /*
         * --------------------------------------------
         * 最終色
         * --------------------------------------------
         */

        this.material.colorNode = mix(this._paperColor, this._lineColor, line);
    }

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

    public setType(type: PaperType): void {
        this._mode.value = this.typeToNumber(type);
    }

    public setSpacing(spacing: number): void {
        this._spacing.value = spacing;
    }

    public setLineWidth(width: number): void {
        this._lineWidth.value = width;
    }

    public setPaperColor(color: THREE.ColorRepresentation): void {
        this._paperColor.value.set(color);
    }

    public setLineColor(color: THREE.ColorRepresentation): void {
        this._lineColor.value.set(color);
    }

    public dispose(): void {
        this.material.dispose();
    }
}
