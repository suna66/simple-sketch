# CHG-0008 サイド操作パネルのツールアイコン集約＆前回ツール切替設計・実装

- Approval: 承認済み（2026-12-28、ユーザー承認により `Q-001`〜`Q-006` を全推奨で確定し設計・実装を一括実施）
- Rationale: サイド操作パネル（`BrushCtrl`）上部のツールボタンを現在選択中ツール 1 アイコンへ集約してパネル高さを抑えつつ、5 ツール（ブラシ・消しゴム・投げ縄・スポイト・バケツ）＋サブ選択（プラグイン一覧／投げ縄モード）へタッチ・マウスから直接アクセス可能にし、サイズスライダー直下の「前回選択ツール」ボタンで 2 ツール間（プラグイン／投げ縄モード単位）を 1 クリック往復できるようにする。
- Specification references: サイド操作パネルのツールアイコン集約＆前回ツール切替仕様（`FR-001`〜`FR-006`, `NFR-001`〜`NFR-003`, `AC-001`〜`AC-006`）
- Affected design IDs and paths:
  - `DES-UI-007`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-INPUT-006`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0008`） |
| :--- | :--- | :--- |
| **サイドパネル UI (`DES-UI-007`)** | 鉛筆・消しゴム・投げ縄の 3 ボタンが縦並び、スポイト・バケツはキーボード専用（画面ボタンなし） | 上部を「現在選択中ツール」1 ボタンへ集約（6 アイコン区別: `FaPencil` / `BsEraserFill` / `LuLasso` / `LuLassoSelect` / `LuPipette` / `LuPaintBucket`）。クリックで 5 ツールの縦リストポップオーバー（`role="menu" aria-label="Tools"`）を展開し、ブラシ・消しゴム・投げ縄の右端 `>` サブ選択ボタンでプラグイン一覧または `Cut / Move`・`Fill` をインライン展開。サイズスライダー直下に「前回選択ツール」ボタン（初期値: ビルトイン消しゴム）を追加し、クリックで現在 ⇔ 前回をスワップ（プラグイン／投げ縄モード単位、削除時は非重複ビルトインへフォールバック） |
| **スポイト入力・ショートカット (`DES-INPUT-006`)** | スポイトは `Alt`/`Option` 長押しのみ | メニュー選択または `I` キーによる一回限りスポイト状態（`isEyedropperActive`）を追加。キャンバス上で色取得を完了（`pointerup`）した瞬間に自動で直前ツールへ復帰し、`previousTool` は上書きしない（`Esc` で解除可、`Alt`/`Option` 一時スポイトも維持）。`B`/`E`/`L`/`G` ショートカット切替も `previousTool` を更新し、`Q` キー単独押下で現在 ⇔ 前回ツールをスワップ（修飾キー併用時は抑止）、`Help` モーダルへ `I`・`Q` を追記 |

## Impact analysis

- **Worker プロトコル・描画エンジン**: 既存の `setTool` / `setPlugin` / `setLassoMode` / `pickColor` / `floodFill` をそのまま流用できるため、Worker プロトコル変更・OPFS v2 フォーマット変更は不要。
- **パネル高さ・レスポンシブ (`NFR-001`, `NFR-002`)**: 上部 3 ボタン → 上部 1 ボタン＋スライダー下 1 ボタンとなり、ツール種別が 3 → 5 へ拡張されつつ総高さは減少する。サブ選択はポップオーバー内のインラインアコーディオン展開（`max-h-[60dvh] overflow-y-auto`）とし、右ドッキング時・狭幅画面でもはみ出さない。
- **既存 E2E テスト整合性**: 従来の独立ボタン前提・スポイト／バケツボタン非存在前提だった `02-brush-controls.spec.ts`, `08-brush-plugins.spec.ts`, `11-lasso-move.spec.ts`, `12-eyedropper.spec.ts`, `13-bucket-fill.spec.ts` を本 UI 仕様へ更新する。

## Open questions

- なし。

## Implementation notes

1. `ThreeView.tsx` に `ToolSnapshot` 型（`{ tool, pluginId?, lassoMode? }`）・`previousTool` 状態（初期値: ビルトイン消しゴム）・`isEyedropperActive` 状態・スワップ処理（`handleSwapPreviousTool`）・プラグイン削除時フォールバックを実装する。
2. `BrushEvent.ts` / `useSketchWorker.ts` に `isEyedropperTool`（一回限りスポイト用）と取得完了コールバック（`onEyedropperComplete`：`pointerup` 時に自動復帰）を追加する。
3. `useKeyboardShortcuts.ts` / `Help.tsx` にスポイト用 `I` キーと `Esc` 時のスポイト解除を追加する。
4. `BrushCtrl.tsx` / `BrushMaterial.tsx` を刷新し、現在ツール 1 アイコン＋5 ツール縦リストポップオーバー（右端 `>` インラインサブ選択）＋サイズスライダー下の前回選択ツールスワップボタンを実装する。
5. 既存 E2E テスト（02, 08, 11, 12, 13）を新 UI へ更新し、集約ポップオーバー・サブ選択・前回選択スワップ（プラグイン単位／モード単位／削除フォールバック）・メニュー/`I` スポイト自動復帰を網羅検証する。
