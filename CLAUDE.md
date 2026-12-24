# MY-APP 開発・公開ルール

## プロジェクトの目的（ユーザー意図）
- GitHub Pages（https://iswyuki5279-sys.github.io/MY-APP/ ）で公開しているメニュー画面から、追加した HTML ゲームをすぐに遊べる状態にする。
- ユーザーは Git / GitHub を手で操作しない。Claude Code への指示だけで「ゲームの追加・編集」から「公開（デプロイ）」までを完結させる。

## ディレクトリ構成ルール
- `index.html`：メニュー画面。登録しているすべてのゲームへのリンクをカード形式で表示する。
- `games/`：HTML ゲームを置くフォルダ（例：`games/game_name.html` または `games/game_name/index.html`）。
- リンクやリソースの読み込みには必ず相対パス（例：`./games/...`）を使う。`/` で始まる絶対パスは GitHub Pages（`/MY-APP/` 配下）でリンク切れになるため使わない。
- GitHub Pages の URL は大文字・小文字を区別する。リンクの表記とファイル名の大文字・小文字を必ず一致させる。

## 標準の開発・公開ワークフロー
ゲームの追加・編集を頼まれたときは、ユーザーに確認せず毎回以下を最後まで実行する。

1. **ゲームの作成・編集**：`games/` 配下に HTML ゲームを作成する、または既存のゲームを編集する。
2. **メニュー画面の更新**：ゲームを追加・変更したら、ルートの `index.html` にそのゲームのカード（リンク・タイトル・説明）を追加・更新する。既存カードの書式に合わせる。
3. **コミットと公開反映**：
   - そのセッションの作業ブランチ（ブランチ名はセッションごとに異なる）で変更をコミットする。
   - `main` にマージし、GitHub の `main` ブランチへ直接プッシュする。ユーザーはこのリポジトリの `main` への直接プッシュを恒常的に許可している。GitHub Pages は `main` から自動でデプロイされる。
   - 作業ブランチにも同じ内容をプッシュしておく。
4. **報告**：プッシュ後、公開 URL（https://iswyuki5279-sys.github.io/MY-APP/ ）と該当ゲームの URL を添えて、遊べるようになったことをユーザーに報告する。
   - 反映には通常数十秒〜数分かかる。可能なら公開 URL にアクセスして反映を確認してから報告する。
   - 環境のネットワーク制限などで確認できない場合は、「プッシュ済み。反映まで数分かかることがある」と伝える。

## 01 架空地図（games/graphics_lab）の仕様書
- 正本仕様書は `games/graphics_lab/SIMULATION_SPEC_V3.md`。`map_sim.js`・`scene_map.js` の改修は必ずこれに従い、変更した式・定数・UI は同じコミットで仕様書へ反映する。
- `SIMULATION_RULES_v1.md`（第10版）と `SIMULATION_SPEC_V2_archive.md`（V2 系）、および Git 履歴上の旧版コードはアーカイブ。参照・引用しない。
- 更新履歴は `games/graphics_lab/CHANGELOG.md`、地形の一覧と実装状況は `games/graphics_lab/LANDFORM_CATALOG.md`。
- **以後のすべてのバージョンアップ（V3.3 以降）では、コミット前に必ず `games/graphics_lab/CHANGELOG.md` の先頭（新しい版が上の時系列順）へ変更概要を追記する。** 地形を追加・先送りしたときは `LANDFORM_CATALOG.md` のステータスも同じコミットで更新する。

## 02 NETWORK LAB（games/network_lab）の仕様書
- 正本仕様書は `games/network_lab/SPEC.md`。`net.js`・`scenarios.js`・`endless.js`・`ui.js`・`glossary.js`・`lessons.js`・`learn.js` の改修は必ずこれに従い、変更した値・挙動・教材文は同じコミットで仕様書へ反映する（改訂履歴 §7 にも追記）。
- 公開のたびに `games/network_lab/index.html` の読み込み（`net.css?v=…`・各 `*.js?v=…`）の版番号を上げる。上げないと、ブラウザに古い CSS・JS が残り、新しい HTML と食い違って表示崩れや「ボタンが効かない」が起きる。
- **教材レビューの対応手順**：ユーザーがアプリの「レビューを送る」で送った報告は、ラベル `network-lab-review` の GitHub Issue にある（`gh issue list --repo iswyuki5279-sys/MY-APP --label network-lab-review --state open`、本文は `gh issue view <番号>`）。Issue 本文がない・貼り付けられた Markdown のときも同じ扱い。修正はこの報告を元に行い、対応した報告ごとに `games/network_lab/reviews/resolved.json` へ `{"id":"<設問ID>","before":"<対応時点の ISO 日時>","ver":"<版>","note":"<対応内容>","issue":<番号>}` を同じコミットで追記する（学習者の端末で自動的にアーカイブされる）。公開後、対応した Issue にコメントを付けて閉じる（`gh issue close <番号> --comment "…"`）。一部だけ対応したときは Issue を閉じず、残りをコメントで示す。
- **事例追加の対応手順**：ユーザーがアプリの「📚 事例を追加」で送った現場の事例は、ラベル `network-lab-case` の GitHub Issue にある（`gh api "repos/iswyuki5279-sys/MY-APP/issues?labels=network-lab-case&state=open"`）。教材レビューと同じく、まずレポート（どのシナリオにするかの案）を出し、了承を得てから無限モードのシナリオ（問題の種類の中のステージ）として実装する。実装した事例は SPEC.md の改訂履歴に書き、公開後に Issue へコメントを付けて閉じる（resolved.json への追記は不要）。
- 学習教材のため正確さを最優先する。数値・用語・挙動は SPEC.md §1 の一次資料（RFC・IEEE・JPNIC）で確認できたものだけを使い、簡略化した点は §1.1 と画面に明記する。

## 03 ACCESS LAB（games/access_lab）の仕様書
- 正本仕様書は `games/access_lab/SPEC.md`。`catalog.js`・`engine.js`・`lessons.js`・`guide.js`・`cases.js`・`ui.js`・`sim3d.js` などの改修は必ずこれに従い、変更した値・挙動・教材文は同じコミットで仕様書へ反映する（改訂履歴 §7 にも追記）。
- 公開前に `sh games/access_lab/test.sh` と `node games/access_lab/e2e.test.js` を全合格させ、`games/access_lab/index.html` の `?v=` を上げる。
- 電気錠の型番は教材・画面に出さない。機種の仕様は Suprema の公式文書で確認できたものだけを使い、推論は SPEC.md §3 に等級 C と書く。
- 画面の文は短くする（1 手順 1 行、詳しい説明はヒントへ）。
