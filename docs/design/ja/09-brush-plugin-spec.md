# 🧩 9. ブラシプラグイン・`manifest.json` 仕様

本ドキュメントは、ブラシおよび消しゴムプラグイン（`schemaVersion: 1`）の ZIP パッケージ形式、`manifest.json` スキーマ、単色マスク PNG の扱い、およびバリデーション制約を定義します。

---

## 📦 ZIP パッケージ構造

プラグインはルート直下に `manifest.json` と任意の単色マスク PNG を含む `.zip` アーカイブとして配布・取り込みます。

```text
my-brush-plugin.zip
├── manifest.json   # 必須: プラグイン定義・シェーダープリセット・ストローク挙動
└── stamp.png       # 任意: 単色マスク用 PNG（manifest.stamp で相対パスを指定）
```

### アーカイブ・セキュリティ制限 (`sketch-app/src/worker/plugins/PluginArchive.ts`)

| 項目 | 上限・ルール |
| :--- | :--- |
| ZIP および展開後合計サイズ上限 | `10 MB`（`10 * 1024 * 1024` bytes） |
| ZIP 内最大エントリ数 | `32` ファイル |
| パストラバーサル対策 | `..`、`\`、先頭 `/`、NULL 文字（`\0`）を含むエントリを拒否 |
| スタンプ画像形式・解像度上限 | PNG シグネチャ（`89 50 4E 47 ...`）必須、最大 `1024 × 1024` px |
| ビルトイン ID 保護 | ビルトイン予約 ID（`000000`, `999999`）を上書きする外部 ZIP は拒否 |
| 外部プラグイン ID 重複時 | Safari/iOS 互換の `writeBinaryFile` で OPFS（`/plugins/<id>/`）を上書き更新し、キャッシュ済み GPU マテリアルを破棄・差し替え |
| モバイル OPFS 耐性 | 起動時・保存時に `navigator.storage.persist()` を要求。起動時はマニフェストのみ読み込み、外部 `stamp.png` は選択時に OPFS から遅延読み込み。ビルトインはオフライン時フォールバック定義を内蔵 |

---

## 📄 `manifest.json` スキーマ (`sketch-app/src/worker/plugins/types.ts`)

### トップレベルフィールド

| フィールド | 型 | 必須 | 許容範囲・制約 | 説明 |
| :--- | :--- | :--- | :--- | :--- |
| `schemaVersion` | `number` | 必須 | `1` 固定 | マニフェストのスキーマバージョン |
| `id` | `string` | 必須 | `^[a-zA-Z0-9_-]{1,64}$` | 一意なプラグイン ID（`000000` と `999999` はビルトイン予約済み） |
| `name` | `string` | 必須 | 空文字不可 | `BrushMaterial` ポップオーバーおよび `Plugins` タブに表示する名前 |
| `version` | `string` | 必須 | 空文字不可 | バージョン文字列（例: `"1.0.0"`） |
| `category` | `"brush" \| "eraser"` | 必須 | `"brush"` または `"eraser"` | ツールカテゴリ（`brush` はカラーピッカー有効、`eraser` はアルファ減算） |
| `defaultSize` | `number` | 必須 | `1` – `200` | 初期ブラシサイズ（px） |
| `supportsGrade` | `boolean` | 必須 | `true` / `false` | `true` の場合、`BrushMaterial` の鉛筆硬度（`2H`–`4B`）切替ボタンを有効化 |
| `stamp` | `string` | 任意 | 安全な相対パス | ZIP 内の PNG 相対パス。省略時は組み込みの放射状マスクを使用 |
| `shader` | `object` | 必須 | 下表 `shader` を参照 | TSL マテリアルプリセットおよび閾値・不透明度設定 |
| `stroke` | `object` | 必須 | 下表 `stroke` を参照 | スタンプ補間間隔・ジッター・回転・筆圧カーブ設定 |
| `tilt` | `object` | 任意 | 省略時は無効 | 任意のスタイラス傾きシェーディング設定（`DES-PLUGIN-002`、`schemaVersion: 1` 後方互換） |

---

### `shader` オブジェクト

| フィールド | 型 | 必須 | 許容範囲・既定値 | 説明 |
| :--- | :--- | :--- | :--- | :--- |
| `preset` | `"pencil" \| "stamp" \| "eraser"` | 必須 | — | `"pencil"` / `"stamp"` は `colorUniform` で描画、`"eraser"` は `CustomBlending`（`ZeroFactor`, `OneMinusSrcAlphaFactor`）で消去 |
| `paperGrain` | `object` | 任意 | `{ enabled: false, scale: 1.0, min: 1.0 }` | ワールド座標（`positionWorld.xy`）ベースのプロシージャル紙目ノイズ乗算設定 |
| `paperGrain.enabled` | `boolean` | 必須* | — | `true` のときマスク値に紙目ハッシュ値を乗算 |
| `paperGrain.scale` | `number` | 必須* | `0.01` – `100` | 紙目セルの空間周波数（例: `1.2`） |
| `paperGrain.min` | `number` | 必須* | `0` – `1` | 紙目ノイズの下限値（`mix(min, 1.0, hash)`） |
| `threshold` | `object` | 必須 | — | 筆圧連動 `smoothstep` エッジ閾値 |
| `threshold.base` | `number` | 必須 | `0` – `2` | 筆圧 0 時の基準閾値 |
| `threshold.pressureScale` | `number` | 必須 | `0` – `2` | `aPressure` に応じて基準値から減算する係数（`base - vPressure * pressureScale`） |
| `threshold.softness` | `number` | 必須 | `0.001` – `1` | `smoothstep(t - softness, t + softness, density)` の境界幅 |
| `opacity` | `object` | 必須 | — | スタンプ単位の不透明度係数 |
| `opacity.base` | `number` | 必須 | `0` – `1` | 筆圧 0 時の基礎不透明度 |
| `opacity.pressureScale` | `number` | 必須 | `0` – `1` | `aPressure` に比例して加算する不透明度（`base + vPressure * pressureScale`） |
| `alphaTest` | `number` | 必須 | `0` – `1` | `MeshBasicNodeMaterial` に渡すフラグメント破棄閾値 |

\*親オブジェクトを記述した場合に必須。

---

### `stroke` オブジェクト

| フィールド | 型 | 必須 | 許容範囲・既定値 | 説明 |
| :--- | :--- | :--- | :--- | :--- |
| `sizeScale` | `number` | 必須 | `0.05` – `10` | `toolSize` に対する倍率（例: `1.0`、点描スタンプは `1.35`） |
| `minSize` | `number` | 必須 | `0.5` – `200` | スタンプ最小径（px） |
| `pressureAffectsSize` | `boolean` | 必須 | — | `true` で筆圧によるサイズ変動を有効化、`false` で固定サイズ |
| `pressureAffectsOpacity` | `boolean` | 必須 | — | `true` で筆圧による `aPressure` 変動を有効化、`false` で `1.0` 固定 |
| `spacing` | `object` | 任意 | 1 px 毎補間 | スタンプ間の距離アキュムレータ設定 |
| `spacing.min` | `number` | 必須* | `0.1` – `200` | 最小ステップ間隔（px） |
| `spacing.sizeRatio` | `number` | 必須* | `0.01` – `10` | サイズ比例の間隔係数（`Math.max(min, size * sizeRatio)`） |
| `jitter` | `object` | 任意 | ジッターなし | スタンプごとのランダム位置ブレ |
| `jitter.ratio` | `number` | 必須* | `0` – `5` | サイズ比例のブレ幅（`size * ratio`） |
| `jitter.max` | `number` | 任意 | `0` – `200` | 任意のブレ上限（px、例: `1.5`） |
| `rotation` | `"none" \| "random" \| { rangeRad: number }` | 必須 | — | `"none"`（回転なし）、`"random"`（`0〜2π`）、または `{ rangeRad }`（`±rangeRad / 2`、`0〜2π`） |
| `defaultGradeConfig` | `object` | 任意 | `{ gamma: 0.85, maxDensity: 0.8, minSizeRatio: 0.4 }` | `supportsGrade: false` 時に使用される筆圧カーブ設定 |
| `defaultGradeConfig.gamma` | `number` | 必須* | `0.05` – `5` | ガンマ指数（`Math.pow(rawPressure, gamma)`） |
| `defaultGradeConfig.maxDensity` | `number` | 必須* | `0.05` – `1` | 最大 `aPressure` 倍率 |
| `defaultGradeConfig.minSizeRatio` | `number` | 必須* | `0.05` – `1` | 最小筆圧時のサイズ比率 |

---

### `tilt` オブジェクト（任意、`DES-PLUGIN-002`）

| フィールド | 型 | 必須 | 許容範囲・既定値 | 説明 |
| :--- | :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | 必須* | 省略時 `false` | `true` の場合に傾き連動の異方性シェーディングを有効化 |
| `startAngleDeg` | `number` | 必須* | `0` – `85`（ビルトイン鉛筆: `22`） | 幅・濃度変化が効き始める傾き角（度） |
| `maxWidthScale` | `number` | 必須* | `1.0` – `6.0`（ビルトイン鉛筆: `2.8`） | 最大傾き時の長径倍率（実描画長径は `200px` でキャップ） |
| `opacityScale` | `number` | 必須* | `0.1` – `1.0`（ビルトイン鉛筆: `0.65`） | 最大傾き時（`75°`）の濃度倍率（紙目のかすれを自然強調） |

---

## 🖼️ 単色マスク PNG の仕様 (`decodeMaskPng`)

`PluginMaterial`（`sketch-app/src/worker/materials/PluginMaterial.ts`）は、スタンプ PNG を以下のルールで単色マスク用 `THREE.DataTexture` へ変換します。

- **透過 PNG**（いずれかのピクセルで `alpha < 255`）: **アルファ値**をそのままマスク強度として使用（`0` = 透明、`255` = 最大濃度）。黒インク・白インクのどちらの透過 PNG でも正しく動作します。
- **不透明 PNG**（全ピクセルで `alpha === 255`）: **輝度**（`0.299 * R + 0.587 * G + 0.114 * B`）をマスク強度として使用（黒背景 `0`、白スタンプ `255`）。
- 描画色は常に UI のカラーピッカー（`colorUniform`）から適用されるため、フルカラー画像の色情報は使用しません。

---

## 📋 サンプル `manifest.json`

### ビルトイン鉛筆 (`sketch-app/plugins/builtin-pencil/manifest.json`)

```json
{
    "schemaVersion": 1,
    "id": "000000",
    "name": "Pencil",
    "version": "1.0.0",
    "category": "brush",
    "defaultSize": 4,
    "supportsGrade": true,
    "stamp": "stamp.png",
    "shader": {
        "preset": "pencil",
        "paperGrain": { "enabled": true, "scale": 1.2, "min": 0.45 },
        "threshold": { "base": 1.0, "pressureScale": 0.85, "softness": 0.15 },
        "opacity": { "base": 0.25, "pressureScale": 0.45 },
        "alphaTest": 0.01
    },
    "stroke": {
        "sizeScale": 1.0,
        "minSize": 1.0,
        "pressureAffectsSize": true,
        "pressureAffectsOpacity": true,
        "jitter": { "ratio": 0.08, "max": 1.5 },
        "rotation": "random",
        "defaultGradeConfig": { "gamma": 0.85, "maxDensity": 0.8, "minSizeRatio": 0.4 }
    },
    "tilt": {
        "enabled": true,
        "startAngleDeg": 22,
        "maxWidthScale": 2.8,
        "opacityScale": 0.65
    }
}
```

### 外部サンプルスタンプブラシ (`sketch-app/plugins/sample-tattoo-dot/manifest.json`)

```json
{
    "schemaVersion": 1,
    "id": "sample-tattoo-dot",
    "name": "Tattoo Dot",
    "version": "1.0.0",
    "category": "brush",
    "defaultSize": 4,
    "supportsGrade": true,
    "stamp": "stamp.png",
    "shader": {
        "preset": "stamp",
        "paperGrain": { "enabled": false, "scale": 1.0, "min": 1.0 },
        "threshold": { "base": 0.55, "pressureScale": 0.35, "softness": 0.12 },
        "opacity": { "base": 0.65, "pressureScale": 0.35 },
        "alphaTest": 0.02
    },
    "stroke": {
        "sizeScale": 1.35,
        "minSize": 6.0,
        "pressureAffectsSize": true,
        "pressureAffectsOpacity": true,
        "spacing": { "min": 3.0, "sizeRatio": 0.55 },
        "jitter": { "ratio": 0.16 },
        "rotation": { "rangeRad": 0.4 },
        "defaultGradeConfig": { "gamma": 0.85, "maxDensity": 0.8, "minSizeRatio": 0.4 }
    }
}
```

---

## 🛠️ ビルトイン・サンプル ZIP の生成

`pnpm --dir sketch-app build:plugins`（`dev` / `build` 実行時にも自動実行）を実行すると、`sketch-app/scripts/build-plugins.mjs` により以下が生成されます（出力先ディレクトリはビルド成果物のため `.gitignore` で Git 管理外）：
- `sketch-app/plugins/builtin-pencil/` → `sketch-app/public/plugin/builtin-pencil.zip`
- `sketch-app/plugins/builtin-eraser/` → `sketch-app/public/plugin/builtin-eraser.zip`
- `sketch-app/plugins/sample-tattoo-dot/` → `sketch-app/plugins/dist/sample-tattoo-dot.zip`

---

## 📚 関連ドキュメント

- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
