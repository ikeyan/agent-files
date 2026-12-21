# 2026-12-21: 検証のツールが無いときの手順と .setup-sandbox.sh を足した振り返り

読者: このリポで次にクラウドの作業環境のセットアップや verify.sh の道具を触る実装セッション。

## 状況

- 別のリポ (ikeyan/raspberrypi-configs) の作業で、クラウドの session に shellcheck と deno が無く、その検証を「未実行」と報告して終えた。ツールさえ入れれば回るものだった。
- そのリポには `.setup-sandbox.sh` が無く、`setup-cc-web.sh` から呼ばれる先が無かった。このリポにも無く、`./verify.sh` の道具は CI の workflow にだけ書かれていた。

## 良かったこと

- 利用者の指摘を、そのリポだけでなく、トリガーのはっきりしたスキル (missing-verify-tool) にした。ツール不足に気づいた時点で、セットアップの経路を辿って直すところまで進む。

## 直したこと

| 問題 | 直した先 |
| --- | --- |
| ツールが無いとき、検証を飛ばして報告していた | skills/missing-verify-tool。setup-repo の 3 節からも参照する |
| このリポの道具が CI の workflow にだけあり、クラウドの作業環境で揃わなかった | `.setup-sandbox.sh` を足し、CI も同じスクリプトで入れる |

## 残っていること

- shellcheck と archetect の sha は x86_64 のものしか持たない。aarch64 のクラウドでは `.setup-sandbox.sh` が落ちる。
- この変更を作った session (セットアップが走らない種類) では、`./verify.sh` の 3 つの段が環境のせいで落ちた。変更の前の main でも同じ段が同じように落ちた:
  - `deno check`: `deno.land` へのネットワークが許されていない
  - `scripts/test-agent-sync.ts`・`scripts/test-codex-limits.ts`: root で動かしたため、権限で落ちることを前提にした検査が成り立たない
- shellcheck の版は verify.sh と `.setup-sandbox.sh` の 2 か所にある。片方だけ上げると CI の verify.sh が版の検査で落ちるので、ずれは見つかる。
