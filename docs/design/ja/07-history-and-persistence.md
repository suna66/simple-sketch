# 💾 7. 履歴管理とデータ永続化

メモリ効率の高いタイル差分ベースの Undo/Redo 機構（`TileHistoryManager`）と、PNG / PSD エクスポート・OPFS 保存ユーティリティ（`DataFile` / `Utility`）について解説します。

---

## 🧱 TileHistoryManager (`sketch-app/src/worker/brush/TileHistoryManager.ts`)

`TileHistoryManager` はキャンバス全体のスナップショットを保持する代わりに、**変更された `256×256` ピクセルタイルのみを RLE 圧縮して保持**します。

- **上限設定** (`sketch-app/src/worker/brush/TileHistoryManager.ts:10-12`):
  `DEFAULT_MAX_HISTORY = 50` 手、または `DEFAULT_MAX_HISTORY_BYTES = 256 MiB` を超えると古い履歴から自動削除（`trimUndoStack`）されます。

### Undo / Redo のライフサイクル

```mermaid
sequenceDiagram
    participant SQ as StrokeQueue
    participant THM as TileHistoryManager
    participant Shadow as shadowTarget
    participant Layer as layerTarget

    SQ->>THM: beginStroke(layerTarget)
    THM->>Shadow: copyFullTarget(layerTarget -> shadowTarget)
    Note over SQ,THM: ストローク中: expandBounds(x, y, radius) でダーティ矩形を更新
    SQ->>THM: waitUntilStrokeReady() 後にスタンプ描画
    SQ->>THM: commitStroke(layerId, layerTarget)
    THM->>THM: ダーティ矩形を 256x256 タイルグリッドに丸め
    THM->>Shadow: readPixelRegion(before)
    THM->>Layer: readPixelRegion(after)
    THM->>THM: 変化のあるタイルのみ encodeRgba() (RLE32 / Raw) で保存
    THM->>THM: undoStack に PixelPatchCommand を積む
```

1. **ストローク開始 (`beginStroke`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts:206-226`)
   前回の `commitQueue` 完了後、`layerTarget` の全画面コピーを `shadowTarget` に作成します（`copyFullTarget`）。スタンプ描画前には `waitUntilStrokeReady()` でコピー完了を保証します。
2. **タイル差分生成 (`commitStroke` / `createTilePatches`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts:281-354`, `626-711`)
   ストロークのバウンディングボックスを `256×256` タイル境界にスナップし、`shadowTarget`（before）と `layerTarget`（after）から該当領域を一括リードバックします。`isRgbaEqual()` で未変更タイルをスキップし、変更タイルのみ `encodeRgba()` で圧縮して `PixelPatchCommand` を作成します。
3. **復元 (`undo` / `redo` / `applyTilePatches`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts:360-446`, `785-851`)
   `decodeRgba()` で展開したタイルピクセルを一時 `THREE.DataTexture` に流し込み、`blitMat`（`NoBlending`）で対象タイルの位置のみへ上書き描画した後、即座に `tileTexture.dispose()` します。
4. **ストローク取消とクイックシェイプ復元 (`revertStroke` / `restoreActiveLayerFromShadow`, `DES-HIST-002`)** (`sketch-app/src/worker/brush/TileHistoryManager.ts`)
   2 本指ジェスチャー割り込み等の `cancelStroke` 受信時は `revertStroke()` で `shadowTarget` から `activeLayerTarget` へ即時復元し、Undo 履歴を積まずにストローク状態を解除します。クイックシェイプのスナップ・ドラッグ再描画時は `restoreActiveLayerFromShadow()` で `strokeActive` を維持したまま巻き戻し＋`currentBounds` リセットを行い、`pointerup` 時に Undo 1 件として確定します。
5. **マルチレイヤー対応**
   `PixelPatchCommand` が `layerId` を保持しており、`getLayerTarget(layerId)` が `LayerManager` から該当 `RenderTarget` を返すことで複数レイヤーを跨ぐ Undo/Redo に対応しています。レイヤー削除時は `removeLayerHistory(layerId)` で対象レイヤーの履歴エントリを両スタックから除外し、`historyBytes` を再計算します。

---

## 🗜️ RLE 圧縮とピクセルユーティリティ (`sketch-app/src/worker/storage/utility.ts`)

`utility.ts` は履歴パッチおよびファイル保存向けの低レベル処理を提供します。

- **`compressRgbaRle` / `encodeRgba`** (`sketch-app/src/worker/storage/utility.ts`):
  RGBA バッファを `Uint32Array` として扱い、`[runLength, value, ...]` 形式の 32bit ランレングス圧縮を行います。一時バッファは `64 KiB` から動的拡張することで ~16MB スパイクを回避します。圧縮後サイズが元のバイト数未満の場合のみ `rle32` を採用し、そうでなければ `raw` を選択します。
- **`isRgbaEqual`** (`sketch-app/src/worker/storage/utility.ts`):
  4バイトアライメント時は `Uint32Array` 単位で高速比較します。
- **`writeBinaryFile` / `writeBlobFile` / `readBinaryFile` / `readBlobFile`** (`sketch-app/src/worker/storage/utility.ts`):
  `.tmp` ファイル経由＋`move()` によるアトミック置換（非対応・ロック時は直接書き込みへフォールバック）を行い、Worker 専用 `createSyncAccessHandle()` を優先しつつ `createWritable()` へフォールバックします。`writeBlobFile` も `blob.arrayBuffer()` 経由で `writeBinaryFile` に統一し、Safari / iPadOS の OPFS でも動作するようにしています。

---

## 📤 エクスポートと OPFS 自動保存 (`sketch-app/src/worker/storage/dataFile.ts`)

### 1. PNG / PSD エクスポート
- **`exportAsPNG`** (`sketch-app/src/worker/storage/dataFile.ts`):
  `renderer.readRenderTargetPixelsAsync()` でピクセルを取得し（WebGL バックエンド時は Y 軸上下反転を補正）、`visible && opacity > 0` の全レイヤーを背面から前面へ `globalAlpha = layer.opacity` で合成し、`includePaper` が真の場合は `destination-over` で用紙色 `#f8f7f3` を背面に敷いて `image/png` Blob を生成します。
- **`exportAsPSD`** (`sketch-app/src/worker/storage/dataFile.ts`):
  `ag-psd` の `writePsd()` を用い、`Paper` レイヤー（`#f8f7f3`）に続けて全レイヤー（`name`, `opacity`, `hidden: !visible`, `imageData`）を背面から前面へ出力する Clip Studio Paint 互換のマルチレイヤー PSD バイナリを生成します。

### 2. OPFS 自動保存・自動復元・マルチプロジェクト永続化
`dataFile.ts` と `BrushEngine.ts` により、`simple-sketch/` 配下でマルチプロジェクト対応の自動保存・復元を実現しています（一覧取得時は `file.slice()` でヘッダーとメタデータ JSON のみ部分読み込みし、サムネイル生成は `createImageBitmap` で直接縮小します）。

```text
OPFS root/
└── simple-sketch/
    ├── state.json             # { "lastOpenedProjectId": "<projectId>" }
    └── <projectId>/
        ├── data.bin           # SKCH v2 ヘッダー + AutosaveMetadata JSON + 各レイヤー RLE32 RGBA ピクセル
        └── thumb.webp         # 軽量 WebP サムネイル（長辺最大 160px / quality 0.75）
```

- **自動保存とサムネイル間引き**: ストローク確定・Undo/Redo・Clear・ツール/用紙設定変更から `1500ms` アイドル後にデバウンス保存し、`saveNow`（`visibilitychange` / `pagehide`）で即時フラッシュします。サムネイルは **15 回の保存につき 1 回**（および初回保存・プロジェクト切替・新規作成前）に間引き生成します。
- **起動時復元 (`restoreLastOpenedProject`)**: `state.json` から最終プロジェクト ID を読み込み、`loadData()` でヘッダー・メタデータ・RLE データを検証して一時 `DataTexture` 経由で `layerTarget` へ blit 復元（WebGL Y 軸補正込み）し、`{ type: "restored" }` で UI を同期します。
- **プロジェクト管理**: `newProject`（未描画の白紙プロジェクトは空作成を抑止）、`listProjects`、`loadProject`、`deleteProject`（アクティブプロジェクト削除時は自動で新規白紙プロジェクトを作成）に対応しています。

```text
data.bin バイナリレイアウト (Little Endian):
+0x00 (4B) : Magic = 0x48434B53 ("SKCH")
+0x04 (4B) : Format Version = 2 (マルチレイヤー対応、読込時は v1 後方互換あり)
+0x08 (4B) : Metadata JSON byte length (N)
+0x0C (N B padded to 4B) : UTF-8 JSON (AutosaveMetadata: paperType / pencilGrade、v2 では layers[] / activeLayerId を含む)
+...       : [v1] compressRgbaRle() による RLE32 圧縮済み RGBA データ
             [v2] Layer Count (Uint32) + 各レイヤーの RLE32 byte length (Uint32) + RLE32 データ (4B アライメント)
```

> **注記（v1→v2 後方互換）**: 既存の `version === 1` プロジェクトは `Layer 1`（`opacity: 1.0`, `visible: true`）の単一レイヤーとして読み込みます。サムネイル生成時も全可視レイヤーを `opacity` 付きで背面から合成します。

---

## 📚 関連ドキュメント

- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
