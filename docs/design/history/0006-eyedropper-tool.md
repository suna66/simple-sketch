# CHG-0006 スポイトツール（Alt / Option 一時スポイト）設計・実装

- Approval: 承認済み（2026-12-28、ユーザー承認により `Q-001`〜`Q-006` を全推奨で確定し設計・実装を一括実施）
- Rationale: 画面上にスポイト切替ボタンを追加せず、`Alt`（macOS: `Option`）キー押下中のみ一時スポイトとして全可視レイヤー＋背景用紙を合成した見た目の RGB 色を取得できるようにし、色再利用の作業効率を高める。
- Specification references: スポイトツール（Alt / Option 一時スポイト）仕様（`FR-001`〜`FR-006`, `NFR-001`〜`NFR-003`, `AC-001`〜`AC-007`）
- Affected design IDs and paths:
  - `DES-INPUT-004`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-UI-005`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-BRUSH-007`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-004`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0006`） |
| :--- | :--- | :--- |
| **入力・ショートカット (`DES-INPUT-004`)** | `BrushEvent` のモードは `none / draw / pan / gesture / three-finger` の 5 種。`Alt` キー監視なし | `BrushEvent` に `"eyedropper"` モードを追加。`useKeyboardShortcuts` で `Alt`（Mac: `Option`）の押下・解放および `window.blur` / `visibilitychange` での強制解除を管理し、`Space` パン優先・入力フォームフォーカス中抑止・QuickShape 抑止を担保 |
| **カーソル・ヘルプ UI (`DES-UI-005`)** | 通常の円形 `BrushCursor` のみ。スポイトボタン・案内なし | 画面上にスポイトボタンは追加しない。`BrushCursor` にスポイト待機クロスヘア表示およびクリック／ドラッグ中の取得色プレビューリングを追加。`Help` モーダルに `Alt / Option + Click` を追記 |
| **Worker 色サンプリング (`DES-BRUSH-007`)** | ピクセル色取得 API なし | `BrushEngine.pickColorAt(screenX, screenY)` を追加。最新座標 1 件の coalescing により連続ドラッグ時のキュー詰まりを防ぎ、ドキュメント範囲内のみ全可視レイヤーから `1×1` ピクセル読み取り（WebGL2 は `docHeight - 1 - docY`）して用紙色 `#f8f7f3` へ下から順にアルファ合成。RGB のみ更新して `brushAlpha`・アクティブツール・未確定投げ縄選択を維持 |
| **Worker プロトコル (`DES-PROTO-004`)** | 色取得メッセージなし | Main → Worker に `{ type: "pickColor"; screenX: number; screenY: number }`、Worker → Main に `{ type: "colorPicked"; color: number }` を追加 |

## Impact analysis

- **GPU リソース・性能 (`NFR-001`, `NFR-003`)**: 各可視レイヤーから `1×1` ピクセルのみ読み取り、追加のフルキャンバス `RenderTarget` を確保しない。連続ドラッグ時も `pendingPickDocPos` による最新 1 件 coalescing で `gpuQueue` の詰まりを防ぐ。
- **バックエンド互換性 (`NFR-002`)**: WebGL2 では `readY = docHeight - 1 - docY` を適用し、WebGPU / WebGL2 双方でズーム・パン・回転・水平反転時も正確な色を取得する。
- **既存互換性**: 画面上に新規ボタンを追加しないため `BrushCtrl` / ツールバー / 既存 E2E テストのレイアウトやロケータに影響しない。Undo 履歴・OPFS 保存フォーマット・投げ縄未確定選択も破壊しない。

## Open questions

- なし。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `pickColor`（Main→Worker）および `colorPicked`（Worker→Main）を追加する。
2. `BrushEngine.ts` に `pickColorAt(screenX, screenY)` と `pendingPickDocPos` による最新 1 件 coalescing、全可視レイヤー＋用紙 `#f8f7f3` 合成、`brushColor`／全ブラシマテリアル更新、`colorPicked` 通知を実装する。
3. `useKeyboardShortcuts.ts` に `Alt`（Mac: `Option`）監視と `window.blur` / `visibilitychange` 解除、`BrushEvent.ts` に `"eyedropper"` モードとドラッグ連続取得、`useSketchWorker.ts` / `ThreeView.tsx` に状態結線、`BrushCursor.tsx` にスポイトカーソル＋カラープレビューリング、`Help.tsx` にショートカット項目を実装する。
4. `test/specs/12-eyedropper.spec.ts` でボタン非存在、単発／ドラッグ取得、`brushAlpha` 維持、複数レイヤー合成・非表示レイヤー無視、ビュー変換下取得、他ツール維持、白紙／ドキュメント外クリック、`window.blur` 解除、Help 記載を検証する。
