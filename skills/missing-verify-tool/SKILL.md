---
name: missing-verify-tool
description: Use when a verification step (lint, type check, test, validator) cannot run because its tool is not installed — `command not found`, a check that prints SKIP for a missing tool, or a report about to say a check was not run for lack of a tool.
---

# 検証のツールが無いとき

報告を書く前に、無いのが意図か環境の不備かを決める。

- 意図: その検証が特定の実機でだけ意味を持つ (実機の systemd・実機にだけあるファイルなど)。検証の出力に飛ばした理由が出ていれば足りる。
- 不備: ツールさえあればこの環境で回る。下の手順で直す。

## 環境のデータフローを辿る

ツールが入るはずだった経路を上から辿り、どこで切れたかを決める。

1. この session で環境のセットアップスクリプトが走ったか。走ったなら、このリポの checkout の上で走ったか。session の途中で足したリポ (add_repo など) では、セットアップは走っていない。経路:
   - Claude Code on the web: 環境設定のセットアップスクリプト → agent-files の `setup-cc-web.sh` → リポの `.setup-sandbox.sh`
   - Codex cloud: `setup-codex-cloud.sh` → リポの `.setup-sandbox.sh`
2. リポに `.setup-sandbox.sh` があり、そのツールを入れているか。
3. 入る版は、リポが固定している版と同じか。版を固定している場所:
   - CI の workflow
   - lock
   - 版のファイル・検証のスクリプトの定数

## 直す

1. 足す先を決める:
   - そのリポだけが使うツール: リポの `.setup-sandbox.sh`
   - どのリポも使うツール: agent-files の `setup-cc-web.sh` / `setup-codex-cloud.sh`
2. 足す:
   - 版と sha は入れる側に書く。検証する側も版を持つなら、ずれたら検証が落ちるようにする。
   - CI も同じスクリプトで入れる。
   - 入っている版を、使う側と同じ比べ方 (完全一致など) で確かめ、同じなら入れ直さない (セットアップは何度も走る)。
   - `.setup-sandbox.sh` を新しく作るときは、lockfile の install (`npm ci` など) も書く。`setup-cc-web.sh` / `setup-codex-cloud.sh` は、`.setup-sandbox.sh` があると lockfile の install を走らせない。
3. 検証を回す:
   - root で動く session: その場で `.setup-sandbox.sh` を root で走らせてから回す。
   - root になれない session と手元の機械: 入れるコマンドを利用者に渡し、報告にはその検証が未実行であることと、理由とコマンドを書く。

環境の制約で入れられないもの (systemd の bus が無い、OS の版が古い) は、報告に理由ごと書く。
