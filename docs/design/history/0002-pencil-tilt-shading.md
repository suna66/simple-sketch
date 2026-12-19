# CHG-0002 ペン傾き連動ストローク（鉛筆シェーディング）設計更新

- Approval: 承認済み（2026-12-19、ユーザー承認により `DES-INPUT-002` / `DES-BRUSH-002` / `DES-BRUSH-003` / `DES-PLUGIN-002` を反映）
- Rationale: スタイラスの傾き（`tiltX` / `tiltY`）に応じて鉛筆の腹で描いたような異方性・楕円幅広ストロークおよび濃度減衰・紙目強調を実現するための設計を定義する。
- Specification references: ペン傾き連動ストローク仕様（`FR-001`〜`FR-008`, `NFR-001`〜`NFR-005`, `AC-001`〜`AC-009`）
- Affected design IDs and paths:
  - `DES-INPUT-002`: `docs/design/en/05-ui-components.md`, `docs/design/ja/05-ui-components.md`, `docs/design/en/08-worker-protocol.md`, `docs/design/ja/08-worker-protocol.md`
  - `DES-BRUSH-002`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-BRUSH-003`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`
  - `DES-PLUGIN-002`: `docs/design/en/06-brush-engine-and-shaders.md`, `docs/design/ja/06-brush-engine-and-shaders.md`, `docs/design/en/09-brush-plugin-spec.md`, `docs/design/ja/09-brush-plugin-spec.md`

## Before and after

| 領域 | 変更前（現行実装） | 変更後（本設計 `CHG-0002`） |
| :--- | :--- | :--- |
| **入力正規化 (`DES-INPUT-002`)** | `BrushEvent` が `pt.tiltX` / `pt.tiltY` をそのまま転送 | `pointerType === "touch"` のときは `tiltX = 0, tiltY = 0` に強制正規化（`POINTER_STRIDE = 6` は維持） |
| **傾きベクトル逆変換 (`DES-BRUSH-002`)** | 未実装（Worker 側で `tiltX` / `tiltY` を読み捨て） | `ViewTransformController.screenTiltToCanvas()` で `NaN`/`Infinity`→`0`、`[-90, 90]` クランプ、回転・水平反転の逆変換を実行 |
| **異方性スタンプ描画 (`DES-BRUSH-003`)** | `PointerPoint = { x, y, pressure }`、`STAMP_STRIDE = 5`（等方スケール） | `PointerPoint` に `tiltX` / `tiltY` 追加、`STAMP_STRIDE = 6`（`[x, y, sizeX, sizeY, rotation, pressure]`）へ拡張し、`InstancedMesh` 行列で非等方スケールを適用 |
| **プラグイン仕様 (`DES-PLUGIN-002`)** | `manifest.json` に傾き設定なし | 任意 `tilt` ブロック（`enabled`, `startAngleDeg`, `maxWidthScale`, `opacityScale`）を追加（省略時無効で `schemaVersion: 1` 後方互換）、ビルトイン鉛筆（`000000`）で有効化 |

## Impact analysis

- **互換性**: Worker 通信プロトコル（`POINTER_STRIDE = 6`）、OPFS 保存データ（`data.bin`）、および `tilt` 未指定の既存プラグイン ZIP に対して破壊的変更はない。
- **パフォーマンス**: 固定長バッファ（`MAX_STAMPS_PER_FRAME = 8192`）を維持しつつ、実描画長径を `200px`（`MAX_TOOL_SIZE`）でキャップすることでモバイル端末でのフィルレート負荷を抑制する。
- **シェーダー分岐**: 濃度減衰（`opacityScale`）を `aPressure` スケーリングで表現するため、既存の `threshold = base - vPressure * pressureScale` により追加シェーダー分岐なしで紙目のかすれ強調が得られる。

## Open questions

- なし（`tiltFactor = 1.0` 到達角度 `75°` および `startAngleDeg = 22` / `maxWidthScale = 2.8` / `opacityScale = 0.65` の各係数は、実装後の実機描画確認で微調整余地あり）。

## Implementation notes

1. `BrushEvent.ts` で `pointerType === "touch"` 時の `tiltX` / `tiltY` を `0` 固定にする。
2. `ViewTransformController.ts` に `screenTiltToCanvas(tiltX, tiltY)` を追加し、`BrushEngine.processPointer()` で座標変換と同時に適用する。
3. `types.ts`（`PointerPoint`, `STAMP_STRIDE = 6`）、`Material.ts`（`MaterialStamp`）、`StrokeQueue.ts`（補間・`expandBounds`・非等方行列）を更新する。
4. `plugins/types.ts`（任意 `tilt` 検証）、`PluginMaterial.ts`（楕円スケール・濃度減衰・向き算出）、`plugins/builtin-pencil/manifest.json`（`tilt` 設定追加）を更新する。
5. `pnpm --dir sketch-app tsc --noEmit` / `build` および合成 `PointerEvent`（`tiltX` / `tiltY`）を用いた Playwright E2E テストで検証する。
