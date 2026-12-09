# Implementation design handoff index
<!-- This is not a progress tracker. Use Git for implementation history and completion. -->

## CHG-0001 マルチレイヤー対応設計反映
- Specification references: `docs/.spec/layer-support.md`
- Design references:
  - `docs/wiki/ja/03-architecture.md` / `docs/wiki/en/03-architecture.md`
  - `docs/wiki/ja/05-ui-components.md` / `docs/wiki/en/05-ui-components.md`
  - `docs/wiki/ja/06-brush-engine-and-shaders.md` / `docs/wiki/en/06-brush-engine-and-shaders.md`
  - `docs/wiki/ja/07-history-and-persistence.md` / `docs/wiki/en/07-history-and-persistence.md`
  - `docs/wiki/ja/08-worker-protocol.md` / `docs/wiki/en/08-worker-protocol.md`
- Change history: `docs/design/history/0001-layer-support.md`
- Dependencies: `BrushCtrl` の左右ドッキング位置状態を `ThreeView.tsx` へリフトアップし、`LayerPanel` を常に反対側へ配置すること。
- Implementation notes:
  - Worker 側のレイヤー追加・削除・選択・入替・透明度・表示切替はすべて `gpuQueue` 内で `flushStampsAsync()` 後に実行する。
  - OPFS `data.bin` は `FORMAT_VERSION = 2` へ拡張し、`version === 1` の既存プロジェクトを `"Layer 1"` として後方互換復元する。
