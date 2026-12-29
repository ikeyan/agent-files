-- 問い (下流の .agent-sync/answers.yaml が答える。既定値は持たない):
--   dependabot_automerge_ci_workflows   PR で走る CI の workflow の名前の列 (1 件以上)。workflow_run の起動と、必須の workflow と、merge の後に workflow_dispatch で起こし直す workflow に使う。
--   dependabot_automerge_cooldown_days  cooldown の日数 (1〜3650 の整数)。
--   dependabot_automerge_exclude        自動 merge しない依存の名前の列 (0 件でよい)。
-- agent_sync_sha は sync.sh が渡す (上流を固定した sha)。呼び出す再利用ワークフローを同じ sha で固定する。
-- 値は YAML にそのまま書くので、YAML の構文に触れない文字だけを通す。
local context = Context.new()
-- 問いの文言は、答えが無いときの archetect の失敗 (no answer or default for '…') にそのまま出る。agent_sync_sha を渡さない古い sync.sh で描画したときに、直し方が読めるようにする。
context:prompt_text("agent-files の sha (sync.sh が渡す。無いと言われたら .agent-sync/sync.sh が古い: この部品の行を外して sha の更新だけを先に当てる):", "agent_sync_sha")
context:prompt_list("PR で走る CI の workflow の名前:", "dependabot_automerge_ci_workflows")
context:prompt_int("cooldown の日数:", "dependabot_automerge_cooldown_days")
context:prompt_list("自動 merge しない依存の名前:", "dependabot_automerge_exclude")

local function check(key, ok)
  if not ok then
    error("dependabot-automerge: answers の " .. key .. " が定義域の外 (components/dependabot-automerge/archetype.lua の先頭)")
  end
end
local function all(key, pattern, min)
  local list = context:get(key)
  check(key, type(list) == "table" and #list >= min)
  for _, v in ipairs(list) do
    check(key, type(v) == "string" and v:match(pattern) ~= nil)
  end
end
check("agent_sync_sha", tostring(context:get("agent_sync_sha")):match("^[0-9a-f]+$") ~= nil and #tostring(context:get("agent_sync_sha")) == 40)
all("dependabot_automerge_ci_workflows", "^[%w._-][%w ._-]*$", 1)
all("dependabot_automerge_exclude", "^[%w@._-][%w@/._-]*$", 0)
local days = context:get("dependabot_automerge_cooldown_days")
check("dependabot_automerge_cooldown_days", math.type(days) == "integer" and days >= 1 and days <= 3650)

directory.render("content", context, { if_exists = Existing.Error })
return context
