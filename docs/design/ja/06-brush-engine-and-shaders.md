# 🖌️ 6. 描画エンジンとシェーダー

Web Worker 内の描画処理は、`BrushEngine`、`StrokeQueue`、`ViewTransformController`、および TSL（Three.js Shading Language）ベースの各種マテリアルで構成されています。

---

## ⚙️ BrushEngine (`sketch-app/src/worker/brush/BrushEngine.ts`)

`BrushEngine` は `WebGPURenderer` の初期化からシーン構築、ストローク処理、アニメーションループ、リソース破棄までを一元管理します。

- **非同期初期化 (`init`)** (`sketch-app/src/worker/brush/BrushEngine.ts:79-206`)
  `new THREE.WebGPURenderer({ canvas, antialias: false, alpha: false })` を `await this.renderer.init()` で初期化後、描画用 `layerTarget`、焼き込み用 `bakeScene` / `bakeCamera`、表示用 `displayScene` / `displayCamera`、`TileHistoryManager` を構築し、初期ズームを画面高さフィット（`viewTransform.setZoom(height / docHeight)`）に設定して `setAnimationLoop(this.tick)` を開始します。
- **鉛筆硬度の切り替え (`setPencilGrade`)** (`sketch-app/src/worker/brush/BrushEngine.ts:286-295`)
  `gpuQueue` 上で未処理スタンプをフラッシュした後、`PENCIL_GRADE_LIST[idx]`（デフォルト `"HB"`）を `PencilMaterial.grade` に反映します。
- **WebGL バックエンド互換** (`sketch-app/src/worker/brush/BrushEngine.ts:179-184`)
  `isWebGLBackend` が真の場合、RenderTarget の Y 軸反転を吸収するため `layerPlane.scale.y = -1` を適用します。
- **リソース破棄 (`dispose`)** (`sketch-app/src/worker/brush/BrushEngine.ts:449-465`)
  `renderer`、`layerTarget`、`stampMesh.geometry`、`TileHistoryManager`、全マテリアル、`paperMaterial` に対して明示的に `.dispose()` を呼び出します。

---

## 🗂️ LayerManager *(設計中・未実装)* (`docs/.spec/layer-support.md`)

> **注記**: 現行実装は単一レイヤー（`DEFAULT_LAYER_ID = "main"`）です。以下はマルチレイヤー対応時の設計仕様を示します。

- **レイヤー管理 (`LayerEntry[]`, 上限 `MAX_LAYERS = 16`)**:
  各レイヤーに専用の `RenderTarget`・`displayMaterial`（`opacityNode = uniform(meta.opacity)`）・`displayMesh`（`PlaneGeometry` は共有）を保持し、`layers[0]` を最背面（`renderOrder = 1`）、`layers[length - 1]` を最前面として描画します。
- **GPU タスク直列化とフラッシュ**:
  `selectLayer` / `addLayer` / `deleteLayer` / `reorderLayer` の各操作は必ず `gpuQueue` 内で `await this.flushStampsAsync()` を実行した後に切り替え、前レイヤーの未焼き込みスタンプが他レイヤーへ混入するのを防ぎます。
- **クリアと破棄**:
  `clearLayer` はアクティブレイヤーのみを透明クリアします。`deleteLayer` 時は対象レイヤーの `renderTarget` と `displayMaterial` を即座に `.dispose()` し、`canvasGroup` から除外します。

---

## 〰️ StrokeQueue (`sketch-app/src/worker/brush/StrokeQueue.ts`)

`StrokeQueue` はゼロアロケーションの固定長バッファを用いて、ポインター入力からスタンプ生成・バッチ描画までを行います。

- **固定長バッファ**: `Float32Array(MAX_STAMPS_PER_FRAME * STAMP_STRIDE)`（`8192 × 5` 要素：`[x, y, size, rotation, pressure]`）を事前確保し、描画中の GC 負荷を抑えています（`sketch-app/src/worker/brush/StrokeQueue.ts`）。
- **2点間補間 (`enqueueSegment`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  - 2点間の距離 `dist` に対して、平均筆圧に応じたサイズ `avgSize` の `0.18` 倍（最小 `0.8px`）間隔 `step` でスタンプを補間生成します（サイズ 0・筆圧 0 のスタンプはスキップ）。
  - 生成と同時に `TileHistoryManager.expandBounds(stampX, stampY, size * 0.75)` でダーティ領域を拡張します。
  - キューが `8192` 件に達した場合はストローク途中でも `flushCurrentStamps()` を呼び出して溢れを防ぎます。
- **GPU バッチ転送 (`flushToLayer`)** (`sketch-app/src/worker/brush/StrokeQueue.ts`)
  `stampMesh.instanceMatrix` と `aPressure` 属性に `addUpdateRange` で必要範囲のみマークして `layerTarget` へ `autoClear = false` で描画します。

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

- **起動時フィットズーム (`setZoom`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:93-95`)
  ズーム倍率を直接設定します（`BrushEngine.init()` での起動時フィット表示に使用）。
- **カーソル基準ズーム (`zoomAt`)** (`sketch-app/src/worker/brush/ViewTransformController.ts:124-154`)
  ズーム前のカーソル下ドキュメント座標 `local` を取得し、ズーム倍率更新後に同じドキュメント座標が同じスクリーン座標 `(screenX, screenY)` に留まるよう `panX` / `panY` を再計算します。
- **座標確定タイミング**: `BrushEngine.processPointer()` は `gpuQueue` へ投入する**前**に `screenToCanvas()` を実行するため、非同期実行中にビューが動いてもストローク座標がズレません（`sketch-app/src/worker/brush/BrushEngine.ts:212-223`）。

---

## 🎨 TSL ノードマテリアルとシェーダー

すべての描画マテリアルは `Material` 抽象基底クラス（`sketch-app/src/worker/materials/Material.ts:16-77`）を継承し、`colorUniform`（`uniform(new THREE.Color(...))`）と `toolSize`（`1.0–200.0`）を共通管理します。

### 1. PencilMaterial (`sketch-app/src/worker/materials/PencilMaterial.ts`)
- **紙目とグラファイト粒子の合成** (`sketch-app/src/worker/materials/PencilMaterial.ts:37-69`):
  - `64×64` のプロシージャル `DataTexture`（円形エッジ減衰 + べき乗ランダムノイズ）をスタンプ単位でサンプリング。
  - ワールド座標 `positionWorld.xy` ベースのハッシュノイズで紙の凹凸（`paper`：`0.45`〜`1.0`）を生成。
  - インスタンス属性 `aPressure` に応じた閾値 `threshold = 1.0 - vPressure * 0.85` と `smoothstep` により、筆圧が弱いときは紙の凸部のみに色が乗り、強いときは密に塗りつぶされる鉛筆質感を表現します。
- **鉛筆硬度プリセット (`PencilGrade`)** (`sketch-app/src/worker/brush/types.ts:62-85`, `PencilMaterial.ts:74-106`):
  6 種類の硬度（`2H`, `H`, `HB`, `B`, `2B`, `4B`、デフォルト `"HB"`）を `PENCIL_CONFIGS`（`{ gamma, maxDensity, minSizeRatio }`）で定義しています。
  - 筆圧カーブ `pressure = Math.pow(rawPressure, config.gamma)` を適用。
  - スタンプ濃度を `density = pressure * config.maxDensity`、サイズを `toolSize * (minSizeRatio + pressure * (1 - minSizeRatio))` でスケーリングします。
- **ジッターと回転** (`sketch-app/src/worker/materials/PencilMaterial.ts:92-105`):
  サイズに応じた微小ジッター（`Math.min(1.5, size * 0.08)`）と `0〜2π` のランダム回転をスタンプごとに付与します。

### 2. EraserMaterial (`sketch-app/src/worker/materials/EraserMaterial.ts`)
- **放射状フォールオフ** (`sketch-app/src/worker/materials/EraserMaterial.ts:15-22`):
  UV 中心からの距離 `length(uv - 0.5)` に `smoothstep(1.0, 0.35, dist)` を適用し、`aPressure` で消去強度を乗算します（現在の `applyStamp` は一定の `toolSize`・`pressure = 1.0` でスタンプを配置）。
- **アルファ減算ブレンディング** (`sketch-app/src/worker/materials/EraserMaterial.ts:24-37`):
  背景色で塗りつぶすのではなく、`CustomBlending`（`ZeroFactor` / `OneMinusSrcAlphaFactor`）で `destination-out` 相当のアルファ減算を行い、レイヤーの透明性を保ちます。

### 3. PaperMaterial (`sketch-app/src/worker/papers/PaperMaterial.ts`)
- **プロシージャル用紙パターン** (`sketch-app/src/worker/papers/PaperMaterial.ts:59-145`):
  UV 座標に用紙サイズ（`1200×1697`）を乗算し、`fract(paperPosition / spacing)`（デフォルト `spacing = 40px`, `lineWidth = 1px`）からセル境界距離を計算します。`_mode` ユニフォーム（`0: plain`, `1: ruled`, `2: grid`）によりテクスチャ切り替えなしで瞬時に用紙パターンを変更します。

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [💾 7. 履歴管理とデータ永続化](./07-history-and-persistence.md)
