import dayjs from 'dayjs'
import { z } from 'zod'
import type { BackupData } from './types'

const apiBaseSchema = z
  .string()
  .refine((value) => /^https?:\/\/\S+$/i.test(value), {
    message: 'API 地址需要以 http:// 或 https:// 开头'
  })

const dueAtSchema = z
  .string()
  .nullable()
  .refine((value) => value === null || dayjs(value).isValid(), {
    message: '截止时间不是合法的日期时间'
  })

const repeatCheckinDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '打卡日期需要是 YYYY-MM-DD')
  .refine((value) => dayjs(value).isValid(), '打卡日期不是合法日期')

export const backupSchema = z.object({
  format: z.literal('ddl-manager-backup'),
  version: z.literal(1),
  exportedAt: z.string(),
  courses: z.array(
    z.object({
      name: z.string().trim().min(1).max(80),
      teacher: z.string().nullable(),
      color: z.string().max(32),
      archived: z.number().int().min(0).max(1),
      created_at: z.string()
    })
  ),
  notices: z.array(
    z.object({
      raw_text: z.string(),
      parsed_json: z.string().nullable(),
      parse_status: z.enum(['ok', 'partial', 'failed']),
      model: z.string().nullable(),
      error_message: z.string().nullable(),
      created_at: z.string()
    })
  ),
  tasks: z.array(
    z.object({
      title: z.string().trim().min(1).max(200),
      courseName: z.string().nullable(),
      due_at: dueAtSchema,
      has_time: z.number().int().min(0).max(1),
      priority: z.enum(['high', 'medium', 'low']),
      status: z.enum(['todo', 'doing', 'done']),
      deliverables: z.array(z.string()),
      note: z.string().nullable(),
      created_at: z.string(),
      updated_at: z.string(),
      noticeIndex: z.number().int().min(0).nullable(),
      subtasks: z.array(
        z.object({
          title: z.string().trim().min(1).max(200),
          est_minutes: z.number().int().min(1).max(1440).nullable(),
          done: z.number().int().min(0).max(1),
          order_no: z.number().int().min(0)
        })
      ),
      repeat_target: z.number().int().min(2).max(999).nullable().optional(),
      repeat_remind_time: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '每日提醒时间需要是 HH:mm')
        .nullable()
        .optional(),
      repeat_checkins: z.array(repeatCheckinDateSchema).optional()
    })
  ),
  settings: z.object({
    apiBase: apiBaseSchema,
    model: z.string().trim().min(1).max(120),
    dailyMinutes: z.number().int().min(30).max(720)
  })
})

export type BackupParseResult =
  | { ok: true; data: BackupData }
  | { ok: false; errors: string[] }

/** 解析并校验导入文件内容；不会抛出异常。 */
export function parseBackupJson(raw: string): BackupParseResult {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { ok: false, errors: ['文件不是合法的 JSON'] }
  }

  const result = backupSchema.safeParse(value)
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.slice(0, 5).map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join('.') : '根节点'
        return `${path}：${issue.message}`
      })
    }
  }
  return { ok: true, data: result.data as BackupData }
}
