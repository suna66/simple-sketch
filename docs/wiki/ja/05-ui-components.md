# 🖥️ 5. UIコンポーネント

メインスレッド側の React コンポーネント群は、キャンバスホスト（`ThreeView`）、ブラシカーソル（`BrushCursor`）、およびレスポンシブなツールバー（`navi/*`）で構成されています。Three.js への直接依存を持たず、すべて `postMessage` 経由で Worker と連携します。

---

## 🎯 ThreeView (`sketch-app/src/components/view/ThreeView.tsx`)

`ThreeView` はアプリケーションの中核 UI コンポーネントであり、以下の責務を持ちます。

1. **OffscreenCanvas と Worker の初期化** (`sketch-app/src/components/view/ThreeView.tsx:128-177`)
   `<canvas id="screen">` を動的に生成して `transferControlToOffscreen()` を呼び出し、ドキュメントサイズ `1200×1697`（A4 比率）で Worker を初期化します。
2. **ResizeObserver によるビューポート同期** (`sketch-app/src/components/view/ThreeView.tsx:179-192`)
   キャンバスのリサイズを検知して `cachedRect` を更新し、`resize` メッセージを送信します。
3. **ポインター・マルチタッチジェスチャー・パームリジェクション (`BrushEvent`)** (`sketch-app/src/components/cursor/BrushEvent.ts:4-321`)
   - `ThreeView` から分離された `BrushEvent` クラスが、操作モード（`"none" | "draw" | "pan" | "gesture" | "three-finger"`）を一元管理します。
   - **パームリジェクション**: スタイラス（`"pen"`）で描画中に発生した `"touch"` 入力を無視します。
   - **2 本指ジェスチャー**: 2 本目の指が着地すると `"gesture"` モードへ移行してパン・ピンチズーム・回転を同時処理します。描画中だった場合は即座に `{ type: "cancelStroke" }` を送信し、Undo 履歴を汚さずに描きかけストロークを取り消します。
   - **3 本指タップ Undo**: 3 本指が `15px` 以内の移動で離された際に `{ type: "undo" }` を送信します。
   - `pointermove`（`phase = 1`）では `e.getCoalescedEvents()` でサンプル点を取得し、1点あたり 6 要素の `Float32Array`（`"touch"` は筆圧 `1.0` 固定）で Transferable 転送します。
4. **自動保存フラッシュ・キーボードショートカット** (`sketch-app/src/components/view/ThreeView.tsx`)
   - `visibilitychange`（`hidden`）および `pagehide` で `{ type: "saveNow" }` を送信し、未保存変更を OPFS へ即時フラッシュします。
   - `INPUT` / `TEXTAREA` フォーカス時はグローバルショートカットを無効化します。

```typescript
// sketch-app/src/components/view/ThreeView.tsx:216-235
const events =
    phase === 1 && e.getCoalescedEvents
        ? e.getCoalescedEvents()
        : [e];
const buffer = new Float32Array(events.length * 6);

events.forEach((pt, idx) => {
    const offset = idx * 6;
    buffer[offset] = phase;                       // 0: down, 1: move, 2: up
    buffer[offset + 1] = pt.clientX - cachedRect.left;
    buffer[offset + 2] = pt.clientY - cachedRect.top;
    buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;
    buffer[offset + 4] = pt.tiltX;
    buffer[offset + 5] = pt.tiltY;
});

workerRef.current?.postMessage({ type: "pointer", data: buffer }, [
    buffer.buffer, // Zero-copy transfer
]);
```

---

## ⭕ BrushCursor (`sketch-app/src/components/cursor/BrushCursor.tsx`)

`BrushCursor` は `pointerEvents: "none"` の円形オーバーレイです。
`ThreeView` の `onPointerMove` 内から `brushCursorRef.current.style.transform` を直接書き換えることで（`sketch-app/src/components/view/ThreeView.tsx:251-254`）、React の再レンダリングを発生させずにポインターへ追従します。

---

## 🧰 ツールバー (`sketch-app/src/components/navi/`)

### コンポーネント構成とレスポンシブ対応

```mermaid
graph LR
    Toolbar["上部ツールバー (中央配置, ThreeView.tsx)"] --> Projects["Projects (左端: 一覧モーダル)"]
    Toolbar --> VM["ViewMenu (md未満: ポップオーバー)"]
    Toolbar --> MD["md以上: インライン表示"]
    MD --> Zoom["Zoom"]
    MD --> Flip["Flip"]
    MD --> Rotate["Rotate"]
    MD --> ZoomReset["ZoomReset"]
    Toolbar --> Paper["Paper (Plain/Grid/Ruled)"]
    Toolbar --> Export["Export (PNG/PSD)"]
    Toolbar --> Help["Help (ショートカットモーダル)"]

    Floating["BrushCtrl (左右ドッキング切替パネル)"] --> BM["BrushMaterial (ツール / 硬度 / 色)"]
    Floating --> BS["BrushSize (縦型スライダー 1-100px)"]
    Floating --> Undo["Undo / Redo"]
    Floating --> Clear["Clear Canvas (IoReload)"]

    Overlay["右上オーバーレイ"] --> Toast["Toast (Saved / Failed to save)"]
```

| コンポーネント | 機能・特記事項 | ソース参照 |
| :--- | :--- | :--- |
| `Projects` | 上部ツールバー最左端のボタンからモーダルを開き、`New Canvas`、サムネイル付き一覧（`Current` バッジ）、切替、2 段階削除確認（`Delete?`）を提供。Blob URL は確実に `revokeObjectURL` | `sketch-app/src/components/navi/Projects.tsx:25-225` |
| `Toast` | 画面右上（`top-16 right-4`）の操作透過英語トースト（`Saved` / `Failed to save`、`1.8s` フェード表示） | `sketch-app/src/components/navi/Toast.tsx:10-32` |
| `BrushCtrl` | 画面左右端（`left-5` / `right-5`・垂直中央）に配置を切り替えられるフローティングパネル。`BrushMaterial` / `BrushSize` / `Undo` / Clear Canvas（`IoReload`）を集約 | `sketch-app/src/components/navi/BrushCtrl.tsx:27-90` |
| `BrushMaterial` | 制御化された鉛筆 (`B`) / 消しゴム (`E`) トグル、鉛筆硬度循環ボタン（`HB` → `B` → `2B` → `4B` → `H` → `2H`）、カラーピッカー（OPFS 復元値と同期） | `sketch-app/src/components/navi/BrushMaterial.tsx:16-66` |
| `BrushSize` | `BrushCtrl` 内の縦型レンジスライダー（`range-vertical`、UI 上 `1–100px`、キーボード `[` / `]` では `1–200px` まで変更可能） | `sketch-app/src/components/navi/BrushSize.tsx:12-32` |
| `ViewMenu` | `md` 未満（`md:hidden`）の狭幅ビューポート向けに `Zoom` / `Rotate` / `Flip` / `ZoomReset` をポップオーバーへ集約 | `sketch-app/src/components/navi/ViewMenu.tsx:22-79` |
| `Paper` | `plain` / `grid` / `ruled` のドロップダウン選択メニュー | `sketch-app/src/components/navi/Paper.tsx:16-86` |
| `Undo` | `BrushCtrl` 内に縦並びで配置された Undo / Redo ボタン（`canUndo` / `canRedo` で活性制御） | `sketch-app/src/components/navi/Undo.tsx:11-38` |
| `Export` | PNG（背景合成あり）および PSD の書き出しメニュー | `sketch-app/src/components/navi/Export.tsx:12-62` |
| `Help` | `<dialog className="modal">` によるキーボードショートカット一覧表示 | `sketch-app/src/components/navi/Help.tsx:37-135` |
| `useDropdown` | ドロップダウン/ポップオーバーの開閉状態管理（領域外クリック・`Escape` で自動クローズ） | `sketch-app/src/components/navi/useDropdown.ts:7-38` |

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
