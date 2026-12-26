# CHG-0004 投げ縄ツール（選択範囲のフローティング移動）設計・実装

- Approval: 承認済み（2026-12-26、ユーザー承認により `Q-001`〜`Q-006` を確定し設計・実装を一括実施）
- Rationale: アクティブレイヤー上の任意領域を投げ縄で囲い、何度でもフローティング移動で微調整したうえで他ツール切替や選択範囲外タップで確定し、`Escape` または Undo で投げ縄前の状態へ戻せるようにする。
- Specification references: 投げ縄ツール仕様（`FR-001`〜`FR-008`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-008`）
- Affected design IDs and paths:
  - `DES-UI-003`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-BRUSH-005`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-002`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0004`） |
| :--- | :--- | :--- |
| **サイドパネル UI (`DES-UI-003`)** | ペン・消しゴムの 2 ツール構成、ボタン `h-10 w-10` | `BrushMaterial` に投げ縄ボタン（`L` キー）を追加し、`BrushCtrl` 内の各アイコン・ボタン・余白をコンパクト化（`h-8`/`h-9` 基準）。`Escape` キーで未確定選択を破棄 |
| **投げ縄選択＆移動 (`DES-BRUSH-005`)** | 選択ツールなし | `LassoSelectionManager` を新設。ポリゴン閉領域選択（空領域も移動可）・境界線表示（`THREE.Line`）・初回移動時に `shadowTarget` 退避＋`OffscreenCanvas` で切り抜き＆穴あき生成・再ドラッグ中は `shadowTarget` から復元＋穴あけ＋移動先焼き込みで全レイヤー重なり＆透明度を正確にプレビュー |
| **Worker プロトコル (`DES-PROTO-002`)** | `ToolType = "brush" \| "eraser"` | `ToolType` を `"brush" \| "eraser" \| "lasso"` へ拡張。Main→Worker に `cancelSelection` / `commitSelection` を追加（`setTool` 切替時は自動確定、未確定中の `undo` は選択破棄として扱い `canUndo` を有効化） |

## Impact analysis

- **GPU メモリ**: 切り抜き矩形サイズの `DataTexture` 2 枚（穴あき元領域＋フローティング選択領域）のみを一時確保し、確定・破棄・`dispose()` 時に確実に解放する。
- **互換性**: OPFS 保存データ（`data.bin` v2）、プラグイン仕様、既存の描画・クイックシェイプ・マルチレイヤーに影響なし。
- **Undo 整合性**: 未確定移動中は `canUndo = true` とし、Undo で `shadowTarget` から元状態へ復元＋選択解除。他ツール切替・範囲外タップで確定すると `TileHistoryManager.commitStroke()` に 1 手として記録され、確定後 Undo でも 1 手で投げ縄前へ戻る。

## Open questions

- なし。

## Implementation notes

1. `LassoSelectionManager.ts` を新設し、点内判定（レイキャスト法）、`OffscreenCanvas` によるポリゴン切り抜き＆穴あけ、`renderTarget` への穴あけ・オフセット焼き込み、`THREE.Line` 境界表示、GPU リソース破棄を実装する。
2. `types.ts` / `brush.worker.ts` / `BrushEngine.ts` に `"lasso"` ツール、`cancelSelection` / `commitSelection`、自動確定（ツール・レイヤー・プロジェクト切替・エクスポート・保存前）、未確定中 Undo 破棄、クイックシェイプ抑止を統合する。
3. `BrushMaterial.tsx` / `BrushCtrl.tsx` / `BrushSize.tsx` / `Undo.tsx` / `ThreeView.tsx` / `useKeyboardShortcuts.ts` に投げ縄ボタン（`L` キー）、`Escape` キャンセル、パネル内ボタンのコンパクト化を実装する。
4. `test/specs/11-lasso-move.spec.ts` で範囲選択・複数回微調整移動・他ツール切替/範囲外タップ確定・確定前/確定後 Undo・`Escape` キャンセル・空領域移動を検証する。
