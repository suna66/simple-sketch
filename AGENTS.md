# AGENTS.md

## 1. Project Overview

This project is a Single Page Application (SPA) sketching tool that renders realistic pencil-style strokes in the browser.
To prevent UI thread blocking and achieve low-latency drawing, **the entire Three.js illustration editor engine runs inside a Web Worker thread via `OffscreenCanvas`**.

Design documents and specifications are maintained in `docs/`. Always review relevant files in `docs/` before implementing new features or modifying core architecture.

---

## 2. Tech Stack & Development Environment

- **Application Root**: `sketch-app/`
- **Package Manager**: `pnpm` (run all commands inside `sketch-app/` or via `pnpm --dir sketch-app`; do not generate `npm` or `yarn` lockfiles)
- **Build Tool / Framework**: Vite + React + TypeScript (`strict: true`)
- **Styling**: Tailwind CSS
- **State Management**: Jotai (UI state and active tool settings)
- **Validation / Schema Definition**: Zod (inter-thread message validation and persisted data schemas)
- **Graphics Engine**: Three.js (`three/webgpu` `WebGPURenderer` with `OrthographicCamera` via `OffscreenCanvas`)

---

## 3. Repository Structure

The repository separates design documentation (`docs/`) from the application workspace (`sketch-app/`):

```text
<project-root>/
├── AGENTS.md          # AI agent guidelines (this file)
├── docs/              # Architecture docs, specifications, and design notes
└── sketch-app/        # Main SPA workspace
    ├── public/        # Static public files (favicons, icons)
    └── src/           # Application source code (UI components and Web Worker engine)
```

### Thread Boundary Rules (Strictly Enforced)

1. **No DOM Access in Worker Code**: Never reference `window`, `document`, `HTMLElement`, or any DOM APIs inside Worker-scoped modules (`src/worker/`). Only use `self` (`DedicatedWorkerGlobalScope`) and `OffscreenCanvas`.
2. **No Direct Three.js Imports in UI Components**: React UI modules (`src/components/`) must never import `three` or `three/webgpu`. All rendering commands and viewport updates must be dispatched via `postMessage` to the Worker.
3. **Use Transferable Objects**: When passing coordinate buffers (`Float32Array`) or pixel data (`ArrayBuffer`) between the main thread and Worker, include them in the `transfer` list to avoid structured-clone overhead.

---

## 4. Coding Conventions (TypeScript / React)

- **Indentation**: 4 spaces (no 2-space indentation or tabs).
- **Import Paths**: Use absolute imports relative to `src` (e.g., `@/...`) when configured in `tsconfig.app.json` and `vite.config.ts`. Avoid deep relative paths (`../../`).
- **Zero `any` Policy**: Never use the `any` type. Type external inputs, OPFS handles, and `MessageEvent.data` payloads as `unknown` and validate them with type guards or Zod schemas.
- **Explicit GPU Resource Disposal**: Always call `.dispose()` when recreating or destroying Three.js `BufferGeometry`, `Material`, `Texture`, or `RenderTarget` instances to prevent GPU memory leaks.

---

## 5. Illustration Engine Architecture Guidelines

### 5.1 Input Pipeline & Coordinate Transforms

- Capture pointer coordinates, `pressure`, `tiltX`, and `tiltY` on the main thread using `PointerEvent` (preferring `pointerrawupdate` where supported) and forward them to the Worker.
- Keep viewport coordinate transformations (zoom, pan, horizontal/vertical flip, and canvas rotation) centralized so cursor overlays and canvas strokes stay aligned across window resizes.
- Queue incoming stamp data and interpolate strokes smoothly before rendering.

### 5.2 Renderer, Pencil Shader & Layer Baking

- Initialize `WebGPURenderer` asynchronously (`await renderer.init()`) inside the Worker before starting `setAnimationLoop`.
- Implement pencil texture using custom shaders that combine procedural/sampled paper grain with pressure- and tilt-driven anisotropic grain.
- Batch active stroke stamps using `InstancedMesh` during drawing, then bake completed strokes (`pointerup`) into the active layer's `RenderTarget` so draw calls remain bounded.
- Implement the eraser tool using alpha-subtraction blending onto the layer `RenderTarget` rather than painting over with background color, preserving layer transparency.

### 5.3 Undo / Redo & Persistence

- Manage Undo/Redo by capturing only dirty `256x256` tile diffs rather than full-canvas snapshots.
- Handle background OPFS auto-save/restore and image exports (PNG/PSD) inside the Worker thread.

---

## 6. Build & Verification Commands

Run all verification commands against `sketch-app/` before finishing any task:

```bash
# Type-check (catches `any` usage and Main/Worker type mismatches)
pnpm --dir sketch-app tsc --noEmit

# Run linter
pnpm --dir sketch-app lint

# Run unit tests
pnpm --dir sketch-app test

# Production build (verifies Worker bundling and asset resolution)
pnpm --dir sketch-app build
```

---

## 7. AI Agent Workflow Rules

- **Consult `docs/` First**: Check `docs/` for existing specifications, data formats, or design decisions before altering architecture.
- **Minimal Diffs**: Do not refactor, reformat, or modify files unrelated to the requested feature or bug fix.
- **Protocol-First Changes**: When adding or modifying Worker messages, update the message type definitions and validation schemas first, then update the main-thread sender and Worker receiver.
- **Completion Summary**: Upon finishing a task, briefly list modified files and report the results of `pnpm --dir sketch-app tsc --noEmit` and `pnpm --dir sketch-app build`.

## 8. Updating CHANGELOG.md

- **Mandatory Update**: Every task that modifies repository files MUST include a one-line entry in `CHANGELOG.md`.
- **Placement**: Add the entry at the top of the `## [Unreleased]` section (create the section if it does not exist).
- **Format**: `- YYYY-MM-DD: <Imperative verb> <concise summary> (<scope or target>)`
    - Example: `- 2026-11-29: Add Web Worker file search handler (src/worker/fs.ts)`
- **Constraints**:
    - Write strictly **one line** per logical change.
    - Consolidate related edits within the same task into a single line rather than listing every touched file.
    - Do not run `git commit` or bump version numbers; only edit `CHANGELOG.md`.
