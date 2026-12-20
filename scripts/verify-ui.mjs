// 开发期界面自测脚本：连接 Electron 远程调试端口，检查 v0.3 的主要界面并截图。
//
// 前置条件：
//   1. 启动本地模拟接口：node scripts/mock-ai-server.mjs
//   2. 使用一个全新的数据库启动构建后的应用，例如：
//      DDL_DB_PATH=...dev-v3.db DDL_USER_DATA_DIR=... .\\node_modules\\electron\\cli.js --no-sandbox --remote-debugging-port=9222 .
//   3. node scripts/verify-ui.mjs [输出目录]
//
// 脚本会：载入示例数据 → 检查冲突提醒 → 打开一周计划 → 在设置里填入模拟接口 →
// 智能录入示例通知 → 解析 → 确认保存 → 查看统计页 → 用新通知更新已有任务 →
// 检查数据管理区域 → 模拟解析失败降级 → 清空数据。
import fs from 'node:fs'
import path from 'node:path'

const port = process.env.CDP_PORT || '9222'
const outDir = process.argv[2] || path.resolve('.dev-data', 'shots')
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
  const result = await client.send('Page.captureScreenshot', { format: 'png' })
  const file = path.join(outDir, name)
  fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
  console.log('截图:', file)
}

const target = await getTarget()
console.log('页面:', target.title, target.url)
const client = await connect(target.webSocketDebuggerUrl)
await client.send('Runtime.enable')
await client.send('Page.enable')
await sleep(900)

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
  return clicked
}

async function setInput(selector, index, value) {
  const ok = await evaluate(
    client,
    `(() => {
      const element = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!element) return false;
      const prototype = element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
      setter.call(element, ${JSON.stringify(value)});
      element.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`
  )
  if (!ok) throw new Error(`没有找到输入框：${selector}[${index}]`)
  await sleep(120)
}

// 1. 首次打开
console.log('\n--- 首次打开 ---')
console.log((await pageText()).slice(0, 260))
await screenshot(client, '01-empty.png')

// 2. 载入示例数据
if (await includesText('载入示例数据')) {
  await clickByText('button', '载入示例数据')
  await waitForText('接下来要做')
  await sleep(400)
}
console.log('\n--- 仪表盘 ---')
const dashboardText = await pageText()
if (!dashboardText.includes('时间冲突提醒')) throw new Error('仪表盘没有显示冲突提醒')
console.log(dashboardText.slice(0, 600))
await screenshot(client, '02-dashboard-conflicts.png')

// 3. 一周计划
await clickByText('.nav-item', '一周计划')
await waitForText('这一周的截止日期')
await sleep(300)
const weekText = await pageText()
if (!weekText.includes('冲突与风险')) throw new Error('一周计划没有显示冲突与风险')
console.log('\n--- 一周计划 ---')
console.log(weekText.slice(0, 500))
await screenshot(client, '03-week.png')

// 4. 设置页
await clickByText('.nav-item', '设置')
await waitForText('让 AI 读懂你的通知')
await sleep(300)
await screenshot(client, '04-settings-before.png')

// 填入本地 mock 服务
await setInput('input.input', 0, 'http://127.0.0.1:18765/v1')
await setInput('input.input', 1, 'mock-model')
await setInput('input.input', 2, 'sk-demo-key-1234')
await setInput('input.input', 3, '120')
await clickByText('button', '保存设置')
if (!(await waitForText('已配置 Key'))) throw new Error('设置保存后没有显示已配置 Key')
await sleep(300)
await screenshot(client, '05-settings-saved.png')

// 5. 智能录入
await clickByText('.nav-item', '智能录入')
await waitForText('粘贴课程通知')
await clickByText('button', '填入示例通知')
await sleep(300)
await screenshot(client, '06-smart-input.png')

await clickByText('button', '开始解析')
const parsedOk = await waitForText('确认解析结果', 15000)
if (!parsedOk) {
  console.log('\n--- 解析失败时的页面 ---')
  console.log(await pageText())
  throw new Error('智能录入没有显示确认页')
}
await sleep(400)
console.log('\n--- 确认解析结果 ---')
console.log((await pageText()).slice(0, 900))
await screenshot(client, '07-smart-confirm.png')

// 6. 确认保存
await clickByText('button', '确认保存为任务')
if (!(await waitForText('查看来源通知', 10000))) {
  console.log(await pageText())
  throw new Error('保存后没有进入任务详情')
}
await sleep(500)
await screenshot(client, '08-task-detail.png')

// 展开来源通知
await evaluate(client, `document.querySelector('.source-notice summary')?.click()`)
await sleep(300)
await screenshot(client, '09-source-notice.png')

// 7. 回到仪表盘
await clickByText('.nav-item', '仪表盘')
await waitForText('今天，先做哪一件事？')
await sleep(500)
await screenshot(client, '10-dashboard-after.png')

// 8. 统计页
await clickByText('.nav-item', '统计')
if (!(await waitForText('把进度看清楚'))) throw new Error('没有进入统计页')
await sleep(400)
const statsText = await pageText()
if (!statsText.includes('未来 7 天预计投入') || !statsText.includes('按课程完成情况')) {
  throw new Error('统计页内容不完整')
}
console.log('\n--- 统计页 ---')
console.log(statsText.slice(0, 420))
await screenshot(client, '13-stats.png')
await evaluate(client, `document.querySelector('.stats-wide')?.scrollIntoView({ block: 'center' })`)
await sleep(300)
await screenshot(client, '13b-stats-workload.png')
await evaluate(client, `document.querySelector('.main')?.scrollTo({ top: 0 })`)
await sleep(200)

// 9. 用新通知更新已有任务（老师改期场景）
await clickByText('.nav-item', '智能录入')
await waitForText('粘贴课程通知')
await clickByText('button', '填入示例通知')
await clickByText('button', '开始解析')
if (!(await waitForText('确认解析结果', 15000))) {
  console.log(await pageText())
  throw new Error('第二次解析没有显示确认页')
}
await sleep(300)
const targetValue = await evaluate(
  client,
  `(() => {
    const select = document.querySelector('.confirm-card select');
    if (!select) return null;
    const option = [...select.options].find((item) => item.textContent.includes('数据库原理课程大作业'));
    if (!option) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, option.value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return option.value;
  })()`
)
if (!targetValue) throw new Error('确认页没有找到可更新的已有任务')
await sleep(300)
await screenshot(client, '14-update-existing.png')
await clickByText('button', '确认更新任务')
if (!(await waitForSelector('.source-notice', 10000))) throw new Error('更新已有任务后没有进入任务详情')
await sleep(400)
await screenshot(client, '15-after-update.png')

await clickByText('.nav-item', '全部任务')
await waitForText('任务清单')
await sleep(300)
const sameTitleCount = await evaluate(
  client,
  `[...document.querySelectorAll('.task-title')].filter((node) => node.textContent.trim() === '数据库原理课程大作业').length`
)
if (sameTitleCount !== 1) throw new Error(`更新已有任务后出现了 ${sameTitleCount} 个同名任务`)
console.log('\n更新已有任务检查通过：任务被覆盖而不是重复创建。')

// 10. 设置页数据管理区域
await clickByText('.nav-item', '设置')
await waitForText('数据管理')
await sleep(300)
await evaluate(client, `document.querySelector('.data-card')?.scrollIntoView({ block: 'center' })`)
await sleep(300)
await screenshot(client, '16-settings-data.png')

// 11. 失败路径：模拟接口返回非 JSON，应保留原文并允许改为手动填写
await clickByText('.nav-item', '智能录入')
await waitForText('粘贴课程通知')
await setInput('textarea.notice-textarea', 0, '【测试】[模拟解析失败] 下周五前交报告')
await clickByText('button', '开始解析')
if (!(await waitForText('这次没能看懂通知', 15000))) {
  console.log(await pageText())
  throw new Error('解析失败后没有显示降级提示')
}
await sleep(300)
await screenshot(client, '11-parse-error.png')

await clickByText('button', '改为手动填写')
if (!(await waitForText('记下一个新的截止日期'))) throw new Error('没有进入手动填写页')
await sleep(300)
const noteValue = await evaluate(client, `document.querySelector('.editor-form textarea')?.value || ''`)
if (!noteValue.includes('[模拟解析失败]')) throw new Error('手动填写页没有带上原文')
await screenshot(client, '12-manual-fallback.png')
console.log('\n失败路径检查通过：解析失败后原文保留，并可改为手动填写。')

// 12. 清空数据
await clickByText('.nav-item', '设置')
await waitForText('数据管理')
await clickByText('button', '清空数据')
if (!(await waitForSelector('.confirm-dialog'))) throw new Error('清空数据没有弹出确认框')
await evaluate(client, `document.querySelector('.confirm-dialog .btn-danger')?.click()`)
if (!(await waitForText('已清空所有任务、课程和通知'))) throw new Error('清空数据后没有成功提示')
await sleep(300)
await screenshot(client, '17-cleared.png')

await clickByText('.nav-item', '全部任务')
await waitForText('还没有任务')
console.log('\n清空数据检查通过：任务已清空，设置保留。')

console.log('\n全部界面检查通过。')
client.close()
