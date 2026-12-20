// 开发期自测脚本：连接 Electron 的远程调试端口，检查界面并截图。
// 用法：node scripts/verify-ui.mjs [输出目录]
import fs from 'node:fs'
import path from 'node:path'

const port = process.env.CDP_PORT || '9222'
const outDir = process.argv[2] || path.resolve('.dev-data', 'shots')
fs.mkdirSync(outDir, { recursive: true })

async function getTarget() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      const targets = await res.json()
      const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'))
      if (page) return page
    } catch {
      // app 还没启动完成
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('没有找到 Electron 页面 target')
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    let nextId = 1
    const pending = new Map()
    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++
          return new Promise((res, rej) => {
            pending.set(id, { res, rej })
            ws.send(JSON.stringify({ id, method, params }))
          })
        },
        close() {
          ws.close()
        }
      })
    })
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) rej(new Error(msg.error.message))
        else res(msg.result)
      }
    })
    ws.addEventListener('error', (err) => reject(new Error(`WebSocket 错误：${err.message || err.type}`)))
  })
}

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || '页面脚本执行失败')
  }
  return result.result?.value
}

async function screenshot(client, name) {
  const result = await client.send('Page.captureScreenshot', { format: 'png' })
  const file = path.join(outDir, name)
  fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
  console.log('screenshot:', file)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const target = await getTarget()
console.log('target:', target.title, target.url)
const client = await connect(target.webSocketDebuggerUrl)

await client.send('Runtime.enable')
await sleep(800)

const text = await evaluate(client, 'document.body.innerText.slice(0, 400)')
console.log('--- page text ---')
console.log(text)

await screenshot(client, '01-empty.png')

// 载入示例数据
const clicked = await evaluate(
  client,
  `(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('载入示例数据')); if (!b) return false; b.click(); return true })()`
)
console.log('clicked sample button:', clicked)
await sleep(1200)
console.log('--- dashboard text after sample ---')
console.log(await evaluate(client, 'document.body.innerText.slice(0, 500)'))
await screenshot(client, '02-dashboard.png')

// 打开全部任务
await evaluate(
  client,
  `(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('全部任务')); b?.click(); return !!b })()`
)
await sleep(500)
await screenshot(client, '03-tasks.png')

// 打开第一个任务详情
await evaluate(client, `document.querySelector('.task-row')?.click()`)
await sleep(500)
await screenshot(client, '04-detail.png')
console.log('--- detail text ---')
console.log(await evaluate(client, 'document.body.innerText.slice(0, 400)'))

client.close()
