/**
 * LLM Provider 预设 —— 纯数据，零依赖。
 *
 * 数据来源(2026-12-09 全量刷新,模型 id 一律以一手源为准):
 *   - 智谱 GLM:z.ai coding /models 端点实测(真 key,13 型)+ docs.bigmodel.cn 模型概览/API 定价
 *     + docs.z.ai GLM-5.4 指南与价格页;
 *   - DeepSeek/Kimi/通义/硅基流动/豆包/MiniMax/阶跃/百川:各家官方模型列表与价格页
 *     (api-docs.deepseek.com、platform.kimi.com、help.aliyun.com、siliconflow.cn/pricing、
 *     方舟模型列表+模型价格、platform.minimaxi.com、platform.stepfun.com、百川文档站接口规格);
 *   - 百度千帆:官方模型列表 + 模型服务计费页;
 *   - OpenAI/Anthropic/Google/xAI/Groq/Together/Mistral:官方 Models & Pricing 页;
 *   - OpenRouter:/models 公开端点实时返回(476 型)。
 *   models.dev 与 OpenRouter 只做交叉核对,不当模型 id 的依据。
 * 价格口径:每百万 token USD。美元计价的端点取官方美元标价;人民币计价的端点取官方
 *   人民币标价 ÷ 6.69 折算的参考价(量级参考,不随汇率微动重刷);分时/分档计价取
 *   覆盖时段更长的档位。contextWindow=null 诚实未知(用量表显示未知)。
 *
 * GLM 特殊处理: 智谱有 3 个不同端点（标准/CodingPlan/Anthropic兼容），
 * 每个端点是独立的 provider 预设（因为 baseUrl 和 key 可能不同）。
 *
 * ModelOption 扩展字段（忠于 LobeChat + OpenRouter schema）:
 *   - pricing: 输入/输出价格（每百万 token，USD）
 *   - capabilities: chat/reasoning/tools/vision
 *   - inputModalities: text/image/audio
 *
 * capabilities 里的 "reasoning" 不只是徽标:EffortPicker 按 reasoning===false 禁用"深度"
 * 思考档,漏标会让支持思考的模型选不了深度档 —— 官方声明支持思考/推理的模型都要标上。
 */

export type ProviderProtocol = "openai-compatible" | "anthropic" | "google";

export interface ModelPricing {
  /** 每百万 token 输入价格（USD），null=未知 */
  input: number | null;
  /** 每百万 token 输出价格（USD），null=未知 */
  output: number | null;
}

export interface ModelOption {
  id: string;
  label: string;
  contextWindow: number | null;
  free?: boolean;
  capabilities?: string[];
  inputModalities?: string[];
  pricing?: ModelPricing;
}

export interface ProviderPreset {
  id: string;
  label: string;
  protocol: ProviderProtocol;
  baseUrl?: string;
  defaultModel: string;
  models: ModelOption[];
  apiKeySetting: string;
  keyUrl: string;
  docsUrl?: string;
  note?: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  // ================================================================
  // 智谱 GLM — 标准按量计费端点(清单 = z.ai coding /models 实测 ∩ bigmodel 模型概览)
  // ================================================================
  {
    id: "glm",
    label: "智谱 GLM（标准 API）",
    protocol: "openai-compatible",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-5.3-flash",
    models: [
      { id: "glm-5.4", label: "GLM-5.4（旗舰 · 多模态 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.2, output: 4.18 } },
      { id: "glm-5.3", label: "GLM-5.3（上代旗舰 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 1.2, output: 4.18 } },
      { id: "glm-5.3-flash", label: "GLM-5.3-Flash（快速 · 支持看图 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.12, output: 0.42 } },
      { id: "glm-5.3-flashx", label: "GLM-5.3-FlashX（更快 · 支持看图 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.3, output: 1.05 } },
      { id: "glm-5.2", label: "GLM-5.2（1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 1.2, output: 4.18 } },
      { id: "glm-5", label: "GLM-5（200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.6, output: 2.69 } },
      { id: "glm-5-turbo", label: "GLM-5-Turbo（200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.75, output: 3.29 } },
      { id: "glm-4.7", label: "GLM-4.7（均衡 · 200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.3, output: 1.2 } },
      { id: "glm-4.5-air", label: "GLM-4.5-Air（轻量便宜 · 128K上下文）", contextWindow: 128000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.12, output: 0.3 } },
      { id: "glm-4.7-flash", label: "GLM-4.7-Flash（免费 · 200K上下文）", contextWindow: 200000, free: true, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0, output: 0 } },
    ],
    apiKeySetting: "glm_api_key",
    keyUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys",
    docsUrl: "https://docs.bigmodel.cn/",
    note: "国内推荐 · 按量计费 · 有免费额度",
  },
  // ================================================================
  // 智谱 GLM — CodingPlan 订阅端点（性价比最高;清单 = coding /models 实测）
  // ================================================================
  {
    id: "glm-codingplan",
    label: "智谱 GLM（CodingPlan 订阅）",
    protocol: "openai-compatible",
    baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    defaultModel: "glm-5.3",
    models: [
      { id: "glm-5.4", label: "GLM-5.4（旗舰 · 支持看图 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"] },
      { id: "glm-5.3", label: "GLM-5.3（旗舰 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-5.3-flash", label: "GLM-5.3-Flash（快速 · 支持看图 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"] },
      { id: "glm-5.3-flashx", label: "GLM-5.3-FlashX（更快 · 支持看图 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"] },
      { id: "glm-5.2", label: "GLM-5.2（上代旗舰 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-5.1", label: "GLM-5.1（200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-5", label: "GLM-5（200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-5-turbo", label: "GLM-5-Turbo（200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-4.7", label: "GLM-4.7（200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-4.6", label: "GLM-4.6（编码强 · 200K上下文）", contextWindow: 200000, capabilities: ["chat", "reasoning", "tools"] },
      { id: "glm-4.5-air", label: "GLM-4.5-Air（轻量 · 128K上下文）", contextWindow: 128000, capabilities: ["chat", "reasoning", "tools"] },
    ],
    apiKeySetting: "glm_codingplan_key",
    keyUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys",
    docsUrl: "https://docs.bigmodel.cn/cn/coding-plan/quick-start",
    note: "🚀 CodingPlan 订阅 · 性价比最高 · 需 CodingPlan key",
  },
  // ================================================================
  // DeepSeek — 官方定价页仅两型:deepseek-flash(=V4.1-Flash-1017)与 deepseek-v4-pro;
  // 旧名 deepseek-v4-flash / vision-exp 已退役(请求转由 Flash-1017 服务);
  // thinking 参数 {"type":"enabled"|"disabled"}(默认开),effort 另走 reasoning_effort
  // ================================================================
  {
    id: "deepseek",
    label: "DeepSeek",
    protocol: "openai-compatible",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-flash",
    models: [
      { id: "deepseek-flash", label: "DeepSeek Flash（推荐 · V4.1-Flash-1017 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.15, output: 0.6 } },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro（旗舰 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.66, output: 1.98 } },
    ],
    apiKeySetting: "deepseek_api_key",
    keyUrl: "https://platform.deepseek.com/api_keys",
    docsUrl: "https://api-docs.deepseek.com/",
    note: "国内 · 推理强 · Flash 支持看图 · 分时计价(工作日高峰时段翻倍)",
  },
  // ================================================================
  // Moonshot Kimi — K3 系列(k3.1-pro 旗舰/k3 上代,均 1M·看图,始终推理);
  // K2 系列 2026-12 底全面下线,不再收录
  // ================================================================
  {
    id: "kimi",
    label: "Moonshot Kimi",
    protocol: "openai-compatible",
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "kimi-k3.1-pro",
    models: [
      { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro（旗舰 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.94, output: 10.16 } },
      { id: "kimi-k3.1-pro-highspeed", label: "Kimi K3.1 Pro 高速版（2~3 倍速度 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 3.89, output: 20.33 } },
      { id: "kimi-k3", label: "Kimi K3（上代旗舰 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 2.99, output: 14.95 } },
    ],
    apiKeySetting: "kimi_api_key",
    keyUrl: "https://platform.kimi.com/console/api-keys",
    docsUrl: "https://platform.kimi.com/docs/",
    note: "国内 · 超长上下文",
  },
  // ================================================================
  // 通义千问 Qwen（阿里云百炼）— qwen4-max / qwen3.7-plus / qwen3.8-flash
  // (百炼"选择模型"页当前主推三件套,全系多模态 1M);qwen3.5 世代已被跳过两代
  // ================================================================
  {
    id: "qwen",
    label: "通义千问 Qwen",
    protocol: "openai-compatible",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen3.7-plus",
    models: [
      { id: "qwen4-max", label: "Qwen4 Max（旗舰 · 多模态 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.49, output: 4.48 } },
      { id: "qwen3.7-plus", label: "Qwen3.7 Plus（均衡 · 1M上下文 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.3, output: 1.2 } },
      { id: "qwen3.8-flash", label: "Qwen3.8 Flash（快/便宜 · 1M上下文 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.12, output: 0.4 } },
    ],
    apiKeySetting: "qwen_api_key",
    keyUrl: "https://dashscope.console.aliyun.com/apiKey",
    docsUrl: "https://help.aliyun.com/zh/model-studio/",
    note: "国内 · 阿里云百炼",
  },
  // ================================================================
  // SiliconCloud 硅基流动（聚合平台;模型名随上游滚动,以控制台列表为准）
  // ================================================================
  {
    id: "siliconcloud",
    label: "SiliconCloud 硅基流动",
    protocol: "openai-compatible",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "zai-org/GLM-5.3-Flash",
    models: [
      { id: "zai-org/GLM-5.3-Flash", label: "GLM-5.3-Flash（推荐 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.12, output: 0.42 } },
      { id: "deepseek-ai/DeepSeek-V4.1-Flash", label: "DeepSeek V4.1 Flash（1M上下文 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.3, output: 1.2 } },
      { id: "Qwen/Qwen3.8-27B", label: "Qwen3.8 27B（开源 · 256K上下文 · 支持看图）", contextWindow: 262144, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.45, output: 1.79 } },
      { id: "zai-org/GLM-5.3", label: "GLM-5.3（旗舰 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 1.2, output: 4.18 } },
    ],
    apiKeySetting: "siliconcloud_api_key",
    keyUrl: "https://cloud.siliconflow.cn/account/ak",
    docsUrl: "https://docs.siliconflow.cn/",
    note: "聚合平台 · 模型随上游滚动,以控制台列表为准",
  },
  // ================================================================
  // OpenRouter（国际聚合,应用内另有全量自动发现;此为常驻精选）
  // ================================================================
  {
    id: "openrouter",
    label: "OpenRouter（国际聚合）",
    protocol: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "z-ai/glm-5.3-flash",
    models: [
      { id: "z-ai/glm-5.4", label: "GLM-5.4（旗舰 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.4, output: 4.4 } },
      { id: "z-ai/glm-5.3-flash", label: "GLM-5.3-Flash（便宜 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.04, output: 0.18 } },
      { id: "openai/gpt-6-luna", label: "GPT-6 Luna（便宜 · 支持看图）", contextWindow: 1050000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.1, output: 0.5 } },
      { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5（快 · 便宜 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.1, output: 0.5 } },
      { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash（快 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.83, output: 4.13 } },
      { id: "deepseek/deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017（便宜 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.02, output: 0.2 } },
    ],
    apiKeySetting: "openrouter_api_key",
    keyUrl: "https://openrouter.ai/keys",
    docsUrl: "https://openrouter.ai/docs",
    note: "国际聚合 · 应用内可发现全部 450+ 模型 · 需海外网络",
  },
  // ================================================================
  // OpenAI — GPT-6 世代(id/价格取自官方 Pricing 页,1,050K 上下文)
  // ================================================================
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6-luna",
    models: [
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra（旗舰 · 支持看图）", contextWindow: 1050000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 8, output: 40 } },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol（均衡 · 支持看图）", contextWindow: 1050000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 2, output: 10 } },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra（中档 · 支持看图）", contextWindow: 1050000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1, output: 5 } },
      { id: "gpt-6-luna", label: "GPT-6 Luna（便宜 · 支持看图）", contextWindow: 1050000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.1, output: 0.5 } },
    ],
    apiKeySetting: "openai_api_key",
    keyUrl: "https://platform.openai.com/api-keys",
    docsUrl: "https://platform.openai.com/docs",
    note: "需海外网络",
  },
  // ================================================================
  // Anthropic Claude — 现役四型(fable 5.2 旗舰/opus 5.5/sonnet 5.5/haiku 5.5;均 1M·看图)
  // ================================================================
  {
    id: "anthropic",
    label: "Anthropic Claude",
    protocol: "anthropic",
    defaultModel: "claude-sonnet-5-5",
    models: [
      { id: "claude-fable-5-2", label: "Claude Fable 5.2（旗舰 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 8, output: 40 } },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5（强 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 4, output: 20 } },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5（均衡 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 2, output: 10 } },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5（快 · 便宜 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.1, output: 0.5 } },
    ],
    apiKeySetting: "anthropic_api_key",
    keyUrl: "https://console.anthropic.com/settings/keys",
    docsUrl: "https://docs.anthropic.com/",
    note: "需海外网络 · 1M 长上下文",
  },
  // ================================================================
  // Google Gemini — Gemini 4 三型(carbon 旗舰推理/neon/hydrogen)+ 上代 3.8 Flash;
  // gemini-3.7-flash 已弃用(请求自动路由到 3.8 Flash),不再单列
  // ================================================================
  {
    id: "google",
    label: "Google Gemini",
    protocol: "google",
    defaultModel: "gemini-3.8-flash",
    models: [
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon（旗舰推理 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 4, output: 20 } },
      { id: "gemini-4-neon", label: "Gemini 4 Neon（前沿 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 3, output: 15 } },
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen（Gemini 4 主力 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.5, output: 7.5 } },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash（快 · 便宜 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.75, output: 3.75 } },
    ],
    apiKeySetting: "google_api_key",
    keyUrl: "https://aistudio.google.com/app/apikey",
    docsUrl: "https://ai.google.dev/docs",
    note: "需海外网络 · 超长上下文",
  },
  // ================================================================
  // Groq — Llama 4 已从官方目录下架;现役生产模型为 GPT-OSS 120B/20B(128K,纯文本),
  // Qwen3.8 27B(预览,看图)
  // ================================================================
  {
    id: "groq",
    label: "Groq",
    protocol: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    models: [
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B（推荐 · 128K上下文）", contextWindow: 131072, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.33, output: 0.71 } },
      { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B（最快 · 128K上下文）", contextWindow: 131072, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.17, output: 0.36 } },
      { id: "qwen/qwen3.8-27b", label: "Qwen3.8 27B（预览 · 支持看图 · 128K上下文）", contextWindow: 131072, capabilities: ["chat", "reasoning", "vision"], pricing: { input: 0.8, output: 4 } },
    ],
    apiKeySetting: "groq_api_key",
    keyUrl: "https://console.groq.com/keys",
    docsUrl: "https://console.groq.com/docs/models",
    note: "超快推理 · 免费额度",
  },
  // ================================================================
  // Together AI — 开源模型托管(Llama 4 已从 Serverless 目录下架;现役开源/第三方模型)
  // ================================================================
  {
    id: "together",
    label: "Together AI",
    protocol: "openai-compatible",
    baseUrl: "https://api.together.xyz/v1",
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    models: [
      { id: "deepseek-ai/DeepSeek-V4.1-Flash", label: "DeepSeek V4.1 Flash（推荐 · 1M上下文 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.3, output: 1.2 } },
      { id: "zai-org/GLM-5.3-Flash", label: "GLM-5.3-Flash（便宜 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.15, output: 0.5 } },
      { id: "Qwen/Qwen3.8-Flash", label: "Qwen3.8 Flash（快/便宜 · 1M上下文 · 支持看图）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.15, output: 0.47 } },
      { id: "moonshotai/Kimi-K3.1-Pro", label: "Kimi K3.1 Pro（强 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 2, output: 10 } },
    ],
    apiKeySetting: "together_api_key",
    keyUrl: "https://api.together.ai/settings/api-keys",
    docsUrl: "https://docs.together.ai/",
    note: "开源模型托管 · 海外 · 清单取自官方 Serverless 目录",
  },
  // ================================================================
  // Mistral AI — Mistral Large 4(旗舰,1M)/ Small 4(快);
  // mistral-medium-3-5 与 mistral-large-2512 已弃用(2027-04-30 退役)
  // ================================================================
  {
    id: "mistral",
    label: "Mistral AI",
    protocol: "openai-compatible",
    baseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-large-4",
    models: [
      { id: "mistral-large-4", label: "Mistral Large 4（旗舰 · 1M上下文 · 支持看图）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.7, output: 2.1 } },
      { id: "mistral-small-2603", label: "Mistral Small 4（快/便宜 · 支持看图）", contextWindow: 262144, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.15, output: 0.6 } },
    ],
    apiKeySetting: "mistral_api_key",
    keyUrl: "https://console.mistral.ai/api-keys",
    docsUrl: "https://docs.mistral.ai/",
    note: "欧洲 · 海外",
  },
  // ================================================================
  // xAI Grok — 4.x 世代(4.7 旗舰/4.6/4.3/4.20 认 reasoning_effort;裸 grok-4 传参报错已避开)
  // ================================================================
  {
    id: "xai",
    label: "xAI Grok",
    protocol: "openai-compatible",
    baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-4.3",
    models: [
      { id: "grok-4.7", label: "Grok 4.7（旗舰 · 看图 · 500K上下文）", contextWindow: 500000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 2, output: 6 } },
      { id: "grok-4.6", label: "Grok 4.6（上代旗舰 · 看图）", contextWindow: 500000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 2, output: 6 } },
      { id: "grok-4.3", label: "Grok 4.3（1M上下文 · 性价比）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.25, output: 2.5 } },
      { id: "grok-4.20", label: "Grok 4.20（2M超长上下文）", contextWindow: 2000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.25, output: 2.5 } },
    ],
    apiKeySetting: "xai_api_key",
    keyUrl: "https://console.x.ai/",
    docsUrl: "https://docs.x.ai/",
    note: "海外 · 实时信息",
  },
  // ================================================================
  // 火山引擎豆包 — Seed 2.1 世代(深度思考默认开;thinking.type+reasoning_effort 方言);
  // Seed 2.0 Pro(260215)官方标"即将下线"
  // ================================================================
  {
    id: "volcano",
    label: "火山引擎豆包",
    protocol: "openai-compatible",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seed-2-1-pro-260915",
    models: [
      { id: "doubao-seed-2-1-pro-260915", label: "Doubao Seed 2.1 Pro（旗舰 · 深度思考 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.9, output: 4.48 } },
      { id: "doubao-seed-2-1-lite-260915", label: "Doubao Seed 2.1 Lite（轻量 · 支持看图 · 1M上下文）", contextWindow: 1048576, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.12, output: 0.4 } },
      { id: "doubao-seed-2-1-turbo-260628", label: "Doubao Seed 2.1 Turbo（256K上下文 · 支持看图）", contextWindow: 262144, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.45, output: 2.24 } },
    ],
    apiKeySetting: "volcano_api_key",
    keyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    docsUrl: "https://www.volcengine.com/docs/82379/1330310",
    note: "国内 · 字节 · 完整模型 id 见方舟控制台",
  },
  // ================================================================
  // 百度文心（千帆 v2 OpenAI 兼容）— ERNIE 5.5 Flash(1M);ernie-5.0 已不在官方模型列表。
  // 官方列表未标注工具/看图能力,保守只记 chat
  // ================================================================
  {
    id: "baidu",
    label: "百度文心",
    protocol: "openai-compatible",
    baseUrl: "https://qianfan.baidubce.com/v2",
    defaultModel: "ernie-5.5-flash-preview",
    models: [
      { id: "ernie-5.5-flash-preview", label: "ERNIE 5.5 Flash Preview（1M上下文）", contextWindow: 1000000, capabilities: ["chat"], pricing: { input: 0.3, output: 1.2 } },
      { id: "ernie-5.1", label: "ERNIE 5.1（128K上下文）", contextWindow: 128000, capabilities: ["chat"], pricing: { input: 0.6, output: 2.69 } },
    ],
    apiKeySetting: "baidu_api_key",
    keyUrl: "https://console.bce.baidu.com/iam/#/iam/apikey/list",
    docsUrl: "https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j",
    note: "国内 · 百度 · 更多模型见千帆模型列表",
  },
  // ================================================================
  // MiniMax — M4/M3.1 Flash/M3(原生多模态,1M);M2.5/M2.7 系列 2026-11-18 正式下线。
  // 端点域名由 api.minimax.chat 迁至 api.minimax.cn;思考常开,reasoning_effort 调深度
  // ================================================================
  {
    id: "minimax",
    label: "MiniMax",
    protocol: "openai-compatible",
    baseUrl: "https://api.minimax.cn/v1",
    defaultModel: "MiniMax-M3.1-Flash",
    models: [
      { id: "MiniMax-M4", label: "MiniMax M4（旗舰 · 原生多模态 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.75, output: 2.99 } },
      { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash（快/便宜 · 原生多模态 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.15, output: 0.6 } },
      { id: "MiniMax-M3", label: "MiniMax M3（上代 · 原生多模态 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.31, output: 1.26 } },
    ],
    apiKeySetting: "minimax_api_key",
    keyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    docsUrl: "https://platform.minimaxi.com/docs/guides/text-generation",
    note: "国内 · 思考常开(reasoning_effort 调深度)",
  },
  // ================================================================
  // 百川 Baichuan(2026-12-09 核证:官方接口规格 model 枚举未变,端点未变)
  // ================================================================
  {
    id: "baichuan",
    label: "百川 Baichuan",
    protocol: "openai-compatible",
    baseUrl: "https://api.baichuan-ai.com/v1",
    defaultModel: "Baichuan4-Turbo",
    models: [
      { id: "Baichuan4-Turbo", label: "Baichuan4 Turbo（快）", contextWindow: 32768, capabilities: ["chat", "tools"] },
      { id: "Baichuan4-Air", label: "Baichuan4 Air（便宜）", contextWindow: 32768, capabilities: ["chat"] },
    ],
    apiKeySetting: "baichuan_api_key",
    keyUrl: "https://platform.baichuan-ai.com/console/apikey",
    docsUrl: "https://platform.baichuan-ai.com/docs/api",
    note: "国内 · 百川智能",
  },
  // ================================================================
  // 阶跃星辰 StepFun — step-5 旗舰(1M·多模态)/ step-3.7-flash / step-3.5-flash
  // ================================================================
  {
    id: "stepfun",
    label: "阶跃星辰 StepFun",
    protocol: "openai-compatible",
    baseUrl: "https://api.stepfun.com/v1",
    defaultModel: "step-3.7-flash",
    models: [
      { id: "step-5", label: "Step 5（旗舰 · 多模态 · 1M上下文）", contextWindow: 1000000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 1.05, output: 2.99 } },
      { id: "step-3.7-flash", label: "Step 3.7 Flash（多模态推理 · 256K上下文）", contextWindow: 256000, capabilities: ["chat", "reasoning", "tools", "vision"], pricing: { input: 0.2, output: 1.21 } },
      { id: "step-3.5-flash", label: "Step 3.5 Flash（轻量 · 256K上下文）", contextWindow: 256000, capabilities: ["chat", "reasoning", "tools"], pricing: { input: 0.1, output: 0.31 } },
    ],
    apiKeySetting: "stepfun_api_key",
    keyUrl: "https://platform.stepfun.com/interface-key",
    docsUrl: "https://platform.stepfun.com/docs",
    note: "国内 · 阶跃星辰",
  },
];

export function getProviderPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id);
}

/**
 * 解析"当前激活的 provider + model + key 是否就绪"。
 */
export function resolveProviderConfig(settings: {
  active_provider?: string | null;
  active_model?: string | null;
  [key: string]: string | null | undefined;
}): {
  ready: boolean;
  provider?: ProviderPreset;
  model?: string;
  apiKey?: string;
  missing?: string;
} {
  const providerId = settings.active_provider ?? "glm";
  const preset = getProviderPreset(providerId);
  if (!preset) {
    return { ready: false, missing: `未知 provider: ${providerId}` };
  }
  const apiKey = settings[preset.apiKeySetting];
  if (!apiKey) {
    return {
      ready: false,
      provider: preset,
      missing: `未配置 ${preset.apiKeySetting}（${preset.label} 的 API key）`,
    };
  }
  const model = settings.active_model ?? preset.defaultModel;
  return { ready: true, provider: preset, model, apiKey };
}

/**
 * 从模型列表解析上下文窗口(预设与自定义 provider 共用同一口径)。
 * 大小写不敏感;查不到 → null(诚实"未知",不做家族猜测 —— 猜错的窗口
 * 会让用量表显示假占比)。
 */
export function resolveModelContextWindow(
  models: Array<{ id: string; contextWindow: number | null }> | undefined,
  model: string,
): number | null {
  if (!models || !model) return null;
  const entry = models.find((m) => m.id === model || m.id.toLowerCase() === model.toLowerCase());
  return entry?.contextWindow ?? null;
}
