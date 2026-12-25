import dayjs from 'dayjs'
import { z } from 'zod'
import { DUE_FORMAT } from './logic'
import { inferRepeatTargetFromText, sanitizeRepeatTarget } from './repeat'
import type { ParsedNotice } from './types'

const dueAtSchema = z
  .string()
  .nullable()
  .refine((value) => value === null || dayjs(value).isValid(), {
    message: 'due_at 必须是合法的日期时间或 null'
  })

const subtaskSchema = z.object({
  title: z.string().trim().min(1).max(120),
  est_minutes: z.number().int().min(10).max(480)
})

/** 模型原始 JSON 的结构约束。校验失败时触发重试或降级。 */
export const parsedNoticeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  course_name: z.string().trim().max(60).nullable(),
  due_at: dueAtSchema,
  has_time: z.boolean(),
  date_evidence: z.string().trim().max(120).nullable(),
  confidence: z.number().min(0).max(1),
  deliverables: z.array(z.string().trim().min(1).max(80)).max(12),
  subtasks: z.array(subtaskSchema).max(8),
  missing_fields: z.array(z.string().trim().min(1).max(60)).max(12),
  notes: z.string().trim().max(500).nullable(),
  // 允许模型把“没有周期”误写成 0/1，归一化时会当作普通任务，避免整次解析失败。
  repeat_target: z.number().int().min(0).max(999).nullable().default(null)
})

export interface ParseResponseSuccess {
  ok: true
  data: ParsedNotice
}

export interface ParseResponseFailure {
  ok: false
  errors: string[]
}

export type ParseResponseResult = ParseResponseSuccess | ParseResponseFailure

/** 从模型输出中取出 JSON 对象：兼容 Markdown 代码块和前后多余文字。 */
export function extractJsonObject(raw: string): string | null {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  return text.slice(start, end + 1)
}

/** 解析 + 校验模型返回的 JSON；不会抛出异常。 */
export function parseNoticeResponse(raw: string): ParseResponseResult {
  const jsonText = extractJsonObject(raw)
  if (!jsonText) return { ok: false, errors: ['没有找到 JSON 内容'] }

  let value: unknown
  try {
    value = JSON.parse(jsonText)
  } catch (error) {
    const reason = error instanceof Error ? error.message : '格式错误'
    return { ok: false, errors: [`JSON 解析失败：${reason}`] }
  }

  const result = parsedNoticeSchema.safeParse(value)
  if (!result.success) {
    const errors = result.error.issues.slice(0, 6).map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '根节点'
      return `${path}：${issue.message}`
    })
    return { ok: false, errors }
  }
  return { ok: true, data: result.data as ParsedNotice }
}

/** 去掉多余空白、统一日期格式，并处理“只有日期没有时间”的情况。 */
export function normalizeParsedNotice(input: ParsedNotice): ParsedNotice {
  let dueAt = input.due_at
  let hasTime = input.has_time

  if (dueAt) {
    const due = dayjs(dueAt)
    dueAt = hasTime ? due.format(DUE_FORMAT) : `${due.format('YYYY-MM-DD')}T23:59`
  } else {
    hasTime = false
  }

  const subtasks = input.subtasks
    .map((subtask) => ({
      title: subtask.title.trim(),
      est_minutes: Math.min(480, Math.max(10, Math.round(subtask.est_minutes)))
    }))
    .filter((subtask) => subtask.title.length > 0)

  const repeatTarget =
    sanitizeRepeatTarget(input.repeat_target) ?? inferRepeatTargetFromText(input.title)

  return {
    ...input,
    title: input.title.trim(),
    course_name: input.course_name?.trim() || null,
    due_at: dueAt,
    has_time: hasTime,
    date_evidence: input.date_evidence?.trim() || null,
    confidence: Math.min(1, Math.max(0, input.confidence)),
    deliverables: input.deliverables.map((item) => item.trim()).filter(Boolean),
    subtasks,
    missing_fields: [...new Set(input.missing_fields.map((item) => item.trim()).filter(Boolean))],
    notes: input.notes?.trim() || null,
    repeat_target: repeatTarget
  }
}
