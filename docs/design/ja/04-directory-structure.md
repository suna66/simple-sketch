# 📁 4. ディレクトリ構造

リポジトリ全体の構成と、`sketch-app/src/` 配下の各モジュールの役割をまとめます。

---

## 🌳 リポジトリ全体構造

```text
simple-sketch/
├── AGENTS.md                 # AI エージェント・開発ガイドライン
├── CHANGELOG.md              # 変更履歴
├── LICENSE                   # MIT ライセンス
├── README.md                 # プロジェクト概要
├── docs/                     # 設計・仕様ドキュメント
│   ├── spec.md               # 仕様メモ
│   └── wiki/                 # 本設計ドキュメント群
├── test/                     # Playwright 機能別 E2E テストスイート
│   ├── README.md             # E2E セットアップ・実行手順
│   ├── playwright.config.ts
│   ├── helpers/
│   └── specs/
└── sketch-app/               # SPA アプリケーションルート
    ├── index.html
    ├── package.json
    ├── tsconfig.app.json
    ├── vite.config.ts
    ├── public/               # ファビコン、SVG スプライト、PWA アイコン
    └── src/                  # ソースコード
```

---

## 📂 `sketch-app/src/` モジュール一覧

```mermaid
graph TD
    main["main.tsx"] --> App["App.tsx"]
    App --> ThreeView["components/canvas/ThreeView.tsx"]
    ThreeView --> Hooks["hooks/* (4フック)"]
    ThreeView --> Canvas["components/canvas/* (BrushCursor, BrushEvent)"]
    ThreeView --> Toolbar["components/toolbar/* (9ファイル)"]
    ThreeView --> BrushPanel["components/brush-panel/* (4ファイル)"]
    ThreeView --> LayerPanel["components/layer-panel/LayerPanel.tsx"]
    ThreeView --> Common["components/common/Toast.tsx"]
    Hooks -. "Web Worker" .-> Worker["worker/brush.worker.ts"]
    Worker --> Engine["worker/brush/BrushEngine.ts"]
    Engine --> LM["worker/brush/LayerManager.ts"]
    Engine --> SQ["worker/brush/StrokeQueue.ts"]
    Engine --> VT["worker/brush/ViewTransformController.ts"]
    Engine --> THM["worker/brush/TileHistoryManager.ts"]
    Engine --> DataFile["worker/storage/dataFile.ts"]
    Engine --> Mats["worker/materials/PluginMaterial.ts"]
    Engine --> Plugins["worker/plugins/*"]
    Engine --> Paper["worker/papers/PaperMaterial.ts"]
    THM --> Util["worker/storage/utility.ts"]
    DataFile --> Util
```

### メインスレッド（UI / フック / 入力制御）

| パス | 役割 |
| :--- | :--- |
| `sketch-app/src/main.tsx` | React エントリーポイント（`StrictMode` で `App` をマウント） |
| `sketch-app/src/App.tsx` | ルートコンポーネント（全画面 `ThreeView` を配置） |
| `sketch-app/src/hooks/useSketchWorker.ts` | `OffscreenCanvas` 生成、Worker ライフサイクル、`ResizeObserver`、`BrushEvent` 接続、`onmessage`、`visibilitychange`/`pagehide` 自動保存フラッシュ |
| `sketch-app/src/hooks/useKeyboardShortcuts.ts` | グローバルキーボードショートカット処理（ツール、サイズ、ビュー操作、Space パン、Undo/Redo） |
| `sketch-app/src/hooks/useSaveToast.ts` | 自動保存トーストの状態および自動非表示タイマー管理 |
| `sketch-app/src/hooks/useDropdown.ts` | 外側クリック・`Escape` キーで閉じるドロップダウン共通フック |
| `sketch-app/src/components/canvas/ThreeView.tsx` | UI 状態・フック・ツールバー・ブラシパネル・オーバーレイを結線するキャンバスホスト |
| `sketch-app/src/components/canvas/BrushCursor.tsx` | ブラシサイズに応じた円形カーソルオーバーレイ |
| `sketch-app/src/components/canvas/BrushEvent.ts` | ポインター入力、スタイラスパームリジェクション、2本指ピンチ/パン/回転（`cancelStroke`）、3本指 Undo、ホイール制御 |
| `sketch-app/src/components/brush-panel/BrushCtrl.tsx` | 画面左右へ切り替え可能なフローティングパネル（`BrushMaterial` / `BrushSize` / `Undo` / Clear Canvas） |
| `sketch-app/src/components/brush-panel/BrushMaterial.tsx` | ペン／消しゴム分離ボタン（非アクティブ時は切替、アクティブ時再クリックでプラグインポップオーバー展開）、硬度循環（`supportsGrade` 連動）、カラーピッカー |
| `sketch-app/src/components/brush-panel/BrushSize.tsx` | `BrushCtrl` 内の縦型ブラシサイズスライダー（`1–100px`） |
| `sketch-app/src/components/brush-panel/Undo.tsx` | Undo / Redo ボタン |
| `sketch-app/src/components/layer-panel/LayerPanel.tsx` | 画面右上の丸ボタンから開くレイヤー管理ポップアップ（追加・選択・削除・`↑`/`↓` 順番入替・表示切替・透明度スライダー） |
| `sketch-app/src/components/toolbar/Projects.tsx` | 上部ツールバー左端のボタン＆タブ切替モーダル（`Projects` タブで OPFS 作品管理、`Plugins` タブで ZIP プラグイン取込・削除） |
| `sketch-app/src/components/toolbar/ViewMenu.tsx` | 狭幅ビューポート（`md` 未満）用のビュー操作ポップオーバー |
| `sketch-app/src/components/toolbar/Zoom.tsx` | ズームイン/アウトボタンと倍率表示 |
| `sketch-app/src/components/toolbar/Flip.tsx` | 水平反転トグルボタン |
| `sketch-app/src/components/toolbar/Rotate.tsx` | 15° 単位の左右回転ボタンと角度表示 |
| `sketch-app/src/components/toolbar/ZoomReset.tsx` | ビューリセットボタン |
| `sketch-app/src/components/toolbar/Paper.tsx` | 用紙パターン選択ドロップダウン（Plain / Grid / Ruled） |
| `sketch-app/src/components/toolbar/Export.tsx` | PNG / PSD エクスポートドロップダウン |
| `sketch-app/src/components/toolbar/Help.tsx` | キーボードショートカット一覧モーダルダイアログ |
| `sketch-app/src/components/common/Toast.tsx` | 画面右上の英語自動保存トースト（`Saved` / `Failed to save`） |

### Web Worker スレッド（描画エンジン）

| パス | 役割 |
| :--- | :--- |
| `sketch-app/src/worker/brush.worker.ts` | Worker メッセージ受信ディスパッチャおよび共通型の re-export |
| `sketch-app/src/worker/brush/types.ts` | ツール種別、鉛筆硬度プリセット（`PencilGrade` / `PENCIL_CONFIGS`）、定数、Worker メッセージ型定義 |
| `sketch-app/src/worker/brush/BrushEngine.ts` | 描画エンジン統括（WebGPURenderer、シーン、GPU タスクキュー、自動保存・プロジェクト管理、アニメーションループ） |
| `sketch-app/src/worker/brush/LayerManager.ts` | 複数レイヤー（最大 16 枚）の `RenderTarget` / `displayMesh` 生成・並び替え・破棄管理 |
| `sketch-app/src/worker/brush/StrokeQueue.ts` | ストローク補間と固定長スタンプキュー（`InstancedMesh` 転送、サイズ 0 スタンプをスキップ） |
| `sketch-app/src/worker/brush/ViewTransformController.ts` | ズーム・パン・回転・反転とスクリーン⇔キャンバス座標変換 |
| `sketch-app/src/worker/brush/TileHistoryManager.ts` | `256×256` タイル差分方式の Undo / Redo マネージャーおよび `revertStroke()` |
| `sketch-app/src/worker/materials/Material.ts` | 描画マテリアル抽象基底クラス（所有テクスチャの追跡・`dispose()` 管理を含む） |
| `sketch-app/src/worker/materials/PluginMaterial.ts` | 宣言的 `manifest.json`（`pencil` / `stamp` / `eraser` プリセット）と単色マスク PNG デコード（`OffscreenCanvas`）駆動の汎用マテリアル |
| `sketch-app/src/worker/plugins/types.ts` | `BrushPluginManifest`・`PluginSummary`・ビルトイン予約 ID（`000000`, `999999`）・マニフェスト検証スキーマ定義 |
| `sketch-app/src/worker/plugins/PluginArchive.ts` | `fflate` による ZIP 解凍および Zip Slip / Zip Bomb / PNG 解像度検証 |
| `sketch-app/src/worker/plugins/PluginStorage.ts` | `writeBinaryFile` によるクロスブラウザ OPFS（`/plugins/<pluginId>/`、Safari/iOS 対応）保存・スタンプ PNG 遅延読み込み・`navigator.storage.persist()` 要求 |
| `sketch-app/src/worker/plugins/PluginRegistry.ts` | ビルトイン ZIP（`/assets/plugin/index.json`・オフライン時フォールバック付き）と OPFS 外部プラグインの統合管理・ビルトイン ID 保護・オンデマンドスタンプ解決 |
| `sketch-app/src/worker/papers/PaperMaterial.ts` | 背景用紙シェーダー（無地・罫線・方眼） |
| `sketch-app/src/worker/storage/dataFile.ts` | PNG / PSD エクスポート、軽量サムネイル生成、OPFS プロジェクト永続化（`saveData`, `loadData`, `listProjects`, `deleteProject`, `state.json`） |
| `sketch-app/src/worker/storage/utility.ts` | 動的拡張 RGBA RLE 圧縮/展開、バッファ比較、矩形抽出、クロスブラウザ OPFS ファイルヘルパー |

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [🖥️ 5. UIコンポーネント](./05-ui-components.md)
- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
