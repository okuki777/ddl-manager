// 本地开发/演示用的“OpenAI 兼容接口”模拟器。
// 只用于验证界面和流程，不会调用真实模型。
//
// 启动：node scripts/mock-ai-server.mjs
// 在应用设置里填写：
//   API 地址：http://127.0.0.1:18765/v1
//   模型名：mock-model
//   API Key：任意非空字符串
//
// 小技巧：通知原文里包含 [模拟解析失败] 时，模拟器会返回一段非 JSON 内容，
// 用来演示“解析失败 → 保留原文 → 手动填写”的降级路径。
import http from 'node:http'
import dayjs from 'dayjs'

const port = Number(process.env.MOCK_AI_PORT || 18765)

function mockContent(rawText) {
  if (rawText.includes('[模拟解析失败]')) return '抱歉，这次没有按照要求输出。'

  const now = dayjs()
  // 下一次周一
  const nextMondayOffset = ((8 - now.day()) % 7) || 7
  // 下下周五 = 下周一 + 11 天
  const due = now.add(nextMondayOffset + 11, 'day').hour(23).minute(59)

  return JSON.stringify({
    title: '数据库原理课程大作业',
    course_name: '数据库原理',
    due_at: due.format('YYYY-MM-DDTHH:mm'),
    has_time: true,
    date_evidence: '下下周五 23:59 前',
    confidence: 0.88,
    deliverables: ['设计报告', '源码压缩包', '演示视频'],
    subtasks: [
      { title: '完成数据库表结构设计', est_minutes: 120 },
      { title: '实现并调试核心功能', est_minutes: 240 },
      { title: '写报告并录制演示视频', est_minutes: 90 }
    ],
    missing_fields: [],
    notes: '可以两人一组完成，验收时需要现场演示。'
  })
}

const server = http.createServer((request, response) => {
  if (request.method === 'POST' && request.url && request.url.endsWith('/chat/completions')) {
    let rawBody = ''
    request.on('data', (chunk) => {
      rawBody += chunk
      if (rawBody.length > 1_000_000) request.destroy()
    })
    request.on('end', () => {
      let body
      try {
        body = JSON.parse(rawBody)
      } catch {
        response.writeHead(400, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'invalid JSON body' } }))
        return
      }

      const userMessage = Array.isArray(body.messages)
        ? body.messages.filter((message) => message.role === 'user').map((message) => message.content).join('\n')
        : ''
      const content = mockContent(userMessage)
      const payload = {
        id: `mock-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'mock-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content },
            finish_reason: 'stop'
          }
        ]
      }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(payload))
      console.log(`[mock-ai] ${new Date().toLocaleTimeString()} 已响应 model=${body.model || '(未提供)'}`)
    })
    return
  }

  response.writeHead(404, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ error: { message: 'not found; use POST /v1/chat/completions' } }))
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock-ai] 已启动：http://127.0.0.1:${port}/v1`)
})
