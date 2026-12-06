import * as THREE from "three/webgpu";
import type { PointerPoint } from "../brush/types";
import Material from "./Material";
import type { MaterialStamp } from "./Material";
import { attribute, float, smoothstep, texture, uv } from "three/tsl";
import { DEFAULT_PENCIL_SIZE, PENCIL_CONFIGS } from "../brush/types";

export default class TattooDotMaterial extends Material {
    private _accumDist = 0;

    protected createMaterial(): THREE.Material {
        const vPressure = attribute("aPressure", "float");
        const needleTex = this.registerTexture(
            this.createFourNeedleTexture(128),
        );

        const needleMask = texture(needleTex, uv()).r;

        const edgeThreshold = float(0.55).sub(vPressure.mul(0.35));
        const alpha = smoothstep(
            edgeThreshold.sub(0.12),
            edgeThreshold.add(0.12),
            needleMask,
        ).mul(float(0.65).add(vPressure.mul(0.35)));

        const material = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            alphaTest: 0.02,
        });

        if (this._colorUniform) {
            material.colorNode = this._colorUniform;
        }
        material.opacityNode = alpha;
        this.toolSize = DEFAULT_PENCIL_SIZE;
        return material;
    }

    public applyStamp(
        idx: number,
        dist: number,
        p1: PointerPoint,
        p2: PointerPoint,
        stamp: MaterialStamp,
    ): void {
        const config = PENCIL_CONFIGS[this._grade];
        const t = dist > 0 ? idx / dist : 0;
        const rawPressure = p1.pressure + (p2.pressure - p1.pressure) * t;
        const pressure = Math.pow(rawPressure, config.gamma);

        const density = pressure * config.maxDensity;
        const sizeFactor =
            config.minSizeRatio + pressure * (1 - config.minSizeRatio);
        const size = Math.max(6, this.toolSize * 1.35 * sizeFactor);

        const stepInterval = Math.max(3.0, size * 0.55);
        this._accumDist += 1;

        if (this._accumDist < stepInterval) {
            stamp.stampX = p1.x;
            stamp.stampY = p1.y;
            stamp.size = 0;
            stamp.pressure = 0;
            stamp.rotation = 0;
            return;
        }
        this._accumDist -= stepInterval;

        const jitterAmount = size * 0.16;
        const jitterX = (Math.random() - 0.5) * jitterAmount;
        const jitterY = (Math.random() - 0.5) * jitterAmount;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;

        stamp.stampX = p1.x + dx * t + jitterX;
        stamp.stampY = p1.y + dy * t + jitterY;
        stamp.size = size;
        stamp.pressure = density;
        stamp.rotation = (Math.random() - 0.5) * 0.4;
    }

    private createFourNeedleTexture(size = 128): THREE.DataTexture {
        const data = new Uint8Array(size * size * 4);

        const needles = [
            { x: 0.0, y: -0.23, r: 0.135, ink: 1.0 },
            { x: 0.23, y: 0.01, r: 0.125, ink: 0.92 },
            { x: -0.01, y: 0.23, r: 0.13, ink: 0.96 },
            { x: -0.23, y: -0.01, r: 0.12, ink: 0.88 },
        ];

        for (let i = 0; i < size * size; i++) {
            const x = (i % size) / size - 0.5;
            const y = Math.floor(i / size) / size - 0.5;

            let maxSignal = 0;

            for (const n of needles) {
                const d = Math.hypot(x - n.x, y - n.y);
                if (d < n.r) {
                    const falloff = 1.0 - d / n.r;
                    const signal = Math.pow(falloff, 0.55) * n.ink;
                    if (signal > maxSignal) {
                        maxSignal = signal;
                    }
                }
            }

            const val = Math.floor(maxSignal * 255);
            const idx = i * 4;
            data[idx] = val;
            data[idx + 1] = val;
            data[idx + 2] = val;
            data[idx + 3] = 255;
        }

        const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        return tex;
    }
}
