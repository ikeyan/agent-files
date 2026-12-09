# 2026-12-09: Dependabot の PR の自動 merge の、このリポへの導入と、導入で見つかった穴の振り返り

読者は、次に `dependabot-automerge/` か agent-sync の部品を触る実装セッション。

## 状況

- #46 の後、他のリポへの導入が並行して進み、そこから 3 件の指摘が来た。この PR は、このリポ自身への導入と、その 3 件の修正。

## 直したこと

- commit message の版を、差分が固定する版と突き合わせずに信じていた。ikeyan/music-analyzer#63 (group の PR を Dependabot が作り直したもの) は、commit message の YAML が harden-runner 2.22.1・claude-code-action 1.0.247 で、差分は v2.23.0 の commit と別の commit を固定していた。cooldown を確かめる版が、merge する版と別になる。
  - 差分の足した行から依存ごとに固定する版を読み、commit message の版と違うか、読めなければ見送る形にした (main.ts の先頭の「差分の版」)。github_actions の sha の固定は、release の tag が指す commit と突き合わせる (行末のコメントは信じない)。
  - 最初の版は、範囲 (`^1.4.2`・`>=1.4.2`) の下限を固定する版として読んでいた (Codex の指摘。PR #47 の r4853320557: deno.lock の `"npm:fast-check@^4.10.1": "4.10.2"` を 4.10.1 と読み、正しい PR を見送る)。範囲は版を固定しないので読まず、lock の解決済みの版を読む形にした。deno だけでなく npm と Python の範囲も同じ規則に揃えた。
  - #46 では「大きい差分で `patch` が無い lock」を見送らない形に緩めていた。見えない行が何を固定するか分からないので、全部の ecosystem で見送りに戻した。
  - 原因は、#46 の実測が「commit message の形」を読んだだけで、「commit message と差分が一致する」を別の命題として確かめなかったこと。外から来る 2 つの記述 (メタデータと中身) が同じものを指すという前提は、片方からもう片方を導けるかを実物で確かめる。
- setup-repo の 8 節の導入は、`9986f16` より前に固定したリポで書いてあるとおりに進めると落ちた。部品が sync.sh の新しい引数 (`agent_sync_sha`) に頼るのに、起動するのはリポに今ある古い sync.sh だった。手順を 2 回の起動に分け、部品の問いの文言 (archetect の失敗にそのまま出る) に直し方を書いた。
  - sync.sh の動作に頼る部品を足すときは、古い sync.sh で描画したときの失敗を実際に出して読む。
- 呼び出し側の `uses: ikeyan/agent-files/…@<sha>` を Dependabot が上げるかは、#46 で未確認のまま残していた。dependabot-core のソースを読むと、sha で固定した行を上げるのは相手のリポに版の形の tag があるときだけで、このリポには tag が無い。「tag を打たない」を 8 節に書き、そういう PR が来ても自動 merge しないことをテストの例にした。

## このリポへの導入

- agent-sync の部品でなく、同じ commit の再利用ワークフローをパスで呼ぶ `.github/workflows/dependabot-automerge-self.yml` を置いた。
  - 部品の置き先 `.github/workflows/dependabot-automerge.yml` は、このリポでは再利用ワークフロー自身のパスで、部品を当てると衝突する。
  - パスで呼べば、固定する sha・`.agent-sync/` の入力・自分への sync が要らない。#46 の一時的な workflow で、同じ形の呼び出しが動くことは測ってある。

## 実測

- 直した main.ts を、GET だけを通す手元の proxy 越しに実物の 5 つのリポへ回した (merge の PUT は proxy が 403 で拒む)。
  - ikeyan/music-analyzer#63 は `diff` の理由で見送りになった (harden-runner は tag の commit と違う、claude-code-action は tag が引けない)。同じ PR の actions/checkout と actions/upload-artifact は sha が tag の commit と合った。
  - uv の lock だけの更新 (ikeyan/agent-devcontainer#112・#104・#103)、deno (ikeyan/agent-files#43) は差分の版が合い、merge の PUT まで進んだ。npm・docker・github_actions の PR も差分の版では止まらず、cooldown など他の理由で見送りになった。

## 残っていること

- lock の中で一緒に変わる間接の依存の版は確かめていない (ikeyan/agent-devcontainer#116 は knip の更新で `@oxc-parser/*` が 0.154.0 から 0.161.0 へ変わる)。確かめるのは commit message が挙げる依存だけ。間接の依存の公開日時まで見るなら、lock の差分を全部読む仕組みが要る。
- yarn.lock・pnpm-lock.yaml・Pipfile.lock だけが変わる更新は、差分から版を読めないので見送りになる。使うリポが出たら、読む形を足す。
- `GITHUB_TOKEN` での merge そのものは、このリポの呼び出し側が既定ブランチに入った後の最初の run で確かめる。open な #43 は、今の条件を全部満たしている。
- main.ts の先頭の「外部の契約の出典」は、ikeyan/canon#8 が入ったら canon のページへの参照に置き換える。
- push の前の review-perspectives の観点ごとのレビューは回していない (subagent を使わない条件)。
