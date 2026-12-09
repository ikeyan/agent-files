# 2026-12-09: Dependabot の PR の自動 merge の振り返り

読者: 次の実装セッション (各リポへの導入、判定の条件の調整)。

## 状況

- 承認済みの案 (ikeyan/project-map の `proposals/dependabot-automerge.md`) を、agent-files の再利用ワークフロー・判定のスクリプト・agent-sync の部品として作った。どのリポにも導入していない。

## 良かったこと

- 書く前に、案の前提を一次情報と実物で確かめた。案から変えた 3 点は、どれも書く前に分かった。
  - `dependabot/fetch-metadata` は event の payload に `pull_request` が要る (`src/dependabot/verified_commits.ts`)。`workflow_run`・`schedule` では使えないので、同じ commit message の断片を読んだ。
  - check run・commit status・workflow run を読む API は `checks`・`statuses`・`actions` の read が要り、merge の API は `contents: write` だけで足りる (docs の Permissions required for GitHub Apps)。案の「contents と pull-requests の write だけ」では読めない。
  - Dependabot の `deno` が引くのは JSR と npm だけで、deno.land/x の PR は来ない。
- 実物の Dependabot の PR を読んで、名前だけでは決まらないものを見つけた。
  - docker の依存の名前はレジストリのホストを持たない (`ghcr.io/astral-sh/uv` も `astral-sh/uv`)。名前だけで Docker Hub を引くと、別のリポの日時を読む。差分のイメージ参照で確かめる形にした。
  - deno の依存の名前は npm か JSR かを持たない (`fast-check`)。差分の指定子 (`npm:`・`jsr:`) で決める形にした。
- テストが判定の穴を塞いでいるかを、main.ts の条件を 1 つずつ壊して確かめた。fast-check の性質だけでは、変異を重ねた場合に 1 つの条件の欠けが隠れた (理由の分類が他の変異の分類に含まれる)。変異を 1 つずつ全部の ecosystem に当てる列挙を足すと、壊した 15 個が全部落ちた。
- Docker Hub の tag の一覧を「新しい順」と仮定して境で読むのをやめる形は、テストの偽のサーバーを古い順にすると merge に抜けた。ページ全体の順序を確かめてから境を見る形に直した。

## 直したこと (レビューの指摘)

- merge の直前の読み直しで、draft と `no-automerge` ラベルを見ていなかった (Codex の指摘。PR #46 の r4851501943)。印は一覧の時点の値で判定していたので、判定の間に付けた印が効かなかった。読み直した PR でも同じ判定を通す形に直し、読み直しでだけ変わる値 (draft・ラベル・閉じた・head) の変異をテストの表に足した。一覧から取った値を merge の直前に使うときは、読み直した値で判定し直す。

## 実物の Actions での実測 (PR #46 の一時的な workflow。消した)

- 再利用ワークフローを `uses: ./.github/workflows/dependabot-automerge.yml` で呼ぶと、`job.workflow_repository`・`job.workflow_sha` の checkout で自分の commit (pull_request では merge commit) が取れ、deno の許可の指定で main.ts が動いた。入力は merge に届かないもの (全部の依存を除外、無い名前の必須の workflow、cooldown 3650 日) にした。
- 同じ deno のコマンドを、`contents: read` の token で、agent-files の open な Dependabot の PR 3 件 (#43・#40・#17。deno の npm の依存) に回した。3 件とも全部の条件を通り、`PUT pulls/<n>/merge` が 403 (`Resource not accessible by integration`) で「失敗」になった。check・レジストリ・mergeable の段は実物で通っている。

## 残っていること

- `GITHUB_TOKEN` (`contents: write`、`pull-requests: read`) での merge そのものは実測していない。最初の導入で、merge が通ることと、run が Dependabot のブランチの CI の完了で起きることを確かめる。
- 他のリポから固定した sha で呼ぶ経路 (`uses: ikeyan/agent-files/...@<sha>`) と、非公開のリポでの読み取りの権限は実測していない。実測したのは同じリポの中からの呼び出しと、公開のリポ。
- pip・uv・github_actions・docker・docker_compose・bun のレジストリの段は、偽のサーバーでだけ回した。応答の形は実物から写したが、実物の PR では回していない。
- canon に無い事実を使っている (main.ts の先頭の「外部の契約の出典」)。canon に足す。
- push の前の review-perspectives の観点ごとのレビューは回していない (この作業は subagent を使わない条件だった)。自分で読み直した範囲で直したのは、大きい差分で `patch` が無い lock のファイルを見送りにしていたこと。
- 呼び出し側の `uses: ikeyan/agent-files/...@<sha>` を、導入先の Dependabot (github-actions) が更新しようとするかは確かめていない。更新の PR が来ると、agent-sync の生成物を Dependabot が書き換える形になる。
