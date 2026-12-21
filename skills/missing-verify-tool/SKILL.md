---
name: missing-verify-tool
description: Use when a verification step (lint, type check, test, validator) cannot run because its tool is not installed — `command not found`, a check that prints SKIP for a missing tool, or a report about to say a check was not run for lack of a tool.
---

# 検証のツールが無いとき

「無いので未実行」で報告を閉じない。先に、無いのが意図か環境の不備かを決める。

- 意図: その検証が特定の実機でだけ意味を持つ (実機の systemd・実機にだけあるファイルなど)。検証の出力に飛ばした理由が出ていれば足りる。
- 不備: ツールさえあればこの環境で回る。下の手順で直す。

## 環境のデータフローを辿る

ツールが入るはずだった経路を上から辿り、どこで切れたかを決める。

1. この session で環境のセットアップスクリプトが走ったか。走ったなら、このリポの checkout の上で走ったか。
   - Claude Code on the web: 環境設定のセットアップスクリプト → agent-files の `setup-cc-web.sh` → リポの `.setup-sandbox.sh`
   - Codex cloud: `setup-codex-cloud.sh` → リポの `.setup-sandbox.sh`
   - session の途中で足したリポ (add_repo など) では、セットアップは走っていない。
2. リポに `.setup-sandbox.sh` があり、そのツールを入れているか。
3. 入る版は、リポが固定している版 (CI の workflow・lock・版のファイル) と同じか。

## 直す

- そのリポだけが要るツールは、リポの `.setup-sandbox.sh` に足す。どのリポも要るツールは agent-files の `setup-cc-web.sh` / `setup-codex-cloud.sh` に足す。
- 版と sha は、リポが既に固定している場所から読む。同じ値を 2 か所に書かない。
- 入っていれば何もしないように書く (セットアップは何度も走る)。
- 足したら、その場で `.setup-sandbox.sh` を root で走らせて検証を回す。
- 環境の制約で入れられないもの (systemd の bus が無い、OS の版が古い) は、報告に理由ごと書く。
