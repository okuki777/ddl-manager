// 开发期 v0.4 自测脚本：连接 Electron 远程调试端口，验证截止提醒与提醒设置。
//
// 前置条件：
//   1. 使用全新的数据库启动构建后的应用，例如：
//      DDL_DB_PATH=...dev-v4.db DDL_USER_DATA_DIR=... node_modules/electron/cli.js --no-sandbox --remote-debugging-port=9222 .
//   2. node scripts/verify-reminders.mjs [输出目录]
//
// 脚本会：通过 IPC 创建一个 30 分钟后截止的任务 → 触发一次提醒检查 →
// 断言应用内弹窗出现并显示任务信息 → 点“查看任务”进入详情 → 再次保存设置验证不重复提醒 →
// 打开设置页验证提醒区 UI → 点“发送测试提醒”并断言测试弹窗出现。
import fs from 'node:fs'
import path from 'node:path'

const port = process.env.CDP_PORT || '9222'
const outDir = process.argv[2] || path.resolve('.dev-data', 'shots-v4')
fs.mkdirSync(outDir, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function getTarget() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      const targets = await res.json()
      const page = targets.find((target) => target.type === 'page' && target.url.includes('index.html'))
      if (page) return page
    } catch {
      // 应用还没启动完成
    }
    await sleep(500)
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
    ws.addEventListener('error', (event) => reject(new Error(`WebSocket 错误：${event.type}`)))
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
  // CDP 截图在被其他窗口遮挡时可能一直等不到合成帧；最多等 4 秒，超时就跳过。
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

const target = await getTarget()
console.log('页面:', target.title, target.url)
const client = await connect(target.webSocketDebuggerUrl)
await client.send('Runtime.enable')
await client.send('Page.enable')
await sleep(700)

const pageText = () => evaluate(client, 'document.body.innerText')
const includesText = async (text) => (await pageText()).includes(text)

async function waitForText(text, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await includesText(text)) return true
    } catch {
      // 页面正在刷新
    }
    await sleep(250)
  }
  return false
}

async function waitForSelector(selector, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await evaluate(client, `!!document.querySelector(${JSON.stringify(selector)})`)) return true
    } catch {
      // 页面正在切换
    }
    await sleep(250)
  }
  return false
}

async function clickByText(selector, text) {
  const clicked = await evaluate(
    client,
    `(() => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((node) => (node.textContent || '').includes(${JSON.stringify(text)}));
      if (!element) return false;
      element.click();
      return true;
    })()`
  )
  if (!clicked) throw new Error(`没有找到可点击的元素：${selector} 包含「${text}」`)
  await sleep(300)
}

function pad(value) {
  return String(value).padStart(2, '0')
}

function localDueAt(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 0. 等应用外壳和示例入口加载好
if (!(await waitForSelector('.app-shell', 15000))) {
  throw new Error('应用界面没有加载')
}
await sleep(500)

// 先关闭后台定时检查，确保稍后由我们主动触发第一次提醒，避免测试时序不稳定
await evaluate(client, `window.api.saveSettings({ remindersEnabled: false })`)

// 1. 通过白名单 IPC 创建一个 30 分钟后截止的任务
const dueAt = localDueAt(new Date(Date.now() + 30 * 60 * 1000))
const created = await evaluate(
  client,
  `window.api.createTask(${JSON.stringify({
    title: '提醒验证任务',
    courseName: '提醒测试课',
    dueAt,
    hasTime: true,
    priority: 'high',
    status: 'todo',
    note: '用于自动验证截止提醒弹窗',
    deliverables: [],
    subtasks: []
  })})`
)
if (!created || !created.id) throw new Error('创建提醒验证任务失败')
console.log('已创建任务:', created.id, created.title, created.due_at)

// 刷新界面，让任务列表和提醒监听器重新载入到最新状态
await client.send('Page.reload', { ignoreCache: true })
if (!(await waitForSelector('.app-shell', 15000))) throw new Error('刷新后应用界面没有加载')
await sleep(800)

// 2. 重新开启提醒并设置提前 60 分钟：保存设置会立即触发一次提醒检查
const saved = await evaluate(
  client,
  `window.api.saveSettings({ remindersEnabled: true, reminderLeadMinutes: 60 })`
)
if (!saved.remindersEnabled || saved.reminderLeadMinutes !== 60) {
  throw new Error('提醒设置没有正确保存')
}

if (!(await waitForSelector('.reminder-overlay', 6000))) {
  console.log('\n--- 当前页面 ---')
  console.log(await pageText())
  throw new Error('到点提醒没有显示应用内弹窗')
}
await sleep(300)

const popupText = await evaluate(client, `document.querySelector('.reminder-card')?.innerText || ''`)
console.log('\n--- 提醒弹窗 ---')
console.log(popupText)
if (!popupText.includes('提醒验证任务')) throw new Error('提醒弹窗里没有提醒验证任务')
if (!popupText.includes('提醒测试课')) throw new Error('提醒弹窗里没有课程名')
if (!popupText.includes('还有')) throw new Error('提醒弹窗里没有剩余时间')
await screenshot(client, '01-reminder-popup.png')

// 3. 点击“查看任务”，应关闭弹窗并进入任务详情
await clickByText('.reminder-overlay button', '查看任务')
if (await waitForSelector('.reminder-overlay', 1000)) {
  throw new Error('点击查看任务后提醒弹窗没有关闭')
}
if (!(await waitForText('提醒验证任务', 5000))) {
  throw new Error('点击查看任务后没有进入任务详情')
}
await sleep(300)
await screenshot(client, '02-task-detail.png')

// 4. 再次保存提醒设置：同一任务的同一截止时间不应该再次弹窗
await evaluate(client, `window.api.saveSettings({ remindersEnabled: true, reminderLeadMinutes: 60 })`)
await sleep(1200)
if (await evaluate(client, `!!document.querySelector('.reminder-overlay')`)) {
  throw new Error('同一截止时间的提醒被重复触发')
}
console.log('去重检查通过：再次保存设置没有重复弹窗')

// 5. 刷新页面，让 App 重新读取数据库里刚保存的提醒设置（脚本直接调用了 IPC，绕过了设置页）
await client.send('Page.reload', { ignoreCache: true })
if (!(await waitForSelector('.app-shell', 15000))) throw new Error('刷新后应用界面没有加载')
await sleep(800)

// 设置页：验证提醒与启动区块、状态和“发送测试提醒”
await clickByText('.nav-item', '设置')
if (!(await waitForText('启动与截止提醒'))) throw new Error('设置页没有显示启动与截止提醒区块')
await sleep(300)
const settingsCheck = await evaluate(
  client,
  `(() => {
    const checkboxes = [...document.querySelectorAll('.check-row input[type="checkbox"]')];
    const select = document.querySelector('.reminder-lead-field select');
    return {
      checkboxCount: checkboxes.length,
      firstChecked: checkboxes[0]?.checked ?? null,
      secondChecked: checkboxes[1]?.checked ?? null,
      leadValue: select ? select.value : null
    };
  })()`
)
console.log('设置页状态:', JSON.stringify(settingsCheck))
if (settingsCheck.checkboxCount !== 2) throw new Error('设置页没有两个提醒/自启动开关')
if (settingsCheck.firstChecked !== true) throw new Error('截止提醒默认应为开启')
if (settingsCheck.leadValue !== '60') throw new Error('提前提醒时间默认应为 60 分钟')
await screenshot(client, '03-settings-reminders.png')

await clickByText('button', '发送测试提醒')
if (!(await waitForSelector('.reminder-overlay', 5000))) {
  throw new Error('发送测试提醒后没有出现应用内弹窗')
}
const testPopupText = await evaluate(client, `document.querySelector('.reminder-card')?.innerText || ''`)
if (!testPopupText.includes('测试任务：数据库大作业')) {
  throw new Error('测试提醒弹窗内容不正确')
}
await screenshot(client, '04-test-reminder.png')
await clickByText('.reminder-overlay button', '知道了')
if (await waitForSelector('.reminder-overlay', 1000)) throw new Error('关闭测试提醒后弹窗还在')
await sleep(400)
const afterTest = await pageText()
if (!afterTest.includes('测试提醒已发送')) {
  throw new Error('测试提醒没有报告已发送（应用内弹窗与系统通知路径都不可用）')
}
console.log('测试提醒状态: 已发送')
await screenshot(client, '05-settings-after-test.png')

// 6. 自动启动状态仅做读取校验，不在这里改写系统登录项。
const settingsView = await evaluate(client, `window.api.getSettings()`)
console.log('当前设置:', JSON.stringify(settingsView))
if (settingsView.autoStart !== false) {
  console.log('注意：当前 login item 状态不是 false，请检查是否已有自启动配置：', settingsView.autoStart)
}

client.close()
console.log('\n提醒功能自测完成。')
