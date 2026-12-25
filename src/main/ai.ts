import dayjs from 'dayjs'
import type { ModelConfig } from './db'
import { normalizeParsedNotice, parseNoticeResponse } from '../shared/ai'
import { inferRepeatTargetFromText } from '../shared/repeat'
import type { ParsedNotice } from '../shared/types'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ParseContext {
  /** 当前时间（ISO 字符串），用于让模型换算“下周三”这类相对日期 */
  now: string
  /** 已有课程名，帮助模型对齐课程 */
  courses: string[]
}

export interface ParseAttemptSuccess {
  ok: true
  data: ParsedNotice
}

export interface ParseAttemptFailure {
  ok: false
  kind: 'network' | 'parse' | 'unknown'
  message: string
}

export type ParseAttemptResult = ParseAttemptSuccess | ParseAttemptFailure

export class AiError extends Error {
  kind: 'network' | 'unknown'

  constructor(kind: 'network' | 'unknown', message: string) {
    super(message)
    this.name = 'AiError'
    this.kind = kind
  }
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function buildMessages(rawText: string, context: ParseContext): ChatMessage[] {
  const now = dayjs(context.now)
  const today = `${now.format('YYYY年M月D日')}，周${WEEKDAYS[now.day()]}，当前时间 ${now.format('HH:mm')}`
  const courseLine = context.courses.length > 0 ? context.courses.join('、') : '（暂无）'

  const system = `你是一个“课程通知解析助手”。你的工作是把学生粘贴来的一条课程/作业通知整理成结构化任务。今天是 ${today}（Asia/Shanghai）。

规则：
1. 只输出一个 JSON 对象，不要输出 Markdown 代码块、注释或任何解释。
2. 不要编造通知里没有的信息；无法确定的字段填 null，并把字段名放进 missing_fields。
3. due_at 用本地时间字符串 "YYYY-MM-DDTHH:mm"。能确定日期但通知没有具体时刻时，取当天 23:59，并把 has_time 设为 false。相对日期（今天、明天、下周三等）按上面给出的今天日期换算。
4. has_time 表示通知是否明确给出了具体时刻（如 23:59、10:00）。
5. course_name 如果和“已有课程”中的某一门是同一门课，用已有名称；通知里没有课程名就填 null。
6. subtasks 给 3~5 个可执行的步骤，每个步骤给一个 est_minutes（10~480 的整数分钟）。通知内容太少时可以给空数组。
7. deliverables 列出通知要求提交的东西（如报告、源码、演示视频），没有就填 []。
8. confidence 是你对整条解析的把握（0~1 的小数）。
9. date_evidence 填你在原文中找到的截止时间表述（例如“下周一 24:00 前”），没有就填 null。
10. notes 可以写一句需要学生注意、但其他字段放不下的信息；没有就填 null。
11. 如果通知要求在截止日期前重复完成若干次（例如“1月14日前完成15次校园跑”“累计打卡20次”），repeat_target 填需要完成的总次数（2~999 的整数），并把 title 写成任务本身（例如“校园跑”），不要把日期和次数写进 title。只要求做一次的任务、以及“第三次作业”这类序号，repeat_target 都填 null。如果明确要求重复完成但次数无法确定，repeat_target 填 null 并把 "repeat_target" 放进 missing_fields。

只输出下面这个 JSON 结构：
{
  "title": "任务标题",
  "course_name": "课程名或 null",
  "due_at": "YYYY-MM-DDTHH:mm 或 null",
  "has_time": true,
  "date_evidence": "原文中的时间表述或 null",
  "confidence": 0.8,
  "deliverables": ["交付物"],
  "subtasks": [{ "title": "具体步骤", "est_minutes": 60 }],
  "missing_fields": ["缺失的字段名"],
  "notes": "注意事项或 null",
  "repeat_target": null
}`

  const user = `已有课程：${courseLine}

通知原文：
"""${rawText}"""`

  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ]
}

export async function requestChatCompletion(
  config: ModelConfig,
  messages: ChatMessage[]
): Promise<string> {
  const base = config.apiBase.trim().replace(/\/+$/, '')
  if (!base) throw new AiError('unknown', 'API 地址为空，请先到设置里填写。')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)

  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.1,
        stream: false,
        messages
      }),
      signal: controller.signal
    })
    const bodyText = await response.text()
    if (!response.ok) {
      const detail = bodyText.slice(0, 200).replace(/\s+/g, ' ').trim()
      throw new AiError('unknown', `接口返回 ${response.status}${detail ? `：${detail}` : ''}`)
    }

    let payload: unknown
    try {
      payload = JSON.parse(bodyText)
    } catch {
      throw new AiError('unknown', '接口返回的内容不是合法 JSON')
    }

    const content = (payload as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
      ?.message?.content
    if (typeof content !== 'string' || !content.trim()) {
      throw new AiError('unknown', '模型没有返回内容')
    }
    return content
  } catch (error) {
    if (error instanceof AiError) throw error
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AiError('network', 'AI 响应超时，请稍后重试')
    }
    throw new AiError('network', '网络连接失败，请检查网络后重试')
  } finally {
    clearTimeout(timer)
  }
}

export type ChatFunction = (config: ModelConfig, messages: ChatMessage[]) => Promise<string>

/**
 * 调用模型解析通知。校验失败时把错误反馈给模型，最多重试一次。
 * 这里不写数据库，调用方根据结果决定如何保存通知记录。
 */
export async function parseNoticeText(
  rawText: string,
  context: ParseContext,
  config: ModelConfig,
  chat: ChatFunction = requestChatCompletion
): Promise<ParseAttemptResult> {
  let messages = buildMessages(rawText, context)
  let lastErrors: string[] = []

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw: string
    try {
      raw = await chat(config, messages)
    } catch (error) {
      if (error instanceof AiError) {
        return { ok: false, kind: error.kind, message: error.message }
      }
      return { ok: false, kind: 'unknown', message: error instanceof Error ? error.message : 'AI 调用失败' }
    }

    const parsed = parseNoticeResponse(raw)
    if (parsed.ok) {
      const data = normalizeParsedNotice(parsed.data)
      // 即使模型把标题清理成“校园跑”且忘了填 repeat_target，
      // 也从原始通知里的“完成15次”兜底识别，避免周期任务漏识别。
      if (data.repeat_target === null) {
        data.repeat_target = inferRepeatTargetFromText(rawText)
      }
      return { ok: true, data }
    }

    lastErrors = parsed.errors
    if (attempt === 0) {
      messages = [
        ...messages,
        { role: 'assistant', content: raw.slice(0, 3000) },
        {
          role: 'user',
          content: `上面的输出不符合要求：${parsed.errors.slice(0, 5).join('；')}。请只输出一个符合要求的 JSON 对象，不要代码块，也不要解释。`
        }
      ]
    }
  }

  return {
    ok: false,
    kind: 'parse',
    message: `模型返回的内容不符合要求：${lastErrors[0] ?? '格式错误'}`
  }
}
