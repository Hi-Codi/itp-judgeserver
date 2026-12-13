import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { promisify } from 'node:util'

import { config } from './config.js'
import type { TestCase } from './db.js'
import { getLanguage } from './languages.js'

const execFileAsync = promisify(execFile)

export interface JudgeResult {
  status: string
  score: number
  timeUsed: number
  memoryUsed: number
  judgeDetail: unknown[]
}

interface CaseResult {
  caseId: number
  status: string
  timeMs: number
  memoryKb: number
  isSample?: boolean
  input?: string
  expected?: string
  actual?: string
  detail?: string
}

async function docker(
  args: string[]
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  try {
    const { stdout, stderr } = await execFileAsync('docker', args, {
      timeout: 180_000,
      maxBuffer: 64 * 1024 * 1024
    })
    return { stdout, stderr, code: 0 }
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | null }
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? 1 }
  }
}

/** 标准 OJ 输出比较：忽略行尾空白与末尾空行 */
export function normalizeOutput(s: string): string {
  return s
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n+$/g, '\n')
    .trim()
}

/** 解析 GNU time 的 "Elapsed (wall clock) time" 为毫秒（支持 h:mm:ss / m:ss 两种格式） */
export function parseElapsed(s: string): number {
  const parts = s.trim().split(':').map(Number)
  if (parts.length === 3) return parts[0] * 3600000 + parts[1] * 60000 + Math.round(parts[2] * 1000)
  if (parts.length === 2) return parts[0] * 60000 + Math.round(parts[1] * 1000)
  return Math.round(parts[0] * 1000)
}

export async function judgeSubmission(opts: {
  submissionId: number
  problemId: number
  language: string
  code: string
  limits: { timeLimit: number; memoryLimit: number }
  testCases: TestCase[]
}): Promise<JudgeResult> {
  const lang = getLanguage(opts.language)
  if (!lang) {
    throw new Error(`不支持的编程语言: ${opts.language}`)
  }

  const baseDir = resolve(config.workDir)
  await mkdir(baseDir, { recursive: true })
  const work = await mkdtemp(join(baseDir, `sub-${opts.submissionId}-`))
  const workAbs = resolve(work)

  try {
    await writeFile(join(workAbs, lang.file), opts.code)

    // ---- 编译阶段 ----
    if (lang.compileCmd) {
      const compile = await docker([
        'run',
        '--pull=never',
        '--rm',
        '-v',
        `${workAbs}:/sandbox`,
        '-w',
        '/sandbox',
        '--network',
        'none',
        '--memory',
        `${opts.limits.memoryLimit}m`,
        lang.image,
        'sh',
        '-c',
        lang.compileCmd
      ])
      if (compile.code !== 0) {
        const detail = (compile.stderr || compile.stdout).slice(0, 2000)
        return {
          status: 'compile_error',
          score: 0,
          timeUsed: 0,
          memoryUsed: 0,
          judgeDetail: [
            {
              caseId: 0,
              status: 'compile_error',
              timeMs: 0,
              memoryKb: 0,
              detail
            }
          ]
        }
      }
    }

    // ---- 运行阶段：逐个测试用例 ----
    const details: CaseResult[] = []
    const memoryLimitKb = opts.limits.memoryLimit * 1024
    let maxTimeMs = 0
    let maxMemoryKb = 0
    let allPass = true

    for (const tc of opts.testCases) {
      await writeFile(join(workAbs, 'input.txt'), tc.input)
      const start = performance.now()

      // 容器内用 GNU time 测量真实耗时与内存峰值；镜像无 /usr/bin/time 时降级为墙钟计时
      const timeLimitSec = Math.max(1, Math.ceil(opts.limits.timeLimit / 1000))
      const statFile = 'stat.txt'
      const run = await docker([
        'run',
        '--pull=never',
        '--rm',
        '-v',
        `${workAbs}:/sandbox`,
        '-w',
        '/sandbox',
        '--network',
        'none',
        '--memory',
        `${opts.limits.memoryLimit}m`,
        '--cpus',
        '1',
        lang.image,
        'sh',
        '-c',
        `if [ -f /usr/bin/time ]; then /usr/bin/time -v timeout ${timeLimitSec}s ${lang.runCmd} < input.txt > output.txt 2> ${statFile}; else timeout ${timeLimitSec}s ${lang.runCmd} < input.txt > output.txt; fi`
      ])

      // 解析容器内真实耗时与内存峰值（无 time 时降级为墙钟耗时、内存 0）
      const wallMs = Math.round(performance.now() - start)
      let timeMs = wallMs
      let memoryKb = 0
      const statText = await readFile(join(workAbs, statFile), 'utf8').catch(() => '')
      const memMatch = statText.match(/Maximum resident set size \(kbytes\): (\d+)/)
      if (memMatch) memoryKb = Number(memMatch[1])
      const timeMatch = statText.match(/Elapsed \(wall clock\) time \(h:mm:ss or m:ss\): ([0-9:.]+)/)
      if (timeMatch) timeMs = parseElapsed(timeMatch[1])

      maxTimeMs = Math.max(maxTimeMs, timeMs)
      maxMemoryKb = Math.max(maxMemoryKb, memoryKb)

      if (run.code === 124) {
        details.push({
          caseId: tc.id,
          status: 'time_limit_exceeded',
          timeMs,
          memoryKb,
          isSample: tc.is_sample
        })
        allPass = false
        break
      }
      if (run.code === 137) {
        details.push({
          caseId: tc.id,
          status: 'memory_limit_exceeded',
          timeMs,
          memoryKb,
          isSample: tc.is_sample
        })
        allPass = false
        break
      }
      if (run.code !== 0) {
        details.push({
          caseId: tc.id,
          status: 'runtime_error',
          timeMs,
          memoryKb,
          isSample: tc.is_sample,
          actual: run.stderr.slice(0, 1000),
          detail: run.stderr.slice(0, 1000)
        })
        allPass = false
        break
      }

      const output = await readFile(join(workAbs, 'output.txt'), 'utf8').catch(() => '')
      if (normalizeOutput(output) === normalizeOutput(tc.expected_output)) {
        details.push({
          caseId: tc.id,
          status: 'accepted',
          timeMs,
          memoryKb,
          isSample: tc.is_sample
        })
      } else {
        details.push({
          caseId: tc.id,
          status: 'wrong_answer',
          timeMs,
          memoryKb,
          isSample: tc.is_sample,
          input: tc.input.slice(0, 1000),
          expected: tc.expected_output.slice(0, 1000),
          actual: output.slice(0, 1000)
        })
        allPass = false
        break
      }
    }

    const passed = details.filter((d) => d.status === 'accepted').length
    const last = details[details.length - 1]
    const status = allPass
      ? 'accepted'
      : last
        ? (last.status === 'runtime_error' || last.status === 'compile_error'
            ? 'runtime_error'
            : last.status)
        : 'wrong_answer'
    const score = opts.testCases.length
      ? Math.round((passed / opts.testCases.length) * 100)
      : 0

    return {
      status,
      score,
      timeUsed: maxTimeMs,
      memoryUsed: maxMemoryKb,
      judgeDetail: details
    }
  } finally {
    await rm(workAbs, { recursive: true, force: true }).catch(() => {})
  }
}
