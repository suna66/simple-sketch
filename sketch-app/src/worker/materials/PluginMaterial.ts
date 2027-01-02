import * as THREE from "three/webgpu";
import {
    attribute,
    dot,
    float,
    floor,
    fract,
    length,
    mix,
    positionWorld,
    sin,
    smoothstep,
    step,
    texture,
    uniform,
    uv,
    vec2,
} from "three/tsl";
import {
    MAX_TOOL_SIZE,
    PENCIL_CONFIGS,
    type PointerPoint,
} from "../brush/types";
import type { SelectionMaskBinding } from "../brush/SelectionMaskManager";
import type { BrushPluginManifest } from "../plugins/types";
import Material, { type MaterialStamp } from "./Material";

export interface DecodedMaskTexture {
    width: number;
    height: number;
    rgba: Uint8Array;
}

/**
 * Decodes a PNG byte array into a grayscale RGBA buffer suitable for a DataTexture mask.
 * Uses alpha directly when transparency is present, otherwise falls back to luminance.
 */
export async function decodeMaskPng(
    pngBytes: Uint8Array,
): Promise<DecodedMaskTexture> {
    const copy = new Uint8Array(pngBytes.byteLength);
    copy.set(pngBytes);
    const bitmap = await createImageBitmap(
        new Blob([copy], { type: "image/png" }),
    );
    try {
        const width = bitmap.width;
        const height = bitmap.height;
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            throw new Error("Failed to acquire 2D context in OffscreenCanvas");
        }
        ctx.drawImage(bitmap, 0, 0);
        const imageData = ctx.getImageData(0, 0, width, height);
        const src = imageData.data;
        const pixelCount = width * height;

        let hasTransparency = false;
        for (let i = 3; i < src.length; i += 4) {
            if (src[i] < 255) {
                hasTransparency = true;
                break;
            }
        }

        const rgba = new Uint8Array(pixelCount * 4);
        for (let i = 0; i < pixelCount; i++) {
            const offset = i * 4;
            let val: number;
            if (hasTransparency) {
                val = src[offset + 3];
            } else {
                const lum =
                    0.299 * src[offset] +
                    0.587 * src[offset + 1] +
                    0.114 * src[offset + 2];
                val = Math.round(Math.min(255, Math.max(0, lum)));
            }
            rgba[offset] = val;
            rgba[offset + 1] = val;
            rgba[offset + 2] = val;
            rgba[offset + 3] = 255;
        }

        return { width, height, rgba };
    } finally {
        bitmap.close();
    }
}

/**
 * Data-driven brush or eraser material configured by a plugin manifest.json and optional monochrome PNG mask.
 */
export default class PluginMaterial extends Material {
    private readonly manifest: BrushPluginManifest;
    private readonly decodedMask: DecodedMaskTexture | null;
    private readonly selectionMask: SelectionMaskBinding | null;

    private constructor(
        manifest: BrushPluginManifest,
        decodedMask: DecodedMaskTexture | null,
        initialColor: number,
        initialAlpha: number,
        selectionMask: SelectionMaskBinding | null,
    ) {
        super(initialColor, true, initialAlpha);
        this.manifest = manifest;
        this.decodedMask = decodedMask;
        this.selectionMask = selectionMask;
        this._material = this.createMaterial();
    }

    /**
     * Asynchronously decodes any stamp PNG and constructs a PluginMaterial instance.
     */
    static async create(
        manifest: BrushPluginManifest,
        stampPngBytes: Uint8Array | null,
        initialColor = 0x222226,
        initialAlpha = 1.0,
        selectionMask: SelectionMaskBinding | null = null,
    ): Promise<PluginMaterial> {
        const decodedMask = stampPngBytes
            ? await decodeMaskPng(stampPngBytes)
            : null;
        return new PluginMaterial(
            manifest,
            decodedMask,
            initialColor,
            initialAlpha,
            selectionMask,
        );
    }

    /**
     * Builds the TSL MeshBasicNodeMaterial according to the manifest shader preset.
     */
    protected createMaterial(): THREE.Material {
        const vPressure = attribute("aPressure", "float");
        const { shader } = this.manifest;

        let maskNode;
        if (this.decodedMask) {
            const maskTex = this.registerTexture(
                new THREE.DataTexture(
                    this.decodedMask.rgba,
                    this.decodedMask.width,
                    this.decodedMask.height,
                    THREE.RGBAFormat,
                ),
            );
            maskTex.magFilter = THREE.LinearFilter;
            maskTex.minFilter = THREE.LinearFilter;
            maskTex.needsUpdate = true;
            maskNode = texture(maskTex, uv()).r;
        } else {
            const centeredUv = uv().sub(0.5).mul(2.0);
            const dist = length(centeredUv);
            const inner = shader.preset === "eraser" ? 0.8 : 0.0;
            maskNode = smoothstep(float(1.0), float(inner), dist);
        }

        const selectionFactor = this.selectionMask
            ? (() => {
                  const maskUv = vec2(
                      positionWorld.x.div(this.selectionMask.docSizeUniform.x),
                      positionWorld.y.div(this.selectionMask.docSizeUniform.y),
                  );
                  const inBounds = step(float(0.0), maskUv.x)
                      .mul(step(maskUv.x, float(1.0)))
                      .mul(step(float(0.0), maskUv.y))
                      .mul(step(maskUv.y, float(1.0)));
                  const sampledMask = texture(
                      this.selectionMask.texture,
                      maskUv,
                  ).r.mul(inBounds);
                  return mix(
                      float(1.0),
                      sampledMask,
                      this.selectionMask.enabledUniform,
                  );
              })()
            : float(1.0);

        if (shader.preset === "eraser") {
            const eraseStrength = maskNode
                .mul(
                    float(shader.opacity.base).add(
                        vPressure.mul(shader.opacity.pressureScale),
                    ),
                )
                .mul(selectionFactor);
            const material = new THREE.MeshBasicNodeMaterial({
                transparent: true,
                depthTest: false,
                depthWrite: false,
                side: THREE.DoubleSide,
                alphaTest: shader.alphaTest,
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
            this.toolSize = this.manifest.defaultSize;
            return material;
        }

        let density = maskNode;
        if (shader.paperGrain.enabled) {
            const paperCell = floor(
                positionWorld.xy.mul(shader.paperGrain.scale),
            );
            const paperHash = fract(
                sin(dot(paperCell, vec2(127.1, 311.7))).mul(43758.5453123),
            );
            const paper = mix(
                float(shader.paperGrain.min),
                float(1.0),
                paperHash,
            );
            density = maskNode.mul(paper);
        }

        const threshold = float(shader.threshold.base).sub(
            vPressure.mul(shader.threshold.pressureScale),
        );
        const alpha = smoothstep(
            threshold.sub(shader.threshold.softness),
            threshold.add(shader.threshold.softness),
            density,
        ).mul(
            float(shader.opacity.base).add(
                vPressure.mul(shader.opacity.pressureScale),
            ),
        );

        const material = new THREE.MeshBasicNodeMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            side: THREE.DoubleSide,
            alphaTest: shader.alphaTest,
        });
        material.colorNode = this._colorUniform;
        material.opacityNode = alpha.mul(this._alphaUniform).mul(selectionFactor);
        this.toolSize = this.manifest.defaultSize;
        return material;
    }

    /**
     * Returns the exact pixel spacing between stamps based on manifest stroke settings.
     */
    public override getStampSpacing(rawPressure: number): number {
        const { stroke, supportsGrade } = this.manifest;
        const config = supportsGrade
            ? PENCIL_CONFIGS[this._grade]
            : stroke.defaultGradeConfig;
        const pressure = Math.pow(Math.max(0, rawPressure), config.gamma);
        const sizeFactor = stroke.pressureAffectsSize
            ? config.minSizeRatio + pressure * (1 - config.minSizeRatio)
            : 1.0;
        const effectiveSize = Math.max(
            stroke.minSize,
            this.toolSize * stroke.sizeScale * sizeFactor,
        );
        if (!stroke.spacing) {
            return Math.max(0.8, effectiveSize * 0.18);
        }
        return Math.max(
            0.5,
            stroke.spacing.min,
            effectiveSize * stroke.spacing.sizeRatio,
        );
    }

    /**
     * Computes position, size, pressure, and rotation for an interpolated stamp from manifest stroke settings.
     */
    public applyStamp(
        idx: number,
        dist: number,
        p1: PointerPoint,
        p2: PointerPoint,
        stamp: MaterialStamp,
    ): void {
        const { stroke, supportsGrade } = this.manifest;
        const config = supportsGrade
            ? PENCIL_CONFIGS[this._grade]
            : stroke.defaultGradeConfig;

        const t = dist > 0 ? idx / dist : 0;
        const rawPressure = p1.pressure + (p2.pressure - p1.pressure) * t;
        const pressure = Math.pow(rawPressure, config.gamma);

        const density = stroke.pressureAffectsOpacity
            ? pressure * config.maxDensity
            : 1.0;
        const sizeFactor = stroke.pressureAffectsSize
            ? config.minSizeRatio + pressure * (1 - config.minSizeRatio)
            : 1.0;
        const size = Math.max(
            stroke.minSize,
            this.toolSize * stroke.sizeScale * sizeFactor,
        );

        let jitterX = 0;
        let jitterY = 0;
        if (stroke.jitter) {
            const rawJitter = size * stroke.jitter.ratio;
            const jitterAmount =
                stroke.jitter.max !== undefined
                    ? Math.min(stroke.jitter.max, rawJitter)
                    : rawJitter;
            if (jitterAmount > 0) {
                jitterX = (Math.random() - 0.5) * jitterAmount;
                jitterY = (Math.random() - 0.5) * jitterAmount;
            }
        }

        let sizeX = size;
        let sizeY = size;
        let finalDensity = density;
        let rotation: number;

        if (stroke.rotation === "random") {
            rotation = Math.random() * Math.PI * 2;
        } else if (stroke.rotation === "none") {
            rotation = 0;
        } else {
            rotation = (Math.random() - 0.5) * stroke.rotation.rangeRad;
        }

        const tiltConfig = this.manifest.tilt;
        if (tiltConfig?.enabled) {
            const tiltX = p1.tiltX + (p2.tiltX - p1.tiltX) * t;
            const tiltY = p1.tiltY + (p2.tiltY - p1.tiltY) * t;
            const tiltDeg = Math.min(90, Math.hypot(tiltX, tiltY));
            const maxAngleDeg = 75;
            if (tiltDeg > tiltConfig.startAngleDeg) {
                const tiltFactor = THREE.MathUtils.smoothstep(
                    tiltDeg,
                    tiltConfig.startAngleDeg,
                    maxAngleDeg,
                );
                const widthScale =
                    1 + (tiltConfig.maxWidthScale - 1) * tiltFactor;
                sizeX = Math.min(MAX_TOOL_SIZE, size * widthScale);
                sizeY = size;
                finalDensity =
                    density * (1 - (1 - tiltConfig.opacityScale) * tiltFactor);
                rotation = Math.atan2(tiltY, tiltX);
            }
        }

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        stamp.stampX = p1.x + dx * t + jitterX;
        stamp.stampY = p1.y + dy * t + jitterY;
        stamp.size = size;
        stamp.sizeX = sizeX;
        stamp.sizeY = sizeY;
        stamp.pressure = finalDensity;
        stamp.rotation = rotation;
    }
}
