// 开发期 v0.4.1 自测脚本：验证独立的右下角悬浮提醒（类似 Steam 通知），
// 并确认主窗口没有弹窗遮罩、提醒去重和“发送测试提醒”都能工作。
//
// 前置条件：
//   1. 使用全新的数据库启动构建后的应用，例如：
//      DDL_DB_PATH=...dev-v4.db DDL_USER_DATA_DIR=... node_modules/electron/cli.js --no-sandbox --remote-debugging-port=9222 .
//   2. node scripts/verify-reminders.mjs [输出目录]
//
// 脚本会：创建一个 30 分钟后截止的任务 → 触发提醒 → 连接独立的 toast.html 窗口验证内容 →
// 确认主窗口没有遮罩 → 再次保存设置验证不重复推送 → 点击设置页“发送测试提醒”验证第二次悬浮提醒。
import fs from 'node:fs'
import path from 'node:path'

const port = process.env.CDP_PORT || '9222'
const outDir = process.argv[2] || path.resolve('.dev-data', 'shots-v4-toast')
fs.mkdirSync(outDir, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`)
  return res.json()
}

async function findTarget(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const targets = await listTargets()
      const target = targets.find(predicate)
      if (target) return target
    } catch {
      // 应用还没启动完成
    }
    await sleep(250)
  }
  throw new Error('没有找到所需的页面 target')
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
    ws.addEventListener('error', (event) => reject(new Error(`WebSocket 错误：${event.type}`)))
  })
}

async function connectTarget(target) {
  const client = await connect(target.webSocketDebuggerUrl)
  await client.send('Runtime.enable')
  await client.send('Page.enable')

  async function evaluate(expression) {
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

  async function waitForSelector(selector, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return true
      } catch {
        // 页面正在加载
      }
      await sleep(200)
    }
    return false
  }

  async function waitForText(text, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        if ((await evaluate('document.body.innerText')).includes(text)) return true
      } catch {
        // 页面正在加载
      }
      await sleep(200)
    }
    return false
  }

  return {
    client,
    evaluate,
    waitForSelector,
    waitForText,
    target,
    text: () => evaluate('document.body.innerText'),
    async clickByText(selector, text) {
      const clicked = await evaluate(
        `(() => {
          const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
            .find((node) => (node.textContent || '').includes(${JSON.stringify(text)}));
          if (!element) return false;
          element.click();
          return true;
        })()`
      )
      if (!clicked) throw new Error(`没有找到可点击的元素：${selector} 包含「${text}」`)
      await sleep(250)
    },
    async screenshot(name) {
      // 不在前台的窗口可能一直等不到合成帧，最多等 4 秒。
      await client.send('Page.bringToFront').catch(() => {})
      const result = await Promise.race([
        client.send('Page.captureScreenshot', { format: 'png' }),
        sleep(4000).then(() => null)
      ])
      if (!result) {
        console.log('截图跳过（窗口未在前台）：', name)
        return
      }
      const file = path.join(outDir, name)
      fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
      console.log('截图:', file)
    }
  }
}

const mainTarget = await findTarget((t) => t.type === 'page' && t.url.includes('index.html'), 15000)
const main = await connectTarget(mainTarget)
console.log('主窗口:', main.target.title)
if (!(await main.waitForSelector('.app-shell', 15000))) throw new Error('应用界面没有加载')
await sleep(500)

// 先关闭后台检查，保证稍后的第一次提醒由测试脚本主动触发。
await main.evaluate(`window.api.saveSettings({ remindersEnabled: false })`)

function pad(value) {
  return String(value).padStart(2, '0')
}

function localDueAt(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 1. 创建一个 30 分钟后截止的任务
const dueAt = localDueAt(new Date(Date.now() + 30 * 60 * 1000))
const created = await main.evaluate(
  `window.api.createTask(${JSON.stringify({
    title: '提醒验证任务',
    courseName: '提醒测试课',
    dueAt,
    hasTime: true,
    priority: 'high',
    status: 'todo',
    note: '用于自动验证右下角悬浮提醒',
    deliverables: [],
    subtasks: []
  })})`
)
if (!created || !created.id) throw new Error('创建提醒验证任务失败')
console.log('已创建任务:', created.id, created.title, created.due_at)

// 重新加载主界面
await main.client.send('Page.reload', { ignoreCache: true })
if (!(await main.waitForSelector('.app-shell', 15000))) throw new Error('刷新后应用界面没有加载')
await sleep(700)

// 2. 重新开启提醒并保存设置：主进程会立即检查一次，并弹出独立的右下角悬浮窗
const saved = await main.evaluate(
  `window.api.saveSettings({ remindersEnabled: true, reminderLeadMinutes: 60 })`
)
if (!saved.remindersEnabled || saved.reminderLeadMinutes !== 60) {
  throw new Error('提醒设置没有正确保存')
}

const toastTarget = await findTarget(
  (t) => t.type === 'page' && t.url.includes('toast.html'),
  8000
)
const toast = await connectTarget(toastTarget)
console.log('悬浮窗 target:', toastTarget.url)
if (!(await toast.waitForSelector('.toast', 5000))) throw new Error('悬浮提醒卡片没有加载出来')
await sleep(250)

const toastText = await toast.text()
console.log('\n--- 右下角悬浮提醒 ---')
console.log(toastText)
if (!toastText.includes('提醒验证任务')) throw new Error('悬浮提醒里没有提醒验证任务')
if (!toastText.includes('提醒测试课')) throw new Error('悬浮提醒里没有课程名')
if (!toastText.includes('还有')) throw new Error('悬浮提醒里没有剩余时间')
if (await main.evaluate(`!!document.querySelector('.reminder-overlay')`)) {
  throw new Error('主窗口里仍然出现了遮挡式弹窗')
}
await toast.screenshot('01-toast-reminder.png')

// 3. 再次保存设置不应产生第二次推送：用 MutationObserver 观察悬浮窗是否被重新渲染。
await toast.evaluate(`(() => {
  window.__toastMutations = 0;
  window.__toastObserver?.disconnect();
  window.__toastObserver = new MutationObserver((list) => { window.__toastMutations += list.length; });
  window.__toastObserver.observe(document.getElementById('toast-root'), {
    childList: true, subtree: true, characterData: true
  });
  return true;
})()`)
await main.evaluate(`window.api.saveSettings({ remindersEnabled: true, reminderLeadMinutes: 60 })`)
await sleep(1200)
const mutations = await toast.evaluate(`(() => {
  window.__toastObserver?.disconnect();
  return window.__toastMutations;
})()`)
if (mutations !== 0) throw new Error(`同一截止时间的提醒被重复推送（DOM 变化 ${mutations} 次）`)
console.log('去重检查通过：再次保存设置没有重新渲染悬浮窗')

// 4. 设置页：点击“发送测试提醒”，排队后应出现第二条悬浮提醒
await main.clickByText('.nav-item', '设置')
if (!(await main.waitForText('启动与截止提醒'))) throw new Error('设置页没有显示启动与截止提醒区块')
await sleep(300)
await main.clickByText('button', '发送测试提醒')

let testToastShown = false
const deadline = Date.now() + 12000
while (Date.now() < deadline) {
  const text = await toast.text()
  if (text.includes('测试任务：数据库大作业')) {
    testToastShown = true
    break
  }
  await sleep(250)
}
if (!testToastShown) {
  console.log('当前悬浮窗内容:', await toast.text())
  throw new Error('发送测试提醒后没有出现对应的悬浮提醒')
}
await sleep(250)
const testToastText = await toast.text()
console.log('\n--- 测试提醒 ---')
console.log(testToastText)
await toast.screenshot('02-toast-test-reminder.png')

const mainAfterTest = await main.text()
if (!mainAfterTest.includes('测试提醒已发送')) {
  throw new Error('测试提醒没有报告已发送')
}

// 关闭当前悬浮提醒，避免测试结束后停留在屏幕上
await toast.evaluate(`document.querySelector('.toast-close')?.click()`)
await sleep(300)

toast.client.close()
main.client.close()
console.log('\n右下角悬浮提醒自测完成。')
