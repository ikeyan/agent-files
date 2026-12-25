---
name: setup-repo
description: Use when creating a new repository, bringing an existing repository up to the standard architecture, or auditing a repository's setup against it.
---

# リポジトリ標準アーキテクチャ

リポジトリが満たすべき宣言的要件。新規セットアップでは全項目を導入し、既存リポの監査では各項目の充足を確認して差分を埋める。言語・目的に依存する箇所は「そのリポで等価な手段」を選んでよいが、要件自体は満たすこと。

## 1. Claude 設定

- `.claude/settings.json` で ikeyan marketplace とスキル plugin を宣言する:

```json
{
  "extraKnownMarketplaces": {
    "ikeyan": { "source": { "source": "github", "repo": "ikeyan/agent-files" } }
  },
  "enabledPlugins": { "ikeyan-skills@ikeyan": true }
}
```

- optional: お気に入りスキルを `enabledPlugins` に足すことをユーザーにおすすめする (今のところ `superpowers@claude-plugins-official`)。
- superpowers を有効にする場合、`.superpowers/` を `.gitignore` に足す。
- `AGENTS.md` を用意する (ikeyan/agent-files のものを見本に)。AGENTS.md はリポごとに最適化する対象で、コピーしたまま放置しない。
- `CLAUDE.md` の内容は `@AGENTS.md` の 1 行のみ。

## 2. セキュリティ

### 外部依存のサプライチェーン攻撃対策

- 対象を固定する:
  - パッケージマネージャーなら lock ファイル
  - Dockerfile の `FROM` に書くイメージなら sha256 digest
- インストール・アップグレード時の対策を行う:
  - 依存関係のライフサイクルスクリプトを明示的にホワイトリスト管理する (bun にはデフォルトのホワイトリストがあるが、明示して最小化する)
  - minimum-release-age を最低 1 日、推奨 3 日にする
- インストール時にスキャンする。いずれか:
  - ラッパー方式の [sfw](https://github.com/SocketDev/sfw-free) (多くのパッケージマネージャーに対応)
  - bun なら `install.security.scanner`
- インストール作業は install-deps skill で行う。上記の常設スキャン設定とは独立の、インストール直前の新着パッケージ audit の層で、audit の仕様は install-deps 側を正とする。
- Dependabot 等でバージョン更新を管理する。patch・minor の更新の PR を自動で merge するなら 8 節。
- 例外: 供給元が中央集権的に品質管理されている (apt (not PPA) 等)、または ikeyan/agent-files 自身 (本標準の trust root) の場合、リスクが緩和されていると判断するなら unpinned でもよい

### セキュリティモデル

- リポのセキュリティモデルを README.md に書く。複雑なら別ファイル (例: `docs/security-model.md`) に書き README から参照する。

## 3. 検証

- フォーマッター・リンター・静的解析器を入れる (oxfmt, oxlint, typescript 等、言語や目的に応じて)。
- テストの仕組みを用意する (外部依存の挙動も内部ロジックも)。入力の定義域で書き方を分ける:
  - 有限集合に閉じた入力: table driven test で列挙する。
  - 定義域が開いた入力と外部システムの状態: canon の目録 (`facts/<topic>/`) の次元ごとに値を生成する property based / model based test (fast-check 等) で回す。生成器は最初は使うリポの `scripts/` に置き、2 つ目のリポが使うときに canon へ移す。テストが相手にする外部システム:
    - 手元で動く (git 等): 実物
    - 手元で動かない (GitHub API 等): 状態機械の fake
- 単一検証コマンドを用意する (AGENTS.md 設計指針)。上記すべてを 1 つの入口に集約する。
  - 単一検証コマンドが使うツールは、CI のものも含めて、リポのルートの `.setup-sandbox.sh` で入れる。書き方と、ツールが無くて検証が回らないときの手順は [missing-verify-tool](../missing-verify-tool/SKILL.md)。
  - そのエコシステムの道具が列挙できる、使われない変数・import・export・module・依存の検査が入っている。道具が列挙しないものは、そのリポで別の検査を足すか、起きない理由 (例: export を持たない) を書く。道具ごとの列挙するもの・しないものは [dead-code-tools.md](dead-code-tools.md)。
- push は `hooks/pre-push` (agent-sync の pre-push 部品で配る。7 節) で、push のコマンドに `PUSH_OK=1` が付いていないものを止める (付け方は [pr-workflow/SKILL.md](pr-workflow/SKILL.md) の「push の手順」)。単一検証コマンドで `hooks/pre-push` を common git dir (`git rev-parse --git-common-dir`) の `hooks` へ写す。写す先に `hooks/pre-push` と違う pre-push があれば (旧版でも)、このリポのものかを中身から決められないので、上書きせず落として置き換えのコマンドを示す。`core.hooksPath` が hook をよそへ向けていれば落とす。common git dir の `hooks` は linked worktree も共有し、checkout で消えない。`core.hooksPath` で作業ツリーの `hooks/` を指すと、`hooks/` の無い commit を checkout した worktree から hook 無しで push が通る。
- push の前のリポ固有の検査は、実行可能な `hooks/pre-push.local` に書く。`hooks/pre-push` は配るものなので書き足さない。`hooks/pre-push` は `PUSH_OK=1` の判定の後、`hooks/pre-push.local` に同じ引数と stdin で替わり、その終了コードが push の可否になる。`hooks/pre-push.local` が実行可能な通常のファイルでなければ、無視せず push を止める。
- レビューは review-perspectives skill で行う。観点は plugin で配られる。
  - テストフレームワーク・ランタイム・リポ自身の終了ハンドラや資源の型の名前を、ルートの `review-perspectives/<観点>.md` に書く (review-perspectives の [repo-supplement.md](../review-perspectives/repo-supplement.md))。
  - リポの中で経緯を置くパス (標準は `retrospectives/`) を、ルートの `review-perspectives/経緯と無いことの宣言を書かない.md` に書く (同じく repo-supplement.md)。
  - managed Code Review (Claude GitHub App) を使うリポでは、効かせたい観点をルートの `REVIEW.md` に書く。managed Code Review はルートの `REVIEW.md` しか読まない (`canon: facts/claude-code/review-md-consumers`)。
  - 使わないリポには `REVIEW.md` とその同期チェックを置かず、既存のリポにあれば消す。

## 4. 検証済み事実台帳

- 外部依存の確定仕様と事故は repo に置かず canon (`ikeyan/canon`) に集める。規約と confidence タグの定義は canon の `_index.md` が正本。判断は [organizing-agent-docs](../organizing-agent-docs/SKILL.md)。
- canon とリポ内の知識ベース (wiki/) の管理ツールは **plasma-wiki** (PyPI) の `wiki` CLI。index と相互リンクは `wiki update` が生成するので手で書かない (`wiki init` で新設、`wiki lint` で検査)。リポが wiki/ を持つなら dev 依存に plasma-wiki を宣言し、`wiki lint` を単一検証コマンドに含める。未インストールなら `uvx --from plasma-wiki wiki ...` で動く。

## 5. CI

- CI で単一検証コマンドを回す。

## 6. PR / ブランチ運用

- リポ固有の PR・ブランチ運用を `.claude/skills/pr-workflow/` に置く。方針の [SKILL.md](pr-workflow/SKILL.md) だけを読み、使う手段 [gh.md](pr-workflow/gh.md) / [github-mcp-server.md](pr-workflow/github-mcp-server.md) / [cc-web-github-mcp.md](pr-workflow/cc-web-github-mcp.md) だけを開く構成。
- `repo.md` 以外のファイルは agent-sync の pr-workflow 部品で配る (7 節)。手段のファイルは全部置く (同じリポを cc-web と local の両方から触る)。
- リポごとに違うものは `repo.md` に書く。[テンプレート](pr-workflow/repo.md) を一度写し、`<…>` を埋める (agent-sync は `repo.md` を置かない):
  - 値:
    - push 先: 書き込めることを実測で確かめた remote (fork 運用では `origin` と限らない)。
    - 寄稿規約: 規約が書いてあるファイルを指す。中身は写さない (`CONTRIBUTING.md` から読めるので)。文書に無いがこのリポで通っている規約だけ本文に書く。無ければ「なし」。
  - 手段の実測: setup した環境で 1 回実測して通らなかった手段・実測できなかった手段 (AGENTS.md「実行時契約の実測」)。
  - 方針の差分: 方針は既定を採る。リポごとに変えるならユーザーに確認して書く。リポで使っていない仕組み (Codex Review 等) もここに書く。
  - 何を本文に書くかは [authoring-skills](../authoring-skills/SKILL.md) に従う。
- push 単位の方針は pr-workflow skill だけに書き、AGENTS.md に重ねない。

## 7. agent-sync (ikeyan/agent-files のファイルの配布)

- ikeyan/agent-files が配るファイルは各リポで編集しない。agent-sync で固定した版から当て、人が `git diff` で確かめてコミットする。リポごとの違いは、リポが持つファイルか、リポの archetype が自分で描画するファイルに置く。
- 部品 (ikeyan/agent-files のルートの `archetype.yaml` の catalog):

| 部品 | 置くもの | リポが持つもの |
| --- | --- | --- |
| `agent-sync` | `.agent-sync/sync.sh`・`.agent-sync/render.sb` | `.agent-sync/archetype/`・`.agent-sync/answers.yaml` |
| `pre-push` | `hooks/pre-push` | `hooks/pre-push.local` (3 節) |
| `pr-workflow` | `.claude/skills/pr-workflow/` の `repo.md` 以外 | `.claude/skills/pr-workflow/repo.md` (6 節) |
| `dependabot-automerge` (任意) | `.github/workflows/dependabot-automerge.yml` (answers から描画する) | `.agent-sync/answers.yaml` の `dependabot_automerge_*` (8 節) |

- リポの `.agent-sync/`:
  - `archetype/archetype.yaml`: catalog に ikeyan/agent-files を commit の sha (40 桁) で固定する。sha の書き換えが更新。
  - `archetype/archetype.lua`: 使う部品を `catalog.render` で合成する。リポ自身が描画するファイルは `archetype/content/` に置き、`content/.agent-sync/files/<名前>` の一覧に `-<TAB><置き先><TAB><mode>` の行で載せる (一覧の形は [sync.sh](agent-sync/sync.sh) の先頭)。`if_exists` は `Existing.Error` にする (重なりを後勝ちにしない)。
  - `answers.yaml`: 問いの答え。問いが無ければ `{}`。`agent_sync_sha` は書かない (sync.sh が `archetype.yaml` の sha を渡す)。
  - `generated`: sync.sh が置いたものの一覧。1 行 1 件 `<パス><TAB><置いたバイトの id>` (`git hash-object --no-filters` の id)。sync.sh が書き換え、前回の結果か利用者の変更かの判定と、古いパスを消すのに使う。初回は空のファイル。
  - `sync.sh`・`render.sb`: agent-sync 部品が置く。

```yaml
# .agent-sync/archetype/archetype.yaml
description: このリポが使う ikeyan/agent-files の部品
catalog:
  agent-files:
    source: https://github.com/ikeyan/agent-files.git#<40 桁の sha>
```

```lua
-- .agent-sync/archetype/archetype.lua
local context = Context.new()
context:merge(catalog.render("agent-files/agent-sync", context))
context:merge(catalog.render("agent-files/pre-push", context))
context:merge(catalog.render("agent-files/pr-workflow", context))
return context
```

- 起動: リポの中で `.agent-sync/sync.sh`。
  - 描画を OS の sandbox に入れるので、別の sandbox の中 (Claude Code の Bash の sandbox など。sandbox-exec が exit 71) では「OS の sandbox を適用できない」で落ちる。Claude は `dangerouslyDisableSandbox` で起動する (ユーザーの許可が要る)。
  - そのリポの `.agent-sync/sync.sh` を、そのリポの中で起動する (別のリポの sync.sh は落ちる)。
  - 要るもの: `git`、`archetect` (3.6.1 だけ。違えば落ちる。`canon: facts/archetect`)、macOS では `sandbox-exec` と `otool` (Xcode Command Line Tools)、Linux では `bwrap` と `ldd` と非特権の user namespace (Ubuntu 23.10 以降は AppArmor が制限する)。
  - 落ちたら作業ツリーは変わらない (当てている途中のファイルシステムの失敗を除く)。置き先に generated に無い違うファイル (利用者のファイル) があれば落ちるので、中身を `repo.md` などリポが持つファイルへ移してから消す。
  - 置き先・古いパスの中身が、generated に記録した id (前回置いたもの) とも今回置くものとも違えば、利用者の変更として落ちる。commit 済みでも同じ。git の状態は見ないので、前回の結果が未コミットでも続けて起動できる。生成物を直したくなったら、置く元 (上流・リポの archetype) を直す。
- 初回: 固定する sha の `skills/setup-repo/agent-sync/sync.sh` と `render.sb` を `.agent-sync/` へ手で写し (`sync.sh` は mode 755)、上の `archetype/`・`answers.yaml`・空の `generated` を作って起動する。写した `sync.sh` と `render.sb` は置くものと同じバイトなので、そのまま引き取られる。
- 更新: `archetype.yaml` の sha を書き換えて起動し、`git diff` を確かめてコミットする。`sync.sh` 自身の更新も同じ diff に出て、次の起動から効く。

## 8. Dependabot の PR の自動 merge (任意)

- Dependabot の PR を、条件を全部満たすときだけ squash で merge する。判定するのは ikeyan/agent-files の再利用ワークフローで、リポには agent-sync の `dependabot-automerge` 部品が呼び出し側の `.github/workflows/dependabot-automerge.yml` を置く。
  - 条件 (patch・minor だけ、変わるのはマニフェストと lock だけ、commit message の版と差分の版の一致、CI の成功、対象の版と同じ major の新しい版の cooldown など) と、公開日時を確かめられる ecosystem・レジストリの表: ikeyan/agent-files の `dependabot-automerge/main.ts` の先頭。
  - 起動・権限・`GITHUB_TOKEN` の制約: ikeyan/agent-files の `.github/workflows/dependabot-automerge.yml` の先頭。
- 入れてよいリポ:
  - PR で CI が走る。走らないリポには入れない (入れても全部の PR が見送りになる)。
    - 必須にする workflow は、Dependabot の PR で job が 1 つ以上走るもの。job が全部 skip された run は結果が skipped で、成功に数えない。
  - 必須にする workflow が `workflow_dispatch:` の起動を持つ。
    - `GITHUB_TOKEN` の merge は既定ブランチの workflow を起こさないので、merge の後に再利用ワークフローが必須の workflow を workflow_dispatch で起こし直す。
    - 持たなければ、merge の後の既定ブランチで CI が走らない。merge は止めず、run のサマリーに「CI が始まっていない」と出る。
    - 起こし直した run の event は `workflow_dispatch`。push のときだけ動かす job・step (`if: github.event_name == 'push'`) は、workflow_dispatch でも動く条件にする (`github.event_name != 'pull_request'` など)。
  - 必須の workflow の他に、merge の後に既定ブランチで走らせたい workflow (デプロイなど) が無い。それは起こし直さない。
  - リポの Actions の設定が、ikeyan/agent-files の再利用ワークフローと、それが使う `actions/checkout`・`denoland/setup-deno` を許している。
- 導入 (起動は 2 回に分ける):
  1. `.agent-sync/archetype/archetype.yaml` の sha を、この部品のある commit (`9986f16` 以降) へ上げて `.agent-sync/sync.sh` を起動する。部品の行はまだ足さない。
     - この部品は sync.sh が渡す `agent_sync_sha` を使う。それを渡すのは `9986f16` 以降の sync.sh で、起動するのはリポに今ある sync.sh (新しいものは、この起動の diff で入って次の起動から効く)。
     - 分けずに古い sync.sh で部品を描画すると、`no answer or default for 'agent-files の sha …'` で落ちる。
     - リポの sync.sh が既に `9986f16` 以降のものなら、この起動は要らない。
  2. `.agent-sync/archetype/archetype.lua` に `context:merge(catalog.render("agent-files/dependabot-automerge", context))` を足し、`.agent-sync/answers.yaml` に次を書いて、もう一度 `.agent-sync/sync.sh` を起動する。呼び出し側は既定ブランチに入ってから動く (`workflow_run` と `schedule` は既定ブランチの定義で起きる)。

```yaml
# PR で走る CI の workflow の名前 (workflow の name:)。1 件以上。その完了で起動し、全部が head の commit で成功していることを merge の条件にする。merge の後に、これを workflow_dispatch で起こし直す。
dependabot_automerge_ci_workflows: [verify]
# 対象の版と、同じ major の新しい版が、公開からこの日数経っていること。dependabot.yml の cooldown より長くてよい (日数が経つまで、毎日の起動が見送る)。
dependabot_automerge_cooldown_days: 7
# 自動 merge しない依存の名前 (Dependabot の commit message の dependency-name)。影響の大きい依存を人が見るために使う。無ければ []。
dependabot_automerge_exclude: []
```

- 運用:
  - 結果 (merge した・見送りと理由、merge の後に起こした CI) は、その workflow の run のサマリーに出る。PR にはコメントしない。
  - 1 回の run で複数の PR を merge しても、CI を起こすのは全部の判定の後の 1 回で、走るのはその時点の merge 先のブランチの先端。途中の merge の commit は CI を通らず、後の PR は前の merge の CI を待たない。
  - 起きる契機:
    - PR の CI の完了。
    - 1 日 1 回の `schedule`。
      - run は cron の時刻 (21:23 UTC) より何時間も遅れて始まることがある (GitHub が負荷で遅らせる。ikeyan のリポでは 10 時間ほど遅れる週がある)。
      - 入れた直後に schedule の run が見えなくても、待つか手で起こす。
    - 手での起動 (`gh workflow run dependabot-automerge.yml`、または Actions の画面の Run workflow)。
      - 既定ブランチで行う (他のブランチを選ぶと、そのブランチの呼び出し側で動く)。
  - 1 つの PR だけ止めるには `no-automerge` ラベルを付ける。
  - 人が push した・GitHub の画面で base を取り込んだ PR は自動 merge しない。`@dependabot rebase` で Dependabot に作り直させると対象に戻る。
  - major の更新、公開日時を確かめられない依存 (ghcr.io のイメージ、release の無い action、docker の digest だけの更新など) は人が merge する。
  - commit message の版と差分が固定する版が合わない PR (Dependabot が作り直した後に起きることがある) と、差分から版を読めない更新 (yarn.lock・pnpm-lock.yaml だけが変わるものなど) も見送る。`@dependabot recreate` で作り直させるか、人が merge する。
  - 呼び出し側の `uses: ikeyan/agent-files/…@<sha>` の行は、Dependabot (github-actions) の更新の対象にならない前提で置いている: Dependabot が sha で固定した行を上げるのは、相手のリポに版の形の tag があるときだけで、ikeyan/agent-files には tag が無い (dependabot-core の `github_actions/lib/dependabot/github_actions/package/package_details_fetcher.rb` の `release_list_for_git_dependency`。2026-12-09 に commit `e6817a08` を読んだ)。
    - ikeyan/agent-files に版の形の tag (`v1.2.3` など) を打たない。打つと、各リポで Dependabot がこの行を上げる PR を出し、merge すると agent-sync が生成物の変更として落ちる。
    - そういう PR が来ても自動 merge はしない (版が sha で、release と突き合わせられない)。close して、sha は `.agent-sync/archetype/archetype.yaml` で上げる。
