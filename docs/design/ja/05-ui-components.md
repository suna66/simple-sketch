# 🖥️ 5. UIコンポーネント

メインスレッド側の React コンポーネント群は、キャンバスホスト（`ThreeView`）、ブラシカーソル（`BrushCursor`）、およびレスポンシブなツールバー（`navi/*`）で構成されています。Three.js への直接依存を持たず、すべて `postMessage` 経由で Worker と連携します。

---

## 🎯 ThreeView とカスタムフック (`sketch-app/src/components/canvas/ThreeView.tsx`, `sketch-app/src/hooks/`)

`ThreeView` は UI 状態とオーバーレイの結線に専念し、Worker ライフサイクル・ショートカット・トースト制御を専用フックへ分離しています。

1. **OffscreenCanvas・Worker・リサイズ制御 (`useSketchWorker`)** (`sketch-app/src/hooks/useSketchWorker.ts`)
   `<canvas id="screen">` を動的に生成して `transferControlToOffscreen()` を呼び出し、ドキュメントサイズ `1200×1697` で Worker を初期化します。`ResizeObserver` 同期、`onmessage` 振り分け（PNG/PSD 共通 `downloadBlob` 含む）、`visibilitychange`（`hidden`）/`pagehide` 時の `{ type: "saveNow" }` フラッシュを担います。
2. **ポインター・マルチタッチジェスチャー・パームリジェクション・スポイト・塗りつぶし (`BrushEvent`)** (`sketch-app/src/components/canvas/BrushEvent.ts`)
   - 操作モード（`"none" | "draw" | "pan" | "gesture" | "three-finger" | "eyedropper" | "fill-tap"`）を一元管理します。
   - **一時スポイト (`DES-INPUT-004`, `DES-INPUT-006`)**: `Alt`（macOS: `Option`）押下中（`Space` パン優先・入力フォーム外）、またはメニュー／`I` キーによる一回限りスポイト選択中は、左クリックおよびドラッグで `"eyedropper"` モードへ移行し、通常ストロークや QuickShape タイマーを発火させず `{ type: "pickColor", screenX, screenY }` を送信します（一回限りスポイトは `pointerup` で直前ツールへ自動復帰）。
   - **バケツ塗りつぶしタップ (`DES-INPUT-005`)**: `G` キーで塗りつぶしツール選択中は左 `pointerdown` で `"fill-tap"` モードへ入り（QuickShape 抑止）、2 本指ジェスチャへ移行せず移動量 `15px` 以内で `pointerup` した瞬間に `{ type: "floodFill", screenX, screenY }` を送信します。
   - **パームリジェクション**: スタイラス（`"pen"`）で描画中に発生した `"touch"` 入力を無視します。
   - **2 本指ジェスチャー**: 2 本目の指が着地すると `"gesture"` モードへ移行してパン・ピンチズーム・回転を同時処理します。描画中だった場合は即座に `{ type: "cancelStroke" }` を送信し、Undo 履歴を汚さずに描きかけストロークを取り消します。
   - **3 本指タップ Undo**: 3 本指が `15px` 以内の移動で離された際に `{ type: "undo" }` を送信します。
   - **クイックシェイプ静止検知 (`DES-INPUT-003`)**: 描画中に `500ms`・許容ブレ `6px` のホールドタイマーを監視し、静止時に `{ type: "snapShape" }` を送信します（`pointerup` / `pointercancel` / 2 本指ジェスチャー時は即時解除）。
   - `pointermove`（`phase = 1`）では `e.getCoalescedEvents()` でサンプル点を取得し、1点あたり 6 要素の `Float32Array`（`"touch"` は筆圧 `1.0` 固定）で Transferable 転送します。
3. **キーボードショートカット (`useKeyboardShortcuts`)** (`sketch-app/src/hooks/useKeyboardShortcuts.ts`)
   `Space` パン、`Alt`/`Option` 一時スポイト、`Shift` 押下状態（投げ縄四隅ハンドルの自由変形オーバーライド、`DES-INPUT-007`；いずれも `window.blur` / `visibilitychange` での強制解除付き、`DES-INPUT-004`）、`Ctrl/Cmd+Z/Y`、`[` / `]`、`B`/`E`/`L`/`M`（`DES-UI-010`, 選択マスク）/`G`（`DES-INPUT-005`）/`I`/`Q`（`DES-INPUT-006`、前回ツールスワップ・修飾キーなし限定）/`Esc`（`<dialog open>` や開いたドロップダウン閉鎖が優先され、未確定投げ縄→選択マスクの順に解除）/`H`/`R`/`0`/`+`/`-` を処理し、`INPUT` / `TEXTAREA` フォーカス時は自動で無効化します。
4. **自動保存トースト (`useSaveToast`)** (`sketch-app/src/hooks/useSaveToast.ts`)
   `Saved` / `Failed to save` トーストの表示状態と自動非表示タイマーのクリーンアップを管理します。
5. **お気に入り色永続管理 (`useFavoriteColors`, `DES-STORE-002`)** (`sketch-app/src/hooks/useFavoriteColors.ts`)
   全プロジェクト共通の固定 20 スロットお気に入り色（`{ hex, alpha }`）を `localStorage`（`"simple-sketch:favorite-colors:v1"`）へ即時保存・起動時復元します。`unknown` パースに対する厳格な型ガード検証と `try/catch` ガードにより、破損データやストレージ利用不可時も初期 14 色＋空き 6 枠へ安全にフォールバックします。

```typescript
// sketch-app/src/components/canvas/BrushEvent.ts:58-72
const events =
    phase === 1 && e.getCoalescedEvents
        ? e.getCoalescedEvents()
        : [e];
const buffer = new Float32Array(events.length * 6);

events.forEach((pt, idx) => {
    const offset = idx * 6;
    buffer[offset] = phase;                       // 0: down, 1: move, 2: up
    buffer[offset + 1] = pt.clientX - this._cachedRect.left;
    buffer[offset + 2] = pt.clientY - this._cachedRect.top;
    buffer[offset + 3] = e.pointerType !== "touch" ? pt.pressure : 1.0;
    buffer[offset + 4] = e.pointerType !== "touch" ? pt.tiltX : 0; // DES-INPUT-002
    buffer[offset + 5] = e.pointerType !== "touch" ? pt.tiltY : 0; // DES-INPUT-002
});

this._sender({ type: "pointer", data: buffer }, [
    buffer.buffer, // Zero-copy transfer
]);
```

---

## ⭕ BrushCursor (`sketch-app/src/components/canvas/BrushCursor.tsx`)

`BrushCursor` は `pointerEvents: "none"` の円形オーバーレイです（第 1 段階では傾き連動の変形は行わず円形を維持: `NFR-005`）。
`Alt` / `Option` 押下中のスポイト待機時はクロスヘア表示へ切り替わり、クリック／ドラッグによる色取得中はカーソル付近に現在の取得色プレビューリングを表示します（`DES-UI-005`、画面上にスポイト切替ボタンは配置しません）。またショートカット `G` の塗りつぶしツール選択中は専用の塗りつぶしレティクル表示（`data-fill-tool="true"`）へ切り替わり、画面上へボタンを追加せずに選択状態を判別できます（`DES-UI-006`）。
`BrushEvent` の `onPointerMove` 内から `this._cursor.style.transform` を直接書き換えることで（`sketch-app/src/components/canvas/BrushEvent.ts:151-158`）、React の再レンダリングを発生させずにポインターへ追従します。

---

## 🧰 ツールバー・ブラシパネル・オーバーレイ (`components/toolbar/`, `components/brush-panel/`, `components/common/`)

### コンポーネント構成とレスポンシブ対応

```mermaid
graph LR
    Toolbar["上部ツールバー (中央配置, ThreeView.tsx)"] --> Projects["Projects (左端: 一覧モーダル)"]
    Toolbar --> VM["ViewMenu (md未満: ポップオーバー)"]
    Toolbar --> MD["md以上: インライン表示"]
    MD --> Zoom["Zoom"]
    MD --> Flip["Flip"]
    MD --> Rotate["Rotate"]
    Toolbar --> Paper["Paper (Plain/Grid/Ruled)"]
    Toolbar --> Export["Export (PNG/PSD)"]
    Toolbar --> Help["Help (ショートカットモーダル)"]

    Floating["BrushCtrl (左右ドッキング切替パネル)"] --> BM["BrushMaterial (ペン・消しゴムポップオーバー / 硬度 / 色)"]
    Floating --> BS["BrushSize (縦型スライダー 1-100px)"]
    Floating --> Undo["Undo / Redo"]
    Floating --> Clear["Clear Canvas (IoReload)"]

    Overlay["右上オーバーレイ"] --> Toast["Toast (Saved / Failed to save)"]
    LayerUI["LayerPanel (右上丸ボタンポップアップ)"] --> LayerList["追加(+) / 透明度 / 逆順リスト(表示・↑↓・削除)"]
```

| コンポーネント | 機能・特記事項 | ソース参照 |
| :--- | :--- | :--- |
| `Projects` | 上部ツールバー左端のボタンからタブ切替モーダル（`Projects` / `Plugins`）を開く。`Projects` タブで OPFS 作品管理（`New Canvas`・サムネイル一覧・切替・2 段階削除）、`Plugins` タブでビルトイン/外部プラグイン一覧・`.zip` 取込・外部プラグイン 2 段階削除を提供 | `sketch-app/src/components/toolbar/Projects.tsx` |
| `Toast` | 画面右上（`top-16 right-4`）の操作透過英語トースト（`Saved` / `Failed to save`、`1.8s` フェード表示） | `sketch-app/src/components/common/Toast.tsx` |
| `BrushCtrl` | 画面左右端（`left-5` / `right-5`・垂直中央）に配置を切り替えられるコンパクトなフローティングパネル。集約ツール選択（`BrushMaterial`）・`BrushSize`・**前回選択ツールスワップボタン**（`DES-UI-007`）・`Undo`・Clear Canvas（`IoReload`）を集約 | `sketch-app/src/components/brush-panel/BrushCtrl.tsx` |
| `LayerPanel` | 画面右上の丸ボタンから開くレイヤー管理ポップアップ。ラフ線整理起動（`LuSparkles`, `DES-UI-011`）、追加 (`+`、上限 16)、アクティブ透明度スライダー (`0–100%`)、逆順リスト（選択・目アイコンによる表示/非表示切替・`↑`/`↓` 順番入替・削除、最低 1 枚維持）を提供 | `sketch-app/src/components/layer-panel/LayerPanel.tsx` |
| `CleanRoughModal` | 純アルゴリズムのラフ線整理モーダル（`DES-UI-011`）。元ラフ `25%`＋清書線の比較プレビュー、`Light` / `Medium` / `Strong` プリセット、4 スライダー（Thin Line Cutoff / Merge Strays / Prune Spurs / Line Weight）、選択マスク限定バッジ、処理中スピナー（`Cleaning...`）、白紙・レイヤー上限警告を提供 | `sketch-app/src/components/layer-panel/CleanRoughModal.tsx` |
| `BrushMaterial` | 現在選択中ツール 1 アイコンボタン（`DES-UI-007`, `DES-UI-008`, `DES-UI-010`: 8 アイコン区別 `FaPencil` / `BsEraserFill` / `LuLasso` / `LuCopy` / `LuLassoSelect` / `LuWandSparkles` / `LuPipette` / `LuPaintBucket`）。クリックで基本 6 ツール（ブラシ・消しゴム・投げ縄・選択マスク・スポイト・バケツ）を縦 1 列のコンパクトなアイコンボタン＋右端 `>` サブ展開ボタンで表示し、投げ縄展開時は 3 モード（`Cut / Move`・`Copy`・`Fill`）を横並びアイコン 3 個で、ブラシ・消しゴム展開時はビルトイン／ユーザー追加プラグインをプラグイン名テキストリストで表示。硬度循環ボタン（`supportsGrade: true` 時のみ有効）、ダーク配色 `SketchPicker`＋一体型 20 スロットお気に入りパレット（`FavoriteColorPalette`, `DES-UI-009`）カラーポップオーバー | `sketch-app/src/components/brush-panel/BrushMaterial.tsx` |
| `SelectionActionBar` | 選択マスクがアクティブな間だけ画面下部中央に表示されるコンパクトなフローティングバー（`DES-UI-010`）。選択合成モード切替（追加［既定］／新規／除外）・選択反転・選択解除（`Esc`）を提供 | `sketch-app/src/components/canvas/SelectionActionBar.tsx` |
| `BrushSize` | `BrushCtrl` 内の縦型レンジスライダー（`range-vertical`、UI 上 `1–100px`、キーボード `[` / `]` では `1–200px` まで変更可能） | `sketch-app/src/components/brush-panel/BrushSize.tsx` |
| `ViewMenu` | `md` 未満（`md:hidden`）の狭幅ビューポート向けに `Zoom` / `Rotate` / `Flip` をポップオーバーへ集約 | `sketch-app/src/components/toolbar/ViewMenu.tsx` |
| `Paper` | `plain` / `grid` / `ruled` のドロップダウン選択メニュー | `sketch-app/src/components/toolbar/Paper.tsx` |
| `Undo` | `BrushCtrl` 内に縦並びで配置された Undo / Redo ボタン（`canUndo` / `canRedo` で活性制御） | `sketch-app/src/components/brush-panel/Undo.tsx` |
| `Export` | PNG（背景合成あり）および PSD の書き出しメニュー | `sketch-app/src/components/toolbar/Export.tsx` |
| `Help` | `<dialog className="modal">` によるキーボードショートカット一覧表示 | `sketch-app/src/components/toolbar/Help.tsx` |
| `useDropdown` | ドロップダウン/ポップオーバーの開閉状態管理（領域外クリック・`Escape` で自動クローズ） | `sketch-app/src/hooks/useDropdown.ts` |

---

## 📚 関連ドキュメント

- [🏗️ 3. アーキテクチャ](./03-architecture.md)
- [📡 8. Worker通信プロトコル](./08-worker-protocol.md)
