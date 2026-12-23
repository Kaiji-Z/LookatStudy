/**
 * serve-health —— 手机 web 模式的「学习服务还活着吗」看门狗状态机(纯函数,零依赖)。
 *
 * 背景:Termux 里的服务被手机系统后台冻结时(vivo 后台耗电等 OEM 私有开关,作者真机实测 AOSP
 * 白名单拦不住),WS 依然「连得上、不回话」——旧的传输层要么让 invoke 静默挂 300s,要么断线后
 * 只单发重连一次(注释写着「指数退避」,实现没有),用户只看到「点了没反应」。这层纯函数把
 * 健康判定收敛成一个可直测的小状态机,api-web.ts 负责接线(探活/触发时机/退避调度)。
 *
 * 判定口径:只有 probe_fail 才把健康判为 down(用户看到横幅);probe_ok / reset(WS 拨通)
 * 立即恢复 ok 并清零退避——下次故障从 2s 重新起步,不会背着上次的 15s 慢慢爬。
 */

/** 单次探活的超时:用户可感知的反馈上限(绝不能用 invoke 自己的 300s) */
export const PROBE_TIMEOUT_MS = 3500;
/** 前台定时探活周期:冻结是静默的(TCP 不断、只是不回话),靠轮询发现 */
export const PROBE_INTERVAL_MS = 20000;

const BACKOFF_FIRST_MS = 2000;
const BACKOFF_MAX_MS = 15000;

/** 下一次重试的等待:首试 2s,翻倍,封顶 15s */
export function nextBackoffMs(prev: number | null): number {
  if (prev === null) return BACKOFF_FIRST_MS;
  return Math.min(BACKOFF_MAX_MS, prev * 2);
}

export type ServeHealth = "ok" | "down";

export interface ServeHealthState {
  health: ServeHealth;
  /** 下一次探活要等多久(null = 无待办);down 时非空 */
  backoffMs: number | null;
}

export type HealthEvent = { type: "probe_ok" } | { type: "probe_fail" } | { type: "reset" };

export function initialHealthState(): ServeHealthState {
  return { health: "ok", backoffMs: null };
}

export function reduceHealth(state: ServeHealthState, event: HealthEvent): ServeHealthState {
  switch (event.type) {
    case "probe_ok":
    case "reset":
      return { health: "ok", backoffMs: null };
    case "probe_fail":
      return { health: "down", backoffMs: nextBackoffMs(state.backoffMs) };
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}
