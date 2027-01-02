# 🖌️ 6. 描画エンジンとシェーダー

Web Worker 内の描画処理は、`BrushEngine`、`StrokeQueue`、`ViewTransformController`、および TSL（Three.js Shading Language）ベースの各種マテリアルで構成されています。

---

## ⚙️ BrushEngine (`sketch-app/src/worker/brush/BrushEngine.ts`)

`BrushEngine` は `WebGPURenderer` の初期化からシーン構築、ストローク処理、アニメーションループ、リソース破棄までを一元管理します。

- **非同期初期化 (`init`)** (`sketch-app/src/worker/brush/BrushEngine.ts:79-206`)
  `new THREE.WebGPURenderer({ canvas, antialias: false, alpha: false })` を `await this.renderer.init()` で初期化後、描画用 `layerTarget`、焼き込み用 `bakeScene` / `bakeCamera`、表示用 `displayScene` / `displayCamera`、`TileHistoryManager` を構築し、初期ズームを画面高さフィット（`viewTransform.setZoom(height / docHeight)`）に設定して `setAnimationLoop(this.tick)` を開始します。
- **鉛筆硬度の切り替え (`setPencilGrade`)** (`sketch-app/src/worker/brush/BrushEngine.ts`)
  `gpuQueue` 上で未処理スタンプをフラッシュした後、`PENCIL_GRADE_LIST[idx]`（デフォルト `"HB"`）をキャッシュ済みの全 `PluginMaterial.grade` に反映します。
- **プラグイン管理とフォールバック (`importPlugin`, `deletePlugin`, `setPlugin`)**:
  `PluginRegistry` 経由で ZIP パッケージの検証・OPFS 永続化を行い（ビルトイン ID `000000` / `999999` は削除・上書き不可かつオフラインフォールバック付き）、外部スタンプ PNG を OPFS からオンデマンド読み込みして ID 単位で `PluginMaterial` を遅延生成・キャッシュします。外部プラグイン上書き時は旧マテリアルを `.dispose()` し、選択中の外部プラグインが削除された場合はビルトインへ自動フォールバックします。
- **WebGL バックエンド互換** (`sketch-app/src/worker/brush/BrushEngine.ts:179-184`)
  `isWebGLBackend` が真の場合、RenderTarget の Y 軸反転を吸収するため `layerPlane.scale.y = -1` を適用します。
- **一時スポイト色サンプリング (`pickColorAt`, `DES-BRUSH-007`)**:
  `viewTransform.screenToCanvas(screenX, screenY)` で変換した整数ドキュメント座標が `[0, docWidth) × [0, docHeight)` 内の場合のみ、最新座標 1 件の coalescing 付きで GPU キューを実行します。未フラッシュスタンプを焼き込んだ後、用紙色 `#f8f7f3` をベースに全可視レイヤー（`visible && opacity > 0`）から `1×1` ピクセル（WebGL2 時は `readY = docHeight - 1 - docY`）を読み取って下から順にアルファ合成し、得られた 24-bit RGB 色を `brushColor` と全ブラシマテリアルへ反映して `colorPicked` を通知します（`brushAlpha`・選択ツール・Undo 履歴・投げ縄未確定選択は変更しません）。
- **リソース破棄 (`dispose`)** (`sketch-app/src/worker/brush/BrushEngine.ts:449-465`)
  `renderer`、`layerTarget`、`stampMesh.geometry`、`TileHistoryManager`、全マテリアル、`paperMaterial` に対して明示的に `.dispose()` を呼び出します。

---

## 🗂️ LayerManager (`sketch-app/src/worker/brush/LayerManager.ts`)

- **レイヤー管理 (`LayerEntry[]`, 上限 `MAX_LAYERS = 16`)**:
  各レイヤーに専用の `RenderTarget`・`displayMaterial`（`opacityNode = uniform(meta.opacity)`）・`displayMesh`（`PlaneGeometry` は共有）を保持し、`layers[0]` を最背面（`renderOrder = 1`）、`layers[length - 1]` を最前面として描画します。
- **GPU タスク直列化とフラッシュ**:
  `selectLayer` / `addLayer` / `deleteLayer` / `reorderLayer` の各操作は必ず `gpuQueue` 内で `await this.flushStampsAsync()` を実行した後に切り替え、前レイヤーの未焼き込みスタンプが他レイヤーへ混入するのを防ぎます。
- **クリアと破棄**:
  `clearLayer` はアクティブレイヤーのみを透明クリアします。`deleteLayer` 時は対象レイヤーの `renderTarget` と `displayMaterial` を即座に `.dispose()` し、`canvasGroup` から除外します。

---

## 〰️ StrokeQueue (`sketch-app/src/worker/brush/StrokeQueue.ts`)

`StrokeQueue` はゼロアロケーションの固定長バッファを用いて、ポインター入力からスタンプ生成・バッチ描画までを行います。

- **固定長バッファ (`DES-BRUSH-003`)**: `Float32Array(MAX_STAMPS_PER_FRAME * STAMP_STRIDE)`（`8192 × 6` 要素：`[x, y, sizeX, sizeY, rotation, pressure]`）を事前確保し、GC 負荷を抑えつつ傾き連動の異方性スケールに対応します。
- **2点間補間 (`enqueueSegment`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  - 隣接する `PointerPoint` 間で `x`, `y`, `pressure`, `tiltX`, `tiltY` を補間します（`FR-003`, `FR-006`）。
  - 短径基準 `avgMinorSize` の `0.18` 倍（最小 `0.8px`）間隔 `step` でスタンプを補間生成し、サイズ 0・筆圧 0 のスタンプはスキップします。
  - 生成と同時に `TileHistoryManager.expandBounds(stampX, stampY, Math.max(sizeX, sizeY) * 0.75)` でダーティ領域を拡張し、引き伸ばした傾きスタンプの取りこぼしを防ぎます。
  - キューが `8192` 件に達した場合はストローク途中でも `flushCurrentStamps()` を呼び出して溢れを防ぎます。
- **GPU バッチ転送 (`flushToLayer`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  異方性 2D 回転スケール行列（`matrix[0] = cos(rot) * sizeX`, `matrix[1] = sin(rot) * sizeX`, `matrix[4] = -sin(rot) * sizeY`, `matrix[5] = cos(rot) * sizeY`）を組み立て、`stampMesh.instanceMatrix` と `aPressure` 属性に `addUpdateRange` で必要範囲のみマークして `layerTarget` へ `autoClear = false` で描画します。
- **クイックシェイプ認識・ドラッグ調整 (`ShapeRecognizer.ts`, `DES-BRUSH-004`)**:
  ブラシ描画中に間引き点列（最大 `2048` 点）を保持し、`snapShape` 受信時に **直線・円（真円/楕円、縦横比 `< 1.18` で真円化）・三角形・四角形** を認識します。`TileHistoryManager.restoreActiveLayerFromShadow()` で手描きストロークを巻き戻して理想図形を現在のブラシ質感で再描画し、`pointerup` までの後続 `pointermove` で終点やサイズ・回転をリアルタイム調整します（1 バッファ内の最終点のみ再描画）。
- **ラフ画の迷い線除去・線画整理 (`RoughLineCleaner.ts`, `DES-BRUSH-011`)**:
  外部 AI や通信を使わない純アルゴリズムでアクティブレイヤー（選択マスク保持時はマスク内限定）の非透明タイト BBox を処理します。3×3 ガウス平滑化（鉛筆紙目の粒状穴補完）＋薄線カット二値化、3-4 Chamfer 距離変換による元ラフ局所線幅（強弱）マップ算出、分離可能 1D モルフォロジー閉処理による近接多重迷い線統合、非再帰 Zhang-Suen 細線化（上限 64 反復）、分岐ヒゲ枝刈り・孤立ノイズ除去、連続ポリライン追跡・反復 RDP 簡略化・2 パス Chaikin 平滑化を経て、現在選択色（`brushColor`）と元ラフ局所太さ×`weightScale` を反映した丸端アンチエイリアス線として再描画します。プレビュー時は用紙上に元ラフ `25%`＋清書線を重ねた縮小 PNG Blob を返却し、適用時は `LayerManager.addLayer("Clean")` で直上に新規 `Clean N` レイヤーを生成して焼き込み、元ラフレイヤーの不透明度を自動で `25%` へ下げます（非破壊・一時 GPU リソース即 `.dispose()`）。
- **選択マスク・10px色境界自動補正・タップ自動選択 (`SelectionMaskManager.ts`, `RegionExtraction.ts`, `DES-BRUSH-010`)**:
  ドキュメント解像度（`1200×1697`）の `Uint8Array` マスクと共有 GPU `DataTexture`、および穴あき・複数飛び地にも対応するフルスクリーンクワッドのマーチングアンツ TSL オーバーレイを管理します。選択ツール（`M`）ではポインター移動量により **タップ（画面上 `<= 8px`）＝`RegionExtraction.extractFloodFillRegion` による全可視レイヤー参照・幅 `3px` 隙間閉じ・`+1px` 白フチ対策付き自動選択（マジックワンド）** と、**ドラッグ（`> 8px`）＝常時 ON の 10px 色境界自動補正（`snapPolygonToColorEdges`: 辺リサンプリング＋3×3 ガウス平滑化＋RGB 勾配＋ドキュメント座標半径 `10px` 以内の最近傍強境界吸着）付きフリーハンド選択** をシームレスに兼用します。`combineMode`（`"add"`［既定］ / `"replace"` / `"subtract"`）によるマスク合成および選択反転を提供します。`PluginMaterial` の全ブラシ・消しゴムシェーダは `SelectionMaskBinding` を通じて `positionWorld.xy` からマスクテクスチャを参照し、`opacityNode` へ乗算することで選択範囲外へのはみ出しを防ぎ、バケツ塗りつぶし（`FloodFillManager`）と投げ縄 Fill（`LassoSelectionManager`）もアクティブな選択マスクで描画ピクセルをクリップします（マスク非アクティブ時は `enabledUniform = 0.0` で回帰ゼロ）。
- **隙間閉じ付きフラッドフィル (`FloodFillManager.ts`, `RegionExtraction.ts`, `DES-BRUSH-008`)**:
  `floodFill` 受信時、表示中の全可視レイヤー（`visible && opacity > 0`）を `readRenderTargetPixelsAsync`（WebGL2 は行反転正規化）で用紙色 `#f8f7f3` へ下から順に合成した参照画像を構築します。クリック種点との RGB 最大チャネル差 `> 32` を壁マスクとし、半径 `2px` の分離可能 1D 膨張フィルタで幅 `3px` 以下の隙間を閉鎖したうえで非再帰スキャンライン BFS 塗りつぶし（細い角向けの近傍フォールバック付き）を実行します。さらに元壁内での `2px` 復元膨張＋`1px` 白フチ対策拡張を行い、最小バウンディングボックスのみ選択中ブラシの `manifest.shader.paperGrain` 付き TSL マテリアル（`NormalBlending`, WebGL2 行反転整合）でアクティブレイヤーへ焼き込み→一時 `DataTexture` 即 `.dispose()`→`TileHistoryManager` へ 1 手 Undo 記録します。
- **投げ縄範囲選択・コピー・8点ハンドル変形・投げ縄塗り (`LassoSelectionManager.ts`, `DES-BRUSH-005`, `DES-BRUSH-006`, `DES-BRUSH-009`)**:
  `mode: "cut" | "copy" | "fill"`（初期値 `"cut"`）を管理します。
  - **`cut` / `copy`（カット・コピー＆移動・拡大縮小・反転, `DES-BRUSH-005`, `DES-BRUSH-009`）**: アクティブレイヤー上にマーチングアンツ閉ポリゴン選択枠＋バウンディング矩形枠＋8点リサイズハンドル（四隅4点＋四辺中央4点、ズーム非依存サイズ・当たり判定）を表示します。範囲内ドラッグで移動、四隅ハンドルドラッグで縦横比維持拡縮（`Shift` 押下時は自由変形）、四辺ハンドルドラッグで 1 軸自由伸縮、アンカー対辺越えドラッグで左右／上下／両軸反転（最小絶対サイズ `8px` クランプ）を元 `floatingTex` から非破壊プレビュー（等倍時 `NearestFilter`、拡縮時 `LinearFilter`）します。`cut` は元領域をくり抜いて移動し、`copy` は元レイヤーを消去せず複製ピクセルのみ合成します（無操作／恒等変換コミット時は履歴なし）。確定前の `Escape` / `Undo` は破棄して元状態へ戻し、確定時は元 `bbox` と最終 `currentRect` の双方を dirty 範囲に含めて `TileHistoryManager` に Undo 1 手として記録します。
  - **`fill`（投げ縄塗り, `DES-BRUSH-006`）**: ドラッグ中は事前確保済みの `outlinePositions` で輪郭線のみを更新し、`pointerup` 時に有効な多角形（頂点 `>= 3` かつ幅または高さ `>= 4px`・ドキュメント境界クリップ）であれば `shadowTarget` 退避後に `OffscreenCanvas`（非ゼロ規則 `nonzero`・現在 `brushColor` / `brushAlpha`・アンチエイリアス付き塗り）で一時 `DataTexture` を生成し、専用 `blitFillMesh`（`NormalBlending`、選択中ブラシの `manifest.shader.paperGrain` に応じた `positionWorld.xy` 紙目ノイズ適用、WebGL2 行反転整合）でアクティブレイヤーへ即時焼き込み＆即 `.dispose()`、1 手 Undo 履歴を記録します。ドラッグ中の `cancelStroke` / `cancelSelection` / `undo` は輪郭線を破棄し履歴を消費しません。`cut` / `copy` 未確定状態から別モードへ切り替えた場合は移動・変形を自動確定してから切り替えます。

---

## 🧭 ViewTransformController (`sketch-app/src/worker/brush/ViewTransformController.ts`)

ビューポートのズーム（`0.1`〜`10.0` 倍）、回転、水平反転（`flipX`）、パンを管理し、画面座標からドキュメント座標への逆変換を行います。

```mermaid
flowchart LR
    Screen["スクリーン座標 (screenX, screenY)"] --> T1["1. 中心 & パンの逆平行移動"]
    T1 --> T2["2. -rotation で逆回転"]
    T2 --> T3["3. zoom と flipX の逆スケール"]
    T3 --> Doc["ドキュメント座標 (docX, docY)"]
```

- **傾きベクトル逆変換 (`screenTiltToCanvas`, `DES-BRUSH-002`)**:
  `NaN` / `Infinity` を `0` へ正規化して `[-90, 90]` 度にクランプし（`FR-006`）、キャンバス回転（`-rotation`）および水平反転（`flipX`）を逆変換することで、画面上の実際のペン傾き方向と幅広方向を常に一致させます（`FR-007`）。

- **起動時フィットズーム (`setZoom`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:93-95`)
  ズーム倍率を直接設定します（`BrushEngine.init()` での起動時フィット表示に使用）。
- **カーソル基準ズーム (`zoomAt`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:124-154`)
  ズーム前のカーソル下ドキュメント座標 `local` を取得し、ズーム倍率更新後に同じドキュメント座標が同じスクリーン座標 `(screenX, screenY)` に留まるよう `panX` / `panY` を再計算します。
- **座標確定タイミング**: `BrushEngine.processPointer()` は `gpuQueue` へ投入する**前**に `screenToCanvas()` を実行するため、非同期実行中にビューが動いてもストローク座標がズレません（`sketch-app/src/worker/brush/BrushEngine.ts:212-223`）。

---

## 🎨 TSL ノードマテリアルとシェーダー

すべての描画マテリアルは `Material` 抽象基底クラス（`sketch-app/src/worker/materials/Material.ts`）を継承し、`colorUniform`（`uniform(new THREE.Color(...))`）、`toolSize`（`1.0–200.0`）、および所有 GPU テクスチャの破棄管理を共通化しています。

### 1. PluginMaterial (`sketch-app/src/worker/materials/PluginMaterial.ts`)
従来の個別クラスを置き換える、`manifest.json`（`schemaVersion: 1`）+ 単色マスク PNG 駆動の汎用 TSL マテリアルです。
- **単色マスク PNG デコード (`decodeMaskPng`)**:
  スタンプ PNG を Worker 内で `createImageBitmap()` → `OffscreenCanvas` でデコードし（透過 PNG はアルファ値、不透明 PNG は輝度を使用）、`registerTexture()` で破棄追跡された `THREE.DataTexture` を生成します。PNG 省略時は放射状 `smoothstep` マスクを使用します。
- **シェーダープリセット (`shader.preset`: `"pencil" | "stamp" | "eraser"`)**:
  - `pencil` / `stamp`: 必要に応じてワールド座標 `positionWorld.xy` ベースの紙目ノイズを乗算し、筆圧に応じた閾値 `threshold.base - vPressure * threshold.pressureScale` で `smoothstep` 合成します。
  - `eraser`: `CustomBlending`（`ZeroFactor` / `OneMinusSrcAlphaFactor`）により `destination-out` 相当のアルファ減算を行い、レイヤーの透明性を保ちます。
- **スタンプ配置・硬度連動・傾きシェーディング (`applyStamp`, `DES-PLUGIN-002`)**:
  `supportsGrade: true` の場合は `PENCIL_CONFIGS`（`2H`–`4B`）、`false` の場合は `stroke.defaultGradeConfig` を適用し、`spacing` 間隔制御・サイズ比例 `jitter`・`rotation`（`"none"`, `"random"`, `{ rangeRad }`）を計算します。
  `manifest.tilt?.enabled === true` の場合（`FR-001`〜`FR-005`, `NFR-004`）:
  - `tiltDeg = Math.min(90, Math.hypot(p.tiltX, p.tiltY))` を `[startAngleDeg, 75]` で `smoothstep` 正規化して `tiltFactor ∈ [0, 1]` を算出。
  - `sizeX = Math.min(MAX_TOOL_SIZE, baseSize * (1 + (maxWidthScale - 1) * tiltFactor))`、`sizeY = baseSize`。
  - `pressure = density * (1 - (1 - opacityScale) * tiltFactor)` とすることで、既存の `threshold = base - vPressure * pressureScale` によりシェーダー分岐を増やさず濃度減衰＋紙目強調（かすれ）を実現。
  - `tiltFactor > 0` のときは `rotation = Math.atan2(tiltY, tiltX)` に揃える。
- **ビルトイン・サンプルプラグイン (`plugins/`)**:
  - `builtin-pencil`（`000000`）: `stamp.png`・紙目ノイズ・6段階硬度対応を備えたビルトイン鉛筆。
  - `builtin-eraser`（`999999`）: 放射状アルファ減算のビルトイン消しゴム。
  - `sample-tattoo-dot`: 4 針点描ブラシを切り出した外部サンプル ZIP。

### 2. PaperMaterial (`sketch-app/src/worker/papers/PaperMaterial.ts`)
- **プロシージャル用紙パターン** (`sketch-app/src/worker/papers/PaperMaterial.ts:59-145`):
  UV 座標に用紙サイズ（`1200×1697`）を乗算し、`fract(paperPosition / spacing)`（デフォルト `spacing = 40px`, `lineWidth = 1px`）からセル境界距離を計算します。`_mode` ユニフォーム（`0: plain`, `1: ruled`, `2: grid`）によりテクスチャ切り替えなしで瞬時に用紙パターンを変更します。

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [💾 7. 履歴管理とデータ永続化](./07-history-and-persistence.md)
