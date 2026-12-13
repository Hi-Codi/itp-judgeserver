import pg from 'pg'

import { config } from './config.js'

const { Pool } = pg

export const pool = new Pool({ connectionString: config.databaseUrl })

export interface PickedSubmission {
  id: number
  user_id: number
  problem_id: number
  language: string
  code: string
  assignment_id: number | null
  contest_id: number | null
}

export interface TestCase {
  id: number
  input: string
  expected_output: string
  is_sample: boolean
}

export interface ProblemLimits {
  time_limit: number
  memory_limit: number
}

/**
 * 原子地取出指定数量的待判提交并标记为 judging。
 * FOR UPDATE SKIP LOCKED 保证多 worker 并发时不重复处理。
 */
export async function pickPendingSubmissions(limit: number): Promise<PickedSubmission[]> {
  const res = await pool.query(
    `WITH picked AS (
       SELECT id FROM submissions
       WHERE status = 'pending'
       ORDER BY id ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE submissions s
     SET status = 'judging',
         judging_started_at = now(),
         judge_attempts = judge_attempts + 1
     FROM picked
     WHERE s.id = picked.id
     RETURNING s.id, s.user_id, s.problem_id, s.language, s.code, s.assignment_id, s.contest_id`,
    [limit]
  )
  return res.rows as PickedSubmission[]
}

export async function getProblemLimits(problemId: number): Promise<ProblemLimits | null> {
  const res = await pool.query(
    'SELECT time_limit, memory_limit FROM problems WHERE id = $1',
    [problemId]
  )
  return res.rows[0] ?? null
}

export async function getTestCases(problemId: number): Promise<TestCase[]> {
  const res = await pool.query(
    'SELECT id, input, expected_output, is_sample FROM test_cases WHERE problem_id = $1 ORDER BY sort_order ASC',
    [problemId]
  )
  return res.rows as TestCase[]
}

export async function finishSubmission(
  submissionId: number,
  result: {
    status: string
    score: number
    timeUsed: number
    memoryUsed: number
    judgeDetail: unknown
  }
): Promise<void> {
  await pool.query(
    `UPDATE submissions
     SET status = $2, score = $3, time_used = $4, memory_used = $5, judge_detail = $6,
         judging_started_at = NULL
     WHERE id = $1`,
    [
      submissionId,
      result.status,
      result.score,
      result.timeUsed,
      result.memoryUsed,
      JSON.stringify(result.judgeDetail)
    ]
  )
}

// 错题自动收录：评测失败（非 accepted）时写入 favorites(kind='wrong')，去重
export async function addWrongFavorite(userId: number, problemId: number): Promise<void> {
  await pool.query(
    `INSERT INTO favorites (user_id, problem_id, kind)
     SELECT $1, $2, 'wrong'
     WHERE NOT EXISTS (
       SELECT 1 FROM favorites WHERE user_id = $1 AND problem_id = $2 AND kind = 'wrong'
     )`,
    [userId, problemId]
  )
}

export async function markFailed(submissionId: number, reason: string): Promise<void> {
  await pool.query(
    `UPDATE submissions
     SET status = 'runtime_error', score = 0, judge_detail = $2::jsonb,
         judging_started_at = NULL
     WHERE id = $1`,
    [submissionId, JSON.stringify([{ status: 'judge_error', detail: reason }])]
  )
}

/** 写入判题服务心跳与版本，供 CLI/监控读取 */
export async function touchHeartbeat(version: string): Promise<void> {
  await pool.query(
    `INSERT INTO settings(key, value)
     VALUES ('judge_last_seen_at', now()::text), ('judge_version', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [version]
  )
}

/**
 * 启动前检查数据库 schema 是否已迁移。
 * 缺表时直接给出可执行的修复提示，避免主循环每 2 秒刷一次 relation does not exist。
 */
export async function assertSchemaReady(): Promise<void> {
  const requiredTables = ['settings', 'submissions', 'problems', 'test_cases', 'users']
  const tableResult = await pool.query<{ name: string; reg: string | null }>(
    `SELECT t.name, to_regclass('public.' || t.name)::text AS reg
     FROM unnest($1::text[]) AS t(name)`,
    [requiredTables]
  )
  const missingTables = tableResult.rows.filter((row) => !row.reg).map((row) => row.name)
  if (missingTables.length) {
    throw new Error(
      `数据库缺少表：${missingTables.join(', ')}。请先在 backend 目录执行 pnpm db:migrate`
    )
  }

  const requiredColumns = ['judging_started_at', 'judge_attempts']
  const columnResult = await pool.query<{ column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'submissions'
       AND column_name = ANY($1::text[])`,
    [requiredColumns]
  )
  const existing = new Set(columnResult.rows.map((row) => row.column_name))
  const missingColumns = requiredColumns.filter((column) => !existing.has(column))
  if (missingColumns.length) {
    throw new Error(
      `submissions 表缺少列：${missingColumns.join(', ')}。请先在 backend 目录执行 pnpm db:migrate`
    )
  }
}
