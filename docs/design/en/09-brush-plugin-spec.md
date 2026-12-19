# 🧩 9. Brush Plugin & `manifest.json` Specification

This document defines the package format, `manifest.json` schema, monochrome PNG mask rules, and validation constraints for brush and eraser plugins (`schemaVersion: 1`).

---

## 📦 ZIP Package Structure

A plugin is distributed as a `.zip` archive containing a root `manifest.json` and an optional monochrome PNG stamp mask:

```text
my-brush-plugin.zip
├── manifest.json   # Required: plugin metadata, shader preset, and stroke behavior
└── stamp.png       # Optional: monochrome mask PNG (path referenced by manifest.stamp)
```

### Archive & Security Limits (`sketch-app/src/worker/plugins/PluginArchive.ts`)

| Constraint | Limit / Rule |
| :--- | :--- |
| Max archive / uncompressed total size | `10 MB` (`10 * 1024 * 1024` bytes) |
| Max entry count in ZIP | `32` entries |
| Path traversal protection | Rejects entries containing `..`, `\`, leading `/`, or `\0` |
| Stamp image format & size | Valid PNG signature (`89 50 4E 47 ...`), max `1024 × 1024` px |
| Built-in ID protection | External ZIPs cannot use reserved built-in IDs (`000000`, `999999`) |
| Duplicate external ID | Overwrites existing external plugin in OPFS (`/plugins/<id>/`) using Safari-safe `writeBinaryFile` and disposes cached GPU material |
| Mobile OPFS resilience | Requests `navigator.storage.persist()` on startup/save, loads external `stamp.png` lazily from OPFS on first use, and provides offline fallback manifests for built-in tools |

---

## 📄 `manifest.json` Schema (`sketch-app/src/worker/plugins/types.ts`)

### Top-Level Fields

| Field | Type | Required | Range / Constraint | Description |
| :--- | :--- | :--- | :--- | :--- |
| `schemaVersion` | `number` | Yes | Must be `1` | Plugin manifest schema version |
| `id` | `string` | Yes | `^[a-zA-Z0-9_-]{1,64}$` | Unique plugin identifier (`000000` and `999999` are reserved for built-ins) |
| `name` | `string` | Yes | Non-empty string | Display name shown in the `BrushMaterial` popover and `Plugins` tab |
| `version` | `string` | Yes | Non-empty string | Semantic version string (e.g. `"1.0.0"`) |
| `category` | `"brush" \| "eraser"` | Yes | `"brush"` or `"eraser"` | Tool category (`brush` uses color picker; `eraser` subtracts alpha) |
| `defaultSize` | `number` | Yes | `1` – `200` | Initial brush diameter in pixels |
| `supportsGrade` | `boolean` | Yes | `true` or `false` | Enables the `2H`–`4B` hardness grade cycle button in `BrushMaterial` when `true` |
| `stamp` | `string` | No | Safe relative path | Path to PNG mask inside the ZIP; omit for procedural radial falloff |
| `shader` | `object` | Yes | See `shader` below | TSL material preset and alpha/threshold parameters |
| `stroke` | `object` | Yes | See `stroke` below | Stamp interpolation, spacing, jitter, rotation, and pressure curve |
| `tilt` | `object` | No | Disabled when omitted | Optional stylus tilt shading config (`DES-PLUGIN-002`, `schemaVersion: 1` compatible) |

---

### `shader` Object

| Field | Type | Required | Range / Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `preset` | `"pencil" \| "stamp" \| "eraser"` | Yes | — | `"pencil"` / `"stamp"` render with `colorUniform`; `"eraser"` uses `CustomBlending` (`ZeroFactor`, `OneMinusSrcAlphaFactor`) |
| `paperGrain` | `object` | No | `{ enabled: false, scale: 1.0, min: 1.0 }` | World-space (`positionWorld.xy`) procedural paper tooth multiplier |
| `paperGrain.enabled` | `boolean` | Yes* | — | Multiplies mask density by paper tooth hash when `true` |
| `paperGrain.scale` | `number` | Yes* | `0.01` – `100` | Spatial frequency of paper grain cells (e.g. `1.2`) |
| `paperGrain.min` | `number` | Yes* | `0` – `1` | Minimum paper grain floor (`mix(min, 1.0, hash)`) |
| `threshold` | `object` | Yes | — | Pressure-driven `smoothstep` edge threshold |
| `threshold.base` | `number` | Yes | `0` – `2` | Base threshold at zero pressure |
| `threshold.pressureScale` | `number` | Yes | `0` – `2` | Amount subtracted from `base` as `aPressure` increases (`base - vPressure * pressureScale`) |
| `threshold.softness` | `number` | Yes | `0.001` – `1` | Half-width of `smoothstep(t - softness, t + softness, density)` |
| `opacity` | `object` | Yes | — | Per-stamp opacity multiplier |
| `opacity.base` | `number` | Yes | `0` – `1` | Base opacity at zero pressure |
| `opacity.pressureScale` | `number` | Yes | `0` – `1` | Added opacity scaled by `aPressure` (`base + vPressure * pressureScale`) |
| `alphaTest` | `number` | Yes | `0` – `1` | Fragment discard threshold passed to `MeshBasicNodeMaterial` |

\*Required when `paperGrain` object is provided.

---

### `stroke` Object

| Field | Type | Required | Range / Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `sizeScale` | `number` | Yes | `0.05` – `10` | Multiplier applied to `toolSize` (e.g. `1.0`, or `1.35` for stipple stamps) |
| `minSize` | `number` | Yes | `0.5` – `200` | Minimum stamp diameter in pixels |
| `pressureAffectsSize` | `boolean` | Yes | — | Scales stamp diameter by pressure when `true`; constant size when `false` |
| `pressureAffectsOpacity` | `boolean` | Yes | — | Scales stamp `aPressure` (`density`) by pressure when `true`; `1.0` when `false` |
| `spacing` | `object` | No | 1 px interpolation | Optional distance accumulator between stamps |
| `spacing.min` | `number` | Yes* | `0.1` – `200` | Minimum step interval in pixels |
| `spacing.sizeRatio` | `number` | Yes* | `0.01` – `10` | Interval proportional to stamp size (`Math.max(min, size * sizeRatio)`) |
| `jitter` | `object` | No | No jitter | Random positional offset per stamp |
| `jitter.ratio` | `number` | Yes* | `0` – `5` | Jitter amplitude as `size * ratio` |
| `jitter.max` | `number` | No | `0` – `200` | Optional upper cap in pixels (e.g. `1.5`) |
| `rotation` | `"none" \| "random" \| { rangeRad: number }` | Yes | — | `"none"` (`0`), `"random"` (`0`–`2π`), or `{ rangeRad }` (`±rangeRad / 2`, `0`–`2π`) |
| `defaultGradeConfig` | `object` | No | `{ gamma: 0.85, maxDensity: 0.8, minSizeRatio: 0.4 }` | Fallback pressure curve used when `supportsGrade` is `false` |
| `defaultGradeConfig.gamma` | `number` | Yes* | `0.05` – `5` | Power curve exponent (`Math.pow(rawPressure, gamma)`) |
| `defaultGradeConfig.maxDensity` | `number` | Yes* | `0.05` – `1` | Maximum `aPressure` multiplier |
| `defaultGradeConfig.minSizeRatio` | `number` | Yes* | `0.05` – `1` | Minimum diameter ratio at zero pressure |

---

### `tilt` Object (Optional, `DES-PLUGIN-002`)

| Field | Type | Required | Range / Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | Yes* | `false` when `tilt` omitted | Enables anisotropic tilt shading when `true` |
| `startAngleDeg` | `number` | Yes* | `0` – `85` (built-in pencil: `22`) | Tilt angle (degrees) where width/opacity interpolation starts |
| `maxWidthScale` | `number` | Yes* | `1.0` – `6.0` (built-in pencil: `2.8`) | Maximum major-axis width multiplier (rendered major axis capped at `200px`) |
| `opacityScale` | `number` | Yes* | `0.1` – `1.0` (built-in pencil: `0.65`) | Minimum opacity/density multiplier at full tilt (`75°`), naturally emphasizing paper grain |

---

## 🖼️ Monochrome Mask PNG Rules (`decodeMaskPng`)

`PluginMaterial` (`sketch-app/src/worker/materials/PluginMaterial.ts`) converts the stamp PNG into a grayscale `THREE.DataTexture`:

- **Transparent PNG** (any pixel has `alpha < 255`): uses the **alpha channel** directly as the mask intensity (`0` = transparent, `255` = full stroke), allowing black or white artwork on transparent backgrounds.
- **Opaque PNG** (all pixels have `alpha === 255`): computes **luminance** (`0.299 * R + 0.587 * G + 0.114 * B`) as the mask intensity (black background `0`, white stamp `255`).
- The active brush color is always supplied by the color picker (`colorUniform`); full-color PNG stamps are not used.

---

## 📋 Example Manifests

### Built-in Pencil (`sketch-app/plugins/builtin-pencil/manifest.json`)

```json
{
    "schemaVersion": 1,
    "id": "000000",
    "name": "Pencil",
    "version": "1.0.0",
    "category": "brush",
    "defaultSize": 4,
    "supportsGrade": true,
    "stamp": "stamp.png",
    "shader": {
        "preset": "pencil",
        "paperGrain": { "enabled": true, "scale": 1.2, "min": 0.45 },
        "threshold": { "base": 1.0, "pressureScale": 0.85, "softness": 0.15 },
        "opacity": { "base": 0.25, "pressureScale": 0.45 },
        "alphaTest": 0.01
    },
    "stroke": {
        "sizeScale": 1.0,
        "minSize": 1.0,
        "pressureAffectsSize": true,
        "pressureAffectsOpacity": true,
        "jitter": { "ratio": 0.08, "max": 1.5 },
        "rotation": "random",
        "defaultGradeConfig": { "gamma": 0.85, "maxDensity": 0.8, "minSizeRatio": 0.4 }
    },
    "tilt": {
        "enabled": true,
        "startAngleDeg": 22,
        "maxWidthScale": 2.8,
        "opacityScale": 0.65
    }
}
```

### Sample External Stamp Brush (`sketch-app/plugins/sample-tattoo-dot/manifest.json`)

```json
{
    "schemaVersion": 1,
    "id": "sample-tattoo-dot",
    "name": "Tattoo Dot",
    "version": "1.0.0",
    "category": "brush",
    "defaultSize": 4,
    "supportsGrade": true,
    "stamp": "stamp.png",
    "shader": {
        "preset": "stamp",
        "paperGrain": { "enabled": false, "scale": 1.0, "min": 1.0 },
        "threshold": { "base": 0.55, "pressureScale": 0.35, "softness": 0.12 },
        "opacity": { "base": 0.65, "pressureScale": 0.35 },
        "alphaTest": 0.02
    },
    "stroke": {
        "sizeScale": 1.35,
        "minSize": 6.0,
        "pressureAffectsSize": true,
        "pressureAffectsOpacity": true,
        "spacing": { "min": 3.0, "sizeRatio": 0.55 },
        "jitter": { "ratio": 0.16 },
        "rotation": { "rangeRad": 0.4 },
        "defaultGradeConfig": { "gamma": 0.85, "maxDensity": 0.8, "minSizeRatio": 0.4 }
    }
}
```

---

## 🛠️ Packaging Built-in & Sample Plugins

Run `pnpm --dir sketch-app build:plugins` (invoked automatically by `dev` and `build`) to run `sketch-app/scripts/build-plugins.mjs`, which packages (output directories are gitignored as build artifacts):
- `sketch-app/plugins/builtin-pencil/` → `sketch-app/public/plugin/builtin-pencil.zip`
- `sketch-app/plugins/builtin-eraser/` → `sketch-app/public/plugin/builtin-eraser.zip`
- `sketch-app/plugins/sample-tattoo-dot/` → `sketch-app/plugins/dist/sample-tattoo-dot.zip`

---

## 📚 Related Documentation

- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md)
- [📡 8. Worker Protocol](./08-worker-protocol.md)
