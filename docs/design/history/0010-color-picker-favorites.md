# CHG-0010 Color Picker お気に入り色（20スロット・RGB＋Alpha・localStorage永続化）

- Approval: 承認済み（2026-12-29、ユーザー承認により `Q-001`〜`Q-005` を全推奨 A で確定し設計・実装・テストを一括実施）
- Rationale: `SketchPicker` 組み込みの固定 14 色プリセットではユーザーが好きな色（半透明色含む）を追加・削除・永続化できないため、組み込みプリセットを非表示（`presetColors={[]}`）にして同じカラーポップオーバーカード下部へ一体型の固定 20 スロットお気に入りパレットを実装する。
- Specification references: Color Picker お気に入り色（20色パレット）拡張仕様（`FR-001`〜`FR-006`, `NFR-001`〜`NFR-003`, `AC-001`〜`AC-006`）
- Affected design IDs and paths:
  - `DES-UI-009`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-STORE-002`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0010`） |
| :--- | :--- | :--- |
| **カラーピッカー UI (`DES-UI-009`)** | `SketchPicker` に固定 14 色（`SKETCH_PRESET_COLORS`）を `presetColors` として表示（追加・削除・半透明保存不可） | `SketchPicker` へ `presetColors={[]}` を渡し、同一ダークカード容器下部に一体型 `FavoriteColorPalette`（固定 20 スロット、4 行 × 5 列）を配置。初期状態は現行デフォルト 14 色（`alpha: 1.0`）＋空き 6 枠。空き枠クリックまたは `+` ボタンで現在色 `{ hex, alpha }` を登録（同一色重複時は追加せず既存枠を強調、満杯時は `+` 無効化）、登録済みクリックで RGB＋Alpha 適用、削除モードトグル（PC・タッチ共通）で個別削除（アクティブ色不変・位置維持）、リセットボタンで初期 14 色へ復元。各スロットにチェッカーボード背景を敷き半透明色を可視化 |
| **お気に入り永続化 (`DES-STORE-002`)** | なし（固定定数のみ） | メインスレッド専用フック `useFavoriteColors` を新設し、全プロジェクト共通設定として `localStorage`（キー: `"simple-sketch:favorite-colors:v1"`、形式: `{ version: 1, slots: (FavoriteColor \| null)[] }` 長さ 20）へ即時自動保存・起動時復元。`unknown` パース結果に対する厳格な型ガード検証および `try/catch` 保護により、破損 JSON やストレージアクセス不可時も初期 14 色＋空き 6 枠へ安全にフォールバック（新規パッケージ追加なし・Worker プロトコル変更なし） |

## Impact analysis

- **Worker プロトコル・OPFS**: 全プロジェクト共通の UI プリファレンスとしてメインスレッド `localStorage` で完結するため、Worker メッセージ型および OPFS v2 形式への変更はゼロ。
- **既存 E2E テスト整合性**: `FavoriteColorPalette` 内はすべて `<button>` で構成し `<input>` を追加しないため、`SketchPicker` の `input` を参照する既存テスト（`02-brush-controls.spec.ts`, `11-lasso-move.spec.ts`）と競合しない。
- **ポップオーバー高さ・狭幅対応 (`NFR-001`)**: 既存 `SketchPresetColors` 領域と置き換える形で 4 行 × 5 列の省スペースグリッドを配置し、親コンテナの `max-h-[85dvh] overflow-y-auto` と合わせて左右ドッキング・狭幅画面でもはみ出さない。

## Open questions

- なし。

## Implementation notes

1. `sketch-app/src/hooks/useFavoriteColors.ts` を新設し、型定義（`FavoriteColor`, `FavoriteColorSlots`）、初期 14 色＋空き 6 枠の定数、`unknown` 入力の厳格な型ガードバリデータ、`localStorage` 読込／書込（`try/catch` 保護）、`addCurrentColor`（重複検出・ハイライト index 返却）・`setSlot`・`removeSlot`・`resetSlots` を実装する。
2. `sketch-app/src/components/brush-panel/FavoriteColorPalette.tsx` を新設し、ヘッダー（件数表示・`+`・削除モードトグル・リセット）とチェッカーボード付き 20 スロットグリッド（`role="group" aria-label="Favorite Colors"`, `data-favorite-slot`, `data-favorite-hex`, `data-favorite-alpha`, `data-highlighted`）を実装する。
3. `sketch-app/src/components/brush-panel/BrushMaterial.tsx` で `SketchPicker` に `presetColors={[]}` を渡し、一体ダークカード内へ `FavoriteColorPalette` を組み込む（ポップオーバークローズ時に削除モードを自動解除）。
4. `test/specs/02-brush-controls.spec.ts` に初期 14＋空き 6、登録・適用（半透明含む）、重複ハイライト・20 枠満杯時 `+` 無効化、削除モード・リセット、リロード復元＆破損 `localStorage` フォールバックの E2E テストを追加する。
