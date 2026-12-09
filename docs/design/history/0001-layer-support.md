# CHG-0001 マルチレイヤー対応に伴う設計ドキュメント更新

- Approval: 承認済み（2026-12-09、ユーザー指示により `docs/wiki/ja/` および `docs/wiki/en/` の両方を更新・未実装注記・表示トグル追加・`BrushCtrl` 右配置時の `LayerPanel` 左側表示を確定）
- Rationale: `docs/.spec/layer-support.md` に定義されたマルチレイヤー機能（レイヤー追加・選択・削除・順番入替・表示/非表示・透明度調整・PNG/PSD 出力・OPFS v2 永続化）を既存の設計 Wiki（`docs/wiki/`）へ反映し、実装エージェント向けの設計根拠と変更点を明確化するため。
- Specification references: `docs/.spec/layer-support.md`（セクション 1〜10）
- Affected design IDs and paths:
  - `docs/wiki/ja/01-overview.md` / `docs/wiki/en/01-overview.md`
  - `docs/wiki/ja/03-architecture.md` / `docs/wiki/en/03-architecture.md`
  - `docs/wiki/ja/04-directory-structure.md` / `docs/wiki/en/04-directory-structure.md`
  - `docs/wiki/ja/05-ui-components.md` / `docs/wiki/en/05-ui-components.md`
  - `docs/wiki/ja/06-brush-engine-and-shaders.md` / `docs/wiki/en/06-brush-engine-and-shaders.md`
  - `docs/wiki/ja/07-history-and-persistence.md` / `docs/wiki/en/07-history-and-persistence.md`
  - `docs/wiki/ja/08-worker-protocol.md` / `docs/wiki/en/08-worker-protocol.md`

## Before and after

| 領域 | 変更前（現行実装・単一レイヤー） | 変更後（マルチレイヤー設計・Planned） |
| :--- | :--- | :--- |
| **全体概要 (`01-overview`)** | 単一レイヤー描画、`Paper` + `Sketch` 2レイヤー PSD | 最大 16 枚の透明レイヤー管理、表示/非表示・透明度・OPFS v2・全レイヤー出力を追加（未実装注記付き） |
| **アーキテクチャ (`03-architecture`)** | 単一 `layerTarget` と `layerPlane`（`z = 0`） | `LayerManager` が複数 `RenderTarget` と `displayMesh`（`renderOrder = index + 1`、`opacityNode = uniform(meta.opacity)`、`visible`）を管理 |
| **モジュール構成 (`04-directory-structure`)** | `BrushCtrl` + `BrushEngine` 構成 | UI に `components/layer-panel/LayerPanel.tsx`、Worker に `worker/brush/LayerManager.ts` を追加 |
| **UI 設計 (`05-ui-components`)** | 上部ツールバー + 左右切替 `BrushCtrl` + `Toast` | 折りたたみ可能な `LayerPanel` を追加（原則右側、`BrushCtrl` が右ドッキング時は**左側**へ配置し干渉回避）。追加 `+`、透明度スライダー、逆順リスト（選択・目アイコン表示切替・`↑`/`↓` 入替・削除） |
| **描画エンジン (`06-brush-engine-and-shaders`)** | `BrushEngine` が単一 `layerTarget` を直接保持・クリア | `LayerManager` 導入、`selectLayer`/`addLayer`/`deleteLayer`/`reorderLayer` 時に `gpuQueue` 内で `flushStampsAsync()` 実行、`clearLayer` はアクティブレイヤーのみ対象、削除時に即座に `.dispose()` |
| **履歴・出力・OPFS (`07-history-and-persistence`)** | `DEFAULT_LAYER_ID = "main"` 固定、PNG は単一ターゲット合成、OPFS `data.bin` v1 | `TileHistoryManager.removeLayerHistory(layerId)` 追加、PNG/PSD/サムネイルの全可視レイヤー合成、OPFS `data.bin` v2（v1 後方互換） |
| **Worker 通信 (`08-worker-protocol`)** | プロジェクト操作・描画・ビュー操作メッセージのみ | `addLayer` / `deleteLayer` / `selectLayer` / `reorderLayer` / `setLayerOpacity` / `setLayerVisible`（Main→Worker）および `layersChanged`（Worker→Main）を追加 |

## Impact analysis

- **コードとの乖離**: `sketch-app/src/` の現行コードはまだ単一レイヤー実装であるため、すべての追加箇所に「設計中・未実装 / Planned」の注記を付与した。
- **後方互換性**: OPFS `data.bin` v2 導入後も、既存の v1 データは `"Layer 1"`（`opacity: 1.0`, `visible: true`）の単一レイヤーとして読み込む設計としている。
- **UI レイアウト**: `BrushCtrl` のドッキング位置（`left` / `right`）を `ThreeView` 側で把握し、`LayerPanel` を反対側に配置することで、右上の `Toast` および `BrushCtrl` との操作干渉を回避する。

## Open questions

- なし（表示/非表示トグルの UI 組み込み、および `BrushCtrl` 右配置時の `LayerPanel` 左側表示は承認済み）。
- *補足*: `docs/.spec/layer-support.md` セクション 5.1 には初期案（`right-24` オフセット案）が記載されているため、実装時は本変更履歴（反対側配置）を優先すること。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `LayerMeta`, `MAX_LAYERS = 16`, 追加メッセージ型を定義する。
2. `LayerManager.ts` を新設して `BrushEngine.ts` を移行し、`TileHistoryManager.removeLayerHistory()` を追加する。
3. `dataFile.ts` の `exportAsPNG` / `exportAsPSD` / `createThumbnailBlob` / `saveData` / `loadData` をマルチレイヤーおよび `FORMAT_VERSION = 2`（v1 互換）に対応する。
4. `LayerPanel.tsx` を実装し、`ThreeView.tsx` / `useSketchWorker.ts` へ統合する。
5. `pnpm --dir sketch-app tsc --noEmit` / `lint` / `build` および Playwright E2E テストで検証する。
