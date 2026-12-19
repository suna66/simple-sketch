# 📖 1. 概要

**Simple Sketch Book App**（`sketch-app`）は、ブラウザ上で自然な鉛筆の描き心地を再現することに特化した、ミニマルなスケッチブック SPA（Single Page Application）/ PWA です。

UI スレッドのブロッキングを防ぎ低遅延な描画を実現するため、**Three.js（`three/webgpu`）による描画エンジン全体を Web Worker 内の `OffscreenCanvas` 上で実行する**設計を採用しています。

---

## ✨ 主な機能

| カテゴリ | 機能 | 実装箇所 |
| :--- | :--- | :--- |
| **描画ツール・プラグイン** | `manifest.json` + 単色マスク PNG 駆動の汎用 `PluginMaterial` による鉛筆描画（ビルトイン ID: `000000`、6段階硬度 `2H`–`4B`）および ZIP 外部プラグイン取り込み・OPFS 永続化 | `sketch-app/src/worker/materials/PluginMaterial.ts`, `sketch-app/src/worker/plugins/` |
| **消しゴム** | `CustomBlending` によるアルファ減算消去（ビルトイン ID: `999999`、レイヤー透明度を保持） | `sketch-app/plugins/builtin-eraser/manifest.json` |
| **高頻度入力・ジェスチャー** | `BrushEvent` による `PointerEvent.getCoalescedEvents()`、2本指ピンチ/パン/回転（`cancelStroke` 連動）、3本指タップ Undo、スタイラスパームリジェクション | `sketch-app/src/components/canvas/BrushEvent.ts:4-321` |
| **背景用紙** | 無地（`plain`）・方眼（`grid`）・罫線（`ruled`）のリアルタイム切り替え | `sketch-app/src/worker/papers/PaperMaterial.ts:16-240` |
| **ビュー操作** | 起動時の画面高さフィット自動ズーム、カーソル中心ズーム、パン（`Space` + ドラッグ / 中ボタン / 2本指）、15°単位回転、水平反転、リセット | `sketch-app/src/worker/brush/ViewTransformController.ts:8-192` |
| **履歴管理** | `256×256` タイル差分 + RLE 圧縮によるメモリ効率の高い Undo / Redo（最大50手 / 256MiB）と `revertStroke()` による即座のストローク取消 | `sketch-app/src/worker/brush/TileHistoryManager.ts:10-335` |
| **OPFS 自動保存・プロジェクト** | 1.5秒デバウンス自動保存（`visibilitychange` / `pagehide` 即時保存）、起動時自動復元（`state.json`）、`160px` 間引きサムネイル、`Projects` モーダル、右上 `Saved` トースト | `sketch-app/src/worker/storage/dataFile.ts`, `sketch-app/src/components/toolbar/Projects.tsx` |
| **マルチレイヤー** | 最大 16 枚の透明レイヤー管理（追加・選択・削除・順番入替・表示/非表示切替・不透明度調整）、右上 `LayerPanel` ポップアップ、OPFS v2 永続化 | `sketch-app/src/worker/brush/LayerManager.ts`, `sketch-app/src/components/layer-panel/LayerPanel.tsx` |
| **エクスポート** | PNG（用紙・全可視レイヤー合成）およびマルチレイヤー PSD（`Paper` + 各レイヤー）書き出し | `sketch-app/src/worker/storage/dataFile.ts` |
| **PWA・E2E テスト** | `vite-plugin-pwa` によるオフラインキャッシュと `test/` 配下の Playwright 機能別 E2E テスト | `sketch-app/vite.config.ts:10-42`, `test/specs/` |

---

## 🛠️ 技術スタック

```mermaid
graph LR
    subgraph Frontend ["メインスレッド (UI / 入力)"]
        React["React 19 + TypeScript"]
        TW["Tailwind CSS v4 + daisyUI v5"]
        Icons["react-icons"]
    end

    subgraph Worker ["Web Worker スレッド (描画エンジン)"]
        Three["Three.js (three/webgpu WebGPURenderer)"]
        TSL["Three.js Shading Language (TSL)"]
        PSD["ag-psd (PSD 書き出し)"]
    end

    subgraph Build ["ビルド & PWA"]
        Vite["Vite 8 + pnpm"]
        PWA["vite-plugin-pwa (Workbox)"]
    end

    Frontend -- "OffscreenCanvas / Transferable Float32Array" --> Worker
    Worker -- "viewChanged / historyChanged / Blob" --> Frontend
```

- **フロントエンド**: React 19.3.1, TypeScript (~7.0.2), Tailwind CSS v4, daisyUI v5, `react-icons` (`sketch-app/package.json:12-39`)
- **グラフィックス**: Three.js (`three/webgpu` `WebGPURenderer` + `OrthographicCamera` + `OffscreenCanvas`) (`sketch-app/src/worker/brush/BrushEngine.ts:79-109`)
- **データ出力**: `ag-psd`（Clip Studio Paint 互換のマルチレイヤー PSD 生成） (`sketch-app/src/worker/storage/dataFile.ts`)
- **ビルド / ツールチェーン**: Vite 8, `pnpm`, ESLint, `terser`, `vite-plugin-pwa` (`sketch-app/package.json:6-11`)

---

## 📚 関連ドキュメント

- [🚀 2. クイックスタート](./02-quick-start.md) — 開発環境のセットアップとビルド手順
- [🏗️ 3. アーキテクチャ](./03-architecture.md) — スレッド境界とレンダリングパイプライン
- [📁 4. ディレクトリ構造](./04-directory-structure.md) — モジュール構成と責務一覧
