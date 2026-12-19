export const BUILTIN_BRUSH_PLUGIN_ID = "000000";
export const BUILTIN_ERASER_PLUGIN_ID = "999999";

export const BUILTIN_PLUGIN_IDS = new Set<string>([
    BUILTIN_BRUSH_PLUGIN_ID,
    BUILTIN_ERASER_PLUGIN_ID,
]);

export type PluginCategory = "brush" | "eraser";
export type ShaderPreset = "pencil" | "stamp" | "eraser";

export interface PluginPaperGrainConfig {
    enabled: boolean;
    scale: number;
    min: number;
}

export interface PluginThresholdConfig {
    base: number;
    pressureScale: number;
    softness: number;
}

export interface PluginOpacityConfig {
    base: number;
    pressureScale: number;
}

export interface PluginShaderConfig {
    preset: ShaderPreset;
    paperGrain: PluginPaperGrainConfig;
    threshold: PluginThresholdConfig;
    opacity: PluginOpacityConfig;
    alphaTest: number;
}

export interface PluginSpacingConfig {
    min: number;
    sizeRatio: number;
}

export interface PluginJitterConfig {
    ratio: number;
    max?: number;
}

export type PluginRotationConfig =
    | "none"
    | "random"
    | { rangeRad: number };

export interface PluginGradeConfig {
    gamma: number;
    maxDensity: number;
    minSizeRatio: number;
}

export interface PluginStrokeConfig {
    sizeScale: number;
    minSize: number;
    pressureAffectsSize: boolean;
    pressureAffectsOpacity: boolean;
    spacing?: PluginSpacingConfig;
    jitter?: PluginJitterConfig;
    rotation: PluginRotationConfig;
    defaultGradeConfig: PluginGradeConfig;
}

export interface PluginTiltConfig {
    enabled: boolean;
    startAngleDeg: number;
    maxWidthScale: number;
    opacityScale: number;
}

export interface BrushPluginManifest {
    schemaVersion: 1;
    id: string;
    name: string;
    version: string;
    category: PluginCategory;
    defaultSize: number;
    supportsGrade: boolean;
    stamp?: string;
    shader: PluginShaderConfig;
    stroke: PluginStrokeConfig;
    tilt?: PluginTiltConfig;
}

export interface PluginSummary {
    id: string;
    name: string;
    version: string;
    category: PluginCategory;
    defaultSize: number;
    supportsGrade: boolean;
    isBuiltIn: boolean;
}

export interface LoadedPluginRecord {
    manifest: BrushPluginManifest;
    stampPngBytes: Uint8Array | null;
    isBuiltIn: boolean;
}

export interface PluginImportResult {
    ok: boolean;
    pluginId?: string;
    message?: string;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Checks whether an unknown value is a non-null plain record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads a finite number field from a record or throws a descriptive error.
 */
function readFiniteNumber(
    obj: Record<string, unknown>,
    key: string,
    min = -Infinity,
    max = Infinity,
): number {
    const val = obj[key];
    if (typeof val !== "number" || !Number.isFinite(val)) {
        throw new Error(`Invalid number field: ${key}`);
    }
    if (val < min || val > max) {
        throw new Error(`Field ${key} out of range [${min}, ${max}]`);
    }
    return val;
}

/**
 * Reads a non-empty string field from a record or throws a descriptive error.
 */
function readString(obj: Record<string, unknown>, key: string): string {
    const val = obj[key];
    if (typeof val !== "string" || val.trim().length === 0) {
        throw new Error(`Invalid string field: ${key}`);
    }
    return val.trim();
}

/**
 * Reads a boolean field from a record or throws a descriptive error.
 */
function readBoolean(obj: Record<string, unknown>, key: string): boolean {
    const val = obj[key];
    if (typeof val !== "boolean") {
        throw new Error(`Invalid boolean field: ${key}`);
    }
    return val;
}

/**
 * Validates and normalizes an untrusted manifest JSON object into a BrushPluginManifest.
 */
export function parseBrushPluginManifest(raw: unknown): BrushPluginManifest {
    if (!isRecord(raw)) {
        throw new Error("manifest.json must be a JSON object");
    }

    const schemaVersion = raw.schemaVersion;
    if (schemaVersion !== 1) {
        throw new Error(`Unsupported schemaVersion: ${String(schemaVersion)}`);
    }

    const id = readString(raw, "id");
    if (!VALID_ID_REGEX.test(id)) {
        throw new Error(
            "Plugin id must match ^[a-zA-Z0-9_-]{1,64}$",
        );
    }

    const name = readString(raw, "name");
    const version = readString(raw, "version");
    const category = raw.category;
    if (category !== "brush" && category !== "eraser") {
        throw new Error(`Invalid category: ${String(category)}`);
    }

    const defaultSize = readFiniteNumber(raw, "defaultSize", 1, 200);
    const supportsGrade = readBoolean(raw, "supportsGrade");

    let stamp: string | undefined;
    if (raw.stamp !== undefined) {
        const stampPath = readString(raw, "stamp").replace(/^\.\//, "");
        if (
            stampPath.includes("..") ||
            stampPath.startsWith("/") ||
            stampPath.includes("\\")
        ) {
            throw new Error(`Invalid stamp path: ${stampPath}`);
        }
        stamp = stampPath;
    }

    if (!isRecord(raw.shader)) {
        throw new Error("Missing or invalid shader config");
    }
    const preset = raw.shader.preset;
    if (preset !== "pencil" && preset !== "stamp" && preset !== "eraser") {
        throw new Error(`Invalid shader.preset: ${String(preset)}`);
    }

    const paperGrainRaw = isRecord(raw.shader.paperGrain)
        ? raw.shader.paperGrain
        : { enabled: false, scale: 1.0, min: 1.0 };
    const paperGrain: PluginPaperGrainConfig = {
        enabled: readBoolean(paperGrainRaw, "enabled"),
        scale: readFiniteNumber(paperGrainRaw, "scale", 0.01, 100),
        min: readFiniteNumber(paperGrainRaw, "min", 0, 1),
    };

    if (!isRecord(raw.shader.threshold)) {
        throw new Error("Missing or invalid shader.threshold");
    }
    const threshold: PluginThresholdConfig = {
        base: readFiniteNumber(raw.shader.threshold, "base", 0, 2),
        pressureScale: readFiniteNumber(
            raw.shader.threshold,
            "pressureScale",
            0,
            2,
        ),
        softness: readFiniteNumber(raw.shader.threshold, "softness", 0.001, 1),
    };

    if (!isRecord(raw.shader.opacity)) {
        throw new Error("Missing or invalid shader.opacity");
    }
    const opacity: PluginOpacityConfig = {
        base: readFiniteNumber(raw.shader.opacity, "base", 0, 1),
        pressureScale: readFiniteNumber(
            raw.shader.opacity,
            "pressureScale",
            0,
            1,
        ),
    };

    const alphaTest = readFiniteNumber(raw.shader, "alphaTest", 0, 1);

    if (!isRecord(raw.stroke)) {
        throw new Error("Missing or invalid stroke config");
    }
    const sizeScale = readFiniteNumber(raw.stroke, "sizeScale", 0.05, 10);
    const minSize = readFiniteNumber(raw.stroke, "minSize", 0.5, 200);
    const pressureAffectsSize = readBoolean(raw.stroke, "pressureAffectsSize");
    const pressureAffectsOpacity = readBoolean(
        raw.stroke,
        "pressureAffectsOpacity",
    );

    let spacing: PluginSpacingConfig | undefined;
    if (raw.stroke.spacing !== undefined) {
        if (!isRecord(raw.stroke.spacing)) {
            throw new Error("Invalid stroke.spacing");
        }
        spacing = {
            min: readFiniteNumber(raw.stroke.spacing, "min", 0.1, 200),
            sizeRatio: readFiniteNumber(
                raw.stroke.spacing,
                "sizeRatio",
                0.01,
                10,
            ),
        };
    }

    let jitter: PluginJitterConfig | undefined;
    if (raw.stroke.jitter !== undefined) {
        if (!isRecord(raw.stroke.jitter)) {
            throw new Error("Invalid stroke.jitter");
        }
        jitter = {
            ratio: readFiniteNumber(raw.stroke.jitter, "ratio", 0, 5),
            ...(raw.stroke.jitter.max !== undefined
                ? {
                      max: readFiniteNumber(
                          raw.stroke.jitter,
                          "max",
                          0,
                          200,
                      ),
                  }
                : {}),
        };
    }

    let rotation: PluginRotationConfig;
    const rotRaw = raw.stroke.rotation;
    if (rotRaw === "none" || rotRaw === "random") {
        rotation = rotRaw;
    } else if (isRecord(rotRaw)) {
        rotation = {
            rangeRad: readFiniteNumber(rotRaw, "rangeRad", 0, Math.PI * 2),
        };
    } else {
        throw new Error("Invalid stroke.rotation");
    }

    const gradeRaw = isRecord(raw.stroke.defaultGradeConfig)
        ? raw.stroke.defaultGradeConfig
        : { gamma: 0.85, maxDensity: 0.8, minSizeRatio: 0.4 };
    const defaultGradeConfig: PluginGradeConfig = {
        gamma: readFiniteNumber(gradeRaw, "gamma", 0.05, 5),
        maxDensity: readFiniteNumber(gradeRaw, "maxDensity", 0.05, 1),
        minSizeRatio: readFiniteNumber(gradeRaw, "minSizeRatio", 0.05, 1),
    };

    let tilt: PluginTiltConfig | undefined;
    if (raw.tilt !== undefined) {
        if (!isRecord(raw.tilt)) {
            throw new Error("Invalid tilt config");
        }
        tilt = {
            enabled: readBoolean(raw.tilt, "enabled"),
            startAngleDeg: readFiniteNumber(raw.tilt, "startAngleDeg", 0, 85),
            maxWidthScale: readFiniteNumber(raw.tilt, "maxWidthScale", 1, 6),
            opacityScale: readFiniteNumber(raw.tilt, "opacityScale", 0.1, 1),
        };
    }

    return {
        schemaVersion: 1,
        id,
        name,
        version,
        category,
        defaultSize,
        supportsGrade,
        stamp,
        shader: {
            preset,
            paperGrain,
            threshold,
            opacity,
            alphaTest,
        },
        stroke: {
            sizeScale,
            minSize,
            pressureAffectsSize,
            pressureAffectsOpacity,
            spacing,
            jitter,
            rotation,
            defaultGradeConfig,
        },
        ...(tilt ? { tilt } : {}),
    };
}
