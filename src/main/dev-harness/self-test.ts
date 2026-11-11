/**
 * dev-harness/self-test —— npm run self-test(--self-test)的主进程自检。
 * 直接查 DB 验证种子数据写入成功 + schema 正确,不经过 IPC,纯验证主进程逻辑层。
 * 2026-11-11 大手术自 index.ts 抽出:生产入口不再携带测试脚手架。
 */
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { getDb } from "../db/index.js";
import { courses, contentNodes, streaks } from "../db/schema.js";
import { eq } from "drizzle-orm";

/**
 * 主进程自检：直接查 DB 验证种子数据写入成功 + schema 正确。
 * 不经过 IPC，纯验证主进程逻辑层。
 */
export async function runSelfTest(): Promise<void> {
  const db = getDb();
  const results: Array<{ name: string; ok: boolean; detail?: unknown; knownFail?: boolean; knownFailReason?: string }> = [];

  // 1. 种子课程存在（现在从内置 JSON 加载，不再依赖网络，应为确定性通过）
  const seedCourse = db
    .select()
    .from(courses)
    .where(eq(courses.id, "seed-lookatstudy-guide"))
    .get();
  results.push({
    name: "seed course exists",
    ok: !!seedCourse,
    detail: seedCourse?.title ?? "(种子未灌入)",
  });

  // 2. 课程树有 sections + lessons
  const tree = db
    .select()
    .from(contentNodes)
    .where(eq(contentNodes.courseId, "seed-lookatstudy-guide"))
    .all();
  const sections = tree.filter((n) => n.type === "section");
  const lessons = tree.filter((n) => n.type === "lesson");
  results.push({
    name: "course tree has sections + lessons",
    ok: sections.length >= 3 && lessons.length >= sections.length * 2,
    detail: { sections: sections.length, lessons: lessons.length },
  });

  // 3. streak singleton 存在
  const streakRow = db
    .select()
    .from(streaks)
    .where(eq(streaks.id, "singleton"))
    .get();
  results.push({
    name: "streak singleton exists",
    ok: !!streakRow,
    detail: streakRow,
  });

  // allOk: 所有测试通过 OR 仅 knownFail 测试未通过（如种子课程网络拉取失败）
  const realFails = results.filter((r) => !r.ok && !r.knownFail);
  const knownFails = results.filter((r) => !r.ok && r.knownFail);
  const allOk = realFails.length === 0;
  const report = { overall: allOk, results, knownFailCount: knownFails.length, timestamp: new Date().toISOString() };
  // 写到 cwd，让外部脚本读取
  writeFileSync(join(process.cwd(), ".self-test-result.json"), JSON.stringify(report, null, 2));
  // 也打到 stderr（某些环境可见）
  console.error("SELF_TEST_RESULT=" + JSON.stringify(report));

  if (!allOk) process.exitCode = 1;
}
