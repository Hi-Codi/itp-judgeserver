import 'dotenv/config'

export const config = {
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://hicodi:hicodi123@localhost:5432/hicodi_itp',
  judgeImage: process.env.JUDGE_IMAGE ?? 'hicodi-judge',
  workDir: process.env.JUDGE_WORK_DIR ?? './work',
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS ?? 2000),
  concurrent: Number(process.env.CONCURRENT ?? 2),
  version: process.env.JUDGE_VERSION ?? '1.0.0'
}
