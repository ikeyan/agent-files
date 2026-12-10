# 2026-12-10: Dependabot の自動 merge の schedule が動かない件と、手で起こす入口の振り返り

読者: 次の実装セッション (5 つのリポの固定 sha の更新、schedule に頼る他のワークフロー)。

## 状況

- 次の 6 つのリポの main に、cron `23 21 * * *` の呼び出し側が 2026-12-09 08:10 UTC ごろから在る。`gh workflow list` では active。
  - agent-files
  - codex-cc-bridge
  - google-takeout-reader
  - mcp-sluice
  - agent-devcontainer
  - music-analyzer
- 2026-12-10 00:30 UTC の時点で、どのリポにも schedule の run が無かった。この PR はその原因を調べ、手で起こす入口を足した。

## 分かったこと

- 設定の誤りは見つからなかった。6 つとも次のとおり。
  - default branch は main。
  - ワークフローは active。
  - fork でも archive でもない。
- GitHub は schedule の run を遅らせる。docs (github/docs の `data/reusables/actions/schedule-delay.md`、commit ae46c6d) は、負荷が高い時間帯に遅れ、十分に高ければ落とすこともあると書く。遅れの大きさは書いていない。
- この account での遅れの大きさは、ikeyan/agent-devcontainer の `version-policy-watch` (cron `0 4 * * 1`。2026-07-31 から同じ) の schedule の run 22 件で測った。
  - 開始は 04:37〜14:53 UTC。遅れは 0.6〜10.9 時間。
  - 8 月は 1〜3 時間、12 月 7 日は 10.6 時間で、新しいほど遅い。
- この遅れを cron `23 21 * * *` に当てると、最初の run は 2026-12-10 の 07〜08 UTC ごろになる。00:30 UTC に無いのは、この遅れの範囲に収まる。
- 2026-12-10 02:09 UTC の時点でも、6 つのリポに schedule の run は無い。「遅れているだけ」は、最初の run を見るまで確定していない (残っていること)。

## 良かったこと

- 原因を、同じ account の別のワークフローの履歴で測った。docs は遅れの大きさを書かないので、docs だけでは「9 時間無いのは異常か」を決められなかった。
- 手で起こした run を、merge に届かない形で実物の Actions で確かめた。
  - この branch の呼び出し側の `required-workflows` を一時的に無い名前にして (c3100e7。d02cdb5 で戻した)、`gh workflow run dependabot-automerge-self.yml --ref <この branch>` で起こした。
  - run 48454037663 は event が `workflow_dispatch` で、job が動き、open な Dependabot の PR 3 件を全部「必須の workflow の run が無い」で見送った。
  - 再利用ワークフローの job の `if` は `workflow_run` 以外を全部通し、main.ts は event の名前を読まないので、どちらも変えていない。

## 直したこと

- 呼び出し側 (部品の雛形と、このリポの `dependabot-automerge-self.yml`) に `workflow_dispatch` を足した (dfb4cb9)。
- 再利用ワークフローの先頭と setup-repo の運用の節に、schedule の遅れと手で起こす方法を書いた (dfb4cb9)。
- `scripts/test-dependabot-automerge.ts` の性質が、変異の順序で落ちた (`./verify.sh` で seed -377629873。`missingTarget` の後に `tooNew`)。対象の版を消した後に、その版を書き換える変異が undefined を触っていた。main.ts の誤りではなく test の変異の誤りで、#47 から在った。版が無ければ何もしない形に直した。変異を重ねる生成器では、各変異が前の変異の後の状態でも当てられるかを見る。

## しなかったこと

- `.github/workflows/dependabot-automerge-probe.yml` は消していない。main の木には既に無い (#46 の中で消した)。`gh workflow list --all` に active で残るのは、その run が残っているから。run は canon と 2026-12-09 の振り返りが証拠として指しているので、消していない。
- cron の時刻は変えていない。
  - 遅れは時刻を選んでも無くならない (月曜 04:00 UTC でも 10 時間遅れている)。
  - 主の入口は CI の完了で動く `workflow_run` で、schedule は cooldown の明けを拾うだけ。
  - 1 日 1 回が数時間ずれても、merge が数時間遅れるだけで済む。

## 残っていること

- 6 つのリポで最初の schedule の run が実際に出たかを見る。`gh api "repos/ikeyan/<リポ>/actions/runs?event=schedule&per_page=5"`。2026-12-10 の 15 UTC を過ぎても無ければ、遅れではない別の原因を疑う。
- 5 つのリポの固定 sha をこの PR の merge 後の commit へ上げる。呼び出し側のファイルに `workflow_dispatch` が入るので、sync の差分は sha だけにならない。
- canon へ足す候補:
  - schedule の遅れの実測。
  - 消したワークフローの記録が、run の在る間は一覧に active で残ること。
  - default branch に在るワークフローは、`--ref` で渡した branch の定義で `workflow_dispatch` を受けること。
