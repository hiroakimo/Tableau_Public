# Japan Superstore Sample（Tableau Public 埋め込み用・静的版）

Tableau Cloud の Data App「Japan Superstore Sample」を、Tableau Public の Web ページオブジェクトで表示できるように静的サイト化したものです。

- `index.html` / `src/app.js` / `src/styles.css` … アプリ本体（外部ライブラリなし）
- `data.json` … Super Store Japan から書き出したスナップショット（年×地域×カテゴリ×サブカテゴリの売上・利益、521行）
- カテゴリ別／地域別タブ、年ボタン、サブカテゴリの複数選択（地域別）はすべてブラウザ内で集計

データを更新するときは data.json を書き出し直して push します。
