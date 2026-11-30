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

---

## 🗜️ RLE 圧縮とピクセルユーティリティ (`sketch-app/src/worker/Utility.ts`)

`Utility.ts` は履歴パッチおよびファイル保存向けの低レベル処理を提供します。

- **`compressRgbaRle` / `encodeRgba`** (`sketch-app/src/worker/Utility.ts:38-97`):
  RGBA バッファを `Uint32Array` として扱い、`[runLength, value, ...]` 形式の 32bit ランレングス圧縮を行います。圧縮後サイズが元のバイト数未満の場合のみ `rle32` を採用し、そうでなければ `raw` を選択します。
- **`isRgbaEqual`** (`sketch-app/src/worker/Utility.ts:154-195`):
  4バイトアライメント時は `Uint32Array` 単位で高速比較します。
- **`writeBinaryFile` / `writeBlobFile`** (`sketch-app/src/worker/Utility.ts:233-264`):
  Worker 専用 API である `FileSystemFileHandle.createSyncAccessHandle()` が利用可能な場合は同期アクセスハンドルで高速書き込みし、非対応環境では `createWritable()` にフォールバックします。

---

## 📤 エクスポートと OPFS 自動保存 (`sketch-app/src/worker/DataFile.ts`)

### 1. PNG / PSD エクスポート
- **`exportAsPNG`** (`sketch-app/src/worker/DataFile.ts:25-68`):
  `renderer.readRenderTargetPixelsAsync()` でピクセルを取得し（WebGL バックエンド時は Y 軸上下反転を補正）、`includePaper` が真の場合は `destination-over` 合成で用紙色 `#f8f7f3` を背面に敷いて `image/png` Blob を生成します。
- **`exportAsPSD`** (`sketch-app/src/worker/DataFile.ts:73-124`):
  `ag-psd` の `writePsd()` を用い、`Paper` レイヤー（`#f8f7f3`）と `Sketch` レイヤー（描画内容）の 2 レイヤー構成で Clip Studio Paint 互換の PSD バイナリを生成します。

### 2. OPFS プロジェクト保存形式 (`saveData`)
`saveData()`（`sketch-app/src/worker/DataFile.ts:152-215`）は OPFS の `simple-sketch/<name>/` 配下に `thumb.webp`（最大辺 `320px`）と独自のバイナリファイル `data.bin` を保存する実装を備えています（現時点では `BrushEngine` からの呼び出しは未接続）。

```text
data.bin バイナリレイアウト (Little Endian):
+0x00 (4B) : Magic = 0x48434B53 ("SKCH")
+0x04 (4B) : Format Version = 1
+0x08 (4B) : Metadata JSON byte length (N)
+0x0C (N B padded to 4B) : UTF-8 JSON (AutosaveMetadata)
+...       : compressRgbaRle() による RLE32 圧縮済み RGBA データ
```

---

## 📚 関連ドキュメント

- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
