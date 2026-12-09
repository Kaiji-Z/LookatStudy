/**
 * 思考强度映射(纯函数) —— "fast/deep" 偏好如何落到具体 provider 的请求参数。
 *
 * 现实:reasoning 控制没有跨厂商标准 —— GLM 走 body.thinking.type,Qwen 走
 * body.enable_thinking,OpenAI 走 reasoning_effort,Anthropic/Google 走各自的
 * providerOptions。本模块是这张"方言表"的单一真源:
 *   - UI 门控: supportsReasoningControl() 决定芯条是否可用
 *   - 引擎落地: reasoningPlanFor() 产出 none | providerOptions | bodyPatch 三种计划
 *
 * 原则:自动("")= 零干预;不支持的家族 = none(宁可不生效,不瞎发参数吃 400)。
 */
import type { ReasoningEffortSetting } from "./types";

/** 三协议 id(与 ProviderPreset.protocol / CustomProvider.protocol 一致)。 */
export type LlmProtocol = "openai-compatible" | "anthropic" | "google";

/** openai-compatible 里的"家族"(按 preset id 判定)→ 请求体注入键。
 * 不在表内 = 该家族没有(可靠的)思考开关,自动降级 none。 */
const BODY_PATCH_FAMILIES: Record<
  string,
  { fast: (b: Record<string, unknown>) => void; deep: (b: Record<string, unknown>) => void }
> = {
  // 智谱 GLM(含 CodingPlan 端点同款 API):thinking.type
  // 2026-12 起注意:GLM-5.4 / GLM-5.3 / GLM-5.3-Flash(docs.z.ai thinking-mode
  // 原文:"use forced thinking and cannot be disabled";火山方舟同款表格再次确证)
  // 是强制思考,thinking.type 只支持 enabled —— 给它们发 disabled 有 400 风险,
  // fast 只发 reasoning_effort=low(思考与正文共享输出额度:默认强度会把预算全
  // 用来思考,实测 32K 池想了 6min+ 零正文;8K 池挤掉 JSON —— low 让思考短、
  // 正文放得下)。4.7 及更老的默认思考/混合思考模型仍认 disabled,照发省思考费。
  glm: {
    fast: (b) => {
      b.reasoning_effort = "low";
      if (typeof b.model === "string" && !/^glm-5\.[34]\b/.test(b.model)) {
        b.thinking = { type: "disabled" };
      }
    },
    deep: (b) => {
      b.thinking = { type: "enabled" };
    },
  },
  // 阿里 Qwen(DashScope 兼容模式):enable_thinking
  qwen: {
    fast: (b) => {
      b.enable_thinking = false;
    },
    deep: (b) => {
      b.enable_thinking = true;
    },
  },
  // SiliconCloud:托管 Qwen/GLM 等,同样认 enable_thinking(部分模型忽略,无害)
  siliconcloud: {
    fast: (b) => {
      b.enable_thinking = false;
    },
    deep: (b) => {
      b.enable_thinking = true;
    },
  },

  // 以下五家 2026-09-12 进表(官方文档核对;除 GLM 外无 key 未实测端点,行为以文档为准):
  // DeepSeek V4 世代:thinking 对象参数 {"type":"enabled"|"disabled"}(与 GLM 同款方言)。
  // 2026-09-21 修 issue #17:初版误发字符串 "none"/"max",端点 serde 反序列化 400
  // ("expected struct ThinkingOptions")——官方文档示例即 {"type":"enabled"},effort
  // 级别是另一个参数 reasoning_effort(字符串),不叠发(无 key 仍未实测端点)。
  deepseek: {
    fast: (b) => {
      b.thinking = { type: "disabled" };
    },
    deep: (b) => {
      b.thinking = { type: "enabled" };
    },
  },
  // Moonshot Kimi:K3 世代(k3.1-pro/k3)不支持 thinking 参数且始终推理
  // (官方文档:"从 K2.x 迁移时,移除 K2.x 的 thinking 配置"),改走顶层
  // reasoning_effort low/high/max(默认 max —— fast=low 才是真省,deep 显式 max
  // 与默认一致)。K2 系列 2026-12 底下线,不再为其保留 thinking 方言。
  kimi: {
    fast: (b) => {
      b.reasoning_effort = "low";
    },
    deep: (b) => {
      b.reasoning_effort = "max";
    },
  },
  // 火山方舟豆包 Seed:与 GLM 同款方言(thinking.type + reasoning_effort,官方深度思考文档)。
  // 注意方舟也托管 GLM:glm-5-4-261123 / glm-5-3-flash-260828 官方标"始终启用思考,
  // 不再支持禁用思考"(深度思考文档模型支持表)——不给这两型发 disabled(同 GLM 门控)。
  volcano: {
    fast: (b) => {
      b.reasoning_effort = "low";
      if (typeof b.model === "string" && !/^glm-5-[34]\b/.test(b.model)) {
        b.thinking = { type: "disabled" };
      }
    },
    deep: (b) => {
      b.thinking = { type: "enabled" };
    },
  },
  // 阶跃 Step:2026-12 世代(step-5 / step-3.7-flash / step-3.5-flash)思考深度统一走
  // 顶层 reasoning_effort(官方推理文档;enable_thinking 布尔已不在新文档参数表)。
  // 档位各家不一:step-5 支持到 max,3.7-flash 到 high,3.5-flash 只有 low/high
  // —— deep 取三型共同支持的 high(宁保守不赌单模型独占档)。
  stepfun: {
    fast: (b) => {
      b.reasoning_effort = "low";
    },
    deep: (b) => {
      b.reasoning_effort = "high";
    },
  },
  // MiniMax:M4 / M3.1-Flash 强制思考(thinking.type=disabled 直接 400,官方 API 参考
  // 原文),深度调节走顶层 reasoning_effort low/medium/high/xhigh/max(默认 max;
  // M3 不支持调节,该字段被忽略 —— 无害)。
  minimax: {
    fast: (b) => {
      b.reasoning_effort = "low";
    },
    deep: (b) => {
      b.reasoning_effort = "max";
    },
  },
  // xAI Grok:reasoning_effort(grok-4.3 none/low/medium/high 默认 high,4.5/4.6 支持;
  // 裸 grok-4 传参报错 → 家族判定按模型门控,进不了表就落 none)。
  "grok-effort": {
    fast: (b) => {
      b.reasoning_effort = "low";
    },
    deep: (b) => {
      b.reasoning_effort = "high";
    },
  },};

/** OpenAI 官方(preset id "openai"):原生 reasoningEffort。 */
const OPENAI_EFFORT: Record<"fast" | "deep", "low" | "high"> = { fast: "low", deep: "high" };

/** 落地计划。providerOptions 交给 streamText 原生透传;bodyPatch 改写请求体 JSON。 */
export type ReasoningPlan =
  | { kind: "none" }
  | { kind: "providerOptions"; options: Record<string, Record<string, ReasoningJsonValue>> }
  | { kind: "bodyPatch"; patch: (body: Record<string, unknown>) => void };

/** 结构化 JSON 值(AI SDK providerOptions 的元素类型;shared 侧自持定义,不 import "ai")。 */
export type ReasoningJsonValue = string | number | boolean | null | ReasoningJsonValue[] | { [k: string]: ReasoningJsonValue };

/**
 * provider 家族判定:预设 id 直接命中;**自定义 provider(custom-\*)按 baseUrl/模型名嗅探**。
 * 用户主力是自定义 provider(智谱一家就有 4 个端点),预设 id 查表对它们永远落空
 * → 思考开关静默失效(实测:custom ZAI CodingPlan + glm-5.2,thinking 关不掉,
 * 结构设计 JSON 被 7k+ 思考 token 挤出 8192 上限,二分到 20 文件仍截断)。
 * 嗅探保守:认不出返回原 id(降级 none,宁可不生效不瞎发参数吃 400)。
 */
export function llmFamilyOf(providerId: string, baseUrl?: string, model?: string): string {
  if (providerId === "openai" || providerId in BODY_PATCH_FAMILIES) return providerId;
  const url = (baseUrl ?? "").toLowerCase();
  const m = (model ?? "").toLowerCase();
  // 智谱:bigmodel.cn / z.ai 端点(CodingPlan 同款 API),或 glm 前缀模型
  if (url.includes("bigmodel.cn") || url.includes("z.ai") || m.startsWith("glm")) return "glm";
  // 阿里:DashScope 端点或 qwen 前缀模型
  if (url.includes("dashscope") || m.startsWith("qwen")) return "qwen";
  // SiliconCloud 托管端点
  if (url.includes("siliconflow")) return "siliconcloud";
  // DeepSeek 官方端点或 deepseek 前缀模型(V4 世代起认 thinking 参数)
  if (url.includes("deepseek") || m.startsWith("deepseek-")) return "deepseek";
  // Moonshot Kimi 端点或 kimi 前缀模型
  if (url.includes("moonshot") || m.startsWith("kimi-")) return "kimi";
  // 火山方舟端点或 doubao 前缀模型
  if (url.includes("volces.com") || m.startsWith("doubao-")) return "volcano";
  // 阶跃端点或 step 前缀模型
  if (url.includes("stepfun") || m.startsWith("step-")) return "stepfun";
  // MiniMax 官方端点或 minimax 前缀模型(思考常开,effort 调深度)
  if (url.includes("minimax") || m.startsWith("minimax-")) return "minimax";
  // xAI Grok:按模型门控 —— grok-3-mini 与 grok-4.3+/4.2x 认 reasoning_effort,
  // 裸 grok-4 / grok-3 传参报错,返回原 id 落 none(宁可不生效不瞎发参数)
  if (url.includes("x.ai") || m.startsWith("grok-")) {
    if (/^(grok-3-mini|grok-4\.(?:[3-9]|\d{2,}))/.test(m)) return "grok-effort";
    return providerId;
  }
  return providerId;
}

/** 该 provider 是否支持思考强度控制(不支持的:芯片禁用 + tooltip 说明)。
 * 与 reasoningPlanFor 同一判定口径:preset 直查;custom-* 按 baseUrl/模型名嗅探
 * (custom 智谱端点 + glm-5.3 这类必须能过门控,否则引擎明明支持、UI 却把芯片禁用了)。 */
export function supportsReasoningControl(
  providerId: string,
  protocol: LlmProtocol,
  hints?: { baseUrl?: string; model?: string },
): boolean {
  if (protocol === "anthropic" || protocol === "google") return true;
  if (providerId === "openai" || providerId in BODY_PATCH_FAMILIES) return true;
  return llmFamilyOf(providerId, hints?.baseUrl, hints?.model) in BODY_PATCH_FAMILIES;
}

/**
 * 产出落地计划。effort 为空(自动)或家族不支持 → none。
 * anthropic: fast=effort low / deep=effort high(现役模型思考自适应常开,effort 是
 *   唯一安全旋钮;2026-12 起手动 budget_tokens 已废弃且 4.7+ 直接 400);
 * google: fast=thinkingBudget 0(硬关),deep=-1(动态)。
 */
export function reasoningPlanFor(
  providerId: string,
  protocol: LlmProtocol,
  effort: ReasoningEffortSetting,
  hints?: { baseUrl?: string; model?: string },
): ReasoningPlan {
  if (!effort) return { kind: "none" };
  if (protocol === "anthropic") {
    // 2026-12:手动 extended thinking(thinking.type=enabled+budget_tokens)已废弃,
    // Claude 4.7+ 的现役模型直接 400(docs.anthropic.com Extended thinking 页原文);
    // 现役四型思考自适应常开,disabled 也全 400 —— 唯一安全旋钮是 output_config.effort
    // (SDK providerOptions.anthropic.effort 原生透传)。low=最少思考;high=官方文档
    // 点名的多数模型默认档,max/xhigh 各模型可用性不一,不赌。
    return {
      kind: "providerOptions",
      options: { anthropic: { effort: effort === "fast" ? "low" : "high" } },
    };
  }
  if (protocol === "google") {
    return {
      kind: "providerOptions",
      options: { google: { thinkingConfig: { thinkingBudget: effort === "fast" ? 0 : -1 } } },
    };
  }
  // openai-compatible:OpenAI 官方走原生 reasoningEffort;表内家族走请求体注入
  if (providerId === "openai") {
    return {
      kind: "providerOptions",
      options: { openai: { reasoningEffort: OPENAI_EFFORT[effort] } },
    };
  }
  const family = BODY_PATCH_FAMILIES[llmFamilyOf(providerId, hints?.baseUrl, hints?.model)];
  if (!family) return { kind: "none" };
  return { kind: "bodyPatch", patch: family[effort] };
}

/**
 * 给 fetch 包一层"请求体补丁":解析 JSON body → patch → 重写。
 * 解析失败/非字符串 body 原样放行(补丁是尽力而为,不是硬约束)。
 */
export function withBodyPatch(
  baseFetch: typeof fetch,
  patch: (body: Record<string, unknown>) => void,
): typeof fetch {
  return async (input, init) => {
    if (init?.body && typeof init.body === "string" && init.body.startsWith("{")) {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        patch(body);
        init = { ...init, body: JSON.stringify(body) };
      } catch {
        /* 非 JSON/畸形体:不动,照发 */
      }
    }
    return baseFetch(input, init);
  };
}
