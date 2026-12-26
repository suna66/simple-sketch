# Change Log

## [Unreleased]

- 2026-12-26: Compact top toolbar buttons/icons and LayerPanel button to match BrushCtrl side panel sizing (sketch-app/src/components)
- 2026-12-26: Add GitHub repository link to Help modal footer (sketch-app/src/components/toolbar/Help.tsx, test/specs/05-responsive-and-help.spec.ts)
- 2026-12-26: Add freehand Lasso selection & floating move tool (`L`/`Esc`), compact BrushCtrl panel, fix WebGL2 shadowTarget Y-flip in TileHistoryManager, update design docs, and add E2E tests [CHG-0004] (sketch-app, test/specs/11-lasso-move.spec.ts, docs/design, README.md)
- 2026-12-26: Update README for manual Save button, unsaved indicator, and full-layer reset (README.md)
- 2026-12-26: Reset all layers to a single blank Layer 1 and clear history on Clear Canvas (sketch-app/src/worker/brush/BrushEngine.ts, test/specs/07-layers.spec.ts)
- 2026-12-26: Pulse Save button background between blue and gray when project has unsaved changes (sketch-app/src, test/specs/06-autosave-and-projects.spec.ts)
- 2026-12-26: Replace OPFS autosave with manual toolbar Save button and cache blit texture in TileHistoryManager.copyFullTarget (sketch-app/src, test/specs)
- 2026-12-26: Add Procreate-style QuickShape hold-to-snap (line, circle/ellipse, triangle, rectangle) with live drag adjustment, fix WebGL multi-tile Undo Y-offset, and add E2E tests [CHG-0003] (sketch-app, test/specs/10-quick-shape.spec.ts, docs/design)

- 2026-12-26: Switch color picker from @uiw/react-color-sketch to react-color SketchPicker (sketch-app)

- 2026-12-26: Move plugins workspace to repository root with standalone build/copy scripts and copy built-in ZIPs to sketch-app/public/plugins (plugins, sketch-app, test, docs)

- 2026-12-20: Replace native color input with dark-themed @uiw/react-color-sketch popover picker and update E2E tests (sketch-app/src/components, test/specs)

## [Released]

- 2026-12-19: Implement stylus tilt shading with anisotropic width scaling, view-inverse tilt transform, optional manifest tilt config, and E2E test [CHG-0002] (sketch-app, test/specs/09-pencil-tilt.spec.ts)
- 2026-12-19: Add pencil tilt shading design updates (DES-INPUT-002, DES-BRUSH-002/003, DES-PLUGIN-002) and CHG-0002 change history (docs/design)
- 2026-12-19: Fix Zoom control turning dark in dark-scheme browsers like Brave by replacing daisyUI theme-dependent input class with explicit colors (sketch-app/src/components/toolbar/Zoom.tsx)
- 2026-12-19: Sync README, test README, and bilingual design docs with implemented multi-layer and mobile-resilient plugin architecture (README.md, test/README.md, docs/design)
- 2026-12-19: Improve mobile/Safari plugin support with cross-browser OPFS writes, lazy stamp loading, offline fallbacks, scrollable popovers, and OPFS eviction E2E test (sketch-app/src, test/specs/08-brush-plugins.spec.ts)
- 2026-12-14: Add ZIP-based brush/eraser plugin system with OPFS storage, built-in pencil/eraser plugins, UI management, and updated docs (sketch-app, test, docs/design, README.md)
- 2026-12-09: Replace invalid scroll-none class with overflow-hidden to prevent edge-hover scrollbars (sketch-app/src/App.tsx, ThreeView.tsx)
- 2026-12-09: Remove internal .spec path references from bilingual design docs (docs/design/en, docs/design/ja)
- 2026-12-09: Convert LayerPanel into top-right round button popup and remove toolbar ZoomReset button (sketch-app/src/components, test/specs)
- 2026-12-09: Implement multi-layer support, LayerPanel UI, multi-layer PNG/PSD export, and OPFS v2 persistence (sketch-app/src, test/specs/07-layers.spec.ts)
- 2026-12-09: Add design change history and implementation handoff documents for multi-layer support (docs/design)
- 2026-12-09: Update bilingual wiki design docs for planned multi-layer support (docs/wiki)
- 2026-12-09: Add multi-layer support design specification (docs/.spec/layer-support.md)
- 2026-12-06: Sync README and bilingual wiki paths with reorganized folders, hooks, and memory optimizations (README.md, docs/wiki)
- 2026-12-06: Fix GPU texture/geometry disposal leaks and reduce memory usage in RLE compression, project listing, thumbnails, and layerTarget (src/worker)
- 2026-12-06: Remove unused assets/Reload.tsx, unify file casing, and reorganize src into hooks, canvas, toolbar, brush-panel, common, and worker/storage (sketch-app/src)
- 2026-12-06: Refactor ThreeView useEffect into useSketchWorker, useKeyboardShortcuts, and useSaveToast hooks (src/components/view)
- 2026-12-06: Update README and bilingual wiki for OPFS autosave/projects, BrushEvent gestures, cancelStroke, and Playwright E2E suite (README.md, docs/wiki)
- 2026-12-06: Harden OPFS file writes (Safari sync handle compatibility, move fallback) and flush history before clearLayer (src/worker)
- 2026-12-06: Use reload/rotate icon for Clear Canvas button in BrushCtrl (src/components/navi/BrushCtrl.tsx)
- 2026-12-06: Move Projects button to the leftmost position in the top toolbar (src/components/view/ThreeView.tsx)
- 2026-12-06: Implement OPFS autosave/restore, Projects modal, top-right Toast, and BrushCtrl Clear button (sketch-app/src, test/)
- 2026-12-06: Ignore untracked local spec drafts under docs/.spec/ (.gitignore)
- 2026-12-06: Add Playwright feature-based E2E test suite and documentation (test/)
- 2026-12-06: Add missing English JSDoc comments across UI components and worker modules (sketch-app/src)
- 2026-12-06: Add cancelStroke worker event to revert active strokes on multi-touch gestures (src/worker/brush)
- 2026-12-05: Update README with pencil grades, paper backgrounds, dockable BrushCtrl, and wiki links (README.md)
- 2026-12-05: Update bilingual wiki documentation for BrushCtrl, pencil hardness grades, touch pressure, and startup auto-zoom (docs/wiki)
- 2026-11-30: Generate bilingual (en/ja) architecture and module design wiki documentation (docs/wiki)
- 2026-11-29: Align PWA includeAssets, manifest icons, and apple-touch-icon with public assets (sketch-app/vite.config.ts)
- 2026-11-29: Translate remaining Japanese source comments to English (src/worker)
- 2026-11-29: Compact toolbar into single row on tablets with brush-size, view, and export popovers (src/components/navi)
- 2026-11-29: Add paper background selector menu for plain, grid, and ruled modes (src/components/navi/Paper.tsx)
- 2026-11-29: Create project overview documentation (README.md)
- 2026-11-29: Add Help button and keyboard shortcuts modal dialog (src/components/navi/Help.tsx)
- 2026-11-29: Add 192x192 and 512x512 PWA PNG icons (sketch-app/public)
- 2026-11-29: Redesign favicon and SVG icon sprite for pencil sketchbook app (sketch-app/public)
- 2026-11-28: first commit.
