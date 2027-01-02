# CHG-0011 選択マスク塗り・10px色境界自動補正・タップ自動選択

- Approval: 承認済み（2027-01-02、ユーザー承認により `Q-004` は常時 ON・全可視レイヤー参照、その他 `Q-001`〜`Q-003`・`Q-005`・`Q-006` は推奨構成で確定し設計・実装・テストを一括実施）
- Rationale: 選択範囲をマスクとして保持したまま鉛筆・外部ブラシプラグイン・消しゴムで選択範囲内のみをはみ出さずに塗れる機能、画面下部中央フローティングバーからのワンボタン一括塗りつぶし（紙目質感付き・選択維持）、フリーハンド範囲選択時のキャンバス解像度基準 10px 色境界自動補正（常時 ON）、およびタップによる色変化領域の自動選択（マジックワンド）を提供する。
- Specification references: 選択マスク塗り・10px色境界自動補正・タップ自動選択仕様（`FR-001`〜`FR-007`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-007`）
- Affected design IDs and paths:
  - `DES-BRUSH-010`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-007`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`
  - `DES-UI-010`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0011`） |
| :--- | :--- | :--- |
| **領域抽出・選択マスクエンジン (`DES-BRUSH-010`)** | 選択範囲を保持したマスク描画・エッジスナップ・マジックワンドは未実装。フラッドフィル計算は `FloodFillManager` 内に閉じていた | 共通ヘルパー `RegionExtraction.ts` へ全可視レイヤー合成・隙間閉じ（`<= 3px`）フラッドフィル抽出・10px 色境界自動補正（`snapPolygonToColorEdges`: 辺リサンプリング＋3×3 ガウス平滑化＋RGB 勾配＋半径 10px 円内探索）を集約。新設の `SelectionMaskManager.ts` がドキュメント解像度（`1200×1697`）の `Uint8Array` マスクと共有 GPU `DataTexture`、穴あき・飛び地対応のフルスクリーンクワッドマーチングアンツ TSL シェーダ、ドラッグ／タップ判定（画面上 `<= 8px` でマジックワンド、超過で 10px 自動補正付きフリーハンド選択）、追加／新規／除外合成、選択反転、ワンボタン紙目付き一括塗りつぶし（塗り後も選択維持・1手 Undo）を管理。`PluginMaterial` 全ブラシ／消しゴムシェーダの `opacityNode` に選択マスク参照を統合 |
| **Worker プロトコル (`DES-PROTO-007`)** | `ToolType` は `"brush" \| "eraser" \| "lasso" \| "fill"` の 4 種 | `ToolType` に `"select"` を追加。Main → Worker に `setSelectionCombineMode`（`"add" \| "replace" \| "subtract"`）・`fillSelection`・`invertSelection`・`clearSelectionMask` を、Worker → Main に `selectionMaskChanged`（`{ hasSelection: boolean }`）を追加 |
| **UI・ショートカット・Esc 競合制御 (`DES-UI-010`)** | ツール選択ポップアップは基本 5 ツール構成。`Escape` でドロップダウン閉鎖とグローバル選択解除が同時に発火しうる構造だった | ツール選択ポップアップに `Selection Mask (M)` アイコン（`LuWandSparkles`）を追加し、ショートカット `M`・前回ツールスワップ `Q`・`BrushCursor` 選択レティクル・ヘルプモーダル記載を統合。選択マスク保持中のみ画面下部中央に `SelectionActionBar`（追加［既定］／新規／除外・一括塗りつぶし・選択反転・選択解除）を表示。`useDropdown` の `Escape` をキャプチャフェーズで消費し、ポップアップ／ダイアログ開時の誤解除を防止 |

## Impact analysis

- **GPU リソース・メモリ安全性 (`NFR-002`)**: 選択マスク用 `DataTexture`・マーチングアンツオーバーレイ・仮輪郭線・一括塗りつぶし用クワッドは `SelectionMaskManager` で再利用し、一括塗りつぶし一時テクスチャは `finally` で即時 `.dispose()`、Worker 終了時は `SelectionMaskManager.dispose()` で全リソースを解放する。
- **既存描画への回帰ゼロ**: 選択マスク非アクティブ時は `maskEnabledUniform = 0.0` となり `PluginMaterial` の `selectionFactor` は定数 `1.0` に評価されるため、通常の鉛筆・外部プラグイン・消しゴム描画に影響しない。
- **WebGL2 / WebGPU 整合性 (`NFR-003`)**: `DataTexture`（`flipY = false`）と `positionWorld.xy` / `PlaneGeometry` UV 座標を統一し、一括塗りつぶし時は `isWebGLBackend` に応じた行反転と `scaleY` 符号補正を既存 `FloodFillManager` と同一経路で適用する。

## Open questions

- なし。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `ToolType` の `"select"`、`SelectionCombineMode`、および 5 つの新規メッセージを追加。
2. `RegionExtraction.ts` を新設し、`FloodFillManager.ts` と `SelectionMaskManager.ts` から共通利用。
3. `SelectionMaskManager.ts` を新設し、`PluginMaterial.ts` へ `SelectionMaskBinding` を注入して全ブラシ・消しゴムをマスク対応化。
4. `BrushEngine.ts` へ `SelectionMaskManager` のライフサイクル・ポインター処理・`Esc` / 2本指キャンセル・プロジェクト切替／クリア連携を統合。
5. `SelectionActionBar.tsx` を新設し、`BrushMaterial.tsx`・`BrushSize.tsx`・`BrushCursor.tsx`・`toolSnapshot.tsx`・`ThreeView.tsx`・`useSketchWorker.ts`・`useKeyboardShortcuts.ts`・`useDropdown.ts`・`Help.tsx` を更新。
6. E2E テスト `test/specs/14-selection-mask.spec.ts` を追加し、全 14 スイートと型チェック・本番ビルドを検証。
