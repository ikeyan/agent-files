/**
 * main.ts — リポの open な Dependabot の PR を 1 つずつ判定し、下の条件を全部満たすものを squash で merge する。
 * .github/workflows/dependabot-automerge.yml (再利用ワークフロー) が、このリポの checkout の中で起動する。PR のコードは取り出さず実行もしない (読むのは API が返すメタデータと差分の文字列だけ)。
 *
 * merge する条件 (1 つでも外れれば見送り、理由をジョブのサマリーに書く。PR にはコメントしない):
 *   1. PR の作者が dependabot[bot] (type は Bot) で、head が同じリポにあり、コミットは 1 つで、それが head の sha・作者 dependabot[bot]・committer web-flow・署名が検証済み。
 *      人が push した・GitHub の画面で base を取り込んだ PR は、コミットが増えるか作者が変わるので外れる。
 *   2. commit message の `updated-dependencies` (dependabot/fetch-metadata が update-type を読むのと同じ YAML の断片) の全部の依存で、update-type が version-update:semver-patch か version-update:semver-minor。update-type の無い依存 (docker の digest だけの更新など) は外れる。
 *   3. 変わったファイルは全部 status が modified で、ecosystem ごとの下の表の名前。API が差分を返さないファイル (大きすぎる差分) があれば見送る。github_actions はさらに、足した行・消した行が全部 `uses:` の行。
 *      commit message の各依存の版が、差分がその依存に固定する版と一致する (下の「差分の版」)。条件 5・6 で確かめるのは commit message の版なので、差分と食い違えば、merge するものと別の版を確かめることになる。
 *      Dependabot が PR を作り直すと、commit message の YAML に古い版が残ることがある (ikeyan/music-analyzer#63: YAML は harden-runner 2.22.1、差分は v2.23.0 の commit)。
 *   4. head の sha の check run (再実行で置き換えられたものを除く最新) が 1 つ以上あり、全部 completed で conclusion が success・neutral・skipped。commit status は全部の context の最新が success。
 *      AUTOMERGE_REQUIRED_WORKFLOWS の各名前について、その名前の workflow run が head の sha に 1 つ以上あり、全部 completed で success。job が全部 skip された run は conclusion が skipped なので、PR で job が走らない workflow は必須にできない。
 *      check run は誰でもいつでも足せて集合が閉じないので、「全部成功」だけでは CI がまだ登録されていない瞬間を通す。必須の名前がそれを塞ぐ (canon: facts/github/check-runs-set-is-open)。
 *   5. 各依存の対象の版が、レジストリの公開日時で AUTOMERGE_COOLDOWN_DAYS 日以上前。Dependabot の cooldown は security update に効かない (canon: facts/dependabot/cooldown-exempts-security-updates) ので、ここで確かめる。
 *   6. 同じ major の中に、対象より新しく、公開から AUTOMERGE_COOLDOWN_DAYS 日経っていない版が無い (新しい版が、対象の版の不具合を直したものかもしれない)。
 *   7. draft でなく、`no-automerge` ラベルが無く、依存の名前が AUTOMERGE_EXCLUDE に無く、mergeable が true。
 * merge の直前に PR を読み直し、閉じた・head が変わった・draft になった・`no-automerge` ラベルが付いた・mergeable が true でない、のどれかなら見送る。
 * merge は `PUT pulls/{n}/merge` に判定した head の sha を付ける。判定の後に head が変われば GitHub が拒む。
 *
 * merge の後の CI: GITHUB_TOKEN で merge した push は、push で起きる workflow を起こさない。例外は workflow_dispatch と repository_dispatch (docs: GITHUB_TOKEN の "events triggered by the GITHUB_TOKEN will not create a new workflow run")。
 *   - 1 つでも merge したら、全部の PR を判定し終えた後に、AUTOMERGE_REQUIRED_WORKFLOWS の各名前の workflow を workflow_dispatch で起こす。merge した PR の base のブランチ (merge の直前に読み直した値) ごとに 1 回。
 *     - 起こすのは、`GET actions/workflows` の中でその名前を持ち state が active のもの。同じ名前が複数あれば全部。
 *     - `POST actions/workflows/{id}/dispatches` に ref (ブランチ) と return_run_details を渡す。
 *   - CI が走るのは起こした時点のブランチの先端だけで、同じ run の途中の merge の commit は CI を通らない。
 *   - 次のときは、サマリーに「CI が始まっていない」と理由を書き、終了コードは変えない (merge は済んでいる)。
 *     - GitHub が起動を拒んだ (422)。workflow に workflow_dispatch の起動が無い、ブランチが無い、などのとき。
 *     - その名前の active な workflow が無い。
 *   - 同じ run の後の PR は、前の merge の後の CI を待たずに merge する。
 *     - 各 PR の CI は、その PR の head で通ったもの。merge を重ねた組み合わせは、最後に起こす CI が初めて確かめ、落ちても merge は戻さない。
 *     - 待たない理由: 待てば 1 回の run が PR の数だけ CI の時間を待ち、workflow の timeout (15 分) に収まらないことがある。
 *
 * ecosystem (head のブランチ名 `dependabot/<ecosystem>/…` の 2 つ目の成分)・変わってよいファイル (パスの最後の名前)・公開日時を読むレジストリ:
 *   | ecosystem      | ファイル                                                                                   | レジストリ                                   |
 *   | npm_and_yarn   | package.json package-lock.json npm-shrinkwrap.json yarn.lock pnpm-lock.yaml pnpm-workspace.yaml | registry.npmjs.org                       |
 *   | bun            | package.json bun.lock                                                                      | registry.npmjs.org                           |
 *   | pip, uv        | pyproject.toml uv.lock poetry.lock Pipfile Pipfile.lock requirements*.txt                  | pypi.org                                     |
 *   | deno           | deno.json deno.jsonc deno.lock                                                             | 足した行の `npm:<名前>@` か `jsr:<名前>@` で決める |
 *   | github_actions | .github/workflows/ 直下の *.yml *.yaml (`uses:` の行だけ)                                  | api.github.com の releases                   |
 *   | docker         | Dockerfile* Containerfile* *.dockerfile                                                    | hub.docker.com (下の条件)                    |
 *   | docker_compose | compose*.yml docker-compose*.yml (.yaml も)                                                | hub.docker.com (下の条件)                    |
 *   これ以外の ecosystem・ファイル・レジストリ (ghcr.io、private registry、deno.land/x) は確かめられないので見送る。
 *   npm と PyPI は、リポがその名前を公開のレジストリから取っていることが前提 (private registry や別名で取るリポでは、同じ名前の別のパッケージの日時を読む)。
 *
 * レジストリごとの「版」と「公開日時」:
 *   - npm: packument の `versions` のキーと `time[版]`。
 *   - PyPI: `/pypi/<PEP 503 で正規化した名前>/json` の `releases` のキーと、そのファイルの `upload_time_iso_8601` の最も新しいもの (後から足されたファイルも待つ)。ファイルが無いか全部 yanked の版は公開されていない扱い。
 *   - JSR: `/<@scope/name>/meta.json` の `versions` のキーと `createdAt`。`yanked` の版は公開されていない扱い。
 *   - GitHub Actions: `<owner>/<repo>` の releases の `tag_name` と `published_at` (draft は読まない。prerelease は公開されていない扱い)。release の無い tag は確かめられない (tag の日時は API に無く、commit の日時は tag を打った時刻でない)。
 *   - Docker Hub: tag の `last_updated`。Dependabot の依存の名前はレジストリのホストを持たない (`ghcr.io/astral-sh/uv` も `astral-sh/uv`) ので、足した行の `<名前>:<版>` で終わるイメージ参照を全部見て、どれも接頭辞が空か `docker.io/` のときだけ Docker Hub とみなす。
 *     tag は push し直せるので、`last_updated` は「その tag が最後に変わった時刻」で、作り直しの続くイメージは見送りが続く。
 *     新しい版は `ordering=last_updated` (新しい順) の一覧を cooldown の境まで読む。順序が新しい順でなければ確かめられない扱い。
 *
 * 差分の版 (条件 3)。差分の足した行から、依存に固定する版を全部読む。1 つも読めないか、commit message の版と違うものが 1 つでもあれば見送る。
 *   読む形 (これ以外の形でだけ固定する更新は、読めないので見送る):
 *   範囲 (^1.2.3・~1.2・>=1.2 など) は版を固定しないので読まない。範囲で書くリポの版は、lock の解決済みの版から読む (lock が無いか、lock の形を読めなければ見送り)。
 *   - npm_and_yarn・bun: `"<名前>": "<版>"` の行 (package.json、lock の中の依存の表)。`"…node_modules/<名前>": {` の行の後の `"version": "<版>"` の行 (package-lock.json)。`"<名前>": ["<名前>@<版>"` の行 (bun.lock)。
 *   - pip・uv: `name = "<名前>"` の行の後の `version = "<版>"` の行 (uv.lock・poetry.lock)。`<名前>==<版>` (=== も) の形 (pyproject.toml・requirements)。`name = "<名前>", specifier = "==<版>"` (uv.lock)。名前は PEP 503 の正規化で比べる。
 *   - deno: `"npm:<名前>@<範囲>": "<版>"` の行の値 (deno.lock の specifiers。jsr: も)。それ以外の行の `npm:<名前>@<版>`・`jsr:<名前>@<版>`。
 *   - docker・docker_compose: `[<ホストなど>/]<名前>:<tag>[@sha256:…]` のイメージ参照の tag。
 *   - github_actions: `uses: <owner>/<repo>[/<パス>]@<ref>` の ref (owner/repo が依存の名前の先頭 2 成分と同じ行。大文字小文字は区別しない)。足した行は全部、commit message のどれかの依存のものであること。
 *     ref が 40 桁の sha なら、対象の版の release の tag が指す commit (`GET commits/tags/<tag>`) と同じであること。行末のコメント (`# v1.2.3`) は読まない。
 *   「後の」は同じ hunk の中で、間に別の見出し (JSON の `"…": {`、TOML の `[…]`) が無いこと。見出しは足した行でなくてよい (差分の前後の文脈の行)。
 *   版は文字列として比べる (先頭の v は無視。docker の tag は v も含めて完全一致)。
 *   lock の中で一緒に変わる間接の依存の版は読まない (確かめるのは commit message が挙げる依存だけ)。
 *
 * 版の比較 (条件 6):
 *   - 版は `v` (任意)・数字の成分を `.` で繋いだもの・残り、の形に読む。読めない版は比べない (対象が読めなければ見送る)。成分は数として比べ、足りない成分は 0 (1.2 と 1.2.0 は等しい)。
 *   - 対象の版は残りが空のものだけ (docker は残りがあってよい)。prerelease への更新は見送る。
 *   - 新しい版とみなすのは、最初の成分 (major) が対象と同じで、数字の成分が対象より大きいもの。ただし:
 *     - npm・JSR・GitHub Actions: 残りが `-` で始まる版 (prerelease) は数えない。
 *     - PyPI: 残りが a・b・c・rc・alpha・beta・pre・preview・dev で始まる版 (prerelease) は数えない。数字の成分が等しく残りがある版 (.post1 など) は新しい版に数える。
 *     - docker: 残り (`-trixie` など) が対象と同じ tag だけを数える。
 *   - レジストリが「公開されていない扱い」にした版は数えない。
 *
 * 入力と環境の定義域:
 *   - 引数は取らない。渡されれば exit 2。
 *   - 読む環境変数 (どれも必須。無いか形が違えば exit 2):
 *     - GITHUB_REPOSITORY: `<owner>/<repo>` (名前は A-Z a-z 0-9 . _ -)。
 *     - GITHUB_TOKEN: api.github.com にだけ送る。レジストリには送らない。
 *     - GITHUB_STEP_SUMMARY: 結果を追記するファイル。
 *     - AUTOMERGE_REQUIRED_WORKFLOWS: 必須の workflow の名前 (workflow の `name:`)。1 行 1 件 (前後の空白と空行は捨てる)。1 件以上。
 *     - AUTOMERGE_COOLDOWN_DAYS: 1 以上 3650 以下の 10 進の整数。
 *     - AUTOMERGE_EXCLUDE: 自動 merge しない依存の名前 (commit message の dependency-name と完全一致)。1 行 1 件。0 件でよい。
 *   - DEPENDABOT_AUTOMERGE_TEST_ORIGIN (test 用。製品では設定しない): 設定すると、`https://<host>/<path>` の代わりに `<この値>/<host>/<path>` へ問い合わせる (scripts/test-dependabot-automerge.ts の偽のサーバー)。
 *   - 相手は github.com の API (GitHub Enterprise Server は対象外)。API の版は 2022-11-28。
 *   - HTTP の応答: 200 だけを成功とする。redirect は追わない (token を別のホストへ運ばない)。レジストリと他のリポの releases の 404・3xx は「確かめられない」(見送り)。それ以外は失敗。再試行しない (次の起動が拾う)。
 *   - 一覧は 100 件ずつ 30 ページまで。超えれば失敗 (Docker Hub の tag は見送り)。
 *   - mergeable が null (GitHub が計算中) なら 2 秒おきに 5 回まで読み直し、null のままなら見送る。
 *   - 時刻は起動時の `Date.now()` の 1 回。
 *   - deno は 2 系 (workflow が v2.x を入れる)。
 *
 * 外部の契約の出典 (2026-12-09 に読んだ・測ったもの。canon に無いものはここに書く):
 *   - update-type の出どころ: dependabot/fetch-metadata の ecfb3c2 の src/dependabot/update_metadata.ts (commit message の YAML の断片) と verified_commits.ts (作者と署名の検査)。この action 自体は event の payload に pull_request が要り、workflow_run・schedule では使えない。
 *   - commit message の YAML の版が差分と食い違うこと: ikeyan/music-analyzer#63 の実物 (2026-12-09)。tag から commit を引く `GET /repos/{owner}/{repo}/commits/tags/<tag>` は、実物 (step-security/harden-runner の v2.23.0、無い tag は 422) と REST の description の commit-ref。
 *   - commit message の形、committer が web-flow であること、ブランチ名の ecosystem、docker の依存の名前がホストを持たないこと: ikeyan の各リポの Dependabot の PR の実物。
 *   - Dependabot の deno が引くのは JSR と npm だけ: docs の Dependabot supported ecosystems。
 *   - 各 API に要る権限: docs の Permissions required for GitHub Apps。
 *   - workflow_dispatch の API: github/rest-api-description の api.github.com.2022-11-28.yaml (2026-12-11 の main)。return_run_details が true なら 200 で workflow_run_id・run_url・html_url を返し、false なら 204。
 *     起動を拒む応答は 422 (2026-12-11 に ikeyan/agent-files で測った。workflow_dispatch の起動が無い workflow は "Workflow does not have 'workflow_dispatch' trigger"、無いブランチは "No ref found for: …")。
 *   - レジストリの応答の形と、Docker Hub の一覧が新しい順であること: 実物の応答 (is-odd、plasma-wiki、@std/yaml、library/alpine と library/node、actions/checkout の releases)。
 *
 * 出力: 標準出力と GITHUB_STEP_SUMMARY に書く。
 *   - PR ごとの結果 (merge した・見送りと理由・失敗)。Dependabot のものでない PR は数だけ書く。
 *   - merge の後の CI (起こした run・CI が始まっていない理由・失敗)。merge が無ければ、起こさないこと。
 * 終了コード:
 *   - 0 = 全部の PR を判定でき (見送りを含む)、merge の後の CI の起動に失敗が無い (CI が始まっていないものを含む)。
 *   - 1 = どれかの PR の判定か merge が失敗した (残りの PR は続ける)、PR の一覧が取れない、CI の起動が 422 以外で失敗した (残りの起動は続ける)、のどれか。
 *   - 2 = 引数か環境変数の誤り。
 */
import { parse as parseYaml } from "@std/yaml";

const self = "dependabot-automerge";

class ConfigError extends Error {}

const hosts = {
  github: "api.github.com",
  npm: "registry.npmjs.org",
  pypi: "pypi.org",
  jsr: "jsr.io",
  docker: "hub.docker.com",
} as const;
type Host = keyof typeof hosts;

const env = (name: string): string => {
  const v = Deno.env.get(name);
  if (v === undefined) throw new ConfigError(`環境変数 ${name} が無い`);
  return v;
};
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

function config() {
  if (Deno.args.length) throw new ConfigError(`引数は取らない (${Deno.args.join(" ")})`);
  const repo = env("GITHUB_REPOSITORY");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new ConfigError(`GITHUB_REPOSITORY (${repo}) が <owner>/<repo> の形でない`);
  const token = env("GITHUB_TOKEN");
  if (!token) throw new ConfigError("GITHUB_TOKEN が空");
  const required = lines(env("AUTOMERGE_REQUIRED_WORKFLOWS"));
  if (!required.length) throw new ConfigError("AUTOMERGE_REQUIRED_WORKFLOWS が 0 件 (PR で走る CI の workflow の名前が要る。CI の無いリポでは自動 merge しない)");
  const days = env("AUTOMERGE_COOLDOWN_DAYS");
  if (!/^[1-9][0-9]{0,3}$/.test(days) || Number(days) > 3650) throw new ConfigError(`AUTOMERGE_COOLDOWN_DAYS (${days}) が 1 以上 3650 以下の整数でない`);
  return {
    repo,
    token,
    summary: env("GITHUB_STEP_SUMMARY"),
    required,
    days: Number(days),
    exclude: new Set(lines(env("AUTOMERGE_EXCLUDE"))),
    testOrigin: Deno.env.get("DEPENDABOT_AUTOMERGE_TEST_ORIGIN"),
  };
}

let cfg: ReturnType<typeof config>;
try {
  cfg = config();
} catch (e) {
  if (!(e instanceof ConfigError)) throw e;
  console.error(`${self}: ${e.message}`);
  Deno.exit(2);
}
/** これより後に公開された版は cooldown の中。 */
const cutoff = Date.now() - cfg.days * 86_400_000;

// ---- HTTP ----

/** 200 でも「無い」(404・3xx) でもない応答。 */
class HttpError extends Error {}

/** 外から来た文字列をサマリーの code span に入れる (span を閉じる字と行を割る字を潰す)。 */
const code = (s: unknown) => `\`${String(s).replace(/[`\r\n|]/g, "?").slice(0, 200)}\``;

/** 200 なら JSON、404・3xx なら undefined。それ以外は HttpError。 */
async function request(host: Host, path: string, method: "GET" | "PUT" | "POST" = "GET", body?: unknown): Promise<{ status: number; json: unknown }> {
  const url = cfg.testOrigin === undefined ? `https://${hosts[host]}${path}` : `${cfg.testOrigin}/${hosts[host]}${path}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (host === "github") {
    headers.Accept = "application/vnd.github+json";
    headers.Authorization = `Bearer ${cfg.token}`;
    headers["X-GitHub-Api-Version"] = "2022-11-28";
  }
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    if (res.status === 200) throw new HttpError(`${method} ${hosts[host]}${path}: 200 だが JSON でない`);
    json = text.slice(0, 200);
  }
  return { status: res.status, json };
}

// 応答の JSON は検査していない形なので、読む側は厳密な比較 (=== true、=== "success") と Array.isArray で、欠けた・違う型の値を「満たさない」側に倒す。
type Json = any;

async function get(host: Host, path: string): Promise<Json | undefined> {
  const { status, json } = await request(host, path);
  if (status === 200) return json;
  if (status === 404 || (status >= 300 && status < 400)) return undefined;
  throw new HttpError(`GET ${hosts[host]}${path}: ${status} ${JSON.stringify(json).slice(0, 200)}`);
}

const perPage = 100;
const maxPages = 30;

/** GitHub の一覧を最後のページまで読む。pick は 1 ページの応答から配列を取り出す。無ければ (404・3xx) undefined。 */
async function pages(path: string, pick: (body: Json) => unknown): Promise<Json[] | undefined> {
  const out: Json[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const body = await get("github", `${path}${path.includes("?") ? "&" : "?"}per_page=${perPage}&page=${page}`);
    if (body === undefined) return undefined;
    const items = pick(body);
    if (!Array.isArray(items)) throw new HttpError(`GET ${path}: 一覧の形でない`);
    out.push(...items);
    if (items.length < perPage) return out;
  }
  throw new HttpError(`GET ${path}: ${maxPages} ページを超える`);
}

/** 自分のリポの一覧。無いのは失敗。 */
async function repoPages(path: string, pick: (body: Json) => unknown = (b) => b): Promise<Json[]> {
  const r = await pages(`/repos/${cfg.repo}${path}`, pick);
  if (r === undefined) throw new HttpError(`GET /repos/${cfg.repo}${path}: 無い`);
  return r;
}

// ---- 版 ----

interface Version {
  nums: number[];
  rest: string;
}
function parseVersion(s: string): Version | undefined {
  const m = /^v?([0-9]{1,9}(?:\.[0-9]{1,9})*)(.*)$/s.exec(s);
  return m ? { nums: m[1].split(".").map(Number), rest: m[2] } : undefined;
}
function compare(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

type Style = "semver" | "pep440" | "docker";
const pep440Pre = /^[._-]?(a|b|c|rc|alpha|beta|pre|preview|dev)/i;

/** c が、対象 t と同じ major の中の新しい版か (先頭の「版の比較」)。 */
function newerInMajor(style: Style, t: Version, c: Version): boolean {
  if (c.nums[0] !== t.nums[0]) return false;
  const d = compare(c.nums, t.nums);
  if (style === "docker") return c.rest === t.rest && d > 0;
  if (style === "semver") return !c.rest.startsWith("-") && d > 0;
  if (pep440Pre.test(c.rest)) return false;
  return d > 0 || (d === 0 && c.rest !== "");
}

// ---- 差分の版 ----

/** 差分の 1 行。消した行は持たない。新しいファイルの順で、hunk とファイルの境に "@" が入る。 */
interface Line {
  kind: "+" | " " | "@";
  text: string;
}
const addedOf = (lines: Line[]) => lines.filter((l) => l.kind === "+").map((l) => l.text);
const bare = (v: string) => v.replace(/^v/, "");

/** 見出しの行の後 (同じ hunk の中、別の見出しの前) の足した版の行から、見出しが same のものの版を読む。reset は、名前を持たない見出し。 */
function blockPins(lines: Line[], header: RegExp, reset: RegExp, version: RegExp, same: (key: string) => boolean): string[] {
  const out: string[] = [];
  let current: string | undefined;
  for (const l of lines) {
    const h = l.kind === "@" ? null : header.exec(l.text);
    if (h) current = h[1];
    else if (l.kind === "@" || reset.test(l.text)) current = undefined;
    else if (l.kind === "+" && current !== undefined && same(current)) {
      const v = version.exec(l.text);
      if (v) out.push(v[1]);
    }
  }
  return out;
}

/** 差分が name に固定する版の全部 (先頭の「差分の版」)。 */
type Pins = (lines: Line[], name: string) => string[];

/** 範囲 (^1.2.3・~1.2・>=1・1.x・* など) は版を固定しない。固定するのは lock の解決済みの版。 */
const isRange = (v: string) => !/^v?[0-9]+(\.[0-9]+)*([-+.][0-9A-Za-z.+-]*)?$/.test(v) || /(^|\.)[xX*]($|\.)/.test(v);

const nodePins: Pins = (lines, name) => {
  const out = blockPins(lines, /^\s*"(.*node_modules\/.*)": \{$/, /^\s*"[^"]*": \{$/, /^\s*"version": "([^"]*)",?$/, (key) => key.split("node_modules/").at(-1) === name);
  for (const t of addedOf(lines)) {
    const m = /^\s*"([^"]+)": (\[)?"([^"]*)"/.exec(t);
    if (!m || m[1] !== name) continue;
    if (m[2]) out.push(m[3].startsWith(`${name}@`) ? m[3].slice(name.length + 1) : m[3]);
    else if (!isRange(m[3])) out.push(m[3]);
  }
  return out;
};

const pep503 = (n: string) => n.toLowerCase().replace(/[-_.]+/g, "-");
const pythonPins: Pins = (lines, name) => {
  const same = (n: string) => pep503(n) === pep503(name);
  const out = blockPins(lines, /^name = "([^"]+)"$/, /^\[/, /^version = "([^"]*)"$/, same);
  for (const t of addedOf(lines)) {
    for (const m of t.matchAll(/(?<![A-Za-z0-9._-])([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*===?\s*([A-Za-z0-9][A-Za-z0-9.!+_-]*)/g)) if (same(m[1])) out.push(m[2]);
    for (const m of t.matchAll(/name = "([^"]+)", specifier = "===?\s*([^",]+)"/g)) if (same(m[1])) out.push(m[2]);
  }
  return out;
};

const specifier = /(?<![A-Za-z0-9_.-])(npm|jsr):((?:@[^/@\s"']+\/)?[^/@\s"']+)@([^"'\s/]+)/g;
const denoPins: Pins = (lines, name) =>
  addedOf(lines).flatMap((t) => {
    // deno.lock の specifiers の行 `"npm:<名前>@<範囲>": "<解決済みの版>"` は、値が固定する版。
    const resolved = /^\s*"(?:npm|jsr):((?:@[^/@\s"']+\/)?[^/@\s"']+)@[^"]*": "([^"]*)",?$/.exec(t);
    if (resolved) return resolved[1] === name ? [resolved[2]] : [];
    return [...t.matchAll(specifier)].filter((m) => m[2] === name && !isRange(m[3])).map((m) => m[3]);
  });

/** 足した行の中の、name のイメージ参照 (`[<接頭辞>/]<名前>:<tag>`)。接頭辞はレジストリのホストなど。 */
function imageRefs(lines: Line[], name: string): { prefix: string; tag: string }[] {
  return addedOf(lines).flatMap((l) => l.split(/[\s"'=]+/)).flatMap((tok) => {
    const ref = tok.replace(/@sha256:[0-9a-f]{64}$/, ""), i = ref.lastIndexOf(":");
    const repo = ref.slice(0, i), tag = ref.slice(i + 1);
    if (i < 1 || !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(tag) || !(repo === name || repo.endsWith(`/${name}`))) return [];
    return [{ prefix: repo.slice(0, -name.length), tag }];
  });
}
const imagePins: Pins = (lines, name) => imageRefs(lines, name).map((r) => r.tag);

/** `uses:` の行の `<owner>/<repo>` (小文字) と ref。この形でなければ undefined。 */
function usesOf(text: string): { repo: string; ref: string } | undefined {
  const m = /^\s*(?:-\s+)?uses:\s*["']?([^\s"'#@/]+\/[^\s"'#@/]+)(?:\/[^\s"'#@]*)?@([^\s"'#]+)/.exec(text);
  return m ? { repo: m[1].toLowerCase(), ref: m[2] } : undefined;
}
const repoOf = (name: string) => name.split("/").slice(0, 2).join("/").toLowerCase();
const actionPins: Pins = (lines, name) => addedOf(lines).flatMap((t) => usesOf(t) ?? []).filter((u) => u.repo === repoOf(name)).map((u) => u.ref);

// ---- レジストリ ----

interface Entry {
  version: string;
  /** 公開日時 (ms)。読めなければ NaN。 */
  at: number;
  /** レジストリが公開されていない扱いにした版 (yanked・prerelease の印)。 */
  inactive?: boolean;
}
/** レジストリの版の一覧。対象の版と、cutoff より後に公開された版を全部含む。string は確かめられない理由。 */
type Lookup = (name: string, version: string) => Promise<Entry[] | string>;

const time = (s: unknown) => typeof s === "string" ? Date.parse(s) : NaN;
const entriesOf = (o: unknown): [string, Json][] => o !== null && typeof o === "object" && !Array.isArray(o) ? Object.entries(o) : [];

const npm: Lookup = async (name) => {
  if (!/^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name)) return "名前が npm のパッケージ名の形でない";
  const doc = await get("npm", `/${name.replace("/", "%2F")}`);
  if (doc === undefined) return "registry.npmjs.org に無い";
  return entriesOf(doc.versions).map(([version]) => ({ version, at: time(doc.time?.[version]) }));
};

const pypi: Lookup = async (name) => {
  if (!/^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(name)) return "名前が PyPI のプロジェクト名の形でない";
  const doc = await get("pypi", `/pypi/${name.toLowerCase().replace(/[-_.]+/g, "-")}/json`);
  if (doc === undefined) return "pypi.org に無い";
  return entriesOf(doc.releases).map(([version, files]) => {
    const live = Array.isArray(files) ? files.filter((f) => f?.yanked === false) : [];
    return { version, at: Math.max(...live.map((f) => time(f.upload_time_iso_8601))), inactive: !live.length };
  });
};

const jsr: Lookup = async (name) => {
  if (!/^@[a-z0-9-]+\/[a-z0-9-]+$/.test(name)) return "名前が JSR の @scope/name の形でない";
  const doc = await get("jsr", `/${name}/meta.json`);
  if (doc === undefined) return "jsr.io に無い";
  return entriesOf(doc.versions).map(([version, meta]) => ({ version, at: time(meta?.createdAt), inactive: meta?.yanked === true }));
};

const actions: Lookup = async (name) => {
  const [owner, repo] = name.split("/");
  if (![owner, repo].every((s) => s !== undefined && /^[A-Za-z0-9_.-]+$/.test(s) && !/^\.+$/.test(s))) return "名前が <owner>/<repo> の形でない";
  const releases = await pages(`/repos/${owner}/${repo}/releases`, (b) => b);
  if (releases === undefined) return "releases が読めない (リポが無いか、移った)";
  return releases.filter((r) => r?.draft === false).map((r) => ({ version: String(r.tag_name), at: time(r.published_at), inactive: r.prerelease !== false }));
};

/** release の tag が指す commit の sha。引けなければ undefined。name は actions が形を確かめたもの。 */
async function tagCommit(name: string, tag: string): Promise<string | undefined> {
  if (!/^[A-Za-z0-9_.-]+$/.test(tag) || /^\.+$/.test(tag)) return undefined;
  const path = `/repos/${repoOf(name)}/commits/tags/${tag}`;
  const { status, json } = await request("github", path);
  if (status === 200) return typeof (json as Json)?.sha === "string" ? (json as Json).sha : undefined;
  // 422: その名前の tag が無い。
  if (status === 404 || status === 422 || (status >= 300 && status < 400)) return undefined;
  throw new HttpError(`GET ${hosts.github}${path}: ${status} ${JSON.stringify(json).slice(0, 200)}`);
}

const docker = (lines: Line[]): Lookup => async (name, version) => {
  const prefixes = imageRefs(lines, name).filter((r) => r.tag === version).map((r) => r.prefix);
  if (!prefixes.length) return "差分に <名前>:<版> の形のイメージ参照が無い";
  const foreign = prefixes.find((p) => p !== "" && p !== "docker.io/");
  if (foreign !== undefined) return `Docker Hub のイメージでない (${code(foreign)})`;
  const parts = name.split("/");
  if (parts.length > 2 || !parts.every((p) => /^[a-z0-9]+([._-]+[a-z0-9]+)*$/.test(p))) return "名前が Docker Hub の [<namespace>/]<repository> の形でない";
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(version)) return "版が tag の形でない";
  const base = `/v2/namespaces/${parts.length === 1 ? "library" : parts[0]}/repositories/${parts.at(-1)}/tags`;
  const target = await get("docker", `${base}/${version}`);
  if (target === undefined) return "hub.docker.com に tag が無い";
  const out: Entry[] = [{ version, at: time(target.last_updated) }];
  let prev = Infinity;
  for (let page = 1; page <= maxPages; page++) {
    const body = await get("docker", `${base}?page_size=${perPage}&page=${page}&ordering=last_updated`);
    if (body === undefined || !Array.isArray(body.results)) return "hub.docker.com の tag の一覧が読めない";
    // 境で読むのをやめる前に、ページ全体が新しい順であることを確かめる (古い順なら最初の 1 件で境を越え、新しい tag を読まずに終わる)。
    const ats: number[] = body.results.map((r: Json) => time(r?.last_updated));
    for (const at of ats) {
      if (!(at <= prev)) return "hub.docker.com の tag の一覧が新しい順でない";
      prev = at;
    }
    for (const [i, r] of body.results.entries()) {
      if (ats[i] <= cutoff) return out;
      if (r.name !== version) out.push({ version: String(r.name), at: ats[i] });
    }
    if (body.results.length < perPage) return out;
  }
  return `hub.docker.com の tag が多く、cooldown の境まで読めない (${maxPages} ページ)`;
};

/** deno.json は npm と JSR の両方を引けるので、足した行の指定子で決める。 */
const deno = (lines: Line[]): Lookup => (name, version) => {
  const found = new Set<string>();
  for (const l of addedOf(lines)) {
    for (const m of l.matchAll(specifier)) if (m[2] === name) found.add(m[1]);
  }
  if (found.size !== 1) return Promise.resolve("差分の指定子 (npm:・jsr:) からレジストリが 1 つに決まらない");
  return (found.has("npm") ? npm : jsr)(name, version);
};

interface Ecosystem {
  /** 変わってよいファイルのパス。 */
  file: RegExp;
  /** あれば、足した行・消した行 (先頭の + - を除いたもの) が全部これに合うこと。 */
  line?: RegExp;
  style: Style;
  pins: Pins;
  lookup: (lines: Line[]) => Lookup;
}
const base = (names: string) => new RegExp(`(^|/)(${names})$`);
const ecosystems: Record<string, Ecosystem> = Object.assign(Object.create(null), {
  npm_and_yarn: { file: base("package\\.json|package-lock\\.json|npm-shrinkwrap\\.json|yarn\\.lock|pnpm-lock\\.yaml|pnpm-workspace\\.yaml"), style: "semver", pins: nodePins, lookup: () => npm },
  bun: { file: base("package\\.json|bun\\.lock"), style: "semver", pins: nodePins, lookup: () => npm },
  pip: { file: base("pyproject\\.toml|uv\\.lock|poetry\\.lock|Pipfile|Pipfile\\.lock|requirements[A-Za-z0-9._-]*\\.txt"), style: "pep440", pins: pythonPins, lookup: () => pypi },
  uv: { file: base("pyproject\\.toml|uv\\.lock|poetry\\.lock|Pipfile|Pipfile\\.lock|requirements[A-Za-z0-9._-]*\\.txt"), style: "pep440", pins: pythonPins, lookup: () => pypi },
  deno: { file: base("deno\\.jsonc?|deno\\.lock"), style: "semver", pins: denoPins, lookup: deno },
  github_actions: { file: /^\.github\/workflows\/[^/]+\.ya?ml$/, line: /^\s*(-\s+)?uses:\s*\S+(\s+#.*)?\s*$/, style: "semver", pins: actionPins, lookup: () => actions },
  docker: { file: base("(Dockerfile|Containerfile)[A-Za-z0-9._-]*|[A-Za-z0-9._-]+\\.dockerfile"), style: "docker", pins: imagePins, lookup: docker },
  docker_compose: { file: base("(docker-)?compose[A-Za-z0-9._-]*\\.ya?ml"), style: "docker", pins: imagePins, lookup: docker },
});

// ---- 判定 ----

interface Dep {
  name: string;
  version: string;
}

/** commit message の updated-dependencies を読む。reasons に理由を足し、読めた依存を返す。 */
function dependencies(message: unknown, reasons: string[]): Dep[] {
  // dependabot/fetch-metadata (src/dependabot/update_metadata.ts) と同じ断片: `---` の行から `...` の行まで。
  const m = typeof message === "string" ? /^---\n([\s\S]*?)\n\.\.\.\n/m.exec(message) : null;
  let list: unknown;
  if (m) {
    try {
      // failsafe: 値を全部文字列で読む (版の 1.10 を数の 1.1 にしない)。
      const data = parseYaml(m[1], { schema: "failsafe" }) as Json;
      list = data?.["updated-dependencies"];
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
  }
  if (!Array.isArray(list) || !list.length) {
    reasons.push("metadata: commit message に updated-dependencies が無いか、読めない");
    return [];
  }
  const deps: Dep[] = [];
  for (const d of list) {
    const name = d?.["dependency-name"], version = d?.["dependency-version"], type = d?.["update-type"];
    if (typeof name !== "string" || typeof version !== "string") {
      reasons.push("metadata: dependency-name か dependency-version の無い依存がある");
      continue;
    }
    if (type !== "version-update:semver-patch" && type !== "version-update:semver-minor") {
      reasons.push(`update-type: ${code(name)} の update-type が ${code(type)} (patch・minor だけを自動 merge する)`);
    }
    if (cfg.exclude.has(name)) reasons.push(`excluded: ${code(name)} は除外リストにある`);
    deps.push({ name, version });
  }
  return deps;
}

/** 変わったファイルを検査し、差分の行を返す。 */
function changedLines(eco: Ecosystem, files: Json[], reasons: string[]): Line[] {
  const lines: Line[] = [];
  if (!files.length) reasons.push("files: 変わったファイルが無い");
  for (const f of files) {
    if (f?.status !== "modified" || typeof f.filename !== "string" || !eco.file.test(f.filename)) {
      reasons.push(`files: ${code(f?.filename)} (${code(f?.status)}) は、この ecosystem の更新で変わってよいファイルでない`);
      continue;
    }
    // 大きい差分 (lock など) は API が patch を返さない。見えない行が何を固定するか分からないので見送る。
    if (typeof f.patch !== "string") {
      reasons.push(`files: ${code(f.filename)} の差分が読めない (大きすぎる) ので、変わった行を確かめられない`);
      continue;
    }
    for (const l of f.patch.split("\n")) {
      if (l[0] === "@") lines.push({ kind: "@", text: "" });
      if ((l[0] === "+" || l[0] === "-") && eco.line && !eco.line.test(l.slice(1))) reasons.push(`files: ${code(f.filename)} が uses: の行でない行を変えている (${code(l)})`);
      if (l[0] === "+" || l[0] === " ") lines.push({ kind: l[0], text: l.slice(1) });
    }
  }
  return lines;
}

const day = (ms: number) => new Date(ms).toISOString();

/** 条件 5・6。 */
async function ages(eco: Ecosystem, dep: Dep, lines: Line[], reasons: string[]) {
  const subject = `${code(dep.name)} ${code(dep.version)}`;

  const t = parseVersion(dep.version);
  if (!t || (eco.style !== "docker" && t.rest !== "")) {
    reasons.push(`registry: ${subject} は版の形が読めないか、prerelease`);
    return;
  }
  // 条件 3 の「差分の版」。sha の ref は、対象の版の release が決まってから下で突き合わせる。
  const pins = eco.pins(lines, dep.name);
  const shas = eco.pins === actionPins ? pins.filter((p) => /^[0-9a-f]{40}$/.test(p)) : [];
  const other = pins.find((p) => !shas.includes(p) && (eco.style === "docker" ? p !== dep.version : bare(p) !== bare(dep.version)));
  if (!pins.length || other !== undefined) {
    reasons.push(`diff: ${subject} (commit message の版) を差分で確かめられない: ${other === undefined ? "差分に、この依存の版を固定する読める形の行が無い" : `差分は ${code(other)} を固定している`}`);
    return;
  }
  const entries = await eco.lookup(lines)(dep.name, dep.version);
  if (typeof entries === "string") {
    reasons.push(`registry: ${subject} の公開日時を確かめられない: ${entries}`);
    return;
  }
  const targets = entries.filter((e) => bare(e.version) === bare(dep.version));
  if (targets.length !== 1 || targets[0].inactive || Number.isNaN(targets[0].at)) {
    reasons.push(`registry: ${subject} の公開日時を確かめられない: レジストリにその版がちょうど 1 つ無いか、取り下げ・prerelease の印があるか、日時が読めない`);
    return;
  }
  if (shas.length) {
    const commit = await tagCommit(dep.name, targets[0].version);
    const wrong = shas.find((s) => s !== commit);
    if (wrong !== undefined) {
      reasons.push(`diff: ${subject} (commit message の版) を差分で確かめられない: 差分の ${code(wrong)} は、release の tag ${code(targets[0].version)} の commit (${code(commit ?? "引けない")}) でない`);
      return;
    }
  }
  if (!(targets[0].at <= cutoff)) reasons.push(`cooldown: ${subject} は公開 (${day(targets[0].at)}) から ${cfg.days} 日経っていない`);
  for (const e of entries) {
    const c = parseVersion(e.version);
    if (e === targets[0] || e.inactive || !c || !newerInMajor(eco.style, t, c) || e.at <= cutoff) continue;
    reasons.push(`newer: ${code(dep.name)} の同じ major の新しい版 ${code(e.version)} が、公開 (${Number.isNaN(e.at) ? "日時が読めない" : day(e.at)}) から ${cfg.days} 日経っていない`);
  }
}

/** 条件 4。 */
async function checks(sha: string, reasons: string[]) {
  const ok = ["success", "neutral", "skipped"];
  const runs = await repoPages(`/commits/${sha}/check-runs?filter=latest`, (b) => b.check_runs);
  if (!runs.length) reasons.push("checks: head の commit に check が 1 つも無い");
  for (const r of runs) {
    if (r?.status !== "completed" || !ok.includes(r.conclusion)) reasons.push(`checks: check ${code(r?.name)} が ${code(r?.status)}・${code(r?.conclusion)}`);
  }
  // 合成 status は context ごとに最新の 1 件を返す (canon: facts/github/combined-status-hides-superseded-statuses)。今の状態で判定するのでこれでよい。
  const statuses = await repoPages(`/commits/${sha}/status`, (b) => b.statuses);
  for (const s of statuses) {
    if (s?.state !== "success") reasons.push(`checks: commit status ${code(s?.context)} が ${code(s?.state)}`);
  }
  const workflows = await repoPages(`/actions/runs?head_sha=${sha}`, (b) => b.workflow_runs);
  for (const name of cfg.required) {
    const mine = workflows.filter((w) => w?.name === name);
    if (!mine.length) reasons.push(`required: 必須の workflow ${code(name)} の run が head の commit に無い`);
    for (const w of mine) {
      if (w.status !== "completed" || w.conclusion !== "success") reasons.push(`required: 必須の workflow ${code(name)} の run が ${code(w.status)}・${code(w.conclusion)}`);
    }
  }
}

const bot = "dependabot[bot]";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** PR を判定し、条件を全部満たせば merge する。返すのは見送りの理由 (空なら merge した)。 */
/** 人が merge を止める印 (draft・`no-automerge` ラベル)。一覧の時点と merge の直前の 2 回読む: 判定の間 (レジストリの問い合わせ・前の PR の処理) に付けた印も効く。 */
function optOut(pr: Json, reasons: string[]) {
  if (pr.draft !== false) reasons.push("draft: draft");
  if (!Array.isArray(pr.labels) || pr.labels.some((l: Json) => l?.name === "no-automerge")) reasons.push("label: no-automerge ラベルがある");
}

async function evaluate(pr: Json): Promise<string[]> {
  const reasons: string[] = [];
  const n = pr.number, sha = pr.head?.sha;
  if (!Number.isSafeInteger(n) || typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) throw new HttpError("PR の number か head.sha が読めない");

  // API を足さずに決まる条件と、変わった中身の条件。
  optOut(pr, reasons);
  if (pr.head.repo?.full_name !== cfg.repo) reasons.push("fork: head が別のリポにある");
  const commits = await repoPages(`/pulls/${n}/commits`);
  const c = commits[0];
  if (commits.length !== 1 || c?.sha !== sha || c.author?.login !== bot || c.committer?.login !== "web-flow" || c.commit?.verification?.verified !== true) {
    reasons.push("commits: コミットが、Dependabot が作った署名の検証済みのもの 1 つでない (人の push か base の取り込みがある)");
  }
  const deps = dependencies(c?.commit?.message, reasons);
  const ecoName = typeof pr.head.ref === "string" ? pr.head.ref.split("/")[1] : undefined;
  const eco = pr.head.ref?.startsWith("dependabot/") ? ecosystems[ecoName ?? ""] : undefined;
  let lines: Line[] = [];
  if (!eco) reasons.push(`ecosystem: ブランチ ${code(pr.head.ref)} の ecosystem は、公開日時を確かめる対象でない`);
  else lines = changedLines(eco, await repoPages(`/pulls/${n}/files`), reasons);
  // 依存が読めていないとき (metadata の理由が出ている) は、行を依存に当てられない。
  if (eco?.pins === actionPins && deps.length) {
    const repos = new Set(deps.map((d) => repoOf(d.name)));
    for (const t of addedOf(lines)) {
      const u = usesOf(t);
      if (!u || !repos.has(u.repo)) reasons.push(`diff: 差分の行 ${code(t.trim())} が、commit message のどの依存のものでもない`);
    }
  }
  if (!eco || reasons.length) return reasons;

  await checks(sha, reasons);
  for (const dep of deps) await ages(eco, dep, lines, reasons);
  if (reasons.length) return reasons;

  let fresh: Json;
  for (let i = 0;; i++) {
    fresh = await get("github", `/repos/${cfg.repo}/pulls/${n}`);
    if (fresh === undefined) throw new HttpError(`GET /repos/${cfg.repo}/pulls/${n}: 無い`);
    if (fresh.mergeable !== null || i === 4) break;
    await sleep(2000);
  }
  if (fresh.state !== "open" || fresh.head?.sha !== sha) return ["changed: 判定の間に PR が閉じたか、head が変わった"];
  optOut(fresh, reasons);
  if (reasons.length) return reasons;
  if (fresh.mergeable !== true) return [fresh.mergeable === false ? "conflict: base と衝突している" : "conflict: mergeable が決まらない (GitHub が計算中)"];
  const into = fresh.base?.ref;
  if (typeof into !== "string" || !into) throw new HttpError("PR の base.ref が読めない (merge の後の CI を起こすブランチが決まらない)");

  const path = `/repos/${cfg.repo}/pulls/${n}/merge`;
  const { status, json } = await request("github", path, "PUT", { merge_method: "squash", sha });
  if (status === 200 && (json as Json)?.merged === true) {
    landed.add(into);
    return [];
  }
  // 405: merge できない状態。409: head が渡した sha と違う。422: 検証の失敗。
  if ([405, 409, 422].includes(status)) return [`changed: GitHub が merge を拒んだ (${status} ${code((json as Json)?.message)})`];
  throw new HttpError(`PUT ${path}: ${status} ${JSON.stringify(json).slice(0, 200)}`);
}

const out: string[] = [`### Dependabot の PR の自動 merge (${cfg.repo})`, ""];
let failed = false;
/** merge した PR の base のブランチ。 */
const landed = new Set<string>();

/** 先頭の「merge の後の CI」。サマリーの行を out に足す。 */
async function startCi() {
  out.push("", "#### merge の後の CI", "");
  if (!landed.size) {
    out.push("merge した PR が無いので、CI は起こさない。");
    return;
  }
  let workflows: Json[];
  try {
    workflows = await repoPages("/actions/workflows", (b) => b.workflows);
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    failed = true;
    out.push(`- 失敗: workflow の一覧が取れない: ${code(e.message)}`);
    return;
  }
  for (const branch of [...landed].sort()) {
    for (const name of cfg.required) {
      const head = `- ${code(name)} を ${code(branch)} で`;
      const ids = workflows.filter((w) => w?.name === name && w.state === "active").map((w) => w.id);
      if (!ids.length) out.push(`${head}: CI が始まっていない: その名前の active な workflow が無い`);
      for (const id of ids) {
        try {
          if (!Number.isSafeInteger(id)) throw new HttpError("workflow の id が読めない");
          const path = `/repos/${cfg.repo}/actions/workflows/${id}/dispatches`;
          const { status, json } = await request("github", path, "POST", { ref: branch, return_run_details: true });
          const url = (json as Json)?.html_url;
          if (status === 200 || status === 204) out.push(`${head}: 起こした (${typeof url === "string" && /^https:\/\/[^\s()<>]+$/.test(url) ? url : "run の URL は返らなかった"})`);
          else if (status === 422) out.push(`${head}: CI が始まっていない: GitHub が起動を拒んだ (${code((json as Json)?.message)})`);
          else throw new HttpError(`POST ${path}: ${status} ${JSON.stringify(json).slice(0, 200)}`);
        } catch (e) {
          if (!(e instanceof Error)) throw e;
          failed = true;
          out.push(`${head}: 失敗: ${code(e.message)}`);
        }
      }
    }
  }
}

try {
  const prs = await repoPages("/pulls?state=open");
  const mine = prs.filter((p) => p?.user?.login === bot && p.user.type === "Bot");
  for (const pr of mine) {
    const head = `#${pr.number} ${code(pr.head?.ref)}`;
    try {
      const reasons = await evaluate(pr);
      out.push(reasons.length ? `- ${head}: 見送り` : `- ${head}: merge した`, ...reasons.map((r) => `  - ${r}`));
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      failed = true;
      out.push(`- ${head}: 失敗: ${code(e.message)}`);
    }
  }
  out.push("", `open な PR ${prs.length} 件のうち、Dependabot のものは ${mine.length} 件。cooldown は ${cfg.days} 日。`);
} catch (e) {
  if (!(e instanceof Error)) throw e;
  failed = true;
  out.push(`PR の一覧が取れない: ${code(e.message)}`);
}
await startCi();
const text = out.join("\n") + "\n";
console.log(text);
await Deno.writeTextFile(cfg.summary, text, { append: true });
Deno.exit(failed ? 1 : 0);
