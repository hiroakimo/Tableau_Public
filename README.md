# 割引率シミュレーター（Tableau Public 埋め込み用・静的版）

Tableau Cloud の Data App「割引率シミュレーター」を、Tableau Public の Web ページオブジェクトで表示できるように静的サイト化したものです。

- `index.html` / `src/app.js` / `src/styles.css` … アプリ本体（外部ライブラリなし）
- `data.json` … Super Store Japan から書き出したスナップショット（地域×都道府県×カテゴリ×割引率の集計、521行）
- 試算: 割引率が上限を超える明細を上限で売ったとみなし、定価売上 × (割引率 − 上限) を利益に加算（販売数量一定の単純試算）

## 公開手順
1. このフォルダを GitHub リポジトリに置き、Settings → Pages で公開（例: https://<user>.github.io/<repo>/discount-simulator/）
2. Tableau Desktop Public Edition でダッシュボードを作り、「Web ページ」オブジェクトに上の URL を設定
3. Tableau Public にパブリッシュ

データを更新するときは data.json を書き出し直して push します。
