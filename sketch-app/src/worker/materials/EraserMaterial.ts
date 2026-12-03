import * as THREE from "three/webgpu";
import type { PointerPoint } from "../brush/types";
import { DEFAULT_ERASER_SIZE } from "../brush/types";
import Material from "./Material";
import type { MaterialStamp } from "./Material";
import { attribute, float, length, smoothstep, uniform, uv } from "three/tsl";

/**
 * Eraser material using custom alpha-subtraction blending (destination-out equivalent).
 */
export default class EraserMaterial extends Material {
    /**
     * Builds the TSL node material with radial falloff and custom erase blending.
     */
    protected createMaterial(): THREE.Material {
        const vPressure = attribute("aPressure", "float");
        const centeredUv = uv().sub(0.5).mul(2.0);
        const dist = length(centeredUv);
        const radialMask = smoothstep(float(1.0), float(0.35), dist);
        const eraseStrength = radialMask.mul(
            float(0.35).add(vPressure.mul(0.65)),
        );

        const material = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            alphaTest: 0.005,
            blending: THREE.CustomBlending,
            blendEquation: THREE.AddEquation,
            blendSrc: THREE.ZeroFactor,
            blendDst: THREE.OneMinusSrcAlphaFactor,
            blendEquationAlpha: THREE.AddEquation,
            blendSrcAlpha: THREE.ZeroFactor,
            blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        });
        material.colorNode = uniform(new THREE.Color(0x000000));
        material.opacityNode = eraseStrength;
        this.toolSize = DEFAULT_ERASER_SIZE;
        return material;
    }

    /**
     * Computes interpolated stamp coordinates and pressure-scaled size without jitter or rotation.
     */
    public applyStamp(
        idx: number,
        dist: number,
        p1: PointerPoint,
        p2: PointerPoint,
        stamp: MaterialStamp,
    ): void {
        const t = idx / dist;
        // const pressure = p1.pressure + (p2.pressure - p1.pressure) * t;
        // const size = this.toolSize * (0.3 + pressure * 0.7);

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const stampX = p1.x + dx * t;
        const stampY = p1.y + dy * t;

        stamp.stampX = stampX;
        stamp.stampY = stampY;
        stamp.size = this.toolSize;
        stamp.pressure = 1.0;
        stamp.rotation = 0;
    }
}
