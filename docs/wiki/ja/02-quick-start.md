# 🚀 2. クイックスタート

本ページでは、開発環境のセットアップ、開発サーバーの起動、型チェック・Lint・本番ビルド手順および PWA 設定について解説します。

---

## 📋 前提条件

- **Node.js**: ES2023 対応の LTS バージョン
- **pnpm**: パッケージマネージャー（`sketch-app/` 配下で実行し、`npm` や `yarn` のロックファイルは生成しないでください）
- **対応ブラウザ**: WebGPU（または Three.js の WebGL フォールバック）および `OffscreenCanvas` をサポートするモダンブラウザ

---

## ⚡ セットアップとコマンド一覧

すべてのコマンドは `sketch-app/` ワークスペースに対して実行します（`sketch-app/package.json:6-11`）。

```bash
# 依存パッケージのインストール
pnpm --dir sketch-app install

# 開発サーバーの起動（HMR / PWA devOptions 有効）
pnpm --dir sketch-app dev

# TypeScript 型チェック（any 使用や Main/Worker 間の型不整合を検出）
pnpm --dir sketch-app tsc --noEmit

# ESLint の実行
pnpm --dir sketch-app lint

# 本番ビルド（tsc -b && vite build、Terser による console/debugger 除去を含む）
pnpm --dir sketch-app build

# 本番ビルドのローカルプレビュー
pnpm --dir sketch-app preview
```

---

## ⚙️ Vite / TypeScript / PWA 設定

### TypeScript 厳格設定

`sketch-app/tsconfig.app.json:1-25` では厳格な型チェックが有効化されています。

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

### PWA と本番ビルド最適化

`sketch-app/vite.config.ts:10-50` により、`vite-plugin-pwa` を用いたオフラインキャッシュとスタンドアロンインストールに対応しています。

- **自動更新**: `registerType: "autoUpdate"`（開発時にも `devOptions.enabled: true` で動作確認可能）
- **キャッシュ対象**: `**/*.{js,css,html,ico,png,svg,woff2}`（`navigateFallback: "index.html"`）
- **マニフェスト**: `Simple Sketch Book App`（`theme_color: "#222226"`、`display: "standalone"`）
- **難読化・最適化**: `build.minify: "terser"` により `drop_console: true` / `drop_debugger: true` を適用

---

## 📚 関連ドキュメント

- [📖 1. 概要](./01-overview.md)
- [🏗️ 3. アーキテクチャ](./03-architecture.md)
