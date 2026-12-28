# CHG-0007 塗りつぶしツール（バケツ・ショートカット G・隙間閉じ 3px 対応）設計・実装

- Approval: 承認済み（2026-12-28、ユーザー承認により `Q-001`〜`Q-006` を確定し設計・実装を一括実施）
- Rationale: 画面上にバケツボタンを増やさずショートカットキー `G` で塗りつぶしツールへ切り替え、全可視レイヤー合成画像を参照しながら幅 3px 以下の隙間を閉じた閉領域を選択中ブラシの紙目質感付きでアクティブレイヤーへ塗りつぶせるようにする。
- Specification references: 塗りつぶしツール（バケツ・ショートカット G・隙間閉じ 3px 対応）仕様（`FR-001`〜`FR-006`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-006`）
- Affected design IDs and paths:
  - `DES-INPUT-005`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-UI-006`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-BRUSH-008`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-005`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0007`） |
| :--- | :--- | :--- |
| **入力・ショートカット (`DES-INPUT-005`)** | `G` キー未割り当て。`BrushEvent` に塗りつぶしタップモードなし | `useKeyboardShortcuts` に `G` キー（`"fill"` 切替）を追加。`BrushEvent` に `"fill-tap"` モードを追加し、2 本指ジェスチャ移行や大きな移動を除外して左タップ確定時のみ `{ type: "floodFill", screenX, screenY }` を送信（`Space` パン・`Alt` スポイト優先、QuickShape 抑止） |
| **カーソル・パネル制御 (`DES-UI-006`)** | 塗りつぶし用カーソルなし。`BrushMaterial` は `brush` / `lasso fill` のみカラー有効 | 画面上にバケツボタンは追加しない。`BrushCursor` に塗りつぶし用レティクル表示（`data-fill-tool="true"`）を追加、`fill` 選択中はカラーボタン有効（色・アルファ変更後もツール維持）、硬度・サイズ無効化。`Help` へ `G`（Bucket Fill）を追記 |
| **隙間閉じフラッドフィル (`DES-BRUSH-008`)** | フラッドフィル機能なし | `FloodFillManager` を新設。全可視レイヤー＋用紙 `#f8f7f3` 合成画像を参照し、RGB 許容誤差 `32`・半径 `2px` の分離可能 1D 膨張による幅 `3px` 隙間閉じ・非再帰スキャンライン BFS・元壁内 `2px` 復元膨張＋`1px` 白フチ拡張を実施。最小バウンディングボックスのみ選択中ブラシの `paperGrain` 付き TSL マテリアル（`NormalBlending`）でアクティブレイヤーへ焼き込み、`TileHistoryManager` に 1 手 Undo 記録 |
| **Worker プロトコル (`DES-PROTO-005`)** | `ToolType = "brush" \| "eraser" \| "lasso"` | `ToolType` を `"brush" \| "eraser" \| "lasso" \| "fill"` へ拡張し、Main → Worker に `{ type: "floodFill"; screenX: number; screenY: number }` を追加 |

## Impact analysis

- **性能・安定性 (`NFR-001`)**: `1200×1697` 画素の隙間閉じを水平＋垂直の分離可能 1D 膨張フィルタで処理し、フラッドフィルを `Int32Array` スタックによる非再帰スキャンライン方式とすることで Worker 内で高速かつスタックオーバーフローなく完了する。
- **GPU メモリ (`NFR-002`)**: 焼き込み用の一時 `DataTexture` は最小バウンディングボックスのみ生成して `finally` で即時 `.dispose()` し、専用マテリアル・ジオメトリも `dispose()` 時に解放する。
- **バックエンド互換性 (`NFR-003`)**: WebGL2 の Y 反転（読み取り時・焼き込み時の行反転および `scaleY = -bbox.height`）を既存 `dataFile.ts` / `LassoSelectionManager.ts` と同一経路で正規化する。
- **既存互換性**: 画面上に新規ボタンを増やさないため既存パネルレイアウト・既存 E2E テスト・OPFS v2・プラグイン仕様に影響なし。

## Open questions

- なし。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `ToolType` `"fill"` と `{ type: "floodFill"; screenX: number; screenY: number }` を追加する。
2. `FloodFillManager.ts` を新設し、全可視レイヤー合成、色差許容誤差 `32` の壁マスク生成、半径 `2px` 分離可能 1D 膨張による幅 `3px` 隙間閉じ、非再帰スキャンライン BFS（細角フォールバック付き）、`2px` 元壁内復元膨張＋`1px` 白フチ拡張、最小 BBox の `paperGrain` 付き TSL 焼き込み、GPU リソース破棄を実装する。
3. `BrushEngine.ts` に `setTool("fill")`（投げ縄未確定移動の自動確定含む）、`floodFillAt(screenX, screenY)`、`snapShape` / `setToolSize` ガード、および `dispose()` 連携を追加する。
4. `useKeyboardShortcuts.ts` / `BrushEvent.ts` / `useSketchWorker.ts` / `BrushCursor.tsx` / `BrushMaterial.tsx` / `BrushSize.tsx` / `ThreeView.tsx` / `Help.tsx` を更新する。
5. `test/specs/13-bucket-fill.spec.ts` でボタン非存在、`G` 切替・カーソル表示、閉領域塗りつぶし、幅 3px 隙間閉じ vs 幅 10px 開口部、別レイヤー線画参照の下塗り、1 手 Undo/Redo、ドキュメント外／アルファ 0% 無操作、`Alt` スポイト優先、投げ縄未確定からの `G` 自動確定、Help 記載を検証する。
