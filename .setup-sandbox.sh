#!/usr/bin/env bash
# ./verify.sh が使う shellcheck・archetect・deno・bwrap・jq を、固定した版で入れる。入っている版が同じなら何もしない。root で呼ぶ。
# 定義域: dpkg・apt-get のある Linux の x86_64 か aarch64。curl・sha256sum・tar が PATH にあり、github.com と apt のミラーに出られること。
set -euo pipefail

if ((EUID != 0)); then
  echo ".setup-sandbox.sh: root で走らせる (sudo ./.setup-sandbox.sh)" >&2
  exit 1
fi

arch=$(uname -m)
case "$arch" in
  x86_64)
    shellcheck_sha=8c3be12b05d5c177a04c29e3c78ce89ac86f1595681cab149b65b97c4e227198
    deno_sha=c6527f24f4b16031d3ae4fa9f658d5f11534c8d84ce7dc8502420280919c3490
    archetect_sha=fdaf8cf524c8f4e20453607b5e5ea780966b7d144145896dc383067266349cfb
    ;;
  aarch64)
    shellcheck_sha=12b331c1d2db6b9eb13cfca64306b1b157a86eb69db83023e261eaa7e7c14588
    deno_sha=c832298b1ad4422481334855f6003e0f54145762c5a134f20a489511d2f65bbf
    # archetect v3.6.1 に linux-aarch64 の成果物が無い。出たらその sha を置く。
    archetect_sha=
    ;;
  *)
    echo ".setup-sandbox.sh: $arch の成果物の sha を持たない" >&2
    exit 1
    ;;
esac

pkgs=()
for p in bubblewrap jq unzip xz-utils; do
  [[ "$(dpkg-query -W -f='${Status}' "$p" 2>/dev/null)" == "install ok installed" ]] || pkgs+=("$p")
done
if ((${#pkgs[@]})); then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${pkgs[@]}"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# url, sha256, 保存先
fetch() {
  curl -fsSL --retry 3 "$1" -o "$3"
  echo "$2  $3" | sha256sum -c --quiet -
}

# 版は scripts/run-checks.ts の shellcheckVersion と同じ。apt の shellcheck (ubuntu 24.04 は 0.9.0) がこの版になれば pkgs へ移せる。
v=0.11.0
if [[ "$(shellcheck --version 2>/dev/null | sed -n 's/^version: //p')" != "$v" ]]; then
  fetch "https://github.com/koalaman/shellcheck/releases/download/v$v/shellcheck-v$v.linux.$arch.tar.xz" "$shellcheck_sha" "$tmp/shellcheck.tar.xz"
  tar -xJf "$tmp/shellcheck.tar.xz" -C "$tmp"
  install -m 755 "$tmp/shellcheck-v$v/shellcheck" /usr/local/bin/shellcheck
fi

# 版は skills/setup-repo/agent-sync/sync.sh が求める版と同じ。
v=3.6.1
if [[ -z "$archetect_sha" ]]; then
  echo ".setup-sandbox.sh: $arch には archetect $v を入れない (./verify.sh の agent-sync の描画の検査が落ちる)" >&2
elif [[ "$(archetect --version 2>/dev/null)" != "archetect $v" ]]; then
  fetch "https://github.com/archetect/archetect/releases/download/v$v/archetect-v$v-linux-$arch.tar.gz" "$archetect_sha" "$tmp/archetect.tar.gz"
  tar -xzf "$tmp/archetect.tar.gz" -C "$tmp"
  install -m 755 "$tmp/archetect-v$v-linux-$arch/archetect" /usr/local/bin/archetect
fi

# 版は scripts/run-checks.ts の先頭が挙動を確かめた版と同じ。
v=2.9.7
if [[ "$(deno --version 2>/dev/null | head -n 1)" != "deno $v "* ]]; then
  fetch "https://github.com/denoland/deno/releases/download/v$v/deno-$arch-unknown-linux-gnu.zip" "$deno_sha" "$tmp/deno.zip"
  unzip -q "$tmp/deno.zip" -d "$tmp"
  install -m 755 "$tmp/deno" /usr/local/bin/deno
fi
