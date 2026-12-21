/**
 * run-checks.ts — verify.sh の検査の段を並行に回す。verify.sh が状態を揃えた後に exec で起動する。
 *
 * 性質:
 * - 段は互いに独立なので、全部を同時に始める。
 * - 段ごとに標準出力と標準エラーを分けて残し、全部を待ってから、下の steps に並べた順で出す (終わった順でない)。
 *   - 通った段: 見出しと標準出力を stdout へ、標準エラーを stderr へ。
 *   - 落ちた段: 見出しと両方を stderr へ。落ちた段は全部出す。
 *   - 見出しに段の所要時間を出す。
 * - どれかの段が落ちるか、引数が 1 なら exit 1。
 * - 段の子孫 (段が起こした pr.sh なども) を段より長く残さない。段が起動する子は、それぞれ自分のプロセスグループで回る (Deno.Command の detached。deno 2.9.7 の spawn() は子で setsid する) ので、グループごとに止める。
 *   - グループを空にする操作 (emptyGroup) は 1 つで、グループごとに 1 回だけ行う: グループに SIGTERM を送り、先頭が終わって出力の pipe が閉じるまで (上限は猶予 graceMs) 待ち、残るものに猶予を待たず SIGKILL を送って先頭を回収する。SIGTERM を無視するものがいても、猶予の後に終わる。
 *   - exec は、子の起動の直後から解放までを 1 つの try/finally で包み、どの経路 (正常・stdin への書き込みや待機の例外・中断) で抜けるときも、finally で emptyGroup を行ってから記録を外す。emptyGroup の中でも、SIGTERM の送信が投げても SIGKILL を送って回収する。
 *   - 子 (グループの先頭) が終われば、グループを空にしてから段を終える。SIGTERM を無視して pipe を開いたままのものがいても段が終わり、pipe を開いていないものも残らない。
 *   - SIGHUP・SIGINT・SIGTERM (終了コードは下の signals): 最初の 1 回が中断を始め、記録している (下の「状態」) 全部のグループを同時に空にし (Promise.allSettled。どれかが投げても)、そのシグナルの終了コードで終わる。段の出力は出さない。中断にかかる時間は、猶予と SIGKILL の後の回収までで尽きる。
 *     - 2 回目以降のシグナルは、種類も間隔もよらず何もしない。段の子孫の run-checks.ts (test-pre-push.ts が回す verify.sh) は、グループへの配送と test-pre-push.ts の転送で 1 回の中断を 2 回受ける。
 *     - 中断が始まった後は、段が新しい子を起動しようとしても起動しない。その段は落ちた扱いになるが、出力は出さず、中断の経路が終わらせる。
 *   - 自分で setsid してグループを抜けた子孫は止めない。それが pipe を開いたままだと、段は終わらない (中断は終わる)。
 * - 状態: 起動した子のグループを、起動から段がその子の結果を受け取るまで記録する。鍵は子 (pgid は子の pid)。メンバーの残るグループの pgid を OS は他に使わない (POSIX の Process ID Reuse) ので、先頭を回収した後も -pid はそのグループに届く。グループが空になった後 (setsid で抜けた子孫が pipe だけを開いている場合など) に送る最後の SIGKILL は、pid の再利用先に届く余地があるが、猶予が 2 秒なので許容する。
 *
 * 入力と環境の定義域:
 * - 引数は 1 つで、verify.sh が先に回した状態を揃える段の結果 (0 か 1)。外れていれば理由を出して落ちる。
 * - cwd はリポのルート。
 * - 読むファイルは deno.json だけ (imports のキーを読む。許可は verify.sh が `--allow-read=deno.json` で渡す)。
 * - 読む環境変数は TMPDIR だけ (未設定か空なら /tmp。段の deno の read・write の許可に渡す)。子にはこのプロセスの環境を全部渡す (段の test が読む CI・PATH など)。
 * - git は GIT_DIR・GIT_WORK_TREE・GIT_INDEX_FILE など (canon: facts/git/local-env-vars-and-hook-env) をこのプロセスの環境から継承して読む。ファイルの一覧は、その git が指すリポジトリのもの。
 * - git が知っているファイル (canon: facts/git/path-output-quoting、facts/git/untracked-entry-kinds) の名前: 次の述語を全部満たすものだけを処理する。外れる名前が 1 つでもあれば、理由と名前 (バイトを escape したもの) を出して gitFiles を使う段を落とす。
 *   - UTF-8 として正しい (WHATWG の UTF-8 decoder が fatal で投げない)。不正な名前はコマンドへ渡す引数 (文字列) で表せない。
 *   - 改行を含まない。改行は verify.ts へ渡す 1 行 1 件の入力で名前を割る。
 *   - `*`・`?` を含まない。deno 2.9.7 の deno check・deno lint はこれを含む引数を glob として展開し、git が知らないファイルまで検査する。エスケープの手段は無い。`[`・`]`・`{`・`}` は展開しない (canon: facts/deno/check-file-args-glob、facts/deno/lint-file-args-and-rules)。
 *   満たす名前は変えずに渡す (git は -z で quote せずに出し、名前ごとに decode して U+FEFF で始まる名前も BOM として落とさない)。ただし shellcheck と deno check・deno lint へは `./` を前置し、先頭に `-` (option)・`!` (deno の除外)・`npm:` など (deno の URL) が来ないようにする。`--` は使わない (deno 2.9.7 の deno check は `--` の後の名前を無視して cwd 全体を検査する。canon: facts/deno/check-double-dash)。
 *   作業ツリーに無い追跡ファイルとリンク先の無い symlink も git は一覧に出し、コマンドがその名前の無いことを知らせて落ちる (shellcheck は exit 2)。
 * - deno は 2.9.7 で確かめた。detached が子で setsid すること、Deno.kill に負の pid を渡すとプロセスグループに送れること、先に終わった子の stdin への write が Deno.errors.BrokenPipe で投げることに依存する。版は検査しない (CI とクラウドの作業環境は .setup-sandbox.sh がこの版を入れる)。外れた版 (detached が setsid しない版など) では、段の孫が止められずに残る。
 * - deno lint は cwd の deno.json の lint 設定を読む (canon: facts/deno/lint-file-args-and-rules)。この段は lint が空であることを前提にし、規則を no-unused-vars 1 つに絞る。lint を足すときは、この段が落ちないか確かめる。
 * - deno.json の imports の各キー (importKeys 段): git が知る .ts のそれぞれに `deno info --json` を回し (canon: facts/deno/info-json-dependencies)、graph の esm の module (相対 import で辿った先を含む) の dependencies[].specifier のどれかと一致するとき使われているとみなす。末尾が / のキーは、指定子がその接頭辞のときも使われているとみなす。
 *   - deno info には `--no-config --no-lock --no-npm --no-remote` を付け、deno.json・deno.lock を読み書きせず、ネットワークにも出ない。指定子は書かれた文字列のまま出るので解決は要らない。DENO_DIR (環境から継承) の cache は書く。
 *   - 指定子に入るのは静的 import・export from・import type・リテラルの動的 import。コメント・文字列の中、`/// <reference>`、JSDoc の `@import`、リテラルでない動的 import は入らない。後ろ 2 つだけで使うキーは使われていないと報告する。
 *   - graph の file: の module に error (ファイルが無い、構文が壊れている、相対 import 先が無い) があれば、deno info は exit 0 なので、その module と error を報告して落ちる。https: などのリモートの module は --no-remote で取らず (error になる)、指定子だけを数え error は見ない。
 *   - deno.json の他の設定 (tasks など) からの参照は見ない。
 * - PATH に shellcheck (0.11.0 だけ。違えばその段が落ちる)・git・deno があること。
 *
 * 並行の段が共有する、変わりうる状態: deno のキャッシュ (DENO_DIR) と deno.lock (deno が依存を解決したときに書く)。段の test は作業ツリーを読むだけで、書くものは TMPDIR の下にそれぞれ作る一時ディレクトリに置く。
 */

const self = "run-checks.ts";
const dec = new TextDecoder();
const enc = new TextEncoder();

if (Deno.args.length !== 1 || !["0", "1"].includes(Deno.args[0])) {
  console.error(`${self}: 引数は状態を揃える段の結果 (0 か 1) 1 つ (${Deno.args.join(" ")})`);
  Deno.exit(1);
}
const tmpdir = Deno.env.get("TMPDIR") || "/tmp";

/** 受けるシグナルと、それで終わるときの終了コード。 */
const signals: Partial<Record<Deno.Signal, number>> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };

/** 動いている段の子ごとの、そのグループを空にする操作 (emptyGroup を 1 回だけ行い、2 回目以降の呼び出しには同じ Promise を返す)。 */
const groups = new Set<() => Promise<void>>();
const killGroup = (child: Deno.ChildProcess, signal: Deno.Signal) => {
  try {
    Deno.kill(-child.pid, signal);
  } catch (e) {
    // ESRCH: グループに誰も残っていない。EPERM: 残っているのは終わりかけのものだけ (macOS。canon: facts/deno/command-spawn の測定。終わりかけのグループに EPERM を返さなくなったら、PermissionDenied を外せる)
    if (!(e instanceof Deno.errors.NotFound || e instanceof Deno.errors.PermissionDenied)) throw e;
  }
};
/** SIGTERM を送ってから SIGKILL を送るまで、先頭の終わりと出力の pipe が閉じるのを待つ時間。段の test が SIGTERM を受けて子を止め、一時ディレクトリを消し終えるまでの実測 (macOS で最大 0.7 秒、test-target-diff.ts) に余裕を持たせた値。 */
const graceMs = 2000;
async function emptyGroup(child: Deno.ChildProcess, outputs: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    killGroup(child, "SIGTERM");
    await Promise.race([Promise.allSettled([child.status, outputs]), new Promise((r) => timer = setTimeout(r, graceMs))]);
  } finally {
    clearTimeout(timer);
    try {
      killGroup(child, "SIGKILL");
    } finally {
      await child.status;
    }
  }
}
/** 中断が始まっていれば、その経路 (全グループを空にしてから Deno.exit する。解決しない)。 */
let interruption: Promise<never> | undefined;
for (const [signal, code] of Object.entries(signals) as [Deno.Signal, number][]) {
  Deno.addSignalListener(signal, () => {
    interruption ??= (async () => {
      await Promise.allSettled([...groups].map((empty) => empty()));
      Deno.exit(code);
    })();
  });
}

interface Run {
  code: number;
  out: Uint8Array;
  err: Uint8Array;
}

/** 子の stdin に書いて閉じる。子が先に終わっていた (stdin を閉じていた) なら false (BrokenPipe。canon: facts/deno/command-spawn)。 */
async function feed(stdin: WritableStream<Uint8Array>, data: Uint8Array): Promise<boolean> {
  const w = stdin.getWriter();
  try {
    await w.write(data);
    await w.close();
    return true;
  } catch (e) {
    if (e instanceof Deno.errors.BrokenPipe) return false;
    throw e;
  }
}

/** 子を自分のプロセスグループで起動し、終わってグループを空にするまで待つ。投げる経路でも、グループを空にしてから投げる (finally)。 */
async function exec(cmd: string, args: string[], stdin?: Uint8Array): Promise<Run> {
  if (interruption) throw new Error("中断した");
  const child = new Deno.Command(cmd, {
    args,
    detached: true,
    stdin: stdin ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  let outputs: Promise<[Uint8Array, Uint8Array]> | undefined;
  let emptied: Promise<void> | undefined;
  const empty = () => emptied ??= emptyGroup(child, outputs ?? Promise.resolve());
  groups.add(empty);
  try {
    outputs = Promise.all([new Response(child.stdout).bytes(), new Response(child.stderr).bytes()]);
    // collect が待つまでに reject すると unhandled rejection で runner が落ち、setsid した段が残る
    outputs.catch(() => {});
    return await collect(child, cmd, outputs, empty, stdin);
  } finally {
    try {
      await empty();
    } finally {
      groups.delete(empty);
    }
  }
}

/** 子の出力を受け、子が終わったらグループを空にしてから出力を待つ (出力の pipe を開いたまま残るものを先に止める)。 */
async function collect(child: Deno.ChildProcess, cmd: string, outputs: Promise<[Uint8Array, Uint8Array]>, empty: () => Promise<void>, stdin?: Uint8Array): Promise<Run> {
  const fed = !stdin || await feed(child.stdin, stdin);
  const status = await child.status;
  await empty();
  const [out, err] = await outputs;
  if (fed || status.code !== 0) return { code: status.code, out, err };
  return { code: 1, out, err: new Uint8Array([...err, ...enc.encode(`${self}: ${cmd} が stdin を読み終える前に閉じた\n`)]) };
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** 印字できる ASCII (空白と \ を除く) の他のバイトを \xHH にする。 */
const escapeBytes = (b: Uint8Array) =>
  Array.from(b, (c) => c > 0x20 && c < 0x7f && c !== 0x5c ? String.fromCharCode(c) : `\\x${c.toString(16).padStart(2, "0")}`).join("");

/** 先頭の定義域の名前の述語。満たせば decode した名前、外れれば undefined。 */
function accepted(name: Uint8Array): string | undefined {
  let f: string;
  try {
    f = utf8.decode(name);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return undefined;
  }
  return /[\n*?]/.test(f) ? undefined : f;
}

/** git が知っているファイル (作業ツリーの未追跡を含み、無視するものを除く) のうち、pathspec に合うもの。-z でなければ git は非 ASCII の名前を quote して出す (canon: facts/git/path-output-quoting)。git が落ちれば out は空 (落ちた段に一覧を出さない)。out は名前を改行で繋いだもの。 */
async function gitFiles(patterns: string[]): Promise<Run & { files: string[] }> {
  const r = await exec("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", ...patterns]);
  if (r.code !== 0) return { ...r, out: new Uint8Array(), files: [] };
  const files: string[] = [];
  const rejected: Uint8Array[] = [];
  for (let i = 0; i < r.out.length;) {
    const end = r.out.indexOf(0, i);
    const name = r.out.subarray(i, end < 0 ? r.out.length : end);
    i += name.length + 1;
    const f = accepted(name);
    if (f === undefined) rejected.push(name);
    else files.push(f);
  }
  if (rejected.length) {
    return { code: 1, out: new Uint8Array(), err: enc.encode(`${self}: 処理できない名前のファイルがある (UTF-8 として不正、改行を含む、deno check が glob として展開する * か ? を含む)。名前を変えるか消す: ${rejected.map(escapeBytes).join(" ")}\n`), files: [] };
  }
  return { ...r, out: enc.encode(files.map((f) => `${f}\n`).join("")), files };
}

/** git が知っているファイルが 1 件以上あるときだけ、それを引数に足してコマンドを回す。無ければ通す。 */
async function checkFiles(cmd: string, args: string[], patterns: string[]): Promise<Run> {
  const ls = await gitFiles(patterns);
  if (ls.code !== 0 || !ls.files.length) return ls;
  return exec(cmd, [...args, ...ls.files.map((f) => `./${f}`)]);
}

// 版で出す指摘が違う (SC2015 は 0.9.0 が出し 0.11.0 は出さない。canon: facts/shellcheck) ので、手元と CI で同じ版に揃える。
const shellcheckVersion = "0.11.0";
async function shellcheck(): Promise<Run> {
  let actual = "";
  try {
    actual = dec.decode((await exec("shellcheck", ["--version"])).out).match(/^version: (.*)$/m)?.[1] ?? "";
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  if (actual !== shellcheckVersion) {
    const msg = `shellcheck の版が ${actual || "不明 (shellcheck が無い)"} で、${shellcheckVersion} でない。macOS: brew install shellcheck (Homebrew の版が ${shellcheckVersion} でなければ https://github.com/koalaman/shellcheck/releases/tag/v${shellcheckVersion} の成果物を PATH に置く)。Linux: dpkg・apt-get のある x86_64 か aarch64 なら sudo ./.setup-sandbox.sh、それ以外は https://github.com/koalaman/shellcheck/releases/tag/v${shellcheckVersion} の成果物を PATH に置く\n`;
    return { code: 1, out: new Uint8Array(), err: enc.encode(msg) };
  }
  return checkFiles("shellcheck", [], ["*.sh", "hooks/pre-push"]);
}

/** deno.json の imports の各キーが、.ts の import の指定子から使われていること。 */
async function importKeys(): Promise<Run> {
  const ls = await gitFiles(["*.ts"]);
  if (ls.code !== 0) return ls;
  const keys = Object.keys(JSON.parse(await Deno.readTextFile("deno.json")).imports ?? {});
  const infos = await Promise.all(ls.files.map(async (f) => ({
    f,
    r: await exec("deno", ["info", "--json", "--no-config", "--no-lock", "--no-npm", "--no-remote", `./${f}`]),
  })));
  const problems: string[] = [];
  const specifiers = new Set<string>();
  for (const { f, r } of infos) {
    if (r.code !== 0) {
      problems.push(`${f}: deno info が exit ${r.code}\n${dec.decode(r.err)}`);
      continue;
    }
    for (const m of JSON.parse(dec.decode(r.out)).modules) {
      if (m.error && m.specifier.startsWith("file:")) problems.push(`${f}: ${m.specifier}: ${m.error}`);
      for (const d of m.dependencies ?? []) specifiers.add(d.specifier);
    }
  }
  for (const key of keys) {
    if (![...specifiers].some((s) => s === key || (key.endsWith("/") && s.startsWith(key)))) {
      problems.push(`deno.json: imports の "${key}" がどの .ts からも使われていない`);
    }
  }
  return { code: problems.length ? 1 : 0, out: problems.length ? new Uint8Array() : enc.encode(`ok: imports ${keys.length} 件、.ts ${ls.files.length} 件\n`), err: enc.encode(problems.map((p) => `${p}\n`).join("")) };
}

const deno = (perms: string[], script: string) => exec("deno", ["run", ...perms, script]);

const steps: [string, () => Promise<Run>][] = [
  ["shellcheck", shellcheck],
  ["deno check", () => checkFiles("deno", ["check"], ["*.ts"])],
  // --rules-tags= で recommended を外し、no-unused-vars だけを走らせる (canon: facts/deno/lint-file-args-and-rules)
  ["deno lint", () => checkFiles("deno", ["lint", "--rules-tags=", "--rules-include=no-unused-vars"], ["*.ts"])],
  ["scripts/test-target-diff.ts", () =>
    deno([
      "--allow-run=git,bash,/bin/bash,ln",
      "--allow-env=PATH,TMPDIR,TARGET_DIFF_RUNS,FC_SEED",
      `--allow-read=${tmpdir},/bin/bash`,
      `--allow-write=${tmpdir}`,
    ], "scripts/test-target-diff.ts")],
  // sync.sh の写しと shim を一時ディレクトリから起動し、symlink を作るので、run・read・write はパスを絞れない
  ["scripts/test-agent-sync.ts", () =>
    deno(["--allow-run", "--allow-env=CI,PATH,TMPDIR", "--allow-read", "--allow-write"], "scripts/test-agent-sync.ts")],
  // 一時ディレクトリに symlink を作るので、read・write はパスを絞れない
  ["scripts/test-pre-push.ts", () =>
    deno(["--allow-run=git,env", "--allow-env=PATH,TMPDIR", "--allow-read", "--allow-write"], "scripts/test-pre-push.ts")],
  ["scripts/test-cleanup-branch.ts", () =>
    deno([
      "--allow-run=git,skills/setup-repo/pr-workflow/cleanup-branch.sh",
      "--allow-env=PATH,TMPDIR",
      `--allow-read=${tmpdir}`,
      `--allow-write=${tmpdir}`,
    ], "scripts/test-cleanup-branch.ts")],
  ["scripts/test-codex-limits.ts", () =>
    deno([
      "--allow-run=bash,skills/setup-repo/pr-workflow/codex-limits.sh",
      "--allow-env=PATH,TMPDIR",
      `--allow-read=${tmpdir}`,
      `--allow-write=${tmpdir}`,
    ], "scripts/test-codex-limits.ts")],
  ["scripts/test-pr.ts", () =>
    deno([
      "--allow-run=bash",
      "--allow-net=127.0.0.1",
      "--allow-env=PR_RUNS,FC_SEED,PATH",
      `--allow-read=${tmpdir}`,
      `--allow-write=${tmpdir}`,
    ], "scripts/test-pr.ts")],
  ["scripts/test-dependabot-automerge.ts", () =>
    deno([
      "--allow-run=deno",
      "--allow-net=127.0.0.1",
      "--allow-env=AUTOMERGE_RUNS,FC_SEED,PATH,TMPDIR,HOME,DENO_DIR",
      `--allow-read=${tmpdir}`,
      `--allow-write=${tmpdir}`,
    ], "scripts/test-dependabot-automerge.ts")],
  ["deno.json の imports", importKeys],
  ["scripts/verify.ts", async () => {
    const ls = await gitFiles([]);
    if (ls.code !== 0) return ls;
    return exec("deno", ["run", "--allow-read=.", "--allow-net=www.schemastore.org", "scripts/verify.ts"], ls.out);
  }],
];

const results = await Promise.all(steps.map(async ([, run]) => {
  const start = performance.now();
  const r = await run().catch((e): Run => ({ code: 1, out: new Uint8Array(), err: enc.encode(`${e instanceof Error ? e.stack : e}\n`) }));
  return { ...r, secs: ((performance.now() - start) / 1000).toFixed(1) };
}));
if (interruption) await interruption;

const write = (w: { writeSync(p: Uint8Array): number }, data: Uint8Array) => {
  for (let i = 0; i < data.length;) i += w.writeSync(data.subarray(i));
};
results.forEach((r, i) => {
  const name = steps[i][0];
  if (r.code === 0) {
    write(Deno.stdout, enc.encode(`== ${name}: 通った (${r.secs} 秒)\n`));
    write(Deno.stdout, r.out);
    write(Deno.stderr, r.err);
  } else {
    write(Deno.stderr, enc.encode(`== ${name}: 落ちた (exit ${r.code}、${r.secs} 秒)\n`));
    write(Deno.stderr, r.out);
    write(Deno.stderr, r.err);
  }
});
const status = Deno.args[0] === "1" || results.some((r) => r.code !== 0) ? 1 : 0;
Deno.exit(status);
