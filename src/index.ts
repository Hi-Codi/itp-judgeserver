import { config } from './config.js'
import {
  addWrongFavorite,
  finishSubmission,
  getProblemLimits,
  getTestCases,
  markFailed,
  pickPendingSubmissions,
  pool,
  touchHeartbeat,
  type PickedSubmission
} from './db.js'
import { judgeSubmission } from './runner.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function processSubmission(picked: PickedSubmission): Promise<void> {
  const limits = await getProblemLimits(picked.problem_id)
  if (!limits) {
    await markFailed(picked.id, '题目不存在')
    return
  }
  const testCases = await getTestCases(picked.problem_id)
  const result = await judgeSubmission({
    submissionId: picked.id,
    problemId: picked.problem_id,
    language: picked.language,
    code: picked.code,
    limits: { timeLimit: limits.time_limit, memoryLimit: limits.memory_limit },
    testCases
  })
  await finishSubmission(picked.id, result)
  if (result.status !== 'accepted') {
    await addWrongFavorite(picked.user_id, picked.problem_id)
  }
}

async function mainLoop(): Promise<void> {
  console.log(
    `[judgeserver] 判题服务已启动 | 版本: ${config.version} | 镜像: ${config.judgeImage} | 轮询间隔: ${config.pollIntervalMs}ms | 并发: ${config.concurrent}`
  )
  while (true) {
    try {
      await touchHeartbeat(config.version)
      const jobs = await pickPendingSubmissions(config.concurrent)
      if (jobs.length === 0) {
        await sleep(config.pollIntervalMs)
        continue
      }
      console.log(`[judgeserver] 取到 ${jobs.length} 个待判任务`)
      for (const job of jobs) {
        try {
          await processSubmission(job)
          console.log(`[judgeserver] 提交 #${job.id} 判题完成`)
        } catch (err) {
          console.error(`[judgeserver] 提交 #${job.id} 判题失败:`, err)
          await markFailed(job.id, String(err))
        }
      }
    } catch (err) {
      console.error('[judgeserver] 主循环错误:', err)
      await sleep(config.pollIntervalMs)
    }
  }
}

process.on('SIGINT', async () => {
  console.log('[judgeserver] 正在关闭...')
  await pool.end()
  process.exit(0)
})

mainLoop()
