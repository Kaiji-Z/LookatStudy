/**
 * verify-reasoning-effort —— 思考强度方言表的回归套件。
 *
 * 覆盖 shared/reasoning-effort.ts:
 *   - supportsReasoningControl:哪些 provider 家族有开关(UI 门控)
 *   - reasoningPlanFor:自动/不支持 → none;三协议原生 options;表内家族 bodyPatch
 *   - withBodyPatch:请求体 JSON 被补丁;非 JSON 体原样放行;畸形 JSON 不抛
 *
 * 运行:tsx scripts/verify-reasoning-effort.mjs(verify:core 的一员)
 */
import {
  supportsReasoningControl,
  reasoningPlanFor,
  withBodyPatch,
  llmFamilyOf,
} from "../shared/reasoning-effort.ts";

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    console.log(`✓ ${name}`);
    pass++;
  } else {
    console.log(`✗ ${name}`);
    fail++;
  }
}

/* ---- T1 supportsReasoningControl(UI 门控口径) ---- */
check("T1a glm 支持", supportsReasoningControl("glm", "openai-compatible") === true);
check("T1b qwen 支持", supportsReasoningControl("qwen", "openai-compatible") === true);
check("T1c openai 官方支持", supportsReasoningControl("openai", "openai-compatible") === true);
check("T1d deepseek 支持(V4 世代 thinking 参数,2026-09-12 进表)", supportsReasoningControl("deepseek", "openai-compatible") === true);
check("T1e kimi 支持(k2.5+ 混合思考,2026-09-12 进表)", supportsReasoningControl("kimi", "openai-compatible") === true);
check("T1h volcano 支持(豆包 Seed 同 GLM 方言)", supportsReasoningControl("volcano", "openai-compatible") === true);
check("T1i stepfun 支持(reasoning_effort 新世代方言)", supportsReasoningControl("stepfun", "openai-compatible") === true);
check("T1j minimax 支持(思考常开,reasoning_effort 调深度)", supportsReasoningControl("minimax", "openai-compatible") === true);
check("T1k xai 裸 grok-4 不支持(传参报错,门控落 none)", supportsReasoningControl("xai", "openai-compatible", { model: "grok-4" }) === false);
check("T1l xai grok-4.3 支持(门控进 grok-effort 家族)", supportsReasoningControl("xai", "openai-compatible", { model: "grok-4.3" }) === true);
check("T1m custom deepseek 端点按 baseUrl 嗅探支持", supportsReasoningControl("custom-x", "openai-compatible", { baseUrl: "https://api.deepseek.com", model: "deepseek-v4.1-flash" }) === true);
check("T1f anthropic 协议恒支持", supportsReasoningControl("anything", "anthropic") === true);
check("T1g google 协议恒支持", supportsReasoningControl("anything", "google") === true);

/* ---- T2 自动("")与不支持家族 → none ---- */
check("T2a 自动 → none", reasoningPlanFor("glm", "openai-compatible", "").kind === "none");
check("T2b 自动 anthropic → none", reasoningPlanFor("x", "anthropic", "").kind === "none");
check("T2c baidu fast → none(thinking_budget 形状特殊,未进表)", reasoningPlanFor("baidu", "openai-compatible", "fast").kind === "none");
check("T2d minimax deep → bodyPatch(reasoning_effort 调深度)", reasoningPlanFor("minimax", "openai-compatible", "deep").kind === "bodyPatch");

/* ---- T3 原生 providerOptions 协议 ---- */
{
  const p = reasoningPlanFor("openai", "openai-compatible", "fast");
  check("T3a openai fast → reasoningEffort low", p.kind === "providerOptions" && p.options.openai?.reasoningEffort === "low");
}
{
  const p = reasoningPlanFor("openai", "openai-compatible", "deep");
  check("T3b openai deep → reasoningEffort high", p.kind === "providerOptions" && p.options.openai?.reasoningEffort === "high");
}
{
  const p = reasoningPlanFor("any", "anthropic", "fast");
  check("T3c anthropic fast → effort low(思考自适应常开,effort 是唯一安全旋钮)",
    p.kind === "providerOptions" && p.options.anthropic?.effort === "low");
}
{
  const p = reasoningPlanFor("any", "anthropic", "deep");
  check(
    "T3d anthropic deep → effort high(2026-12:手动 budget_tokens 已废弃,4.7+ 直接 400)",
    p.kind === "providerOptions" && p.options.anthropic?.effort === "high"
      && p.options.anthropic?.thinking === undefined,
  );
}
{
  const p = reasoningPlanFor("any", "google", "fast");
  check("T3e google fast → thinkingBudget 0(硬关)", p.kind === "providerOptions" && p.options.google?.thinkingConfig?.thinkingBudget === 0);
}
{
  const p = reasoningPlanFor("any", "google", "deep");
  check("T3f google deep → thinkingBudget -1(动态)", p.kind === "providerOptions" && p.options.google?.thinkingConfig?.thinkingBudget === -1);
}

/* ---- T4 bodyPatch 家族(GLM/Qwen/SiliconCloud) ---- */
{
  const p = reasoningPlanFor("glm", "openai-compatible", "fast");
  const body = { model: "glm-4.6", messages: [] };
  if (p.kind === "bodyPatch") p.patch(body);
  check("T4a glm fast(4.6 混合思考)→ thinking disabled + effort low",
    body.thinking?.type === "disabled" && body.reasoning_effort === "low");
}
{
  // GLM-5.4/5.3/5.3-Flash 强制思考(docs.z.ai:"cannot be disabled")—— fast 只发 effort low
  const p = reasoningPlanFor("glm", "openai-compatible", "fast");
  const body = { model: "glm-5.3-flash" };
  if (p.kind === "bodyPatch") p.patch(body);
  check("T4a-2 glm fast(5.3 强制思考)→ 不发 thinking.disabled,只 effort low",
    body.thinking === undefined && body.reasoning_effort === "low");
  const body54 = { model: "glm-5.4" };
  if (p.kind === "bodyPatch") p.patch(body54);
  check("T4a-3 glm fast(5.4 强制思考)→ 同上", body54.thinking === undefined && body54.reasoning_effort === "low");
}
{
  const p = reasoningPlanFor("glm", "openai-compatible", "deep");
  const body = { model: "glm-5.3" };
  if (p.kind === "bodyPatch") p.patch(body);
  check("T4b glm deep → thinking enabled(5.3 也认 enabled)", body.thinking?.type === "enabled");
  check("T4c glm 是 bodyPatch 而非 options", p.kind === "bodyPatch");
}
{
  const p = reasoningPlanFor("qwen", "openai-compatible", "fast");
  const body = {};
  if (p.kind === "bodyPatch") p.patch(body);
  check("T4d qwen fast → enable_thinking false", body.enable_thinking === false);
}
{
  const p = reasoningPlanFor("siliconcloud", "openai-compatible", "deep");
  const body = {};
  if (p.kind === "bodyPatch") p.patch(body);
  check("T4e siliconcloud deep → enable_thinking true", body.enable_thinking === true);
}
// patch 不覆盖用户/上层已有的其他字段
{
  const p = reasoningPlanFor("glm", "openai-compatible", "deep");
  const body = { model: "glm-4.6", temperature: 0.3 };
  if (p.kind === "bodyPatch") p.patch(body);
  check("T4f patch 保留原有字段", body.model === "glm-4.6" && body.temperature === 0.3);
}

/* ---- T4b 2026-09-12 新进表家族的 bodyPatch 形状 ---- */
{
  // issue #17 回归锁:deepseek thinking 必须是对象(ThinkingOptions struct)。
  // 初版发字符串 "none"/"max" → 端点 serde 400 "expected struct ThinkingOptions"。
  const p = reasoningPlanFor("deepseek", "openai-compatible", "fast");
  const b = {}; p.kind === "bodyPatch" && p.patch(b);
  check("T4b-a deepseek fast → thinking 对象 disabled(非字符串!)", (b.thinking || {}).type === "disabled");
  const pd = reasoningPlanFor("deepseek", "openai-compatible", "deep");
  const bd = {}; pd.kind === "bodyPatch" && pd.patch(bd);
  check("T4b-a2 deepseek deep → thinking 对象 enabled(issue #17 报错原文即 string \"max\")", (bd.thinking || {}).type === "enabled");
  check("T4b-a3 串成 JSON 后仍是对象形状(端点反序列化视角)",
    JSON.stringify(bd.thinking) === '{"type":"enabled"}');
}
{
  // K3 世代不支持 thinking 参数(官方:"移除 K2.x 的 thinking 配置"),改顶层 effort
  const p = reasoningPlanFor("kimi", "openai-compatible", "fast");
  const b = {}; p.kind === "bodyPatch" && p.patch(b);
  check("T4b-b kimi fast → reasoning_effort low(不发 thinking)", b.reasoning_effort === "low" && b.thinking === undefined);
  const pd = reasoningPlanFor("kimi", "openai-compatible", "deep");
  const bd = {}; pd.kind === "bodyPatch" && pd.patch(bd);
  check("T4b-b2 kimi deep → reasoning_effort max(K3 默认档,显式等值)", bd.reasoning_effort === "max" && bd.thinking === undefined);
}
{
  const p = reasoningPlanFor("volcano", "openai-compatible", "fast");
  const b = { model: "doubao-seed-2-1-pro-260915" }; p.kind === "bodyPatch" && p.patch(b);
  check("T4b-c volcano fast(豆包)→ thinking disabled + reasoning_effort low", (b.thinking || {}).type === "disabled" && b.reasoning_effort === "low");
  // 方舟托管的 glm-5-4/glm-5-3 官方标"始终启用思考,不再支持禁用思考"——不发 disabled
  const bg = { model: "glm-5-4-261123" }; p.kind === "bodyPatch" && p.patch(bg);
  check("T4b-c2 volcano fast(托管 GLM-5.4)→ 不发 disabled,只 effort low",
    bg.thinking === undefined && bg.reasoning_effort === "low");
}
{
  const p = reasoningPlanFor("stepfun", "openai-compatible", "deep");
  const b = {}; p.kind === "bodyPatch" && p.patch(b);
  check("T4b-d stepfun deep → reasoning_effort high(三型共同支持档)", b.reasoning_effort === "high" && b.enable_thinking === undefined);
  const pf = reasoningPlanFor("stepfun", "openai-compatible", "fast");
  const bf = {}; pf.kind === "bodyPatch" && pf.patch(bf);
  check("T4b-d2 stepfun fast → reasoning_effort low", bf.reasoning_effort === "low");
}
{
  const p = reasoningPlanFor("minimax", "openai-compatible", "fast");
  const b = {}; p.kind === "bodyPatch" && p.patch(b);
  check("T4b-g minimax fast → reasoning_effort low(M4/M3.1-Flash 强制思考,disabled 会 400)", b.reasoning_effort === "low" && b.thinking === undefined);
  const pd = reasoningPlanFor("minimax", "openai-compatible", "deep");
  const bd = {}; pd.kind === "bodyPatch" && pd.patch(bd);
  check("T4b-g2 minimax deep → reasoning_effort max(默认档,显式等值)", bd.reasoning_effort === "max");
}
{
  const p = reasoningPlanFor("custom-mm", "openai-compatible", "fast", { baseUrl: "https://api.minimax.cn/v1", model: "MiniMax-M4" });
  check("T4b-g3 custom minimax 端点按 baseUrl 嗅探进家族", p.kind === "bodyPatch");
}
{
  const p = reasoningPlanFor("xai", "openai-compatible", "fast", { model: "grok-4.3" });
  const b = {}; p.kind === "bodyPatch" && p.patch(b);
  check("T4b-e grok-4.3 fast → reasoning_effort low", b.reasoning_effort === "low");
}
{
  const p = reasoningPlanFor("xai", "openai-compatible", "fast", { model: "grok-4" });
  check("T4b-f 裸 grok-4 fast → none(门控)", p.kind === "none");
}

/* ---- T5 withBodyPatch(fetch 包装) ---- */
{
  // 正常 JSON body:被补丁后转发
  let seen = null;
  const fake = async (_u, init) => {
    seen = init?.body;
    return new Response("{}");
  };
  const wrapped = withBodyPatch(fake, (b) => {
    b.thinking = { type: "enabled" };
  });
  await wrapped("https://x", { method: "POST", body: JSON.stringify({ model: "m" }) });
  const parsed = JSON.parse(String(seen));
  check("T5a JSON body 补丁生效", parsed.thinking?.type === "enabled" && parsed.model === "m");
}
{
  // 非 JSON body(如 multipart)原样放行
  let seen = "untouched";
  const fake = async (_u, init) => {
    seen = init?.body;
    return new Response("{}");
  };
  const wrapped = withBodyPatch(fake, (b) => {
    b.x = 1;
  });
  await wrapped("https://x", { method: "POST", body: "not-json" });
  check("T5b 非 JSON body 原样放行", seen === "not-json");
}
{
  // 畸形 JSON(以 { 开头但解析失败)不抛、原样发送
  let seen = null;
  const fake = async (_u, init) => {
    seen = init?.body;
    return new Response("{}");
  };
  const wrapped = withBodyPatch(fake, () => {
    throw new Error("should not run");
  });
  await wrapped("https://x", { method: "POST", body: "{broken" });
  check("T5c 畸形 JSON 不抛且原样发送", seen === "{broken");
}
{
  // 无 init/body:照常调用
  const fake = async () => new Response("ok");
  const wrapped = withBodyPatch(fake, () => undefined);
  const res = await wrapped("https://x");
  check("T5d 无 body 请求照常", (await res.text()) === "ok");
}

// ── 家族嗅探:自定义 provider(custom-*)按 baseUrl/模型名认家族 ──
check("T? llmFamilyOf: 预设 id 直通", llmFamilyOf("glm") === "glm" && llmFamilyOf("qwen") === "qwen");
check("T? llmFamilyOf: custom + z.ai 端点 → glm", llmFamilyOf("custom-x", "https://api.z.ai/api/coding/paas/v4", "glm-5.2") === "glm");
check("T? llmFamilyOf: custom + bigmodel 端点 → glm", llmFamilyOf("custom-y", "https://open.bigmodel.cn/api/paas/v4", "任意") === "glm");
check("T? llmFamilyOf: custom + glm 模型名 → glm", llmFamilyOf("custom-z", "https://proxy.example.com/v1", "GLM-4.6") === "glm");
check("T? llmFamilyOf: custom + qwen 模型名 → qwen", llmFamilyOf("custom-w", "https://x.example/v1", "qwen3-max") === "qwen");
check("T? llmFamilyOf: 认不出 → 原 id(降级 none)", llmFamilyOf("custom-?", "https://unknown.example/v1", "mystery-model") === "custom-?");
{
  const plan = reasoningPlanFor("custom-live", "openai-compatible", "fast", {
    baseUrl: "https://api.z.ai/api/coding/paas/v4",
    model: "glm-5.2",
  });
  check("T? custom ZAI + fast → bodyPatch(此前永远 none,思考关不掉)", plan.kind === "bodyPatch");
  if (plan.kind === "bodyPatch") {
    const body = { model: "glm-5.2" };
    plan.patch(body);
    check("T? patch 写入 thinking.type=disabled", JSON.stringify(body.thinking) === JSON.stringify({ type: "disabled" }));
  }
  check("T? 无 hints 的 custom 仍 none(保守)", reasoningPlanFor("custom-live", "openai-compatible", "fast").kind === "none");
}

/* ---- T5 supportsReasoningControl 门控嗅探(v0.12:custom glm-5.3 解禁) ---- */
{
  check("T5a custom 智谱端点 + glm-5.3 → 门控开(此前误禁,芯片点不了)",
    supportsReasoningControl("custom-zai", "openai-compatible", { baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-5.3" }) === true);
  check("T5b custom 无 hints → 门控关(保守)",
    supportsReasoningControl("custom-zai", "openai-compatible") === false);
  check("T5c custom 认不出的端点 → 门控关",
    supportsReasoningControl("custom-x", "openai-compatible", { baseUrl: "https://api.example.com", model: "foo-1" }) === false);
  check("T5d 门控开 = 引擎真的能落地(fast 走 bodyPatch,不是只开芯片)",
    reasoningPlanFor("custom-zai", "openai-compatible", "fast", { baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-5.3" }).kind === "bodyPatch");
  check("T5e anthropic 协议 custom → 门控开(协议直查)",
    supportsReasoningControl("custom-claude", "anthropic", { baseUrl: "https://x" }) === true);
}

/* ---- T6 引擎接线:glm-codingplan/custom 的 hints 必须真传到 reasoningPlanFor ----
 * 背景(2026-08-18):UI 门控修了嗅探,但 agent-engine 调 reasoningPlanFor 时没传 hints,
 * glm-codingplan 预设(id≠"glm"不在方言表)和一切 custom-* 的 fast 全部静默降级 none
 * —— 用户开了快速思考,glm-5.3 仍思考 9187 字。纯函数(T5d)只证明"传了 hints 就能落地",
 * 拦不住调用点丢 hints,所以这里加一道源码级接线守卫。 */
{
  const plan = reasoningPlanFor("glm-codingplan", "openai-compatible", "fast", {
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    model: "glm-5.3",
  });
  check("T6a glm-codingplan 预设 + hints + fast → bodyPatch(id 不在表,靠 baseUrl 嗅探)", plan.kind === "bodyPatch");
  check("T6b glm-codingplan 无 hints → none(旧缺口的行为,证明 hints 是唯一变量)",
    reasoningPlanFor("glm-codingplan", "openai-compatible", "fast").kind === "none");
  check("T6c deep 也走嗅探",
    reasoningPlanFor("glm-codingplan", "openai-compatible", "deep", { baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4", model: "glm-5.3" }).kind === "bodyPatch");
  {
    const fs = await import("node:fs");
    const src = fs.readFileSync(new URL("../src/main/services/agent/agent-engine.ts", import.meta.url), "utf8");
    const m = src.match(/reasoningPlanFor\(([^)]*)\)/s);
    check("T6d 引擎调用点传了 baseUrl hints(接线守卫,丢了这里红)",
      !!m && m[1].includes("baseUrl: llm.provider.baseUrl") && m[1].includes("model: llm.model"));
  }
}

console.log(fail === 0 ? `\nALL PASS (${pass})` : `\nFAIL (${fail}/${pass + fail})`);
process.exit(fail === 0 ? 0 : 1);
