# CHG-0009 投げ縄コピー・8点ハンドル変形（拡大縮小・反転）＆ツールポップアップのアイコン化

- Approval: 承認済み（2026-12-29、ユーザー承認により Q-002 は専用ボタンなし・8点ハンドル対辺越え反転、その他 Q-001/Q-003/Q-004/Q-005/Q-006 は推奨構成で確定し設計・実装・テストを一括実施）
- Rationale: 投げ縄ツールに元ピクセルを保持して複製配置できる「コピー」モード（`copy`）を追加し、`cut` / `copy` の選択範囲を移動だけでなく 8 点バウンディング矩形ハンドルによる拡大・縮小（四隅＝縦横比維持・`Shift` で自由変形、四辺＝1 軸自由伸縮）および対辺越えドラッグによる左右・上下反転に対応させる。併せて、サイドパネルのツール選択ポップアップの基本 5 ツール・投げ縄 3 モードをアイコン主体へコンパクト化し、プラグイン一覧のみツール名テキストリストを維持する。
- Specification references: 投げ縄コピー・変形（拡大縮小・反転）＆ツールポップアップのアイコン化仕様（`FR-001`〜`FR-008`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-008`）
- Affected design IDs and paths:
  - `DES-BRUSH-009`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-006`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`
  - `DES-UI-008`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`
  - `DES-INPUT-007`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0009`） |
| :--- | :--- | :--- |
| **投げ縄エンジン (`DES-BRUSH-009`)** | `LassoMode = "cut" \| "fill"`。`cut` は平行移動のみ対応、選択枠はマーチングアンツ輪郭線のみ | `LassoMode = "cut" \| "copy" \| "fill"` へ拡張。`copy` は元ピクセルを消去せず `floatingTex` のみ合成プレビュー（無操作／恒等変換コミット時は履歴なし）。`cut` / `copy` の選択中（`selected`）にバウンディング矩形枠＋8点ハンドル（四隅4点＋四辺中央4点、ズーム非依存サイズ・当たり判定）を表示。四隅ドラッグは縦横比維持（`Shift` 押下で自由変形）、四辺ドラッグは 1 軸自由伸縮、アンカー対辺越えドラッグで左右／上下／両軸反転（最小絶対サイズ `8px` クランプ）。等倍時は `NearestFilter`・拡縮時は `LinearFilter` で元 `floatingTex` から非破壊再描画し、元 `bbox` と最終 `currentRect` の両方を `expandBounds` して 1 手 Undo 確定 |
| **Worker プロトコル (`DES-PROTO-006`)** | `setLassoMode` は `"cut" \| "fill"` のみ。`Shift` 押下状態は Worker へ未通知 | `setLassoMode` を `"cut" \| "copy" \| "fill"` へ拡張。`setShiftPressed: { type: "setShiftPressed"; pressed: boolean }` を新設し、四隅ハンドルドラッグ時の自由変形オーバーライドを Worker へ伝達 |
| **キーボード入力 (`DES-INPUT-007`)** | `useKeyboardShortcuts` は `Space` / `Alt` の押下状態を追跡 | `Shift` キーの `keydown` / `keyup`（および `window.blur` / `visibilitychange` での自動 `false` リセット）を追跡し、Worker へ `setShiftPressed` を送信 |
| **ツールポップアップ UI (`DES-UI-008`)** | 5 ツール・投げ縄サブメニューがすべてツール名付きのワイド縦リスト（`w-52`） | 基本 5 ツールを縦 1 列のコンパクトなアイコンボタン＋右端 `>` サブ展開ボタンへ刷新（`title`・`aria-label` 付与）。投げ縄サブ展開時は 3 モード（`Cut / Move`=`LuLasso`, `Copy`=`LuCopy`, `Fill`=`LuLassoSelect`）を横並びアイコン 3 個で表示。ブラシ・消しゴムのサブ展開時のみプラグイン名テキストリストを表示。`ToolSnapshot`（前回ツールスワップ `Q`）も 3 モード単位で記憶 |

## Impact analysis

- **GPU リソース・メモリ安全性 (`NFR-003`)**: バウンディング矩形枠（`THREE.Line`）と 8 点ハンドル（`THREE.Mesh` / 共有 `PlaneGeometry`）は `LassoSelectionManager` 初期化時に事前確保して使い回し、`dispose()` 時に確実に `.dispose()` する。`copy` モードでは `cutBaseTex` を生成しないためメモリ消費も最小化される。
- **WebGL2 / WebGPU 整合性**: `flipY` 反転時はバックエンド補正用の符号（`baseScaleY = isWebGLBackend ? -height : height`）と論理反転符号（`flipY ? -baseScaleY : baseScaleY`）を分離し、両バックエンドで反転方向が一致するようにする。
- **既存 E2E テスト整合性**: アイコン化によりツール名テキストを持たないボタンが増えるため、`aria-label` を既存テストの `getByRole("menuitem", { name: ... })` と整合させた上で、投げ縄コピー・8 点ハンドル拡縮・対辺越え反転・アイコンポップアップ検証を追加する。

## Open questions

- なし。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `LassoMode = "cut" | "copy" | "fill"` と `setShiftPressed` メッセージを追加する。
2. `LassoSelectionManager.ts` に `copy` モード、`currentRect` / `flipX` / `flipY` / `activeHandle` による 8 点ハンドル描画・ヒットテスト・四隅縦横比維持（`Shift` 自由変形）・対辺越え反転・最小 `8px` クランプ・等倍 `NearestFilter` / 拡縮 `LinearFilter` 切替・`bbox`＋`currentRect` 双方の `expandBounds` を実装する。
3. `BrushEngine.ts` に `setShiftPressed`、`setLassoMode` の `copy` コミット対応、`processPointer` への現在 `zoom` 伝達を追加する。
4. `useKeyboardShortcuts.ts` / `ThreeView.tsx` で `Shift` 状態を Worker へ同期する。
5. `toolSnapshot.tsx` / `BrushMaterial.tsx` をアイコン主体ポップアップ＋`LuCopy`（投げ縄コピー）＋投げ縄横並び 3 アイコン＋ブラシ／消しゴムプラグイン名リストへ更新する。
6. E2E テスト（02, 08, 11, 12, 13）とドキュメント・`README.md`・`CHANGELOG.md` を更新して検証する。
