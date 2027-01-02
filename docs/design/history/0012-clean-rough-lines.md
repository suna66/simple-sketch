# CHG-0012 ラフ画の迷い線除去・線画整理（Clean Rough）

- Approval: 承認済み（2027-01-02、ユーザー承認により `Q-003` は B 案［現在色＋元ラフ局所線幅の強弱反映］、その他 `Q-001`/`Q-002`/`Q-004`/`Q-005` は推奨 A 案で確定し設計・実装・テストを一括実施）
- Rationale: 下書きラフ画から仕上げ工程へ移行する補助機能として、外部 AI モデルや通信に依存しない純アルゴリズム（画像処理ベース）の迷い線除去・線画整理機能を追加する。プレビューを確認しながらプリセット／スライダーで強度を調整でき、元ラフを壊さずに直上へ強弱付きの滑らかな清書レイヤー（`Clean N`）を生成して元ラフを自動で不透明度 `25%` の下書きへ落とす。選択マスク（`M`）がアクティブな場合は選択範囲内のみへ部分適用できる。
- Specification references: ラフ画の迷い線除去・線画整理（Clean Rough）仕様（`FR-001`〜`FR-006`, `NFR-001`〜`NFR-004`, `AC-001`〜`AC-005`）
- Affected design IDs and paths:
  - `DES-BRUSH-011`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PROTO-008`: `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`
  - `DES-UI-011`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`

## Before and after

| 領域 | 変更前 | 変更後（本設計 `CHG-0012`） |
| :--- | :--- | :--- |
| **ラフ線整理エンジン (`DES-BRUSH-011`)** | ラフ画の迷い線除去・自動細線化清書機能は未実装 | `RoughLineCleaner.ts` を新設。アクティブレイヤーの非透明タイト BBox に対し、(1) 3×3 ガウス平滑化（鉛筆紙目穴補完）＋薄線カット二値化、(2) 3-4 Chamfer 距離変換による元ラフ局所線幅（強弱）マップ算出、(3) 分離可能 1D モルフォロジー閉処理による近接多重迷い線統合、(4) 非再帰 Zhang-Suen 細線化（上限 64 反復）、(5) 分岐ヒゲ枝刈り・孤立ノイズ除去、(6) 連続ポリライン追跡・反復 RDP 簡略化・2パス Chaikin 平滑化、(7) 局所太さ×`weightScale` を反映した丸端アンチエイリアス再描画を実行。選択マスク保持時はマスク内へ厳密クリップ。適用時は `LayerManager.addLayer("Clean")` で直上へ `Clean N` レイヤーを生成して焼き込み、元ラフレイヤーの不透明度を `25%` へ自動低下 |
| **Worker プロトコル (`DES-PROTO-008`)** | ラフ整理用メッセージなし | `CleanRoughOptions` / `CleanRoughPreset`（`light` / `medium` / `strong`）を定義。Main → Worker に `previewCleanRough`・`applyCleanRough`、Worker → Main に `cleanRoughPreview`（縮小比較 PNG Blob・`hasLines`・`usedSelectionMask`）・`cleanRoughApplied`（`ok`, `reason?: "empty" \| "maxLayers"`）を追加 |
| **レイヤーパネル・モーダル UI (`DES-UI-011`)** | `LayerPanel` ヘッダには新規レイヤー追加（`+`）ボタンのみ | `LayerPanel` ヘッダへ `Clean Rough Lines`（`LuSparkles`）ボタンを追加し、`CleanRoughModal.tsx`（`<dialog open>`）を新設。元ラフ `25%`＋清書線重ね合わせプレビュー、`Light` / `Medium` / `Strong` プリセット、4 スライダー（Thin Line Cutoff / Merge Strays / Prune Spurs / Line Weight、180ms デバウンス＋最新 `requestId` 採用）、処理中スピナー（`Cleaning...`）、選択マスク限定バッジ、白紙・レイヤー上限（16 枚）警告、`ObjectURL` 確実解放を実装 |

## Impact analysis

- **GPU リソース・メモリ安全性 (`NFR-002`)**: 焼き込み用一時 `DataTexture`・ジオメトリ・マテリアルは `BrushEngine.blitRgbaRegionToTarget` の `finally` で即時 `.dispose()` し、プレビュー用 `ObjectURL` は更新・クローズ・アンマウント時に必ず `URL.revokeObjectURL()` する。
- **非破壊性・レイヤー上限保護**: 元ラフレイヤーのピクセルは一切破壊せず不透明度のみ `25%` へ変更する。`layers.length >= MAX_LAYERS (16)` 時は UI と Worker 双方でガードし、空レイヤー生成や既存レイヤー破損を防ぐ。
- **既存機能との整合**: `<dialog open>` を用いることで既存の `useKeyboardShortcuts` の `dialog[open]` ガードが有効になり、`Esc` でモーダルを閉じても選択マスクが誤消去されない。

## Open questions

- なし。

## Implementation notes

1. `types.ts` / `brush.worker.ts` に `CleanRoughOptions` / `CleanRoughPreset` / `CLEAN_ROUGH_PRESETS` と 4 つの新メッセージを追加。
2. `RoughLineCleaner.ts` に純アルゴリズムのクリーンアップパイプラインと縮小比較 PNG プレビュー生成を実装。
3. `SelectionMaskManager.getMaskBuffer()`・`LayerManager.addLayer(namePrefix)`・`BrushEngine.previewCleanRough` / `applyCleanRough` を統合。
4. `CleanRoughModal.tsx` を新設し、`LayerPanel.tsx`・`ThreeView.tsx`・`useSketchWorker.ts` を結線。
5. E2E テスト `test/specs/15-clean-rough.spec.ts` を追加し、全 15 スイートと型チェック・本番ビルドを検証。
