# CHG-0003 クイックシェイプ（ホールドによる図形スナップ補正）設計・実装

- Approval: 承認済み（2026-12-26、ユーザー承認により `Q-001`〜`Q-005` 全推奨案を採用し、仕様確定・設計・実装を一括実施）
- Rationale: フリーハンドで描いた直線・円（真円/楕円）・三角形・四角形をホールド（`500ms` 静止）で綺麗な幾何図形へ自動補正し、そのままドラッグで終点・サイズ・回転を微調整できる QuickShape 機能を導入する。
- Specification references: クイックシェイプ仕様（`FR-001`〜`FR-008`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-008`）
- Affected design IDs and paths:
  - `DES-INPUT-003`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`, `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`
  - `DES-BRUSH-004`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-HIST-002`: `docs/design/en/07-history-and-persistence.md`, `docs/design/ja/07-history-and-persistence.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0003`） |
| :--- | :--- | :--- |
| **入力静止検知 (`DES-INPUT-003`)** | 描画中ポインターイベントを即時送信するのみ | `BrushEvent` に `500ms` / 許容ブレ `6px` のホールドタイマーを追加し、静止時に `{ type: "snapShape" }` を送信（2本指割り込み・`pointerup` 時は即時解除） |
| **図形認識・スナップ描画 (`DES-BRUSH-004`)** | 進行中ストローク点列を保持せず、フリーハンド焼き込みのみ | `ShapeRecognizer`（直線・円/楕円・三角形・四角形判定＆ドラッグ変形）を新設。`StrokeQueue` が間引き点列（最大 2048 点）を保持し、ブラシ選択時の `snapShape` で巻き戻し＆再描画、以後の `phase = 1` ドラッグでリアルタイム調整 |
| **履歴スナップショット復元 (`DES-HIST-002`)** | `revertStroke()`（ストローク終了を伴う取消）のみ | `TileHistoryManager.restoreActiveLayerFromShadow()` を追加し、`strokeActive` と `shadowTarget` を維持したままアクティブレイヤーを復元・`currentBounds` をリセット（`pointerup` で Undo 1 件に統合） |

## Impact analysis

- **GPU メモリ**: 既存の `shadowTarget` を再利用するため追加 `RenderTarget` は不要。
- **互換性**: OPFS 保存形式（`data.bin` v2）、プラグイン `manifest.json`、既存フリーハンド描画・消しゴム操作に影響なし。
- **負荷対策**: スナップ後の `phase = 1` ドラッグ更新は 1 バッファ内の最終点のみ処理して再描画回数を最小化。

## Open questions

- なし。

## Implementation notes

1. `ShapeRecognizer.ts` に図形認識（`recognizeShape`）、ドラッグ変形（`transformSnappedShape`）、理想点列生成（`generateShapePoints`）を実装する。
2. `TileHistoryManager.ts` に `restoreActiveLayerFromShadow()` を追加する。
3. `types.ts` / `brush.worker.ts` に `{ type: "snapShape" }` を追加し、`BrushEvent.ts` にホールド検知タイマーを実装する。
4. `StrokeQueue.ts` / `BrushEngine.ts` に点列記録・スナップ実行（ブラシカテゴリ限定）・スナップ後ドラッグ調整を組み込む。
5. `test/specs/10-quick-shape.spec.ts` で直線・円・三角形・四角形スナップ、ドラッグ調整、Undo 1 回取消、消しゴム非発動、短線非発動を検証する。
