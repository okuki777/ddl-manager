import { describe, expect, it } from 'vitest'
import { extractJsonObject, normalizeParsedNotice, parseNoticeResponse } from '@shared/ai'
import type { ParsedNotice } from '@shared/types'
import {
  AiError,
  buildMessages,
  parseNoticeText,
  type ChatMessage,
  type ParseContext
} from '../src/main/ai'

const NOW = '2026-12-20T15:00:00'
const CONTEXT: ParseContext = { now: NOW, courses: ['数据库原理', '英语听说'] }

function validNotice(): ParsedNotice {
  return {
    title: '数据库大作业',
    course_name: '数据库原理',
    due_at: '2026-12-25T23:59:00',
    has_time: false,
    date_evidence: '下周五 23:59 前',
    confidence: 0.88,
    deliverables: ['实验报告', '源码'],
    subtasks: [
      { title: '设计表结构', est_minutes: 120 },
      { title: '写报告', est_minutes: 90 }
    ],
    missing_fields: [],
    notes: null,
    repeat_target: null
  }
}

describe('提取与校验模型返回的 JSON', () => {
  it('能从 Markdown 代码块和多余文字里取出 JSON', () => {
    const raw = '这是结果：\n```json\n{"title":"测试"}\n```\n完成。'
    expect(extractJsonObject(raw)).toBe('{"title":"测试"}')
    expect(extractJsonObject('没有 JSON')).toBeNull()
  })

  it('合法的 JSON 通过校验', () => {
    const result = parseNoticeResponse(JSON.stringify(validNotice()))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.title).toBe('数据库大作业')
      expect(result.data.subtasks).toHaveLength(2)
    }
  })

  it('输出被截断或 JSON 语法错误时返回错误信息', () => {
    const truncated = parseNoticeResponse('{"title": ')
    expect(truncated.ok).toBe(false)
    if (!truncated.ok) expect(truncated.errors[0]).toContain('没有找到 JSON 内容')

    const broken = parseNoticeResponse('{"title": }')
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.errors[0]).toContain('JSON 解析失败')
  })

  it('估时超出 10~480 范围时校验失败，并指出字段', () => {
    const invalid = {
      ...validNotice(),
      subtasks: [{ title: '设计表结构', est_minutes: 5 }]
    }
    const result = parseNoticeResponse(JSON.stringify(invalid))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((error) => error.includes('subtasks'))).toBe(true)
    }
  })

  it('日期不合法时校验失败', () => {
    const invalid = { ...validNotice(), due_at: '下周五' }
    const result = parseNoticeResponse(JSON.stringify(invalid))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((error) => error.includes('due_at'))).toBe(true)
    }
  })
})

describe('结果归一化', () => {
  it('只有日期时把截止时间统一成当天 23:59', () => {
    const input = { ...validNotice(), due_at: '2026-12-25T18:00:00', has_time: false }
    const normalized = normalizeParsedNotice(input)
    expect(normalized.due_at).toBe('2026-12-25T23:59')
    expect(normalized.has_time).toBe(false)
  })

  it('去掉多余空白、合并重复的缺失字段、清理空交付物', () => {
    const input: ParsedNotice = {
      ...validNotice(),
      course_name: '   ',
      deliverables: [' 报告 ', ' ', '源码'],
      missing_fields: ['课程', '课程', ' 截止时间 '],
      notes: '  '
    }
    const normalized = normalizeParsedNotice(input)
    expect(normalized.course_name).toBeNull()
    expect(normalized.deliverables).toEqual(['报告', '源码'])
    expect(normalized.missing_fields).toEqual(['课程', '截止时间'])
    expect(normalized.notes).toBeNull()
  })

  it('模型漏填周期次数时，从标题里的“完成15次”兜底识别', () => {
    const input: ParsedNotice = {
      ...validNotice(),
      title: '1月14日前完成15次校园跑',
      repeat_target: null
    }
    expect(normalizeParsedNotice(input).repeat_target).toBe(15)
  })

  it('旧模型没有 repeat_target 字段时按普通任务处理，不导致解析失败', () => {
    const legacy: Partial<ParsedNotice> = { ...validNotice() }
    delete legacy.repeat_target
    const result = parseNoticeResponse(JSON.stringify(legacy))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data.repeat_target).toBeNull()
  })
})

describe('提示词上下文', () => {
  it('包含今天的日期、星期和已有课程', () => {
    const messages = buildMessages('作业下周五交', CONTEXT)
    const system = messages.find((message) => message.role === 'system')?.content ?? ''
    const user = messages.find((message) => message.role === 'user')?.content ?? ''
    expect(system).toContain('2026年12月20日')
    expect(system).toContain('周日')
    expect(system).toContain('只输出一个 JSON 对象')
    expect(system).toContain('repeat_target')
    expect(system).toContain('完成15次校园跑')
    expect(user).toContain('数据库原理')
    expect(user).toContain('作业下周五交')
  })
})

describe('解析失败重试一次', () => {
  it('第一次输出不合规，第二次输出正确时成功', async () => {
    const calls: ChatMessage[][] = []
    const fakeChat = async (_config: unknown, messages: ChatMessage[]): Promise<string> => {
      calls.push(messages)
      if (calls.length === 1) return '{"title":""}'
      return `\`\`\`json\n${JSON.stringify({ ...validNotice(), has_time: false })}\n\`\`\``
    }

    const result = await parseNoticeText('大作业下周五交', CONTEXT, {
      apiBase: 'http://localhost',
      model: 'mock',
      apiKey: 'test'
    }, fakeChat)

    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[1].some((message) => message.content.includes('不符合要求'))).toBe(true)
    if (result.ok) {
      expect(result.data.due_at).toBe('2026-12-25T23:59')
    }
  })

  it('模型返回普通标题但漏填 repeat_target 时，仍能从原文识别周期次数', async () => {
    const fakeChat = async (): Promise<string> =>
      JSON.stringify({
        ...validNotice(),
        title: '校园跑',
        due_at: '2027-01-14T23:59',
        repeat_target: null
      })
    const result = await parseNoticeText(
      '1.14号前完成15次校园跑',
      { now: '2026-12-25T18:30:00', courses: [] },
      { apiBase: 'http://localhost', model: 'mock', apiKey: 'test' },
      fakeChat
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.title).toBe('校园跑')
      expect(result.data.repeat_target).toBe(15)
      expect(result.data.due_at).toBe('2027-01-14T23:59')
    }
  })

  it('两次都不合规时返回 parse 错误', async () => {
    let callCount = 0
    const result = await parseNoticeText('大作业下周五交', CONTEXT, {
      apiBase: 'http://localhost',
      model: 'mock',
      apiKey: 'test'
    }, async () => {
      callCount += 1
      return '完全不是 JSON'
    })
    expect(result.ok).toBe(false)
    expect(callCount).toBe(2)
    if (!result.ok) expect(result.kind).toBe('parse')
  })

  it('网络错误直接返回网络错误，不重复请求', async () => {
    let callCount = 0
    const result = await parseNoticeText('大作业下周五交', CONTEXT, {
      apiBase: 'http://localhost',
      model: 'mock',
      apiKey: 'test'
    }, async () => {
      callCount += 1
      throw new AiError('network', '网络连接失败，请检查网络后重试')
    })
    expect(result.ok).toBe(false)
    expect(callCount).toBe(1)
    if (!result.ok) expect(result.kind).toBe('network')
  })
})
