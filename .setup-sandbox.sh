#!/usr/bin/env bash
# ./verify.sh が要るツールを入れる。クラウドの作業環境では setup-cc-web.sh / setup-codex-cloud.sh が、CI では verify.yml が root で呼ぶ。
set -euo pipefail

if [[ "$(uname -m)" != x86_64 ]]; then
  echo ".setup-sandbox.sh: $(uname -m) の shellcheck / archetect の sha を持たないので入れない" >&2
  exit 1
fi

pkgs=()
for p in bubblewrap jq unzip xz-utils; do
  dpkg -s "$p" >/dev/null 2>&1 || pkgs+=("$p")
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

# apt の shellcheck (ubuntu 24.04 は 0.9.0) は SC2015 などの出方が違うので、verify.sh が要求する版を入れる。
if [[ "$(shellcheck --version 2>/dev/null)" != *"version: 0.11.0"* ]]; then
  fetch https://github.com/koalaman/shellcheck/releases/download/v0.11.0/shellcheck-v0.11.0.linux.x86_64.tar.xz \
    8c3be12b05d5c177a04c29e3c78ce89ac86f1595681cab149b65b97c4e227198 "$tmp/shellcheck.tar.xz"
  tar -xJf "$tmp/shellcheck.tar.xz" -C "$tmp"
  install -m 755 "$tmp/shellcheck-v0.11.0/shellcheck" /usr/local/bin/shellcheck
fi

if [[ "$(archetect --version 2>/dev/null)" != *3.6.1* ]]; then
  fetch https://github.com/archetect/archetect/releases/download/v3.6.1/archetect-v3.6.1-linux-x86_64.tar.gz \
    fdaf8cf524c8f4e20453607b5e5ea780966b7d144145896dc383067266349cfb "$tmp/archetect.tar.gz"
  tar -xzf "$tmp/archetect.tar.gz" -C "$tmp"
  install -m 755 "$tmp/archetect-v3.6.1-linux-x86_64/archetect" /usr/local/bin/archetect
fi

if ! command -v deno >/dev/null 2>&1; then
  v=2.7.14
  base=https://github.com/denoland/deno/releases/download/v$v
  curl -fsSL --retry 3 "$base/deno-x86_64-unknown-linux-gnu.zip.sha256sum" -o "$tmp/deno.sha256sum"
  fetch "$base/deno-x86_64-unknown-linux-gnu.zip" "$(cut -d' ' -f1 "$tmp/deno.sha256sum")" "$tmp/deno.zip"
  unzip -o -q "$tmp/deno.zip" -d "$tmp"
  install -m 755 "$tmp/deno" /usr/local/bin/deno
fi
