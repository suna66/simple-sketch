# 📡 8. Worker通信プロトコル

メインスレッド（`ThreeView.tsx`）と Web Worker（`brush.worker.ts`）間のメッセージ型および Transferable バッファ仕様を定義します。

---

## 📨 メッセージ全体像

```mermaid
sequenceDiagram
    participant Main as ThreeView.tsx (Main)
    participant Worker as brush.worker.ts (Worker)

    Main->>Worker: init (OffscreenCanvas [transfer], size, docSize)
    Worker-->>Main: historyChanged (canUndo: false, canRedo: false)

    loop 描画・ビュー操作
        Main->>Worker: pointer (Float32Array [transfer])
        Main->>Worker: setTool / setColor / setSize / setGrade / setPaperType
        Main->>Worker: zoomAt / panBy / rotateBy / toggleFlipX / resetView
        Worker-->>Main: viewChanged (ViewTransformState)
        Worker-->>Main: historyChanged (canUndo, canRedo)
    end

    Main->>Worker: exportPng / exportPsd
    Worker-->>Main: exportedPng / exportedPsd (Blob, filename)
```

---

## 📥 Main → Worker (`WorkerInMessage`)

型定義は `sketch-app/src/worker/brush/types.ts:27-53` に定義され、`sketch-app/src/worker/brush.worker.ts:11-78` でディスパッチされます。

| `type` | ペイロード | Transfer | 説明 |
| :--- | :--- | :--- | :--- |
| `init` | `canvas: OffscreenCanvas, width, height, docWidth, docHeight` | `canvas` | `WebGPURenderer` とドキュメント（`1200×1697`）を初期化 |
| `resize` | `width: number, height: number` | — | ビューポートと `displayCamera` をリサイズ |
| `pointer` | `data: Float32Array` | `data.buffer` | ポインター入力点列を転送（1点 = 6要素） |
| `setTool` | `tool: "brush" \| "eraser" \| "lasso" \| "fill" \| "select"` | — | アクティブツール切替（`"lasso"` から離脱時は未確定移動を自動確定、`DES-PROTO-002`, `DES-PROTO-005`, `DES-PROTO-007`） |
| `setLassoMode` | `mode: "cut" \| "copy" \| "fill"` | — | 投げ縄モード切替（`cut` / `copy` 未確定状態から別モードへ切替時は自動確定、`fill` ドラッグ中から切替時は輪郭破棄、`DES-PROTO-003`, `DES-PROTO-006`） |
| `setSelectionCombineMode` | `mode: "add" \| "replace" \| "subtract"` | — | 選択マスクの合成モード切替（初期値 `"add"`、`DES-PROTO-007`） |
| `invertSelection` | — | — | 保持中の選択マスクを反転（`DES-PROTO-007`） |
| `clearSelectionMask` | — | — | 保持中の選択マスクおよびマーチングアンツ表示を解除（`DES-PROTO-007`） |
| `previewCleanRough` | `options: CleanRoughOptions, requestId: number` | — | アクティブレイヤー（選択マスク時は範囲内）に対するラフ線整理プレビュー PNG を生成（レイヤー非変更、`DES-PROTO-008`） |
| `applyCleanRough` | `options: CleanRoughOptions, requestId: number` | — | ラフ線整理を実行し直上に新規 `Clean N` レイヤーを作成・焼き込み、元ラフレイヤー不透明度を `25%` へ自動低下（`DES-PROTO-008`） |
| `setShiftPressed` | `pressed: boolean` | — | `Shift` キー押下状態を Worker へ同期（投げ縄四隅ハンドルドラッグ時の自由変形オーバーライド、`DES-PROTO-006`） |
| `setColor` | `color: number, alpha?: number` | — | ブラシ色（16進数値）および不透明度（`0.0–1.0`）を変更 |
| `pickColor` | `screenX: number, screenY: number` | — | 指定スクリーン座標の見た目 RGB 色（全可視レイヤー＋用紙合成）を取得しブラシ色へ反映（`DES-PROTO-004`） |
| `floodFill` | `screenX: number, screenY: number` | — | 指定スクリーン座標を起点に全可視レイヤー参照・幅 3px 隙間閉じ付きフラッドフィルをアクティブレイヤーへ実行（`DES-PROTO-005`） |
| `setSize` | `size: number, tool?: ToolType` | — | ツールサイズを変更（`1–200`） |
| `setGrade` | `grade: number` | — | `PENCIL_GRADE_LIST`（`HB`, `B`, `2B`, `4B`, `H`, `2H`）のインデックスで鉛筆硬度を変更 |
| `setPaperType` | `paperType: "plain" \| "ruled" \| "grid"` | — | 背景用紙パターンを変更 |
| `zoomAt` | `factor: number, screenX: number, screenY: number` | — | 指定スクリーン座標を中心にズーム |
| `panBy` | `deltaX: number, deltaY: number` | — | スクリーン差分だけパン移動 |
| `rotateBy` | `deltaRad: number` | — | キャンバスを回転（UIからは `±π/12`） |
| `toggleFlipX` | — | — | 水平反転トグル |
| `resetView` | — | — | ズーム・回転・反転・パンを初期化 |
| `exportPng` | `includePaper: boolean` | — | PNG 書き出しを実行 |
| `exportPsd` | — | — | マルチレイヤー PSD 書き出しを実行 |
| `undo` / `redo` | — | — | タイル履歴から 1 手戻す / やり直す |
| `cancelStroke` | — | — | 進行中ストロークを破棄し、`shadowTarget` から `layerTarget` を復元 |
| `snapShape` | — | — | 進行中ブラシストロークを直線・円/楕円・三角形・四角形へ認識補正し `shadowTarget` から再描画（`DES-INPUT-003`） |
| `commitSelection` | — | — | 未確定の投げ縄移動をアクティブレイヤーへ焼き込み確定し Undo 1 手として記録（`DES-PROTO-002`） |
| `cancelSelection` | — | — | 未確定の投げ縄選択・移動を破棄し `shadowTarget` から元状態へ復元（`Escape` キー、`DES-PROTO-002`） |
| `clear` | — | — | レイヤー消去および履歴リセット |
| `saveNow` | — | — | 未保存の OPFS 自動保存を即時フラッシュ |
| `newProject` | — | — | 描画済みプロジェクトを保存して新規白紙キャンバスへ切替 |
| `listProjects` | — | — | 必要に応じて最新保存後、全 OPFS プロジェクト一覧を返却 |
| `loadProject` | `projectId: string` | — | 現在プロジェクトを保存し、指定プロジェクトを OPFS から復元 |
| `deleteProject` | `projectId: string` | — | 指定プロジェクトを削除（アクティブ削除時は新規白紙プロジェクトを作成） |
| `addLayer` | — | — | アクティブレイヤーの直上に新規透明レイヤーを追加しアクティブ化 |
| `deleteLayer` | `layerId: string` | — | 指定レイヤーを削除（残り 1 枚の場合は無視） |
| `selectLayer` | `layerId: string` | — | アクティブレイヤーを切り替え |
| `reorderLayer` | `layerId: string, toIndex: number` | — | レイヤーの描画順（`0..length-1`）を変更 |
| `setLayerOpacity` | `layerId: string, opacity: number` | — | 指定レイヤーの不透明度（`0.0–1.0`）を設定 |
| `setLayerVisible` | `layerId: string, visible: boolean` | — | 指定レイヤーの表示/非表示を切り替え |
| `listPlugins` | — | — | 登録済みビルトインおよび OPFS 外部プラグイン一覧を返却 |
| `importPlugin` | `zipBuffer: ArrayBuffer` | `zipBuffer` | プラグイン ZIP を解凍・検証して OPFS へ永続保存 |
| `deletePlugin` | `pluginId: string` | — | 外部プラグインを OPFS から削除（使用中時はビルトインへフォールバック） |
| `setPlugin` | `pluginId: string` | — | 指定したプラグイン ID の描画ツールへ切り替え |
| `dispose` | — | — | アニメーションループ停止と GPU リソース破棄 |

---

## 🔢 ポインターデータ (`Float32Array`) レイアウト

`POINTER_STRIDE = 6`（`sketch-app/src/worker/brush/types.ts:23`）で、1イベントあたり 6 つの `float32` 値を格納します。

```typescript
// sketch-app/src/components/canvas/BrushEvent.ts:62-70
buffer[offset]     = phase;                                          // 0: pointerdown, 1: pointermove, 2: pointerup
buffer[offset + 1] = pt.clientX - cachedRect.left;                   // screenX (px)
buffer[offset + 2] = pt.clientY - cachedRect.top;                    // screenY (px)
buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;  // 筆圧 [0.0..1.0] (タッチ時は 1.0 固定、未指定時は Worker 側で 0.5 補完)
buffer[offset + 4] = e.pointerType !== "touch" ? pt.tiltX : 0;       // ペン傾き X (タッチ時は 0 固定, DES-INPUT-002 / FR-008)
buffer[offset + 5] = e.pointerType !== "touch" ? pt.tiltY : 0;       // ペン傾き Y (タッチ時は 0 固定, DES-INPUT-002 / FR-008)
```

---

## 📤 Worker → Main (`WorkerOutMessage`)

型定義は `sketch-app/src/worker/brush/types.ts:55-59`（および `ThreeView.tsx:16-20`）にあります。

| `type` | ペイロード | 説明 |
| :--- | :--- | :--- |
| `viewChanged` | `state: ViewTransformState` | `zoom`, `rotation`, `flipX`, `panX`, `panY` の更新通知 |
| `colorPicked` | `color: number` | スポイト取得した 24-bit RGB 色の通知（`DES-PROTO-004`） |
| `historyChanged` | `canUndo: boolean, canRedo: boolean` | ストローク確定・Undo・Redo・Clear 後の履歴可否通知 |
| `selectionMaskChanged` | `hasSelection: boolean` | 選択マスクの有無変化を通知（フローティングアクションバー表示制御用、`DES-PROTO-007`） |
| `cleanRoughPreview` | `requestId: number, blob: Blob \| null, hasLines: boolean, usedSelectionMask: boolean` | ラフ線整理の比較プレビュー PNG Blob と対象線有無を通知（`DES-PROTO-008`） |
| `cleanRoughApplied` | `requestId: number, ok: boolean, reason?: "empty" \| "maxLayers"` | ラフ線整理適用の成否（および空レイヤー／レイヤー上限エラー理由）を通知（`DES-PROTO-008`） |
| `exportedPng` | `blob: Blob, filename: string` | `sketch_YYYYMMDD_HHmmss.png` のダウンロード用 Blob |
| `exportedPsd` | `blob: Blob, filename: string` | `sketch_YYYYMMDD_HHmmss.psd` のダウンロード用 Blob |
| `restored` | `projectId: string, state: RestoredAppState` | 起動・切替・新規作成時にツール色・サイズ・硬度・用紙設定を UI へ同期 |
| `saveStatus` | `status: "saved" \| "error", savedAt?: number` | 画面右上の英語自動保存トーストを表示 |
| `projectsListed` | `projects: ProjectSummary[]` | `Projects` モーダル表示用のソート済みメタデータ＋サムネイル Blob 一覧 |
| `projectDeleted` | `projectId: string` | OPFS プロジェクト削除完了を通知 |
| `layersChanged` | `layers: LayerMeta[], activeLayerId: string` | レイヤー構成・順番・表示状態・透明度・アクティブ ID の変化を通知 |
| `pluginsUpdated` | `plugins: PluginSummary[], activeBrushPluginId, activeEraserPluginId, activePluginId` | 登録済みプラグイン一覧と各カテゴリの選択中プラグイン ID を通知 |
| `pluginImportResult` | `result: PluginImportResult` | `importPlugin` の成否（`pluginId` またはエラーメッセージ）を通知 |

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [🖥️ 5. UIコンポーネント](./05-ui-components.md)
- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
