# CHG-0005 投げ縄塗り機能（Lasso Fill / Cut 切替）設計

- Approval: 承認済み（2026-12-27、ユーザー承認により `Q-001`〜`Q-006` 確定済み仕様に基づき設計更新）
- Rationale: 既存の投げ縄ツール（カット／移動）に「塗り（Fill）」モードを追加し、サイドパネルの投げ縄アイコンから「カット（`Cut / Move`）」と「塗り（`Fill`）」を切り替えて、囲んだ領域を現在選択中の色・アルファ値で高速にベタ塗りできるようにする。
- Specification references: 投げ縄塗り機能（Lasso Fill / Cut 切替）仕様（`FR-001`〜`FR-007`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-007`）
- Affected design IDs and paths:
  - `DES-UI-004`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-BRUSH-006`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-003`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0005`） |
| :--- | :--- | :--- |
| **サイドパネル UI (`DES-UI-004`)** | 投げ縄ボタン（`L`）は単一モード（カット／移動のみ）。投げ縄選択中はカラー設定を常に無効化 | ブラシ／消しゴムと同様の 2 段階操作を採用（未選択時クリックで前回モードへ切替、選択中再クリックで `Lasso Modes` ポップオーバーを開閉し `Cut / Move` / `Fill` を選択）。`Fill` 時はアイコン・ツールチップを切替え、カラー設定（色＋アルファ）を有効化（色変更時も投げ縄塗りモードを維持） |
| **投げ縄塗りエンジン (`DES-BRUSH-006`)** | `LassoSelectionManager` はカット／移動のみ対応 | `LassoSelectionManager` に `mode: "cut" \| "fill"` を追加。`Fill` モード時はドラッグ中は既存の `THREE.Line` 輪郭線のみ更新し、`pointerup` 時に最小バウンディングボックスを `OffscreenCanvas`（`nonzero` 規則・現在 RGB + Alpha・アンチエイリアスあり）で塗りつぶして `NormalBlending` 焼き込み＆`TileHistoryManager` 1 手 Undo 記録。カット未確定状態から `Fill` 切替時は移動結果を自動確定 |
| **Worker プロトコル (`DES-PROTO-003`)** | 投げ縄モード切替メッセージなし | `LassoMode = "cut" \| "fill"` および Main → Worker メッセージ `{ type: "setLassoMode"; mode: LassoMode }` を追加（OPFS 保存フォーマット変更なし） |

## Impact analysis

- **GPU メモリ (`NFR-002`)**: `Fill` モードのドラッグ中は既存の事前確保済み `outlinePositions` のみを使用し、テクスチャ生成やリードバックを行わない。確定時のみバウンディングボックスサイズの一時 `DataTexture` を生成し、焼き込み直後に `finally` で確実に `.dispose()` する。
- **バックエンド互換性 (`NFR-003`)**: WebGL2 環境では `Cut / Move` と同一の `flipRowsInPlace` + `blitFloatMesh`（`scaleY = isWebGLBackend ? -bbox.height : bbox.height`）経路を通すことで、WebGPU / WebGL2 双方で上下反転・座標ズレを防ぐ。
- **既存互換性**: 初期モードは `Cut / Move`、`title="Lasso (L)"` を維持するため、既存の投げ縄移動操作・OPFS v2・プラグイン・PNG/PSD 書き出しに破壊的影響はない。

## Open questions

- なし。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `LassoMode = "cut" | "fill"` と `{ type: "setLassoMode"; mode: LassoMode }` を追加する。
2. `LassoSelectionManager.ts` に `mode` 管理と `fillPolygonToLayer(...)`（最小しきい値 `4px` / 頂点数 `>= 3`、ドキュメント境界クリップ、`OffscreenCanvas` `nonzero` 塗り、WebGL2 行反転、`NormalBlending` 焼き込み、`TileHistoryManager` 1 手記録）を実装する。
3. `BrushEngine.ts` に `setLassoMode(mode)`（`cut` 未確定状態からの `fill` 切替時は `commitActiveLassoIfNeeded()`、`fill` ドラッグ中からの `cut` 切替時はキャンセル）を追加し、`processPointer` から `brushColor` / `brushAlpha` を渡す。
4. `ThreeView.tsx` / `BrushCtrl.tsx` / `BrushMaterial.tsx` に `lassoMode` 状態、`Lasso Modes` ポップオーバー（`Cut / Move`・`Fill`）、モード連動アイコン・ツールチップ、`Fill` 時のカラー設定有効化および色変更時のツール維持を実装する。
5. E2E テストで 2 段階ポップオーバー切替、`Fill` 時のカラー・アルファ塗りつぶし（不透明・半透明・自己交差・画面外クリップ）、1 手 Undo / Redo、`Esc` / 2 本指キャンセル、カット未確定→塗り切替時の自動確定を検証する。
