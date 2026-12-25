import { describe, expect, it } from 'vitest'
import { parseBackupJson } from '@shared/backup'
import type { BackupData } from '@shared/types'

function validBackup(): BackupData {
  return {
    format: 'ddl-manager-backup',
    version: 1,
    exportedAt: '2026-12-20T16:00:00',
    courses: [
      {
        name: '数据库原理',
        teacher: '王老师',
        color: '#5B5BF5',
        archived: 0,
        created_at: '2026-12-01T09:00:00'
      }
    ],
    notices: [
      {
        raw_text: '下周五前交报告',
        parsed_json: '{"title":"大作业"}',
        parse_status: 'ok',
        model: 'mock-model',
        error_message: null,
        created_at: '2026-12-20T10:00:00'
      }
    ],
    tasks: [
      {
        title: '数据库大作业',
        courseName: '数据库原理',
        due_at: '2026-12-25T23:59',
        has_time: 0,
        priority: 'high',
        status: 'todo',
        deliverables: ['报告'],
        note: null,
        created_at: '2026-12-20T10:00:00',
        updated_at: '2026-12-20T10:00:00',
        noticeIndex: 0,
        subtasks: [
          { title: '写报告', est_minutes: 90, done: 0, order_no: 0 }
        ]
      }
    ],
    settings: {
      apiBase: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      dailyMinutes: 120
    }
  }
}

describe('备份文件校验', () => {
  it('合法的备份 JSON 可以解析', () => {
    const result = parseBackupJson(JSON.stringify(validBackup()))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data.tasks).toHaveLength(1)
      expect(result.data.tasks[0].noticeIndex).toBe(0)
      expect(result.data.settings.dailyMinutes).toBe(120)
    }
  })

  it('不是 JSON 时给出明确错误', () => {
    const result = parseBackupJson('这不是 JSON')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]).toContain('不是合法的 JSON')
  })

  it('缺少备份标识或版本不匹配时拒绝', () => {
    const missingFormat = { ...validBackup(), format: 'something-else' }
    const wrongVersion = { ...validBackup(), version: 2 }

    const a = parseBackupJson(JSON.stringify(missingFormat))
    const b = parseBackupJson(JSON.stringify(wrongVersion))
    expect(a.ok).toBe(false)
    expect(b.ok).toBe(false)
  })

  it('任务字段不合法时指出位置', () => {
    const backup = validBackup()
    backup.tasks[0].priority = 'urgent' as never
    const result = parseBackupJson(JSON.stringify(backup))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.some((error) => error.includes('tasks.0.priority'))).toBe(true)
    }
  })

  it('日期与设置不合法时拒绝', () => {
    const badDate = validBackup()
    badDate.tasks[0].due_at = '下周五'
    const badApi = validBackup()
    badApi.settings.apiBase = 'ftp://example.com'

    expect(parseBackupJson(JSON.stringify(badDate)).ok).toBe(false)
    expect(parseBackupJson(JSON.stringify(badApi)).ok).toBe(false)
  })

  it('包含周期次数和打卡日期的备份可以通过校验', () => {
    const backup = validBackup()
    backup.tasks[0] = {
      ...backup.tasks[0],
      repeat_target: 15,
      repeat_remind_time: '20:00',
      repeat_checkins: ['2026-12-26', '2026-12-27']
    }
    const result = parseBackupJson(JSON.stringify(backup))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data.tasks[0].repeat_checkins).toHaveLength(2)
  })

  it('周期次数或打卡日期不合法时指出位置', () => {
    const badTarget = validBackup()
    badTarget.tasks[0].repeat_target = 1
    const badDate = validBackup()
    badDate.tasks[0].repeat_checkins = ['2026-12-26', '下周三']

    const a = parseBackupJson(JSON.stringify(badTarget))
    const b = parseBackupJson(JSON.stringify(badDate))
    expect(a.ok).toBe(false)
    expect(b.ok).toBe(false)
    if (!a.ok) expect(a.errors.some((error) => error.includes('tasks.0.repeat_target'))).toBe(true)
    if (!b.ok) expect(b.errors.some((error) => error.includes('tasks.0.repeat_checkins'))).toBe(true)
  })
})
