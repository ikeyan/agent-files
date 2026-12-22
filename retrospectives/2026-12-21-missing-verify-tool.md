# 2026-12-21: 検証のツールが無いときの手順と .setup-sandbox.sh を足した振り返り

読者: このリポで次にクラウドの作業環境のセットアップや verify.sh の道具を触る実装セッション。

## 状況

- 別のリポ (ikeyan/raspberrypi-configs) の作業で、クラウドの session に shellcheck と deno が無く、その検証を「未実行」と報告して終えた。ツールさえ入れれば回るものだった。
- そのリポには `.setup-sandbox.sh` が無く、`setup-cc-web.sh` から呼ばれる先が無かった。このリポにも無く、`./verify.sh` の道具は CI の workflow にだけ書かれていた。

## 良かったこと

- 利用者の指摘を、そのリポだけでなく、トリガーのはっきりしたスキル (missing-verify-tool) にした。

## 直したこと

| 問題 | 直した先 |
| --- | --- |
| ツールが無いとき、検証を飛ばして報告していた | `skills/missing-verify-tool` (setup-repo の 3 節からも参照する) (`97d51ac`) |
| このリポの道具が CI の workflow にだけあり、クラウドの作業環境で揃わなかった | `.setup-sandbox.sh` (CI も同じスクリプトで入れる) (`97d51ac`) |
| CI は setup-deno の v2.x、クラウドは 2.7.14 と deno の版が分かれ、CI では `.setup-sandbox.sh` の deno の分岐が走らなかった (review-perspectives) | setup-deno を外し、deno も `.setup-sandbox.sh` が run-checks.ts の確かめた 2.9.7 を固定した sha で入れる |
| archetect の版を部分一致で比べ、`3.6.10` などで入れずに成功した。`dpkg -s` は remove 済みのパッケージにも 0 を返す (review-perspectives) | 使う側と同じ完全一致と、`dpkg-query` の `install ok installed` で判定する |
| x86_64 以外で `exit 1` し、aarch64 を受け付ける `setup-codex-cloud.sh` ごと落ちた (review-perspectives) | aarch64 の sha を足した。archetect だけは成果物が無いので入れずに警告する |
| `.setup-sandbox.sh` を新しく作ると、`setup-cc-web.sh` の elif で lockfile の install が走らなくなる (review-perspectives) | missing-verify-tool に書いた |
| 2 回目に何もしないことを確かめる検査が無かった (review-perspectives) | CI で届かない proxy を向けて 2 回目を走らせる |

## 残っていること

- shellcheck の版は `scripts/run-checks.ts` の `shellcheckVersion` と `.setup-sandbox.sh` に、archetect の版は `skills/setup-repo/agent-sync/sync.sh` と `.setup-sandbox.sh` にある。版ごとに sha も変わるので、入れる側に書いた。片方だけ上げると CI の verify.sh が落ちる。
- shellcheck の aarch64 の sha は、1 回の取得から計算した値で、release の digest とは突き合わせていない。deno の sha は release の `.sha256sum` と一致した。
- この変更を作った session (環境のセットアップスクリプトが走っていない session) では、`./verify.sh` の 3 つの段が落ちた。変更の前の main でも同じ段が同じように落ちた:
  - `deno check`: `skills/install-deps/scripts/audit-new-packages.ts` の `https://deno.land/std@0.224.0/yaml/mod.ts` の取得が、この session のネットワーク設定で拒まれた
  - `scripts/test-agent-sync.ts`・`scripts/test-codex-limits.ts`: root で動かした。root 以外で通るかは確かめていない
