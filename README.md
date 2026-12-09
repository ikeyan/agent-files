# agent-files
skills, AGENTS.md等のファイル置き場。
skills は Claude plugin としてインストールして参照する (下記)。

外部依存の確定仕様と事故は repo ごとに持たず canon (`ikeyan/canon`) に集める (書くのは canon だけ)。

## Claude plugin として使う

このリポは Claude Code プラグインも兼ねる。`.claude-plugin/` に `plugin.json` (このリポ自身のプラグイン本体) と `marketplace.json` を置いてある。`marketplace.json` は `ikeyan` marketplace として複数プラグインを配布する:

- `ikeyan-skills` (`source: "./"`) — このリポ自身。スキル集。
- `codex-cc-bridge` (`source: url https://github.com/ikeyan/codex-cc-bridge.git`) — 別リポジトリを参照。Claude Code から Codex を常駐 app-server 経由で使う橋。

```
/plugin marketplace add ikeyan/agent-files
/plugin install ikeyan-skills@ikeyan
/plugin install codex-cc-bridge@ikeyan
/reload-plugins
```

セッション中にインストールした場合、`/reload-plugins` を実行するまでスキルは読み込まれない。

インストールするとスキルは `/ikeyan-skills:<name>` で名前空間付き呼び出しになる。

このリポ自身の中では `.claude/skills/` から素の名前で live ロードされる (編集が即反映される dogfood 用)。plugin も入れた環境でこのリポを開くと素の名前と名前空間付きの二重ロードになる。

`.claude/skills/` の中身は 2 種類:

- `skills/<name>` への symlink — plugin として配るスキル。
- 実体のディレクトリ — このリポ専用で、plugin では配らないスキル。
  - `pr-workflow` がこれに当たる。中身は他のリポへ agent-sync で配る `skills/setup-repo/pr-workflow/` への symlink と、このリポの値の `repo.md`。
  - plugin が配るのは `skills/` 配下だけなので、専用スキルはここに実体で置く。
  - `skills/` と同名の実体を置くと、配布スキルをこのリポでだけ差し替えられる。

対応関係は `./verify.sh` が見る。`skills/` にスキルを足した・消したときの symlink の作り忘れと残骸はその場で直す。CI は `VERIFY_READONLY=1` で直さずに落とす。symlink 先の誤りと実体側の `SKILL.md` 欠落は、どちらのモードでも違反として報告する。

## agent-sync で配る

skills の外に各リポへ置くファイルは、ルートの `archetype.yaml` (Archetect の catalog) と `components/` の部品として配る。配るのは次のファイル。

- `hooks/pre-push`
- pr-workflow
- agent-sync の `sync.sh` と `render.sb`
- Dependabot の PR の自動 merge の呼び出し側 (`.github/workflows/dependabot-automerge.yml`。リポの answers から描画する)

配る pr-workflow のスクリプト (`pr.sh`・`codex-limits.sh`) は、各リポで jq 1.6 以上を前提にする。Raspberry Pi OS (Debian 12 bookworm) の jq が 1.6 なので、1.6 を下限にしている (canon: `facts/jq/parse-error-prefix`)。

Dependabot の PR の自動 merge は、このリポの再利用ワークフロー [`.github/workflows/dependabot-automerge.yml`](.github/workflows/dependabot-automerge.yml) が [`dependabot-automerge/main.ts`](dependabot-automerge/main.ts) を回して判定する。各リポの呼び出し側は、agent-sync が固定した sha と同じ sha でこのワークフローを呼ぶ。このリポ自身の PR は [`.github/workflows/dependabot-automerge-self.yml`](.github/workflows/dependabot-automerge-self.yml) が同じ commit のワークフローをパスで呼ぶ。条件は main.ts の先頭、導入は [setup-repo の 8 節](skills/setup-repo/SKILL.md#8-dependabot-の-pr-の自動-merge-任意)。

各リポは固定した版から `.agent-sync/sync.sh` で当てる。導入と運用は [setup-repo の 7 節](skills/setup-repo/SKILL.md#7-agent-sync-ikeyanagent-files-のファイルの配布)。

## builtin の `/code-review` を review-perspectives に向ける

レビューの入口は review-perspectives に一本化する。builtin の `/code-review` とその別名 `/review` は、同名の個人スキルで置き換える。

- 置き場所は `~/.claude/skills/`。plugin のスキルは名前空間 (`/ikeyan-skills:<name>`) が付くので、builtin を置き換えない。
- 置くのは `code-review` と `review` の 2 つ。`code-review` の個人スキルは、別名 `/review` を置き換えない。

```sh
mkdir -p ~/.claude/skills/code-review ~/.claude/skills/review
cp user-skills/code-review/SKILL.md ~/.claude/skills/code-review/SKILL.md
sed 's/^name: code-review$/name: review/' user-skills/code-review/SKILL.md > ~/.claude/skills/review/SKILL.md
```

個人スキルは次のセッションから効く。他の plugin が持つレビュー用スキル (`engineering:code-review` 等) は、`~/.claude/settings.json` の `permissions.deny` に `Skill(<名前>)` と `Skill(<名前> *)` を足して止める。deny が止めるのは Claude の Skill ツール呼び出しで、ユーザーが打つ `/<名前>` は止めない。

