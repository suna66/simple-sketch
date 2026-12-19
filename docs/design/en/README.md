# 🎨 Simple Sketch Book App Wiki

> **Note**: This wiki is auto-generated from source code analysis under `sketch-app/src/`. Please refer to the source files directly for the latest authoritative implementation details.

---

## 📚 Table of Contents

- [📖 1. Overview](./01-overview.md) — Project overview, key features, and tech stack
- [🚀 2. Quick Start](./02-quick-start.md) — Setup, build/dev commands, and PWA configuration
- [🏗️ 3. Architecture](./03-architecture.md) — Thread boundaries, two-stage rendering pipeline, and GPU task serialization
- [📁 4. Directory Structure](./04-directory-structure.md) — Repository layout and module overview
- [🖥️ 5. UI Components](./05-ui-components.md) — `ThreeView`, input pipeline, `BrushCursor`, and toolbar
- [🖌️ 6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md) — `BrushEngine`, `StrokeQueue`, `ViewTransformController`, and TSL materials
- [💾 7. History & Persistence](./07-history-and-persistence.md) — `TileHistoryManager`, RLE compression, PNG/PSD export, and OPFS format
- [📡 8. Worker Protocol](./08-worker-protocol.md) — `WorkerInMessage` / `WorkerOutMessage` and `Float32Array` spec
- [🧩 9. Brush Plugin Spec](./09-brush-plugin-spec.md) — ZIP package format, `manifest.json` schema, and monochrome PNG mask rules

---

## 🧭 Navigation Guide

- **Getting the big picture**: [1. Overview](./01-overview.md) → [3. Architecture](./03-architecture.md)
- **Setup & build commands**: [2. Quick Start](./02-quick-start.md)
- **Modifying rendering or shaders**: [6. Brush Engine & Shaders](./06-brush-engine-and-shaders.md) → [8. Worker Protocol](./08-worker-protocol.md)
- **Modifying UI or shortcuts**: [5. UI Components](./05-ui-components.md)
