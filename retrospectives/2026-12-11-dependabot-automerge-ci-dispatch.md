# 2026-12-11: Dependabot の自動 merge の後に CI を起こす件の振り返り

読者は、次に `dependabot-automerge/` を触る実装セッションと、6 つのリポの固定 sha を上げるセッション。

## 状況

- #43 を自動 merge した後の main に verify の run が無かった。`GITHUB_TOKEN` で起きた push は workflow run を作らない (docs: GITHUB_TOKEN)。
- この PR は、merge した run の最後に、必須の workflow を `workflow_dispatch` (`GITHUB_TOKEN` でも run を作る例外) で起こす。PAT・GitHub App の token は使わない。

## 良かったこと

- 契約を先に一次情報で確かめた。
  - 応答の形: github/rest-api-description の 2022-11-28 の版。`return_run_details: true` で 200 と run の URL、false で 204。
  - 起動を拒む応答: 実物で測った。`workflow_dispatch` の無い workflow も無いブランチも 422 で、message が違うだけ。
- 実行時の契約は、一時的な workflow (e34cd3d、8d76fba で消した) で、実物の Actions の `GITHUB_TOKEN` (`actions: write`) で測った。
  - この branch への起動は 200 で、verify の run 48616474790 (event は `workflow_dispatch`) ができた。
  - main への起動は 422 (main の verify に `workflow_dispatch` がまだ無い)。
- 起こす先を既定ブランチでなく、merge した PR の base のブランチにした。Dependabot の `target-branch` を使うリポでも、merge の入ったブランチで CI が走る。

## 直したこと

- 先頭の「入力と環境の定義域」の HTTP の規則が「200 だけを成功」のままで、起動の 204・422 の扱いと食い違っていた。規則に足し、204 を検査に足した (235dcc5)。
- merge の前に base.ref の形を確かめる事前の検査を入れていた。読めないときは起動の 422 (ref が無い) で「CI が始まっていない」になるので、外した (235dcc5)。

## 残っていること

- 6 つのリポの対応 (この PR の merge の後):
  - 5 つのリポ (codex-cc-bridge・google-takeout-reader・mcp-sluice・agent-devcontainer・music-analyzer) は、`.agent-sync/archetype/archetype.yaml` の sha をこの PR の merge の commit へ上げて `.agent-sync/sync.sh` を起動する。呼び出し側の `actions: read` が `actions: write` になる。
  - 6 つとも、必須の workflow に `workflow_dispatch` が無い。足すまで、merge の後のサマリーに「CI が始まっていない」が出る。このリポの verify にはこの PR で足した。
    - codex-cc-bridge: `CI` (`.github/workflows/ci.yml`)
    - google-takeout-reader: `verify` (`.github/workflows/verify.yml`)
    - mcp-sluice: `verify` (`.github/workflows/verify.yml`)
    - agent-devcontainer: `check` (`.github/workflows/check.yml`)
    - music-analyzer: `CI` (`.github/workflows/ci.yml`)
  - music-analyzer の `CI` の step「Verify bun version pins are in sync」は `if: github.event_name == 'push'` で、起こし直した run では動かない。merge の後の failsafe として動かすなら、条件を `github.event_name != 'pull_request'` にする。
- 消した workflow の記録は、run がある間 `GET actions/workflows` に active で残る (2026-12-10 の振り返り)。必須の名前と同じ名前の workflow のファイルを消すか移すと、その記録にも起動を送る。そのときの応答は測っていない (422 なら「CI が始まっていない」、他なら失敗の行が出る)。この PR の `dispatch-probe` も、その記録として残る。
- canon へ足す候補: `GITHUB_TOKEN` の `workflow_dispatch` が run を作ることの実測、起動を拒む応答が 422 であること。
- push の前の review-perspectives の観点ごとのレビューは、subagent を起こさず、自分で主な観点 (定義域・事前検査・テスト・コメント・経緯) を当てた (subagent を使わない条件)。
