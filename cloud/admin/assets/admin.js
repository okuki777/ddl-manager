const TOKEN_KEY = 'ddl_admin_token'

const state = {
  token: sessionStorage.getItem(TOKEN_KEY),
  admin: null,
  view: 'overview',
  overview: null,
  users: {
    query: '',
    status: 'all',
    offset: 0,
    limit: 20,
    total: 0,
    items: [],
    loaded: false
  },
  devices: { loaded: false, items: [] },
  userDetail: null,
  currentUserId: null,
  confirmAction: null,
  passwordTarget: null,
  busy: false
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
})

const VIEW_META = {
  overview: {
    eyebrow: 'OVERVIEW',
    title: '概览',
    subtitle: '查看注册用户、设备与云端同步概况。'
  },
  users: {
    eyebrow: 'USER MANAGEMENT',
    title: '用户管理',
    subtitle: '查看账号状态、设备数量与云端任务快照，处理账号启停和密码重置。'
  },
  devices: {
    eyebrow: 'DEVICES',
    title: '设备',
    subtitle: '查看已经在该服务器登录过的电脑。'
  }
}

class ApiError extends Error {
  constructor(message, status, code) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

function $(id) {
  return document.getElementById(id)
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      case "'":
        return '&#39;'
      default:
        return char
    }
  })
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return dateFormatter.format(date)
}

function formatNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString('zh-CN') : '0'
}

function formatPlatform(value) {
  switch (String(value || '').toLowerCase()) {
    case 'win32':
    case 'windows':
      return 'Windows'
    case 'darwin':
    case 'macos':
      return 'macOS'
    case 'linux':
      return 'Linux'
    default:
      return value ? String(value) : '未知'
  }
}

function formatTaskStatus(status) {
  switch (status) {
    case 'done':
      return '已完成'
    case 'doing':
      return '进行中'
    case 'todo':
      return '待办'
    default:
      return status || '待办'
  }
}

function badge(text, tone = 'muted') {
  return `<span class="badge badge-${tone}">${escapeHtml(text)}</span>`
}

function loadingMarkup(text) {
  return `<div class="loading-line"><span class="spinner"></span>${escapeHtml(text)}</div>`
}

function emptyMarkup(title, text = '') {
  return `<div class="empty-state"><strong>${escapeHtml(title)}</strong>${text ? escapeHtml(text) : ''}</div>`
}

function toast(message, tone = 'info') {
  const container = $('toast-container')
  const node = document.createElement('div')
  node.className = `toast${tone === 'error' ? ' is-error' : tone === 'success' ? ' is-success' : ''}`
  node.textContent = message
  container.appendChild(node)
  window.setTimeout(() => node.remove(), 3800)
}

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth && state.token) headers.Authorization = `Bearer ${state.token}`

  let response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    })
  } catch {
    throw new ApiError('无法连接到后台服务器，请确认服务已启动。', 0, 'network_error')
  }

  let payload = null
  const text = await response.text()
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    const message = payload?.error?.message || `请求失败（HTTP ${response.status}）`
    if (response.status === 401 && auth) {
      clearSession('登录已失效，请重新登录。')
    }
    throw new ApiError(message, response.status, payload?.error?.code)
  }
  return payload
}

function showLoginError(message) {
  const node = $('login-error')
  if (!node) return
  node.textContent = message || ''
  node.hidden = !message
}

function showLoginView() {
  $('app-view').hidden = true
  $('login-view').hidden = false
  window.setTimeout(() => $('login-username')?.focus(), 0)
}

function showAppView() {
  $('login-view').hidden = true
  $('app-view').hidden = false
  if (state.admin) {
    const displayName = state.admin.displayName || state.admin.username || '管理员'
    $('admin-name').textContent = displayName
    $('admin-username').textContent = `@${state.admin.username || 'admin'}`
    $('admin-avatar').textContent = Array.from(displayName)[0]?.toUpperCase() || 'A'
  }
}

function closeModal(id) {
  const modal = $(id)
  if (!modal) return
  modal.hidden = true
  if (id === 'confirm-modal') {
    state.confirmAction = null
  } else if (id === 'password-modal') {
    state.passwordTarget = null
    $('password-form')?.reset()
    $('password-error').hidden = true
    $('password-error').textContent = ''
  } else if (id === 'user-modal') {
    state.currentUserId = null
    state.userDetail = null
  }
}

function closeAllModals() {
  for (const id of ['user-modal', 'confirm-modal', 'password-modal']) closeModal(id)
}

function clearSession(message = '') {
  state.token = null
  state.admin = null
  state.userDetail = null
  state.currentUserId = null
  state.overview = null
  state.users = { ...state.users, items: [], total: 0, loaded: false }
  state.devices = { loaded: false, items: [] }
  sessionStorage.removeItem(TOKEN_KEY)
  closeAllModals()
  $('login-password').value = ''
  showLoginView()
  showLoginError(message)
}

function setNavActive(view) {
  document.querySelectorAll('.nav-item[data-view]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.view === view)
  })
}

function showView(view) {
  state.view = view
  const meta = VIEW_META[view] || VIEW_META.overview
  $('page-eyebrow').textContent = meta.eyebrow
  $('page-title').textContent = meta.title
  $('page-subtitle').textContent = meta.subtitle
  setNavActive(view)
  for (const name of ['overview', 'users', 'devices']) {
    const node = $(`view-${name}`)
    if (node) node.hidden = name !== view
  }
  if (view === 'overview') void loadOverview()
  else if (view === 'users') void loadUsers()
  else if (view === 'devices') void loadDevices()
}

function statCard(label, value, foot) {
  return `
    <article class="stat-card">
      <span class="stat-label">${escapeHtml(label)}</span>
      <strong class="stat-value">${escapeHtml(value)}</strong>
      <span class="stat-foot">${escapeHtml(foot)}</span>
    </article>`
}

function userNameCell(user) {
  const displayName = user.displayName || user.username || '未命名'
  const initial = Array.from(displayName)[0]?.toUpperCase() || '?'
  return `
    <div class="user-cell">
      <span class="user-avatar" aria-hidden="true">${escapeHtml(initial)}</span>
      <div>
        <strong>${escapeHtml(displayName)}</strong>
        <span>@${escapeHtml(user.username)}</span>
      </div>
    </div>`
}

function userStatusBadge(disabled) {
  return disabled ? badge('已停用', 'danger') : badge('正常', 'success')
}

function syncTaskCell(sync) {
  if (!sync) return '<span class="muted">—</span>'
  return `<strong class="num">${formatNumber(sync.taskCount)}</strong> <span class="muted">个任务</span> <span class="muted">· 已完成 ${formatNumber(sync.doneCount)}</span>`
}

function syncVersionCell(sync) {
  if (!sync) return badge('尚未同步', 'muted')
  return `<div>${badge(`第 ${sync.revision} 版`, 'brand')}</div><span class="muted">${escapeHtml(formatDate(sync.updatedAt))}</span>`
}

function userRow(user, compact = false) {
  const actions = `
    <div class="row-actions">
      <button class="btn btn-secondary btn-sm" type="button" data-action="view-user" data-id="${user.id}">详情</button>
      <button class="btn ${user.disabled ? 'btn-ghost' : 'btn-danger-ghost'} btn-sm" type="button"
        data-action="toggle-user" data-id="${user.id}" data-disabled="${user.disabled ? '1' : '0'}">
        ${user.disabled ? '启用' : '停用'}
      </button>
    </div>`
  if (compact) {
    return `
      <tr>
        <td>${userNameCell(user)}</td>
        <td>${userStatusBadge(user.disabled)}</td>
        <td>${syncTaskCell(user.sync)}</td>
        <td class="nowrap">${user.lastLoginAt ? escapeHtml(formatDate(user.lastLoginAt)) : '<span class="muted">从未登录</span>'}</td>
        <td>${actions}</td>
      </tr>`
  }
  return `
    <tr>
      <td>${userNameCell(user)}</td>
      <td>${userStatusBadge(user.disabled)}</td>
      <td class="num">${formatNumber(user.deviceCount)}</td>
      <td>${syncTaskCell(user.sync)}</td>
      <td class="nowrap">${syncVersionCell(user.sync)}</td>
      <td class="nowrap">${user.lastLoginAt ? escapeHtml(formatDate(user.lastLoginAt)) : '<span class="muted">从未登录</span>'}</td>
      <td>${actions}</td>
    </tr>`
}

function usersTable(items, compact = false) {
  if (!items.length) {
    return emptyMarkup('还没有用户', '用户会在桌面端注册并登录；注册后可以在这里管理。')
  }
  const head = compact
    ? '<tr><th>用户</th><th>状态</th><th>云端任务</th><th>最后登录</th><th>操作</th></tr>'
    : '<tr><th>用户</th><th>状态</th><th>设备</th><th>云端任务</th><th>同步版本</th><th>最后登录</th><th>操作</th></tr>'
  return `<table><thead>${head}</thead><tbody>${items.map((user) => userRow(user, compact)).join('')}</tbody></table>`
}

function renderOverview(data) {
  state.overview = data
  const stats = data.stats || {}
  const doneRate = stats.totalTasks ? `${Math.round((stats.doneTasks / stats.totalTasks) * 100)}%` : '—'
  const cards = [
    ['总用户', formatNumber(stats.totalUsers), '已注册的普通用户'],
    ['正常用户', formatNumber(stats.activeUsers), '可以登录与同步'],
    ['已停用', formatNumber(stats.disabledUsers), '禁止登录与同步'],
    ['已同步用户', formatNumber(stats.syncedUsers), '至少上传过一次快照'],
    ['设备总数', formatNumber(stats.totalDevices), '登录过的电脑'],
    ['云端任务', formatNumber(stats.totalTasks), '所有用户快照中的任务'],
    ['已完成任务', formatNumber(stats.doneTasks), `任务完成率 ${doneRate}`],
    ['云端课程', formatNumber(stats.totalCourses), `通知 ${formatNumber(stats.totalNotices)} 条`]
  ]
  $('overview-stats').innerHTML = cards.map(([label, value, foot]) => statCard(label, value, foot)).join('')
  $('recent-users').innerHTML = usersTable(data.recentUsers || [], true)
}

async function loadOverview() {
  $('overview-stats').innerHTML = loadingMarkup('正在读取概览…')
  $('recent-users').innerHTML = ''
  try {
    const data = await api('/api/admin/overview')
    renderOverview(data)
  } catch (error) {
    $('overview-stats').innerHTML = ''
    $('recent-users').innerHTML = `<div class="empty-state">${escapeHtml(error.message || '读取概览失败')}</div>`
    if (error.status !== 401) toast(error.message || '读取概览失败', 'error')
  }
}

function renderPagination() {
  const { offset, limit, total } = state.users
  const from = total === 0 ? 0 : offset + 1
  const to = Math.min(total, offset + limit)
  $('users-pagination').innerHTML = `
    <span class="pager-info">第 ${from}–${to} 条，共 ${formatNumber(total)} 条</span>
    <button class="btn btn-secondary btn-sm" type="button" data-action="users-prev" ${offset <= 0 ? 'disabled' : ''}>上一页</button>
    <button class="btn btn-secondary btn-sm" type="button" data-action="users-next" ${offset + limit >= total ? 'disabled' : ''}>下一页</button>`
}

async function loadUsers() {
  $('users-table').innerHTML = loadingMarkup('正在读取用户列表…')
  $('users-pagination').innerHTML = ''
  const params = new URLSearchParams({
    limit: String(state.users.limit),
    offset: String(state.users.offset),
    status: state.users.status
  })
  if (state.users.query) params.set('q', state.users.query)
  try {
    const data = await api(`/api/admin/users?${params.toString()}`)
    if (
      data.items.length === 0 &&
      data.total > 0 &&
      state.users.offset >= data.total
    ) {
      state.users.offset = Math.max(0, Math.floor((data.total - 1) / state.users.limit) * state.users.limit)
      await loadUsers()
      return
    }
    state.users.items = data.items
    state.users.total = data.total
    state.users.loaded = true
    $('users-table').innerHTML = usersTable(data.items, false)
    renderPagination()
  } catch (error) {
    $('users-table').innerHTML = `<div class="empty-state">${escapeHtml(error.message || '读取用户列表失败')}</div>`
    if (error.status !== 401) toast(error.message || '读取用户列表失败', 'error')
  }
}

function devicesTable(devices, showUser = true) {
  if (!devices.length) {
    return emptyMarkup('还没有设备', '桌面端用户登录后，设备会出现在这里。')
  }
  return `<table>
    <thead>
      <tr>${showUser ? '<th>用户</th>' : ''}<th>设备</th><th>平台</th><th>最近活跃</th><th>首次登录</th></tr>
    </thead>
    <tbody>
      ${devices
        .map(
          (device) => `<tr>
            ${showUser ? `<td>${device.user ? `<strong>${escapeHtml(device.user.displayName)}</strong><br><span class="muted">@${escapeHtml(device.user.username)}</span>` : '—'}</td>` : ''}
            <td>${escapeHtml(device.name)}${device.clientDeviceId ? `<br><span class="muted">${escapeHtml(device.clientDeviceId)}</span>` : ''}</td>
            <td>${escapeHtml(formatPlatform(device.platform))}</td>
            <td class="nowrap">${escapeHtml(formatDate(device.lastSeenAt))}</td>
            <td class="nowrap">${escapeHtml(formatDate(device.createdAt))}</td>
          </tr>`
        )
        .join('')}
    </tbody>
  </table>`
}

async function loadDevices() {
  $('devices-table').innerHTML = loadingMarkup('正在读取设备列表…')
  try {
    const data = await api('/api/admin/devices')
    state.devices.items = data.devices
    state.devices.loaded = true
    $('devices-table').innerHTML = devicesTable(data.devices, true)
  } catch (error) {
    $('devices-table').innerHTML = `<div class="empty-state">${escapeHtml(error.message || '读取设备列表失败')}</div>`
    if (error.status !== 401) toast(error.message || '读取设备列表失败', 'error')
  }
}

function syncDetailSection(sync) {
  if (!sync) {
    return `<div class="detail-section">
      <h3>云端同步 <span>尚未同步</span></h3>
      <div class="mini-table-wrap">${emptyMarkup('该用户还没有上传过快照', '用户在桌面端登录并完成第一次同步后，这里会显示任务和课程。')}</div>
    </div>`
  }
  const doneRate = sync.taskCount ? Math.round((sync.doneCount / sync.taskCount) * 100) : 0
  return `<div class="detail-section">
    <h3>云端同步 <span>${escapeHtml(formatDate(sync.updatedAt))}</span></h3>
    <div class="detail-grid">
      <div class="detail-item"><span>同步版本</span><strong>第 ${sync.revision} 版</strong></div>
      <div class="detail-item"><span>任务</span><strong>${formatNumber(sync.taskCount)} 个</strong></div>
      <div class="detail-item"><span>已完成</span><strong>${formatNumber(sync.doneCount)} 个（${doneRate}%）</strong></div>
      <div class="detail-item"><span>课程 / 通知</span><strong>${formatNumber(sync.courseCount)} / ${formatNumber(sync.noticeCount)}</strong></div>
    </div>
  </div>`
}

function detailTasksSection(preview) {
  if (!preview) return ''
  const tasks = preview.tasks || []
  const taskTable = tasks.length
    ? `<div class="mini-table-wrap"><table>
        <thead><tr><th>任务</th><th>课程</th><th>状态</th><th>截止时间</th><th>子任务</th></tr></thead>
        <tbody>${tasks
          .map(
            (task) => `<tr>
              <td>${escapeHtml(task.title || '（无标题）')}</td>
              <td>${escapeHtml(task.courseName || '—')}</td>
              <td>${escapeHtml(formatTaskStatus(task.status))}</td>
              <td class="nowrap">${escapeHtml(task.dueAt ? formatDate(task.dueAt) : '—')}</td>
              <td class="num">${formatNumber(task.subtaskCount)}</td>
            </tr>`
          )
          .join('')}</tbody>
      </table></div>`
    : `<div class="mini-table-wrap">${emptyMarkup('云快照里没有任务')}</div>`
  const truncateNote = preview.tasksTruncated
    ? `<p class="panel-sub">任务较多，仅显示前 100 条（共 ${formatNumber(preview.taskCount)} 条）。</p>`
    : ''
  return `<div class="detail-section">
    <h3>任务快照 <span>共 ${formatNumber(preview.taskCount)} 个任务</span></h3>
    ${taskTable}
    ${truncateNote}
  </div>`
}

function detailSettingsSection(preview) {
  if (!preview) return ''
  const settings = preview.settings || {}
  return `<div class="detail-section">
    <h3>基础设置 <span>不含 API Key 与提醒开关</span></h3>
    <div class="detail-grid">
      <div class="detail-item"><span>AI API 地址</span><strong>${escapeHtml(settings.apiBase || '未设置')}</strong></div>
      <div class="detail-item"><span>模型</span><strong>${escapeHtml(settings.model || '未设置')}</strong></div>
      <div class="detail-item"><span>每天投入</span><strong>${formatNumber(settings.dailyMinutes)} 分钟</strong></div>
    </div>
  </div>`
}

function renderUserDetail(data) {
  const user = data.user
  const displayName = user.displayName || user.username
  $('user-modal-title').textContent = `${displayName} · @${user.username}`
  const devices = data.devices || []
  const uploadDevice =
    data.sync?.updatedByDeviceId != null
      ? devices.find((device) => device.id === data.sync.updatedByDeviceId)?.name || `设备 #${data.sync.updatedByDeviceId}`
      : '—'
  $('user-modal-body').innerHTML = `
    <div class="detail-grid">
      <div class="detail-item"><span>账号状态</span><strong>${userStatusBadge(user.disabled)}</strong></div>
      <div class="detail-item"><span>用户 ID</span><strong>#${user.id}</strong></div>
      <div class="detail-item"><span>注册时间</span><strong>${escapeHtml(formatDate(user.createdAt))}</strong></div>
      <div class="detail-item"><span>最后登录</span><strong>${escapeHtml(formatDate(user.lastLoginAt))}</strong></div>
      <div class="detail-item"><span>登录设备</span><strong>${formatNumber(devices.length)} 台</strong></div>
      <div class="detail-item"><span>最近上传设备</span><strong>${escapeHtml(uploadDevice)}</strong></div>
    </div>
    ${syncDetailSection(data.sync)}
    <div class="detail-section">
      <h3>设备 <span>${formatNumber(devices.length)} 台</span></h3>
      <div class="mini-table-wrap">${devicesTable(devices, false)}</div>
    </div>
    ${detailTasksSection(data.preview)}
    ${detailSettingsSection(data.preview)}
    <div class="detail-actions">
      <div class="detail-actions-group">
        <button class="btn ${user.disabled ? 'btn-primary' : 'btn-secondary'}" type="button"
          data-action="toggle-user" data-id="${user.id}" data-disabled="${user.disabled ? '1' : '0'}">
          ${user.disabled ? '启用账号' : '停用账号'}
        </button>
        <button class="btn btn-secondary" type="button" data-action="reset-password" data-id="${user.id}">重置密码</button>
      </div>
      <button class="btn btn-danger-ghost" type="button" data-action="delete-user" data-id="${user.id}">删除用户</button>
    </div>`
}

async function openUserDetail(userId) {
  state.currentUserId = userId
  state.userDetail = null
  $('user-modal').hidden = false
  $('user-modal-title').textContent = '用户详情'
  $('user-modal-body').innerHTML = `<div class="detail-loading">${loadingMarkup('正在读取用户详情…')}</div>`
  try {
    const data = await api(`/api/admin/users/${userId}`)
    if (state.currentUserId !== userId) return
    state.userDetail = data
    renderUserDetail(data)
  } catch (error) {
    if (state.currentUserId !== userId) return
    $('user-modal-body').innerHTML = `<div class="empty-state">${escapeHtml(error.message || '读取用户详情失败')}</div>`
    if (error.status !== 401) toast(error.message || '读取用户详情失败', 'error')
  }
}

async function refreshCurrentView() {
  if ($('app-view').hidden) return
  if (state.view === 'overview') await loadOverview()
  else if (state.view === 'users') await loadUsers()
  else if (state.view === 'devices') await loadDevices()
  if (state.currentUserId !== null && !$('user-modal').hidden) {
    await openUserDetail(state.currentUserId)
  }
}

function openConfirm({ title, message, confirmLabel = '确认', destructive = true, action }) {
  $('confirm-title').textContent = title
  $('confirm-message').textContent = message
  const ok = $('confirm-ok')
  ok.textContent = confirmLabel
  ok.className = destructive ? 'btn btn-danger' : 'btn btn-primary'
  ok.disabled = false
  state.confirmAction = action
  $('confirm-modal').hidden = false
}

function openResetPassword(userId, username) {
  state.passwordTarget = { userId, username }
  $('password-target').textContent = `@${username}`
  $('password-form').reset()
  $('password-error').hidden = true
  $('password-error').textContent = ''
  $('password-modal').hidden = false
  window.setTimeout(() => $('new-password')?.focus(), 0)
}

async function toggleUser(userId, currentlyDisabled) {
  const nextDisabled = !currentlyDisabled
  const action = async () => {
    await api(`/api/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: { disabled: nextDisabled }
    })
    toast(nextDisabled ? '账号已停用，该用户的所有登录已失效。' : '账号已启用，该用户可以重新登录。', 'success')
    await refreshCurrentView()
  }
  openConfirm({
    title: nextDisabled ? '停用这个账号？' : '启用这个账号？',
    message: nextDisabled
      ? '停用后该用户会立即退出所有设备，无法再登录或同步。云端数据会保留，之后可以重新启用。'
      : '启用后该用户可以重新登录和同步；之前被停用的登录不会自动恢复。',
    confirmLabel: nextDisabled ? '停用账号' : '启用账号',
    destructive: nextDisabled,
    action
  })
}

function deleteUser(userId) {
  const action = async () => {
    await api(`/api/admin/users/${userId}`, { method: 'DELETE' })
    toast('用户已删除，相关设备与云端快照已清理。', 'success')
    closeModal('confirm-modal')
    closeModal('user-modal')
    await refreshCurrentView()
  }
  openConfirm({
    title: '删除这个用户？',
    message: '该用户的账号、设备登录和云端快照都会被永久删除，无法恢复。请确认你真的要删除。',
    confirmLabel: '永久删除',
    destructive: true,
    action
  })
}

async function handleLoginSubmit(event) {
  event.preventDefault()
  showLoginError('')
  const username = $('login-username').value.trim()
  const password = $('login-password').value
  if (!username || !password) {
    showLoginError('请输入管理员用户名和密码。')
    return
  }
  const button = $('login-submit')
  const label = button.querySelector('.btn-label')
  button.disabled = true
  if (label) label.textContent = '登录中…'
  try {
    const result = await api('/api/admin/login', {
      method: 'POST',
      auth: false,
      body: { username, password }
    })
    if (result.user?.role !== 'admin') throw new ApiError('该账号不是管理员账号。', 403, 'forbidden')
    state.token = result.token
    state.admin = result.user
    sessionStorage.setItem(TOKEN_KEY, result.token)
    $('login-password').value = ''
    showAppView()
    showView('overview')
    toast('登录成功', 'success')
  } catch (error) {
    showLoginError(error.message || '登录失败')
  } finally {
    button.disabled = false
    if (label) label.textContent = '登录管理后台'
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' })
  } catch {
    // 服务器不可达时也清理本地会话，避免界面卡在已登录状态。
  }
  clearSession()
  toast('已退出登录')
}

async function handlePasswordSubmit(event) {
  event.preventDefault()
  const target = state.passwordTarget
  if (!target) return
  const errorNode = $('password-error')
  errorNode.hidden = true
  const password = $('new-password').value
  const confirm = $('new-password-confirm').value
  if (password.length < 8) {
    errorNode.textContent = '新密码至少需要 8 个字符。'
    errorNode.hidden = false
    return
  }
  if (password !== confirm) {
    errorNode.textContent = '两次输入的密码不一致。'
    errorNode.hidden = false
    return
  }
  const button = $('password-submit')
  button.disabled = true
  button.textContent = '重置中…'
  try {
    const result = await api(`/api/admin/users/${target.userId}/password`, {
      method: 'POST',
      body: { password }
    })
    closeModal('password-modal')
    toast(
      `密码已重置${result.revokedTokens ? `，已让该用户在 ${result.revokedTokens} 个登录会话上的登录失效` : ''}。`,
      'success'
    )
  } catch (error) {
    errorNode.textContent = error.message || '重置密码失败'
    errorNode.hidden = false
  } finally {
    button.disabled = false
    button.textContent = '重置密码'
  }
}

async function handleConfirm() {
  const action = state.confirmAction
  if (!action || state.busy) return
  state.busy = true
  const button = $('confirm-ok')
  const label = button.textContent
  button.disabled = true
  button.textContent = '处理中…'
  try {
    await action()
    if (!$('confirm-modal').hidden) hideConfirm()
  } catch (error) {
    if (error.status !== 401) toast(error.message || '操作失败', 'error')
  } finally {
    state.busy = false
    button.disabled = false
    button.textContent = label
  }
}

function hideConfirm() {
  closeModal('confirm-modal')
}

function handleClick(event) {
  const target = event.target instanceof Element ? event.target : null
  if (!target) return

  const closeButton = target.closest('[data-close]')
  if (closeButton) {
    closeModal(closeButton.dataset.close)
    return
  }

  const backdrop = target.closest('.modal-backdrop')
  if (backdrop && target === backdrop) {
    closeModal(backdrop.id)
    return
  }

  const goto = target.closest('[data-goto]')
  if (goto) {
    showView(goto.dataset.goto)
    return
  }

  const nav = target.closest('.nav-item[data-view]')
  if (nav) {
    showView(nav.dataset.view)
    return
  }

  const actionNode = target.closest('[data-action]')
  if (!actionNode) return
  const action = actionNode.dataset.action
  if (actionNode.disabled) return

  if (action === 'view-user') {
    const id = Number(actionNode.dataset.id)
    if (Number.isFinite(id)) void openUserDetail(id)
  } else if (action === 'toggle-user') {
    const id = Number(actionNode.dataset.id)
    if (Number.isFinite(id)) void toggleUser(id, actionNode.dataset.disabled === '1')
  } else if (action === 'reset-password') {
    const id = Number(actionNode.dataset.id)
    const detail = state.userDetail
    if (Number.isFinite(id) && detail?.user?.id === id) {
      openResetPassword(id, detail.user.username)
    }
  } else if (action === 'delete-user') {
    const id = Number(actionNode.dataset.id)
    if (Number.isFinite(id)) deleteUser(id)
  } else if (action === 'users-prev') {
    state.users.offset = Math.max(0, state.users.offset - state.users.limit)
    void loadUsers()
  } else if (action === 'users-next') {
    if (state.users.offset + state.users.limit < state.users.total) {
      state.users.offset += state.users.limit
      void loadUsers()
    }
  }
}

function handleKeydown(event) {
  if (event.key !== 'Escape') return
  if (!$('password-modal').hidden) closeModal('password-modal')
  else if (!$('confirm-modal').hidden) closeModal('confirm-modal')
  else if (!$('user-modal').hidden) closeModal('user-modal')
}

function bindEvents() {
  $('login-form').addEventListener('submit', (event) => void handleLoginSubmit(event))
  $('logout-btn').addEventListener('click', () => void handleLogout())
  $('refresh-btn').addEventListener('click', () => void refreshCurrentView())
  $('users-filter').addEventListener('submit', (event) => {
    event.preventDefault()
    state.users.query = $('users-query').value.trim()
    state.users.status = $('users-status').value
    state.users.offset = 0
    void loadUsers()
  })
  $('users-status').addEventListener('change', () => {
    state.users.status = $('users-status').value
    state.users.offset = 0
    void loadUsers()
  })
  $('confirm-cancel').addEventListener('click', hideConfirm)
  $('confirm-ok').addEventListener('click', () => void handleConfirm())
  $('password-form').addEventListener('submit', (event) => void handlePasswordSubmit(event))
  document.addEventListener('click', handleClick)
  document.addEventListener('keydown', handleKeydown)
}

async function boot() {
  bindEvents()
  if (!state.token) {
    showLoginView()
    return
  }
  try {
    const result = await api('/api/auth/me')
    if (result.user?.role !== 'admin') throw new ApiError('需要管理员权限。', 403, 'forbidden')
    state.admin = result.user
    showAppView()
    showView('overview')
  } catch (error) {
    const message = error.message || '登录状态验证失败，请重新登录。'
    clearSession(message)
  }
}

void boot()
