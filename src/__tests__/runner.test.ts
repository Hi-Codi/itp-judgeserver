import { describe, expect, it } from 'vitest'

import { normalizeOutput, parseElapsed } from '../runner.js'

describe('normalizeOutput', () => {
  it('忽略行尾空白与末尾空行', () => {
    expect(normalizeOutput('1 2  \r\n3\t\n\n')).toBe('1 2\n3')
  })

  it('保留中间空行', () => {
    expect(normalizeOutput('a\n\nb\n')).toBe('a\n\nb')
  })
})

describe('parseElapsed', () => {
  it('解析 m:ss 格式', () => {
    expect(parseElapsed('0:01.23')).toBe(1230)
  })

  it('解析 h:mm:ss 格式', () => {
    expect(parseElapsed('1:02:03')).toBe(3723000)
  })

  it('解析纯秒数', () => {
    expect(parseElapsed('2.5')).toBe(2500)
  })
})
