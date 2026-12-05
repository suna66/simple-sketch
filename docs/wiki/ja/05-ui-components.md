# 🖥️ 5. UIコンポーネント

メインスレッド側の React コンポーネント群は、キャンバスホスト（`ThreeView`）、ブラシカーソル（`BrushCursor`）、およびレスポンシブなツールバー（`navi/*`）で構成されています。Three.js への直接依存を持たず、すべて `postMessage` 経由で Worker と連携します。

---

## 🎯 ThreeView (`sketch-app/src/components/view/ThreeView.tsx`)

`ThreeView` はアプリケーションの中核 UI コンポーネントであり、以下の責務を持ちます。

1. **OffscreenCanvas と Worker の初期化** (`sketch-app/src/components/view/ThreeView.tsx:128-177`)
   `<canvas id="screen">` を動的に生成して `transferControlToOffscreen()` を呼び出し、ドキュメントサイズ `1200×1697`（A4 比率）で Worker を初期化します。
2. **ResizeObserver によるビューポート同期** (`sketch-app/src/components/view/ThreeView.tsx:179-192`)
   キャンバスのリサイズを検知して `cachedRect` を更新し、`resize` メッセージを送信します。
3. **高頻度ポインター入力とマルチタッチ保護** (`sketch-app/src/components/view/ThreeView.tsx:212-300`)
   - `activePointerMapRef` で同時押下ポインター数を追跡し、2本指以上のマルチタッチ時は描画を抑制します（`sketch-app/src/components/view/ThreeView.tsx:248-249`）。
   - `pointermove`（`phase = 1`）では `e.getCoalescedEvents()` を用いて間引き前のサンプル点をすべて取得し、1点あたり 6 要素の `Float32Array`（`"touch"` 入力時は筆圧 `1.0` 固定）に詰めて Transferable 転送します。
   - `Space` キー押下中または中ボタン（`e.button === 1`）ドラッグ時はパン操作（`panBy`）に切り替わります。
4. **ホイール・キーボードショートカット** (`sketch-app/src/components/view/ThreeView.tsx:302-380`)
   - `wheel` イベントは `passive: false` で `preventDefault()` し、カーソル座標中心の `zoomAt`（`1.12` 倍 / `1/1.12` 倍）を発行します。
   - `INPUT` / `TEXTAREA` にフォーカスがある場合はショートカットを無効化します。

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
    Toolbar["上部ツールバー (中央配置, ThreeView.tsx:439-483)"] --> VM["ViewMenu (md未満: ポップオーバー)"]
    Toolbar --> MD["md以上: インライン表示"]
    MD --> Zoom["Zoom"]
    MD --> Flip["Flip"]
    MD --> Rotate["Rotate"]
    MD --> ZoomReset["ZoomReset"]
    Toolbar --> Paper["Paper (Plain/Grid/Ruled)"]
    Toolbar --> Reload["Reload (クリア)"]
    Toolbar --> Export["Export (PNG/PSD)"]
    Toolbar --> Help["Help (ショートカットモーダル)"]

    Floating["BrushCtrl (左右ドッキング切替パネル)"] --> BM["BrushMaterial (ツール / 硬度 / 色)"]
    Floating --> BS["BrushSize (縦型スライダー 1-100px)"]
    Floating --> Undo["Undo / Redo"]
```

| コンポーネント | 機能・特記事項 | ソース参照 |
| :--- | :--- | :--- |
| `BrushCtrl` | 画面左右端（`left-5` / `right-5`・垂直中央）に配置を切り替えられるフローティングパネル。`BrushMaterial` / `BrushSize` / `Undo` を集約 | `sketch-app/src/components/navi/BrushCtrl.tsx:23-68` |
| `BrushMaterial` | 鉛筆 (`B`) / 消しゴム (`E`) トグルボタン、鉛筆硬度循環ボタン（`HB` → `B` → `2B` → `4B` → `H` → `2H`）、`<input type="color">`（初期値 `#222226`）。消しゴム選択時は硬度・色を無効化し、色変更時は自動で鉛筆へ復帰 | `sketch-app/src/components/navi/BrushMaterial.tsx:14-68`, `ThreeView.tsx:84-93` |
| `BrushSize` | `BrushCtrl` 内の縦型レンジスライダー（`range-vertical`、UI 上 `1–100px`、キーボード `[` / `]` では `1–200px` まで変更可能） | `sketch-app/src/components/navi/BrushSize.tsx:12-32`, `ThreeView.tsx:60-71` |
| `ViewMenu` | `md` 未満（`md:hidden`）の狭幅ビューポート向けに `Zoom` / `Rotate` / `Flip` / `ZoomReset` をポップオーバーへ集約 | `sketch-app/src/components/navi/ViewMenu.tsx:22-79` |
| `Paper` | `plain` / `grid` / `ruled` のドロップダウン選択メニュー | `sketch-app/src/components/navi/Paper.tsx:16-86` |
| `Undo` | `BrushCtrl` 内に縦並びで配置された Undo / Redo ボタン（`canUndo` / `canRedo` で活性制御） | `sketch-app/src/components/navi/Undo.tsx:11-38` |
| `Reload` | レイヤー全消去（`clear` メッセージ送信） | `sketch-app/src/components/navi/Reload.tsx:9-21` |
| `Export` | PNG（背景合成あり）および PSD の書き出しメニュー | `sketch-app/src/components/navi/Export.tsx:12-62` |
| `Help` | `<dialog className="modal">` によるキーボードショートカット一覧表示 | `sketch-app/src/components/navi/Help.tsx:37-135` |
| `useDropdown` | ドロップダウン/ポップオーバーの開閉状態管理（領域外クリック・`Escape` で自動クローズ） | `sketch-app/src/components/navi/useDropdown.ts:7-38` |

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
