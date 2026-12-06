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
    App --> ThreeView["components/view/ThreeView.tsx"]
    ThreeView --> Cursor["components/cursor/* (BrushCursor, BrushEvent)"]
    ThreeView --> Navi["components/navi/* (16ファイル)"]
    ThreeView -. "Web Worker" .-> Worker["worker/brush.worker.ts"]
    Worker --> Engine["worker/brush/BrushEngine.ts"]
    Engine --> SQ["worker/brush/strokeQueue.ts"]
    Engine --> VT["worker/brush/viewTransform.ts"]
    Engine --> THM["worker/brush/TileHistoryManager.ts"]
    Engine --> DataFile["worker/DataFile.ts"]
    Engine --> Mats["worker/materials/*"]
    Engine --> Paper["worker/papers/PaperMaterial.ts"]
    THM --> Util["worker/Utility.ts"]
    DataFile --> Util
```

### メインスレッド（UI / 入力制御）

| パス | 役割 |
| :--- | :--- |
| `sketch-app/src/main.tsx` | React エントリーポイント（`StrictMode` で `App` をマウント） |
| `sketch-app/src/App.tsx` | ルートコンポーネント（全画面 `ThreeView` を配置） |
| `sketch-app/src/components/view/ThreeView.tsx` | `OffscreenCanvas` ホスト、Worker ライフサイクル、キーボードショートカット、OPFS 復元・トースト・プロジェクト管理状態 |
| `sketch-app/src/components/cursor/BrushCursor.tsx` | ブラシサイズに応じた円形カーソルオーバーレイ |
| `sketch-app/src/components/cursor/BrushEvent.ts` | ポインター入力、スタイラスパームリジェクション、2本指ピンチ/パン/回転（`cancelStroke`）、3本指 Undo、ホイール制御 |
| `sketch-app/src/components/navi/BrushCtrl.tsx` | 画面左右へ切り替え可能なフローティングパネル（`BrushMaterial` / `BrushSize` / `Undo` / Clear Canvas） |
| `sketch-app/src/components/navi/BrushMaterial.tsx` | 制御化された鉛筆 / 消しゴム切り替え、鉛筆硬度（`HB`–`2H`）循環切替、カラーピッカー |
| `sketch-app/src/components/navi/BrushSize.tsx` | `BrushCtrl` 内の縦型ブラシサイズスライダー（`1–100px`） |
| `sketch-app/src/components/navi/Projects.tsx` | 上部ツールバー左端のプロジェクト一覧ボタン＆モーダル（サムネイル一覧・新規作成・切替・2段階削除） |
| `sketch-app/src/components/navi/Toast.tsx` | 画面右上の英語自動保存トースト（`Saved` / `Failed to save`） |
| `sketch-app/src/components/navi/ViewMenu.tsx` | 狭幅ビューポート（`md` 未満）用のビュー操作ポップオーバー |
| `sketch-app/src/components/navi/Zoom.tsx` | ズームイン/アウトボタンと倍率表示 |
| `sketch-app/src/components/navi/Flip.tsx` | 水平反転トグルボタン |
| `sketch-app/src/components/navi/Rotate.tsx` | 15° 単位の左右回転ボタンと角度表示 |
| `sketch-app/src/components/navi/ZoomReset.tsx` | ビューリセットボタン |
| `sketch-app/src/components/navi/Paper.tsx` | 用紙パターン選択ドロップダウン（Plain / Grid / Ruled） |
| `sketch-app/src/components/navi/Undo.tsx` | Undo / Redo ボタン |
| `sketch-app/src/components/navi/Reload.tsx` | レイヤークリアボタン |
| `sketch-app/src/components/navi/Export.tsx` | PNG / PSD エクスポートドロップダウン |
| `sketch-app/src/components/navi/Help.tsx` | キーボードショートカット一覧モーダルダイアログ |
| `sketch-app/src/components/navi/useDropdown.ts` | 外側クリック・`Escape` キーで閉じるドロップダウン共通フック |

### Web Worker スレッド（描画エンジン）

| パス | 役割 |
| :--- | :--- |
| `sketch-app/src/worker/brush.worker.ts` | Worker メッセージ受信ディスパッチャ |
| `sketch-app/src/worker/brush/types.ts` | ツール種別、鉛筆硬度プリセット（`PencilGrade` / `PENCIL_CONFIGS`）、定数、Worker メッセージ型定義 |
| `sketch-app/src/worker/brush/BrushEngine.ts` | 描画エンジン統括（WebGPURenderer、シーン、GPU タスクキュー、アニメーションループ） |
| `sketch-app/src/worker/brush/strokeQueue.ts` | ストローク補間と固定長スタンプキュー（`InstancedMesh` 転送） |
| `sketch-app/src/worker/brush/viewTransform.ts` | ズーム・パン・回転・反転とスクリーン⇔キャンバス座標変換 |
| `sketch-app/src/worker/brush/TileHistoryManager.ts` | `256×256` タイル差分方式の Undo / Redo マネージャー |
| `sketch-app/src/worker/materials/Material.ts` | 描画マテリアル抽象基底クラス |
| `sketch-app/src/worker/materials/PencilMaterial.ts` | 鉛筆シェーダー（TSL ノードマテリアル + グラファイト粒子テクスチャ） |
| `sketch-app/src/worker/materials/EraserMaterial.ts` | 消しゴムシェーダー（アルファ減算カスタムブレンディング） |
| `sketch-app/src/worker/papers/PaperMaterial.ts` | 背景用紙シェーダー（無地・罫線・方眼） |
| `sketch-app/src/worker/DataFile.ts` | PNG / PSD エクスポート、サムネイル生成、OPFS 自動保存シリアライズ |
| `sketch-app/src/worker/Utility.ts` | RGBA RLE 圧縮/展開、バッファ比較、矩形抽出、OPFS ファイル書き込みヘルパー |

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [🖥️ 5. UIコンポーネント](./05-ui-components.md)
- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
