# 🚀 2. Quick Start

This page describes how to set up the development environment, run the dev server, perform type-checking/linting/production builds, and configure PWA support.

---

## 📋 Prerequisites

- **Node.js**: LTS version supporting ES2023
- **pnpm**: Package manager (run commands inside `sketch-app/`; do not generate `npm` or `yarn` lockfiles)
- **Browser**: Modern browser supporting WebGPU (or Three.js WebGL fallback) and `OffscreenCanvas`

---

## ⚡ Setup & Commands

All application commands run against the `sketch-app/` workspace (`sketch-app/package.json:6-11`).

```bash
# Install dependencies
pnpm --dir sketch-app install

# Start development server (HMR & PWA devOptions enabled)
pnpm --dir sketch-app dev

# Run TypeScript type check (detects `any` usage and Main/Worker type mismatches)
pnpm --dir sketch-app tsc --noEmit

# Run ESLint
pnpm --dir sketch-app lint

# Production build (tsc -b && vite build, with Terser dropping console/debugger)
pnpm --dir sketch-app build

# Preview production build locally
pnpm --dir sketch-app preview
```

---

## ⚙️ Vite / TypeScript / PWA Configuration

### Strict TypeScript Settings

`sketch-app/tsconfig.app.json:1-25` enforces strict compiler options:

```json
// sketch-app/tsconfig.app.json:15-22
{
  "compilerOptions": {
    "noEmit": true,
    "jsx": "react-jsx",
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "erasableSyntaxOnly": true,
    "noFallthroughCasesInSwitch": true
  }
}
```

### PWA & Production Optimization

`sketch-app/vite.config.ts:10-50` configures offline caching and standalone installation via `vite-plugin-pwa`:

- **Auto Update**: `registerType: "autoUpdate"` (`devOptions.enabled: true` for local testing)
- **Precache Globs**: `**/*.{js,css,html,ico,png,svg,woff2}` with `navigateFallback: "index.html"`
- **Manifest**: `Simple Sketch Book App` (`theme_color: "#222226"`, `display: "standalone"`)
- **Minification**: `build.minify: "terser"` with `drop_console: true` and `drop_debugger: true`

---

## 📚 Related Documentation

- [📖 1. Overview](./01-overview.md)
- [🏗️ 3. Architecture](./03-architecture.md)
