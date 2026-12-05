import * as THREE from "three/webgpu";
import type { PencilGrade, PointerPoint } from "../brush/types";
import Material from "./Material";
import type { MaterialStamp } from "./Material";
import {
    attribute,
    dot,
    float,
    floor,
    fract,
    mix,
    positionWorld,
    sin,
    smoothstep,
    texture,
    uv,
    vec2,
} from "three/tsl";
import { DEFAULT_PENCIL_SIZE, PENCIL_CONFIGS } from "../brush/types";

/**
 * Pencil brush material using procedural grain and paper tooth noise.
 */
export default class PencilMaterial extends Material {
    private _grade: PencilGrade = "HB";

    /**
     * set pencil grade
     */
    public set grade(pencilGrade: PencilGrade) {
        this._grade = pencilGrade;
    }

    /**
     * Builds the TSL node material for pencil rendering.
     */
    protected createMaterial(): THREE.Material {
        const vPressure = attribute("aPressure", "float");
        const grainTex = this.createPencilGrainTexture(64);

        const grain = texture(grainTex, uv()).r;
        const paperCell = floor(positionWorld.xy.mul(1.2));
        const paperHash = fract(
            sin(dot(paperCell, vec2(127.1, 311.7))).mul(43758.5453123),
        );
        const paper = mix(float(0.45), float(1.0), paperHash);

        const density = grain.mul(paper);
        const threshold = float(1.0).sub(vPressure.mul(0.85));
        const alpha = smoothstep(
            threshold.sub(0.15),
            threshold.add(0.15),
            density,
        ).mul(float(0.25).add(vPressure.mul(0.45)));

        const material = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            alphaTest: 0.01,
        });
        if (this._colorUniform) {
            material.colorNode = this._colorUniform;
        }
        material.opacityNode = alpha;
        this.toolSize = DEFAULT_PENCIL_SIZE;
        return material;
    }

    /**
     * Computes jittered stamp coordinates, pressure-scaled size, and random rotation.
     */
    public applyStamp(
        idx: number,
        dist: number,
        p1: PointerPoint,
        p2: PointerPoint,
        stamp: MaterialStamp,
    ): void {
        const config = PENCIL_CONFIGS[this._grade];
        const t = idx / dist;
        const rawPressure = p1.pressure + (p2.pressure - p1.pressure) * t;
        const pressure = Math.pow(rawPressure, config.gamma);

        const density = pressure * config.maxDensity;
        const sizeFactor =
            config.minSizeRatio + pressure * (1 - config.minSizeRatio);
        const size = this.toolSize * sizeFactor;

        // const size = this.toolSize * (0.3 + pressure * 0.7);
        const jitterAmount = Math.min(1.5, size * 0.08);
        const jitter =
            jitterAmount > 0 ? (Math.random() - 0.5) * jitterAmount : 0;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const stampX = p1.x + dx * t + jitter;
        const stampY = p1.y + dy * t + jitter;

        stamp.stampX = stampX;
        stamp.stampY = stampY;
        stamp.size = size;
        stamp.pressure = density;
        stamp.rotation = Math.random() * Math.PI * 2;
    }

    /**
     * Generates a procedural DataTexture for pencil graphite grain.
     */
    private createPencilGrainTexture(size = 64): THREE.DataTexture {
        const data = new Uint8Array(size * size * 4);
        for (let i = 0; i < size * size; i++) {
            const x = (i % size) / size - 0.5;
            const y = Math.floor(i / size) / size - 0.5;

            const dist = Math.hypot(x, y) * 2.0;

            const edge = THREE.MathUtils.smoothstep(1.0 - dist, 0.0, 0.3);

            const random = Math.pow(Math.random(), 0.35);

            let grain = 0.35 + random * 0.65;

            if (Math.random() < 0.08) {
                grain = 0.9 + Math.random() * 0.1;
            }

            grain *= edge;

            const val = Math.floor(grain * 255);
            const idx = i * 4;

            data[idx] = val;
            data[idx + 1] = val;
            data[idx + 2] = val;
            data[idx + 3] = 255;
        }

        const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
        tex.needsUpdate = true;
        return tex;
    }
}
