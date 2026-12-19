# 🎨 Simple Sketch Book App Wiki

> **注意**: 本 Wiki は `sketch-app/src/` 配下のソースコード解析に基づいて自動生成された設計ドキュメントです。最新かつ正確な仕様については各ソースコードもあわせてご確認ください。

---

## 📚 目次

- [📖 1. 概要](./01-overview.md) — プロジェクト概要・主要機能・技術スタック
- [🚀 2. クイックスタート](./02-quick-start.md) — セットアップ・開発/ビルドコマンド・PWA 設定
- [🏗️ 3. アーキテクチャ](./03-architecture.md) — スレッド境界・2段階レンダリングパイプライン・GPU タスク直列化
- [📁 4. ディレクトリ構造](./04-directory-structure.md) — リポジトリ構成とモジュール一覧
- [🖥️ 5. UIコンポーネント](./05-ui-components.md) — `ThreeView`・入力パイプライン・`BrushCursor`・ツールバー
- [🖌️ 6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md) — `BrushEngine`・`StrokeQueue`・`ViewTransformController`・TSL マテリアル
- [💾 7. 履歴管理とデータ永続化](./07-history-and-persistence.md) — `TileHistoryManager`・RLE 圧縮・PNG/PSD 書き出し・OPFS 保存
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md) — `WorkerInMessage` / `WorkerOutMessage` と `Float32Array` 仕様
- [🧩 9. ブラシプラグイン仕様](./09-brush-plugin-spec.md) — ZIP パッケージ形式・`manifest.json` スキーマ・単色マスク PNG 仕様

---

## 🧭 ナビゲーションガイド

- **全体像を掴みたい場合**: [1. 概要](./01-overview.md) → [3. アーキテクチャ](./03-architecture.md)
- **環境構築・コマンドを確認したい場合**: [2. クイックスタート](./02-quick-start.md)
- **描画ロジックやシェーダーを改修したい場合**: [6. 描画エンジンとシェーダー](./06-brush-engine-and-shaders.md) → [8. Worker通信プロトコル](./08-worker-protocol.md)
- **UI / ショートカットを改修したい場合**: [5. UIコンポーネント](./05-ui-components.md)
