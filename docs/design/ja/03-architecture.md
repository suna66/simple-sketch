# 🏗️ 3. アーキテクチャ

本アプリケーションの最大の特徴は、**React UI（メインスレッド）と Three.js 描画エンジン（Web Worker スレッド）を完全に分離したアーキテクチャ**です。

---

## 🔒 スレッド境界と責務分離

1. **Worker 側での DOM 非依存** (`sketch-app/src/worker/`)
   `window`、`document`、`HTMLElement` を一切参照せず、`DedicatedWorkerGlobalScope`（`self`）と `OffscreenCanvas` のみを使用します。
2. **UI 側での Three.js 非依存** (`sketch-app/src/components/`)
   React コンポーネントは `three` や `three/webgpu` をインポートせず、`postMessage` 経由でコマンドを送信し、通知された状態（`viewChanged` / `historyChanged`）のみを保持します。
3. **Transferable Objects によるゼロコピー転送**
   初期化時の `OffscreenCanvas` (`sketch-app/src/hooks/useSketchWorker.ts`) およびポインター座標バッファ `Float32Array` (`sketch-app/src/components/canvas/BrushEvent.ts`) は `transfer` リストに指定して転送します。

---

## 🔄 システム全体構成とデータフロー

```mermaid
flowchart TB
    subgraph MainThread ["メインスレッド (components/* & hooks/*)"]
        UI["React ツールバー & BrushCursor"]
        Input["PointerEvent / WheelEvent / KeyboardEvent"]
        CanvasDOM["<canvas id='screen'>"]
    end

    subgraph WorkerThread ["Web Worker スレッド (brush.worker.ts)"]
        Dispatch["onmessage ディスパッチャ"]
        Engine["BrushEngine"]
        LM["LayerManager (Planned: layers[])"]
        GPUQ["gpuQueue (Promise 直列化キュー)"]
        VT["ViewTransformController"]
        SQ["StrokeQueue (最大8192スタンプ)"]
        THM["TileHistoryManager (256x256 差分)"]
        Renderer["WebGPURenderer (OffscreenCanvas)"]
        LayerRT["layerTarget / 各レイヤー RenderTarget (1200x1697)"]
        ShadowRT["shadowTarget (Undo用スナップショット)"]
    end

    CanvasDOM -- "transferControlToOffscreen()" --> Renderer
    Input -- "postMessage (Transferable Float32Array)" --> Dispatch
    UI -- "postMessage (setTool/setColor/zoomAt/undo/レイヤー操作 等)" --> Dispatch
    Dispatch --> Engine
    Engine --> LM
    Engine --> GPUQ
    Engine --> VT
    GPUQ --> SQ
    SQ -- "InstancedMesh 焼き込み" --> LayerRT
    SQ -- "beginStroke / expandBounds / commitStroke" --> THM
    THM <--> ShadowRT
    THM <--> LayerRT
    Renderer -- "setAnimationLoop (isDisplayDirty 時のみ描画)" --> CanvasDOM
    Engine -- "viewChanged / historyChanged / layersChanged / exportedBlob" --> UI
```

---

## 🎨 2段階レンダリングパイプライン

`BrushEngine` は描画レイヤーへの焼き込み（Bake）と画面表示（Display）を明確に分離しています（`sketch-app/src/worker/brush/BrushEngine.ts:87-174`）。

```mermaid
sequenceDiagram
    participant Main as ThreeView (Main)
    participant Engine as BrushEngine (Worker)
    participant SQ as StrokeQueue
    participant Layer as layerTarget (1200x1697)
    participant Display as OffscreenCanvas (Viewport)

    Main->>Engine: pointer (Float32Array)
    Engine->>Engine: screenToCanvas() で文書座標へ変換
    Engine->>SQ: enqueueGpuTask() 経由で processCanvasPointerBuffer()
    SQ->>SQ: 2点間補間し固定長 Float32Array にスタンプ蓄積
    SQ->>Layer: InstancedMesh で一括描画 (autoClear = false)
    Note over Engine,Display: tick() (setAnimationLoop)
    alt isDisplayDirty === true
        Engine->>Display: paperPlane + layerPlane を displayCamera で描画
        Engine->>Engine: isDisplayDirty = false
    end
```

### 1. Bake パイプライン（オフスクリーン蓄積）
- **ターゲット**: `layerTarget`（`1200×1697`、透明背景 `RGBAFormat` / `UnsignedByteType`）
- **カメラ**: `bakeCamera`（`OrthographicCamera(0, docWidth, 0, docHeight, -1, 1)`）
- **バッチ描画**: `stampMesh`（`THREE.InstancedMesh`、最大 `MAX_STAMPS_PER_FRAME = 8192` インスタンス）により、補間されたスタンプを 1 ドローコールで `layerTarget` に焼き込みます（`sketch-app/src/worker/brush/StrokeQueue.ts`）。

### 2. Display パイプライン（ビューポート合成）
- **ターゲット**: `null`（`OffscreenCanvas` 本体）
- **カメラ**: `displayCamera`（`OrthographicCamera(0, viewWidth, 0, viewHeight, -1, 1)`）
- **シーン構成**: `canvasGroup` 内に `paperPlane`（`z = -0.1`、`renderOrder = 0`）と描画レイヤー平面を配置し、`ViewTransformController` が `canvasGroup` の位置・回転・スケールを更新します（`sketch-app/src/worker/brush/BrushEngine.ts:138-167`）。
  - *マルチレイヤー設計（未実装 / `docs/.spec/layer-support.md`）*: 単一 `layerPlane` を `LayerManager` が管理する複数 `displayMesh`（`renderOrder = index + 1`、`opacityNode = uniform(meta.opacity)`、`visible` 対応）に置き換え、背面から前面へ順にアルファブレンドします。
- **省電力描画**: `isDisplayDirty` フラグが立っているフレームのみ `renderer.render(displayScene, displayCamera)` を実行します（`sketch-app/src/worker/brush/BrushEngine.ts:446-455`）。

---

## ⏳ GPU タスクの直列化 (`gpuQueue`)

WebGPU / WebGL バックエンドにおけるリソース競合やリードバックの不整合を防ぐため、`BrushEngine` は非同期 GPU 処理（ポインター処理、ツール切替、色変更、サイズ変更、Undo/Redo、クリア、エクスポート）を単一の Promise チェーン `gpuQueue` で直列化しています（`sketch-app/src/worker/brush/BrushEngine.ts:386-399`）。

```typescript
// sketch-app/src/worker/brush/BrushEngine.ts:386-399
private enqueueGpuTask(task: () => Promise<void> | void): void {
    this.pendingGpuTasks++;
    this.gpuQueue = this.gpuQueue
        .then(async () => {
            if (!this.isInitialized) return;
            await task();
        })
        .catch((error: unknown) => {
            console.error("BrushEngine GPU task failed:", error);
        })
        .finally(() => {
            this.pendingGpuTasks--;
        });
}
```

---

## 📚 関連ドキュメント

- [📁 4. ディレクトリ構造](./04-directory-structure.md)
- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
