/**
 * AI Company — a virtual company of DSH employee agents.
 *
 * Host half: company state (positions, employees, objectives, approvals, ledger),
 * employee sessions, token usage metering, CEO auto loop, tools scoped to employee
 * agents, and a same-origin JSON bridge for the Web panel.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, copyFileSync } from 'node:fs'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const PLUGIN_ID = 'ai-company'
const MAX_LEDGER = 400
const MAX_BODY = 256 * 1024
const TICK_MS = 60_000
const APPROVAL_RATIO = 0.2

class CompanyError extends Error {
  constructor(message) {
    super(message)
    this.name = 'CompanyError'
  }
}

function nowIso() { return new Date().toISOString() }
function periodKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}
function newId(prefix) { return `${prefix}-${randomUUID().slice(0, 8)}` }
function fmt(n) { return Number(n || 0).toLocaleString('en-US') }
function toInt(value, label, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new CompanyError(`${label} 必须是整数`)
  if (n < min || n > max) throw new CompanyError(`${label} 需要在 ${fmt(min)} 到 ${fmt(max)} 之间`)
  return n
}
function toText(value, label, { required = false, max = 4000 } = {}) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (required && text.length === 0) throw new CompanyError(`${label}不能为空`)
  if (text.length > max) throw new CompanyError(`${label}过长（最多 ${max} 字）`)
  return text
}
function errText(error) { return error instanceof Error ? error.message : String(error) }

function safeSlug(name) {
  let slug = String(name || '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, '-')
  slug = slug.replace(/^\.+|\.+$/g, '').slice(0, 40)
  if (!slug || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(slug)) slug = `company-${slug || 'ai'}`
  return slug
}

function defaultPositions(now) {
  return [
    { id: 'pos-ceo', title: 'CEO', salaryTokensPerMonth: 200000, description: '负责公司方向、目标拆解、委派员工与向老板汇报。', createdAt: now, updatedAt: now },
    { id: 'pos-product', title: '产品经理', salaryTokensPerMonth: 120000, description: '定义需求、拆解任务、验收产出。', createdAt: now, updatedAt: now },
    { id: 'pos-engineer', title: '工程师', salaryTokensPerMonth: 150000, description: '实现产品与技术方案，交付可运行的结果。', createdAt: now, updatedAt: now },
    { id: 'pos-designer', title: '设计师', salaryTokensPerMonth: 100000, description: '负责界面、视觉与体验设计。', createdAt: now, updatedAt: now },
    { id: 'pos-ops', title: '市场运营', salaryTokensPerMonth: 100000, description: '负责内容、渠道与增长。', createdAt: now, updatedAt: now },
  ]
}

function defaultState() {
  const now = nowIso()
  return {
    version: 1,
    company: {
      name: '我的 AI 公司',
      mission: '用 AI 员工持续创造有价值的产品与内容。',
      monthlyBudgetTokens: 1000000,
      autoRun: false,
      intervalMinutes: 30,
      ceoId: null,
      workspaceDir: null,
      workspaceId: null,
      lastAutoRunAt: null,
      createdAt: now,
      updatedAt: now,
    },
    positions: defaultPositions(now),
    employees: [],
    objectives: [],
    approvals: [],
    ledger: [],
    usagePeriod: periodKey(),
    usageTokens: 0,
  }
}

function normalizeState(raw) {
  const base = defaultState()
  if (!raw || typeof raw !== 'object') return base
  const state = { ...base, ...raw }
  state.company = { ...base.company, ...(raw.company && typeof raw.company === 'object' ? raw.company : {}) }
  for (const key of ['positions', 'employees', 'objectives', 'approvals', 'ledger']) {
    if (!Array.isArray(raw[key])) state[key] = base[key]
  }
  state.positions = state.positions.map(p => ({ ...p, id: String(p.id || newId('pos')), title: String(p.title || '未命名岗位'), salaryTokensPerMonth: Number(p.salaryTokensPerMonth) || 0 }))
  state.employees = state.employees.map(e => ({ ...e, id: String(e.id || newId('emp')), name: String(e.name || '未命名员工'), usedTokens: Number(e.usedTokens) || 0, salaryTokensPerMonth: Number(e.salaryTokensPerMonth) || 0 }))
  state.objectives = state.objectives.map(o => ({ ...o, updates: Array.isArray(o.updates) ? o.updates : [], dispatchCount: Number(o.dispatchCount) || 0 }))
  state.approvals = state.approvals.filter(a => a && typeof a === 'object')
  state.usageTokens = Number(state.usageTokens) || 0
  state.usagePeriod = String(state.usagePeriod || periodKey())
  return state
}

// DSH's ToolsService validates output.schema with assertSupportedJsonSchema; the
// shorthand below (required: true inside a property) is only accepted by
// defineTool. Raw registrations must carry plain JSON Schema.
function propertySpecToJsonSchema(spec) {
  const properties = {}
  const required = []
  for (const [key, value] of Object.entries(spec || {})) {
    if (!value || typeof value !== 'object') continue
    const { required: isRequired, ...rest } = value
    properties[key] = rest
    if (isRequired === true) required.push(key)
  }
  const schema = { type: 'object', properties, additionalProperties: false }
  if (required.length > 0) schema.required = required
  return schema
}

function tool(name, description, parameters, execute, outputProperties = { text: { type: 'string', required: true } }) {
  return {
    name,
    description,
    parameters: propertySpecToJsonSchema(parameters),
    output: {
      schema: propertySpecToJsonSchema(outputProperties),
      render: (_args, value) => [{ type: 'text', text: value && typeof value === 'object' && typeof value.text === 'string' ? value.text : JSON.stringify(value) }],
    },
    execute,
    presentCall: args => ({ card: 'generic', title: name, kind: 'other', rawInput: args }),
  }
}

function sendJson(res, status, payload) {
  const text = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new CompanyError('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) return resolve({})
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(value && typeof value === 'object' && !Array.isArray(value) ? value : {})
      } catch {
        reject(new CompanyError('请求不是合法的 JSON'))
      }
    })
    req.on('error', error => reject(error))
  })
}

function hostnameOf(authority) {
  try {
    return new URL(`http://${authority}`).hostname.toLowerCase()
  } catch {
    return ''
  }
}
function isLoopbackHostname(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
}
function sameOrigin(req) {
  const host = req.headers.host
  if (!host || !isLoopbackHostname(hostnameOf(host))) return false
  const site = String(req.headers['sec-fetch-site'] || '')
  if (site === 'cross-site') return false
  const origin = req.headers.origin
  if (!origin) return true
  if (origin === 'null') return false
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return url.host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

const STATUS_OBJECTIVE = new Set(['pending', 'in_progress', 'done', 'blocked'])
const REPORT_STATUS = new Set(['in_progress', 'done', 'blocked'])
const KIND_TEXT = {
  hired: '招聘', fired: '离职', salary: '调薪', dispatch: '派发', report: '汇报', usage: '消耗',
  approval: '审批', 'company-update': '公司更新', 'objective-created': '新建目标', 'objective-done': '目标完成',
  error: '错误', position: '岗位',
}

function createRuntime(ctx) {
  const baseDir = ctx.workingDirectory.defaultDirectory
  if (typeof baseDir !== 'string' || baseDir.length === 0) throw new Error('ai-company: 默认工作区不可用')
  const companyRoot = join(baseDir, 'AI-Company')
  const stateDir = join(companyRoot, '.dsh-ai-company')
  const stateFile = join(stateDir, 'company.json')

  let state = defaultState()
  let saveTimer = null
  let saveChain = Promise.resolve()
  let disposed = false
  const budgetInterrupts = new Set()

  // ---------------------------------------------------------------- persistence
  function loadState() {
    try {
      if (!existsSync(stateFile)) return
      const raw = JSON.parse(readFileSync(stateFile, 'utf8'))
      state = normalizeState(raw)
    } catch (error) {
      try {
        if (existsSync(stateFile)) copyFileSync(stateFile, join(stateDir, `company.corrupt-${Date.now()}.json`))
      } catch { /* best-effort backup */ }
      ctx.logger?.warn?.(`ai-company: 状态文件无法读取，使用默认状态：${errText(error)}`)
      state = defaultState()
    }
  }

  function save() {
    if (disposed) return saveChain
    const snapshot = JSON.stringify(state, null, 2)
    const run = async () => {
      await mkdir(stateDir, { recursive: true })
      const tmp = `${stateFile}.${process.pid}.tmp`
      await writeFile(tmp, snapshot, 'utf8')
      await rename(tmp, stateFile)
    }
    saveChain = saveChain.then(run, run).catch(error => {
      ctx.logger?.warn?.(`ai-company: 保存状态失败：${errText(error)}`)
    })
    return saveChain
  }
  function scheduleSave() {
    if (disposed || saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      void save()
    }, 500)
  }

  // ---------------------------------------------------------------- accounting
  function rollPeriod() {
    const key = periodKey()
    if (state.usagePeriod !== key) {
      state.usagePeriod = key
      state.usageTokens = 0
      for (const employee of state.employees) employee.usedTokens = 0
      budgetInterrupts.clear()
      state.company.updatedAt = nowIso()
      scheduleSave()
    }
  }
  function addLedger(kind, { employeeId = null, tokens = 0, note = '' } = {}) {
    state.ledger.push({ id: newId('led'), ts: nowIso(), kind, employeeId, tokens, note: String(note || '').slice(0, 400) })
    if (state.ledger.length > MAX_LEDGER) state.ledger = state.ledger.slice(-MAX_LEDGER)
  }
  function activeEmployees() { return state.employees.filter(e => e.status === 'active') }
  function activeCeo() {
    const ceo = state.employees.find(e => e.id === state.company.ceoId)
    return ceo && ceo.status === 'active' ? ceo : null
  }
  function payrollTokens() { return activeEmployees().reduce((sum, e) => sum + (Number(e.salaryTokensPerMonth) || 0), 0) }
  function budgetExhausted() { rollPeriod(); return state.usageTokens >= state.company.monthlyBudgetTokens }
  function findEmployee(id) { return state.employees.find(e => e.id === id) || null }
  function findObjective(id) { return state.objectives.find(o => o.id === id) || null }
  function employeeName(id) { const e = findEmployee(id); return e ? e.name : '（未指派）' }

  // ---------------------------------------------------------------- role prompts
  function buildRolePrompt(employeeId) {
    const emp = state.employees.find(e => e.id === employeeId)
    if (!emp) return ''
    const company = state.company
    const team = activeEmployees()
    const objectives = state.objectives.slice(-12)
    const lines = []
    lines.push(`你是「${emp.name}」，${company.name} 的${emp.role === 'ceo' ? ' CEO' : ` ${emp.title}`}（员工编号 ${emp.id}）。`)
    lines.push(`公司使命：${company.mission || '（未填写）'}`)
    lines.push(`公司月度预算：${fmt(company.monthlyBudgetTokens)} tokens；本月已用：${fmt(state.usageTokens)} tokens；在岗员工月薪合计：${fmt(payrollTokens())} tokens。`)
    lines.push(`你的月薪：${fmt(emp.salaryTokensPerMonth)} tokens/月。`)
    lines.push('token 计量口径：每次模型回复计「新增输入 + 输出 + 缓存写入」，缓存命中部分不计入；本月用量达到月度预算后系统会中断执行并暂停派发。')
    if (emp.role === 'ceo') {
      lines.push('')
      lines.push('你是公司的 CEO，直接向老板（用户）汇报：')
      lines.push('- 你拥有公司工具：company_info、company_hire、company_assign、company_fire、company_report。')
      lines.push('- 目标是持续产出结果：把目标拆成任务，用 company_assign 派给合适的在岗员工，或自己推进。')
      lines.push('- 需要人手时用 company_hire 招聘（写清岗位、理由与建议月薪）；单次招聘月薪超过公司月度预算 20% 时会转为待老板审批。解雇必须经老板审批。')
      lines.push('- 不要重复派发同一目标；可以用 company_info 查看团队、预算与目标状态。')
      lines.push('- 每次巡检尽量推进 1-3 件最有价值的事，并向老板简洁汇报结果与下一步。')
    } else {
      lines.push('')
      lines.push('你是一名在岗员工：')
      lines.push('- 你拥有公司工具：company_info（查看公司、团队与目标）、company_report（汇报进展）。')
      lines.push('- 只处理分配给你的目标与老板在对话里交给你的任务；不要擅自招聘、解雇或给别人分配任务。')
      lines.push('- 接到任务后直接动手完成；完成后用 company_report 汇报（给出 objectiveId、结果摘要与状态）。受阻时用 company_report 标记 blocked 并说明原因。')
      lines.push('- 与老板/上级沟通时先给结论，再给关键证据与产出位置。')
    }
    lines.push('')
    lines.push('在岗团队：' + (team.length
      ? team.map(e => `${e.name}（${e.id}，${e.role === 'ceo' ? 'CEO' : e.title}，月薪 ${fmt(e.salaryTokensPerMonth)}）`).join('；')
      : '无'))
    lines.push('目标：' + (objectives.length
      ? objectives.map(o => `[${o.id}] ${o.title}（${o.status}，负责人 ${employeeName(o.assignedTo)}）`).join('；')
      : '暂无'))
    lines.push('')
    lines.push('公司预算与账本由系统记录，所有花费以 token 计。')
    return lines.join('\n')
  }

  function infoText() {
    rollPeriod()
    const company = state.company
    const lines = []
    lines.push(`公司：${company.name}`)
    lines.push(`使命：${company.mission || '（未填写）'}`)
    lines.push('token 计量口径：新增输入 + 输出 + 缓存写入；缓存命中不计入。达到月度预算后系统会中断执行并暂停派发。')
    lines.push(`月度预算 ${fmt(company.monthlyBudgetTokens)} tokens；本月已用 ${fmt(state.usageTokens)} tokens；在岗员工月薪合计 ${fmt(payrollTokens())} tokens；剩余可承诺 ${fmt(company.monthlyBudgetTokens - payrollTokens())} tokens。`)
    const team = activeEmployees()
    lines.push(`在岗员工（${team.length}）：`)
    if (team.length === 0) lines.push('- 暂无')
    for (const e of team) {
      lines.push(`- ${e.id} | ${e.name} | ${e.role === 'ceo' ? 'CEO' : e.title} | 月薪 ${fmt(e.salaryTokensPerMonth)} | 本月已用 ${fmt(e.usedTokens)}`)
    }
    lines.push(`岗位（${state.positions.length}）：`)
    for (const p of state.positions) lines.push(`- ${p.title} | 建议月薪 ${fmt(p.salaryTokensPerMonth)} tokens | ${p.description || '—'}`)
    lines.push(`目标（${state.objectives.length}）：`)
    if (state.objectives.length === 0) lines.push('- 暂无')
    for (const o of state.objectives.slice(-20)) {
      const last = o.updates && o.updates.length > 0 ? ` | 最近进展：${String(o.updates[o.updates.length - 1].text || '').slice(0, 160)}` : ''
      lines.push(`- ${o.id} | ${o.title} | ${o.status} | 负责人 ${employeeName(o.assignedTo)} | 已派发 ${o.dispatchCount || 0} 次${last}`)
    }
    const pending = state.approvals.filter(a => a.status === 'pending')
    lines.push(`待审批（${pending.length}）：` + (pending.length === 0 ? '无' : pending.map(a => a.type === 'hire' ? `招聘 ${a.payload?.name}（${a.payload?.title}，月薪 ${fmt(a.payload?.salaryTokensPerMonth)}）` : `解雇 ${a.payload?.name}`).join('；')))
    return lines.join('\n')
  }

  // ---------------------------------------------------------------- employee sessions
  async function ensureWorkspace() {
    const company = state.company
    if (!company.workspaceDir) {
      const slug = safeSlug(company.name)
      let dir = join(companyRoot, slug)
      try {
        await access(dir)
        dir = join(companyRoot, `${slug}-${Date.now().toString(36)}`)
      } catch { /* a fresh directory */ }
      await mkdir(dir, { recursive: true })
      company.workspaceDir = dir
      company.updatedAt = nowIso()
    }
    try {
      const registry = ctx.workspaceRegistry
      let workspace
      try {
        workspace = await registry.resolveByPath(company.workspaceDir)
      } catch { /* not registered yet */ }
      if (!workspace) workspace = await registry.create(company.workspaceDir, `${company.name} · AI 公司`)
      if (workspace && workspace.id) company.workspaceId = workspace.id
    } catch (error) {
      ctx.logger?.warn?.(`ai-company: 工作区注册失败（继续以 cwd 运行）：${errText(error)}`)
    }
    await save()
  }

  async function sendPrompt(employee, text, kind = 'dispatch') {
    if (!employee || !employee.sessionId) throw new CompanyError('员工没有可用会话')
    if (employee.status !== 'active') throw new CompanyError(`员工 ${employee.name} 已不在岗，无法发送消息`)
    if (budgetExhausted()) {
      throw new CompanyError(`本月预算已用尽（已用 ${fmt(state.usageTokens)} / 预算 ${fmt(state.company.monthlyBudgetTokens)} tokens），已暂停派发。请在「设置」提高月度预算或等待下月重置。`)
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 45_000)
    try {
      await ctx.sessionController.prompt({
        requestId: `req-${randomUUID()}`,
        sessionId: employee.sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
      }, ctrl.signal)
    } catch (error) {
      throw new CompanyError(`发送消息失败：${errText(error)}`)
    } finally {
      clearTimeout(timer)
    }
    employee.lastActiveAt = nowIso()
    addLedger(kind, { employeeId: employee.id, note: kind === 'auto' ? 'CEO 自动巡检' : `向 ${employee.name} 发送任务` })
    await save()
  }

  async function isSessionRunning(sessionId) {
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 5_000)
      try {
        const value = await ctx.sessionController.state({ sessionId }, ctrl.signal)
        return !!(value && value.running)
      } finally {
        clearTimeout(timer)
      }
    } catch {
      return false
    }
  }

  // ---------------------------------------------------------------- hiring / firing / salary
  function createApproval(type, payload, note, requestedBy = null) {
    if (type === 'hire') {
      const key = `${String(payload.name).toLowerCase()}|${payload.title}|${payload.salaryTokensPerMonth}|${payload.role}`
      const duplicate = state.approvals.find(a => a.status === 'pending' && a.type === 'hire'
        && `${String(a.payload?.name).toLowerCase()}|${a.payload?.title}|${a.payload?.salaryTokensPerMonth}|${a.payload?.role}` === key)
      if (duplicate) throw new CompanyError('已有相同的待审批招聘')
    } else if (type === 'fire') {
      const duplicate = state.approvals.find(a => a.status === 'pending' && a.type === 'fire' && a.payload?.employeeId === payload.employeeId)
      if (duplicate) throw new CompanyError('该员工的解雇已在审批中')
    }
    const approval = {
      id: newId('apr'), type, status: 'pending', payload, note: String(note || '').slice(0, 600),
      requestedBy: requestedBy || null, createdAt: nowIso(), decidedAt: null,
    }
    state.approvals.push(approval)
    addLedger('approval', { employeeId: requestedBy, note: type === 'hire' ? `发起招聘审批：${payload.name}（${payload.title}）` : `发起解雇审批：${payload.name}` })
    return approval
  }

  async function hire(payload, { byApproval = false } = {}) {
    rollPeriod()
    const name = toText(payload.name, '员工姓名', { required: true, max: 60 })
    const title = toText(payload.title, '岗位名称', { required: true, max: 60 })
    const salary = toInt(payload.salaryTokensPerMonth, '月薪（tokens）', 1, 1e12)
    const role = payload.role === 'ceo' ? 'ceo' : 'staff'
    const bio = toText(payload.bio, '简介', { max: 2000 })
    if (role === 'ceo') {
      if (activeCeo()) throw new CompanyError('公司已有一位在岗 CEO，请先解雇现有 CEO')
      if (state.approvals.some(a => a.status === 'pending' && a.type === 'hire' && a.payload?.role === 'ceo')) {
        throw new CompanyError('已有一位 CEO 的招聘正在审批中')
      }
    }
    if (state.employees.some(e => e.status === 'active' && e.name.toLowerCase() === name.toLowerCase())) {
      throw new CompanyError(`已存在同名在岗员工「${name}」，请换一个名字`)
    }
    const committed = payrollTokens()
    const budget = Number(state.company.monthlyBudgetTokens) || 0
    if (committed + salary > budget) {
      throw new CompanyError(`超出月度预算：在岗月薪合计 ${fmt(committed)} + 本次 ${fmt(salary)} > 月度预算 ${fmt(budget)}。请提高月度预算或降低月薪。`)
    }
    if (!byApproval && salary > budget * APPROVAL_RATIO) {
      const approval = createApproval('hire', { name, title, salaryTokensPerMonth: salary, bio, role },
        `月薪 ${fmt(salary)} 超过月度预算的 20%（${fmt(Math.floor(budget * APPROVAL_RATIO))}）`)
      await save()
      return { pending: true, approval }
    }
    const now = nowIso()
    const employee = {
      id: newId('emp'), name, title, role, bio, salaryTokensPerMonth: salary,
      sessionId: `session-${randomUUID()}`, status: 'hiring', usedTokens: 0,
      createdAt: now, startedAt: null, lastActiveAt: null, firedAt: null,
    }
    state.employees.push(employee)
    // Added before session creation so the agent/created listener can attach the role prompt and tools.
    try {
      await ensureWorkspace()
      const company = state.company
      const request = company.workspaceId
        ? { sessionId: employee.sessionId, workspaceId: company.workspaceId }
        : { sessionId: employee.sessionId, cwd: company.workspaceDir || companyRoot }
      await ctx.sessionController.create(request)
    } catch (error) {
      state.employees = state.employees.filter(e => e.id !== employee.id)
      await save()
      throw new CompanyError(`创建员工会话失败：${errText(error)}`)
    }
    employee.status = 'active'
    employee.startedAt = nowIso()
    if (role === 'ceo') state.company.ceoId = employee.id
    state.company.updatedAt = nowIso()
    addLedger('hired', { employeeId: employee.id, note: `招聘 ${name}（${title}），月薪 ${fmt(salary)} tokens` })
    await save()
    return { pending: false, employee }
  }

  async function updateSalary(payload) {
    rollPeriod()
    const employee = findEmployee(String(payload.employeeId || ''))
    if (!employee || employee.status !== 'active') throw new CompanyError('找不到在岗员工')
    const salary = toInt(payload.salaryTokensPerMonth, '月薪（tokens）', 1, 1e12)
    const newPayroll = payrollTokens() - (Number(employee.salaryTokensPerMonth) || 0) + salary
    if (newPayroll > state.company.monthlyBudgetTokens) {
      throw new CompanyError(`超出月度预算：调整后在岗月薪合计 ${fmt(newPayroll)} > 月度预算 ${fmt(state.company.monthlyBudgetTokens)}。`)
    }
    const before = employee.salaryTokensPerMonth
    employee.salaryTokensPerMonth = salary
    addLedger('salary', { employeeId: employee.id, note: `${employee.name} 月薪 ${fmt(before)} → ${fmt(salary)} tokens` })
    await save()
    return { employee, before, salary }
  }

  async function requestFire(payload) {
    const employee = findEmployee(String(payload.employeeId || ''))
    if (!employee || employee.status !== 'active') throw new CompanyError('找不到在岗员工')
    const reason = toText(payload.reason, '解雇原因', { max: 300 })
    const approval = createApproval('fire', { employeeId: employee.id, name: employee.name, title: employee.title }, reason)
    await save()
    return { approval }
  }

  async function fireEmployee(employeeId) {
    const employee = findEmployee(String(employeeId || ''))
    if (!employee || employee.status !== 'active') throw new CompanyError('找不到在岗员工')
    employee.status = 'fired'
    employee.firedAt = nowIso()
    if (state.company.ceoId === employee.id) {
      state.company.ceoId = null
      state.company.autoRun = false
    }
    addLedger('fired', { employeeId: employee.id, note: `解雇 ${employee.name}（${employee.role === 'ceo' ? 'CEO' : employee.title}）` })
    state.company.updatedAt = nowIso()
    await save()
    return { employee }
  }

  async function decideApproval(payload) {
    const approval = state.approvals.find(a => a.id === String(payload.id || '') && a.status === 'pending')
    if (!approval) throw new CompanyError('找不到待审批项')
    const decision = payload.decision
    if (decision !== 'approve' && decision !== 'reject') throw new CompanyError('审批决定必须是 approve 或 reject')
    if (decision === 'reject') {
      approval.status = 'rejected'
      approval.decidedAt = nowIso()
      addLedger('approval', { note: `拒绝${approval.type === 'hire' ? '招聘' : '解雇'}：${approval.payload?.name || approval.id}` })
      await save()
      return { approval }
    }
    if (approval.type === 'hire') {
      const result = await hire({ ...approval.payload }, { byApproval: true })
      if (result.pending) throw new CompanyError('审批通过后仍被转为待审批，请检查预算设置')
    } else if (approval.type === 'fire') {
      await fireEmployee(approval.payload.employeeId)
    } else {
      throw new CompanyError('未知的审批类型')
    }
    approval.status = 'approved'
    approval.decidedAt = nowIso()
    addLedger('approval', { note: `批准${approval.type === 'hire' ? '招聘' : '解雇'}：${approval.payload?.name || approval.id}` })
    await save()
    return { approval }
  }

  // ---------------------------------------------------------------- company / positions / objectives
  async function updateCompany(payload) {
    const company = state.company
    const name = toText(payload.name, '公司名称', { required: true, max: 60 })
    const mission = toText(payload.mission, '公司使命', { max: 1000 })
    const budget = toInt(payload.monthlyBudgetTokens, '月度预算（tokens）', 1, 1e15)
    const interval = toInt(payload.intervalMinutes, '自动巡检间隔（分钟）', 5, 1440)
    if (budget < payrollTokens()) {
      throw new CompanyError(`月度预算不能低于在岗员工月薪合计 ${fmt(payrollTokens())} tokens。请先调整员工月薪或预算。`)
    }
    const autoRun = typeof payload.autoRun === 'boolean' ? payload.autoRun : company.autoRun
    if (autoRun && !activeCeo()) throw new CompanyError('需要先招聘一位 CEO 才能开启自动巡检')
    company.name = name
    company.mission = mission
    company.monthlyBudgetTokens = budget
    company.intervalMinutes = interval
    // Raising the budget must lift a previous hard stop for the same session.
    budgetInterrupts.clear()
    if (autoRun && !company.autoRun) company.lastAutoRunAt = null
    company.autoRun = autoRun
    company.updatedAt = nowIso()
    addLedger('company-update', { note: '公司设置已更新' })
    await ensureWorkspace()
    await save()
    return { company }
  }

  async function setAutoRun(payload) {
    const company = state.company
    const autoRun = !!payload.autoRun
    if (autoRun && !activeCeo()) throw new CompanyError('需要先招聘一位 CEO 才能开启自动巡检')
    if (payload.intervalMinutes !== undefined) {
      company.intervalMinutes = toInt(payload.intervalMinutes, '自动巡检间隔（分钟）', 5, 1440)
    }
    if (autoRun && !company.autoRun) company.lastAutoRunAt = null
    company.autoRun = autoRun
    company.updatedAt = nowIso()
    addLedger('company-update', { note: autoRun ? '开启自动巡检' : '关闭自动巡检' })
    await save()
    return { company }
  }

  async function savePosition(payload) {
    const title = toText(payload.title, '岗位名称', { required: true, max: 60 })
    const salary = toInt(payload.salaryTokensPerMonth, '建议月薪（tokens）', 1, 1e12)
    const description = toText(payload.description, '岗位描述', { max: 1000 })
    const id = typeof payload.id === 'string' ? payload.id : ''
    const duplicate = state.positions.find(p => p.id !== id && p.title.toLowerCase() === title.toLowerCase())
    if (duplicate) throw new CompanyError(`已存在同名岗位「${title}」`)
    const now = nowIso()
    if (id) {
      const position = state.positions.find(p => p.id === id)
      if (!position) throw new CompanyError('找不到该岗位')
      position.title = title
      position.salaryTokensPerMonth = salary
      position.description = description
      position.updatedAt = now
      await save()
      return { position }
    }
    const position = { id: newId('pos'), title, salaryTokensPerMonth: salary, description, createdAt: now, updatedAt: now }
    state.positions.push(position)
    await save()
    return { position }
  }

  async function deletePosition(payload) {
    const id = String(payload.id || '')
    const before = state.positions.length
    state.positions = state.positions.filter(p => p.id !== id)
    if (state.positions.length === before) throw new CompanyError('找不到该岗位')
    await save()
    return { deleted: id }
  }

  async function createObjective(payload, createdBy = 'owner') {
    const title = toText(payload.title, '目标标题', { required: true, max: 120 })
    const description = toText(payload.description, '目标说明', { required: true, max: 4000 })
    if (description.length === 0) throw new CompanyError('目标说明不能为空')
    let assignee = findEmployee(String(payload.assignedTo || ''))
    if (!assignee && !payload.assignedTo) {
      assignee = activeCeo()
      if (!assignee) {
        const first = activeEmployees()[0] || null
        assignee = first
      }
    }
    if (!assignee || assignee.status !== 'active') throw new CompanyError('目标负责人必须是在岗员工（请先招聘员工或指定有效负责人）')
    const now = nowIso()
    const objective = {
      id: newId('obj'), title, description, assignedTo: assignee.id,
      status: 'pending', createdBy, createdAt: now, updatedAt: now, dispatchCount: 0, updates: [],
    }
    state.objectives.push(objective)
    addLedger('objective-created', { employeeId: assignee.id, note: `新建目标「${title}」，负责人 ${assignee.name}` })
    await save()
    return { objective }
  }

  function objectivePrompt(objective, employee) {
    const lines = [
      '[公司目标任务]',
      `objectiveId: ${objective.id}`,
      `标题: ${objective.title}`,
      `说明: ${objective.description}`,
      `负责人: ${employee.name}（${employee.id}）`,
      '',
      '请完成上述目标。完成后调用 company_report 工具汇报：objectiveId 填上面的 id，summary 写结果摘要（附产出文件路径与关键结论），status 选 done。',
      '若无法完成，用 company_report 汇报 status: blocked 并说明阻塞原因。',
    ]
    if (employee.role === 'ceo') lines.push('你是 CEO：可以把该目标拆成子任务并用 company_assign 派给合适的员工，也可以自己推进。')
    return lines.join('\n')
  }

  async function runObjective(payload) {
    rollPeriod()
    const objective = findObjective(String(payload.id || ''))
    if (!objective) throw new CompanyError('找不到该目标')
    const employee = findEmployee(objective.assignedTo)
    if (!employee || employee.status !== 'active') throw new CompanyError('目标负责人不在岗，请重新指派')
    if (await isSessionRunning(employee.sessionId)) {
      return { warning: `${employee.name} 正在执行中，已跳过本次派发，稍后再试。`, objective }
    }
    const warning = budgetExhausted() ? '本月预算已用尽；自动巡检已暂停，本次为手动执行。' : undefined
    const text = `${objectivePrompt(objective, employee)}\n\n（这是公司系统派发的任务，请直接开始。）`
    await sendPrompt(employee, text, 'dispatch')
    objective.status = 'in_progress'
    objective.dispatchCount = (Number(objective.dispatchCount) || 0) + 1
    objective.updatedAt = nowIso()
    await save()
    return { objective, warning }
  }

  async function setObjectiveStatus(payload) {
    const objective = findObjective(String(payload.id || ''))
    if (!objective) throw new CompanyError('找不到该目标')
    const status = String(payload.status || '')
    if (!STATUS_OBJECTIVE.has(status)) throw new CompanyError('无效的目标状态')
    objective.status = status
    objective.updatedAt = nowIso()
    if (status === 'done') addLedger('objective-done', { note: `目标完成：${objective.title}` })
    await save()
    return { objective }
  }

  async function deleteObjective(payload) {
    const id = String(payload.id || '')
    const before = state.objectives.length
    state.objectives = state.objectives.filter(o => o.id !== id)
    if (state.objectives.length === before) throw new CompanyError('找不到该目标')
    await save()
    return { deleted: id }
  }

  function reportObjective(reporter, payload) {
    const summary = toText(payload.summary, '汇报内容', { required: true, max: 4000 })
    const status = payload.status === undefined ? 'in_progress' : String(payload.status)
    if (!REPORT_STATUS.has(status)) throw new CompanyError('status 只能是 in_progress、done 或 blocked')
    const objectiveId = toText(payload.objectiveId, '目标编号', { max: 80 })
    const update = { ts: nowIso(), by: reporter.id, text: summary.slice(0, 2000) }
    if (objectiveId) {
      const objective = findObjective(objectiveId)
      if (!objective) throw new CompanyError(`找不到目标 ${objectiveId}`)
      if (reporter.role !== 'ceo' && objective.assignedTo !== reporter.id) {
        throw new CompanyError('该目标不是分配给你的，无法汇报到该目标')
      }
      objective.updates = Array.isArray(objective.updates) ? objective.updates : []
      objective.updates.push(update)
      if (objective.updates.length > 40) objective.updates = objective.updates.slice(-40)
      objective.status = status
      objective.updatedAt = nowIso()
      if (status === 'done') addLedger('objective-done', { employeeId: reporter.id, note: `${reporter.name} 完成目标「${objective.title}」` })
    }
    addLedger('report', { employeeId: reporter.id, note: `${reporter.name}：${summary.slice(0, 200)}` })
    save().catch(() => {})
    return { message: objectiveId ? `已记录对目标 ${objectiveId} 的汇报（状态：${status}）。` : '已记录汇报。' }
  }

  // ---------------------------------------------------------------- CEO loop
  function snapshotShort() {
    rollPeriod()
    const company = state.company
    const pending = state.approvals.filter(a => a.status === 'pending').length
    const open = state.objectives.filter(o => o.status !== 'done')
    return [
      `当前时间：${nowIso()}`,
      `公司：${company.name}`,
      `月度预算 ${fmt(company.monthlyBudgetTokens)} tokens；本月已用 ${fmt(state.usageTokens)}（${company.monthlyBudgetTokens > 0 ? Math.round(state.usageTokens / company.monthlyBudgetTokens * 100) : 0}%）；在岗月薪合计 ${fmt(payrollTokens())} tokens。`,
      `在岗团队：${activeEmployees().length ? activeEmployees().map(e => `${e.name}(${e.id},${e.role === 'ceo' ? 'CEO' : e.title})`).join('、') : '无'}`,
      `未完成目标（${open.length}）：` + (open.length ? open.map(o => `[${o.id}] ${o.title}（${o.status}，${employeeName(o.assignedTo)}）`).join('；') : '暂无'),
      `待审批：${pending} 项。`,
    ].join('\n')
  }

  async function manualRunCeo() {
    rollPeriod()
    const ceo = activeCeo()
    if (!ceo) throw new CompanyError('请先在「团队」招聘一位 CEO')
    if (await isSessionRunning(ceo.sessionId)) {
      return { warning: 'CEO 正在执行中，已跳过本次手动执行。可在 CEO 会话里继续或稍后再试。' }
    }
    const warning = budgetExhausted() ? '本月预算已用尽；自动巡检已暂停，本次为手动执行。' : undefined
    const text = `[CEO 手动巡检] 老板要求你现在推进公司运转。\n${snapshotShort()}\n\n请先用 company_info 查看最新信息，然后推进最有价值的目标：合理委派、必要时招聘或向老板汇报。保持简洁，结束后给出下一步建议。`
    state.company.lastAutoRunAt = nowIso()
    await save()
    await sendPrompt(ceo, text, 'dispatch')
    return { warning, message: '已通知 CEO 推进一轮（请在该员工的会话中查看其行动与结果）。' }
  }

  async function autoTick() {
    const company = state.company
    if (!company.autoRun) return
    rollPeriod()
    const ceo = activeCeo()
    if (!ceo) return
    const interval = Math.max(5, Number(company.intervalMinutes) || 30) * 60_000
    const last = company.lastAutoRunAt ? Date.parse(company.lastAutoRunAt) : 0
    if (last && Date.now() - last < interval) return
    company.lastAutoRunAt = nowIso()
    await save()
    if (budgetExhausted()) {
      addLedger('error', { note: '本月预算已用尽，自动巡检跳过（手动操作仍可用）。' })
      await save()
      return
    }
    if (await isSessionRunning(ceo.sessionId)) {
      addLedger('error', { note: 'CEO 仍在执行中，自动巡检跳过本次。' })
      await save()
      return
    }
    const text = `[自动巡检] 这是公司系统的定时巡检，不是新的任务，请勿向老板索要新指令。\n${snapshotShort()}\n\n请先调用 company_info 查看最新信息，然后做 1-3 件最有价值的推进：优先处理未开始或受阻的目标、合理委派给员工、必要时招聘或向老板汇报。若没有新进展，简短说明即可结束。`
    try {
      await sendPrompt(ceo, text, 'auto')
    } catch (error) {
      addLedger('error', { note: `自动巡检失败：${errText(error)}` })
      await save()
    }
  }

  // ---------------------------------------------------------------- tools (employee agents only)
  function requireCaller(exec) {
    const sessionId = exec && exec.agent && exec.agent.id
    const employee = state.employees.find(e => e.sessionId === sessionId)
    if (!employee) throw new CompanyError('公司工具只能在 AI 公司员工会话中使用')
    if (employee.status !== 'active') throw new CompanyError('你已离职，不能再使用公司工具')
    return employee
  }
  function requireCeo(exec) {
    const caller = requireCaller(exec)
    if (caller.role !== 'ceo') throw new CompanyError('只有 CEO 可以使用该工具')
    return caller
  }

  const companyTools = {
    info: tool('company_info', '查看 AI 公司的完整现状：预算与用量、团队与月薪、岗位、目标、待审批事项。做决策前可调用。', {}, async (_args, exec) => {
      requireCaller(exec)
      return { text: infoText() }
    }),
    report: tool('company_report', '向公司汇报任务进展或结果。员工只能汇报分配给自己的目标；CEO 可汇报任意目标。', {
      objectiveId: { type: 'string', description: '对应目标 id（可选；如果汇报的是某个目标请带上）。' },
      summary: { type: 'string', required: true, description: '结果摘要：做了什么、关键结论、产出路径或阻塞原因。' },
      status: { type: 'string', enum: ['in_progress', 'done', 'blocked'], description: '目标状态：in_progress 进行中，done 完成，blocked 受阻。' },
    }, async (args, exec) => {
      const caller = requireCaller(exec)
      return { text: reportObjective(caller, args || {}).message }
    }),
    hire: tool('company_hire', '招聘一名新员工（会创建独立的员工会话）。需要说明岗位、月薪（tokens）与理由。单次招聘月薪超过公司月度预算 20% 时需老板审批；招聘 CEO 需职位空缺。', {
      name: { type: 'string', required: true, description: '员工姓名（在岗员工中需唯一）。' },
      title: { type: 'string', required: true, description: '岗位/职位名称。' },
      salaryTokensPerMonth: { type: 'integer', required: true, description: '月薪（tokens/月）。' },
      bio: { type: 'string', description: '员工背景与职责说明（可选）。' },
      role: { type: 'string', enum: ['staff', 'ceo'], description: '角色：staff 普通员工（默认），ceo 仅当公司没有 CEO 时可用。' },
    }, async (args, exec) => {
      requireCeo(exec)
      const result = await hire({ ...args, role: args.role === 'ceo' ? 'ceo' : 'staff' })
      if (result.pending) {
        return { text: `月薪 ${fmt(args.salaryTokensPerMonth)} tokens 超过公司月度预算的 20%，已提交老板审批（${result.approval.id}）。批准后会自动入职；可先向老板说明理由。` }
      }
      const emp = result.employee
      return { text: `已招聘 ${emp.name}（${emp.id}），${emp.title}，月薪 ${fmt(emp.salaryTokensPerMonth)} tokens，会话 ${emp.sessionId}。现在可以用 company_assign 给它分配目标。` }
    }),
    assign: tool('company_assign', '创建一个目标并立即派发给某位在岗员工；也可以给已存在的目标（objectiveId）重新指派/派发。', {
      employeeId: { type: 'string', required: true, description: '在岗员工的员工编号（如 emp-xxxx）。' },
      objectiveId: { type: 'string', description: '已有目标 id（可选）。给了 objectiveId 会改派/重新派发该目标；不给则创建新目标。' },
      title: { type: 'string', description: '目标标题（新建目标时必填）。' },
      description: { type: 'string', description: '目标说明（新建目标时必填）。' },
    }, async (args, exec) => {
      requireCeo(exec)
      const employee = findEmployee(String(args.employeeId || ''))
      if (!employee || employee.status !== 'active') throw new CompanyError('找不到该在岗员工（employeeId 需为 emp-xxxx 形式的 id）')
      let objective
      const warningParts = []
      if (args.objectiveId) {
        objective = findObjective(String(args.objectiveId))
        if (!objective) throw new CompanyError('找不到该目标')
        objective.assignedTo = employee.id
        objective.updatedAt = nowIso()
      } else {
        const created = await createObjective({ title: args.title, description: args.description, assignedTo: employee.id }, 'ceo')
        objective = created.objective
      }
      if (await isSessionRunning(employee.sessionId)) {
        warningParts.push(`${employee.name} 正在执行中，本次只登记指派，未重复发送任务`)
      } else {
        if (budgetExhausted()) warningParts.push('本月预算已用尽，本次为手动派发')
        await sendPrompt(employee, `${objectivePrompt(objective, employee)}\n\n（这是 CEO 派发的任务。）`)
        objective.status = 'in_progress'
        objective.dispatchCount = (Number(objective.dispatchCount) || 0) + 1
        objective.updatedAt = nowIso()
        await save()
      }
      return { text: `目标 ${objective.id}「${objective.title}」已指派给 ${employee.name}（${employee.id}），当前状态：${objective.status}。${warningParts.length ? '注意：' + warningParts.join('；') + '。' : ''}` }
    }),
    fire: tool('company_fire', '发起解雇某位在岗员工的审批（需要老板批准后才会生效）。', {
      employeeId: { type: 'string', required: true, description: '在岗员工的员工编号（emp-xxxx）。' },
      reason: { type: 'string', required: true, description: '解雇理由与原因。' },
    }, async (args, exec) => {
      requireCeo(exec)
      const result = await requestFire({ employeeId: args.employeeId, reason: args.reason })
      return { text: `已提交解雇审批（${result.approval.id}）。老板批准后该员工才会离职；不要把审批中当作已离职。` }
    }),
  }

  function registerForAgent(agent) {
    const employee = state.employees.find(e => e.sessionId === agent.id)
    if (!employee || employee.status === 'fired') return
    const agentCtx = agent.ctx
    if (!agentCtx || !agentCtx.systemPrompt || !agentCtx.tools) return
    try {
      agentCtx.systemPrompt.section({ name: 'ai-company-role', order: 900, text: () => buildRolePrompt(employee.id) })
    } catch (error) {
      ctx.logger?.warn?.(`ai-company: 注册员工提示词失败：${errText(error)}`)
    }
    const defs = employee.role === 'ceo'
      ? [companyTools.info, companyTools.report, companyTools.hire, companyTools.assign, companyTools.fire]
      : [companyTools.info, companyTools.report]
    for (const def of defs) {
      try {
        agentCtx.tools.register(def)
      } catch (error) {
        ctx.logger?.warn?.(`ai-company: 注册工具 ${def.name} 失败：${errText(error)}`)
      }
    }
  }

  // ---------------------------------------------------------------- usage metering
  function onSessionEvent(session, event) {
    try {
      if (!event || event.type !== 'assistant/message') return
      const usage = event.data && event.data.usage
      if (!usage) return
      const employee = state.employees.find(e => e.sessionId === (session && session.id))
      if (!employee) return
      // DSH's usage.totalTokens also includes cacheReadTokens. Cached context
      // hits are the bulk of a long agent turn and are not fresh spend, so
      // salary is metered on new input + output + cache writes only.
      const hasBreakdown = usage.inputTokens != null || usage.outputTokens != null
      const tokens = Math.round(hasBreakdown
        ? (Number(usage.inputTokens) || 0) + (Number(usage.outputTokens) || 0) + (Number(usage.cacheWriteTokens) || 0)
        : (Number(usage.totalTokens) || 0))
      if (!Number.isFinite(tokens) || tokens <= 0) return
      rollPeriod()
      state.usageTokens += tokens
      employee.usedTokens = (Number(employee.usedTokens) || 0) + tokens
      employee.lastActiveAt = nowIso()
      addLedger('usage', { employeeId: employee.id, tokens, note: `${employee.name} 消耗 ${fmt(tokens)} tokens` })
      if (budgetExhausted() && employee.status === 'active' && !budgetInterrupts.has(employee.sessionId)) {
        budgetInterrupts.add(employee.sessionId)
        addLedger('error', { employeeId: employee.id, note: `本月预算已用尽，已请求中断 ${employee.name} 的执行；后续派发暂停。` })
        Promise.resolve()
          .then(() => ctx.sessionController.cancel({ sessionId: employee.sessionId }))
          .catch(error => ctx.logger?.warn?.(`ai-company: 预算耗尽后中断 ${employee.name} 会话失败：${errText(error)}`))
      }
      scheduleSave()
    } catch (error) {
      ctx.logger?.warn?.(`ai-company: 处理用量事件失败：${errText(error)}`)
    }
  }

  // ---------------------------------------------------------------- view + API
  function view() {
    rollPeriod()
    const company = state.company
    const pending = state.approvals.filter(a => a.status === 'pending')
    const payroll = payrollTokens()
    return {
      company: { ...company },
      positions: state.positions.map(p => ({ ...p })),
      employees: state.employees.map(e => ({
        ...e,
        tokensRemaining: Math.max(0, (Number(e.salaryTokensPerMonth) || 0) - (Number(e.usedTokens) || 0)),
      })),
      objectives: state.objectives.map(o => ({ ...o, updates: (o.updates || []).map(u => ({ ...u })) })),
      approvals: state.approvals.map(a => ({ ...a })),
      ledger: state.ledger.slice(-120).map(l => ({ ...l })),
      usagePeriod: state.usagePeriod,
      usageTokens: state.usageTokens,
      derived: {
        payrollTokens: payroll,
        activeCount: activeEmployees().length,
        pendingApprovals: pending.length,
        openObjectives: state.objectives.filter(o => o.status !== 'done').length,
        budgetExhausted: state.usageTokens >= company.monthlyBudgetTokens,
        usagePct: company.monthlyBudgetTokens > 0 ? Math.min(100, (state.usageTokens / company.monthlyBudgetTokens) * 100) : 100,
        remainingCommitment: company.monthlyBudgetTokens - payroll,
      },
      paths: { companyRoot, workspaceDir: company.workspaceDir, stateFile },
      serverNow: nowIso(),
    }
  }

  async function dispatch(op, payload) {
    switch (op) {
      case 'company.save': return updateCompany(payload)
      case 'autorun': return setAutoRun(payload)
      case 'position.save': return savePosition(payload)
      case 'position.delete': return deletePosition(payload)
      case 'hire': return hire(payload)
      case 'employee.salary': return updateSalary(payload)
      case 'employee.fire': return requestFire(payload)
      case 'objective.save': {
        const created = await createObjective(payload)
        if (payload.runNow) {
          const run = await runObjective({ id: created.objective.id })
          return { objective: created.objective, run }
        }
        return created
      }
      case 'objective.run': return runObjective(payload)
      case 'objective.status': return setObjectiveStatus(payload)
      case 'objective.delete': return deleteObjective(payload)
      case 'ceo.run': return manualRunCeo()
      case 'approval.decide': return decideApproval(payload)
      case 'info': return { text: infoText() }
      default: throw new CompanyError(`未知操作：${String(op)}`)
    }
  }

  // ---------------------------------------------------------------- wiring
  loadState()
  rollPeriod()
  ensureWorkspace().catch(error => ctx.logger?.warn?.(`ai-company: 初始化工作区失败：${errText(error)}`))

  ctx.on('agent/created', payload => {
    const agent = payload && payload.agent
    if (agent) registerForAgent(agent)
  })
  ctx.on('session/event', (session, event) => onSessionEvent(session, event))

  ctx.effect(() => {
    const tickTimer = setInterval(() => { void autoTick().catch(error => ctx.logger?.warn?.(`ai-company: 自动巡检异常：${errText(error)}`)) }, TICK_MS)
    return () => {
      disposed = true
      clearInterval(tickTimer)
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
      void save()
    }
  })

  function gate(req) {
    if (!sameOrigin(req)) return false
    try {
      const connection = ctx.connection || ctx.get?.('connection')
      if (!connection) return true
      if (typeof connection.requestRejection === 'function') {
        return !connection.requestRejection(req)
      }
      if (typeof connection.admit === 'function') {
        const host = req.headers.host || 'localhost'
        const result = connection.admit({
          method: req.method,
          headers: req.headers,
          socket: req.socket,
          url: new URL(req.url || '/', `http://${host}`).href,
        })
        return !!(result && !result.rejection)
      }
    } catch { /* fail closed */ }
    return false
  }

  function guardRequest(req, res) {
    if (gate(req)) return true
    sendJson(res, 403, { ok: false, error: '请求被拒绝（仅接受本机同源访问）。' })
    return false
  }

  function wrap(handler) {
    return async (req, res) => {
      try {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { allow: 'GET, POST', 'cache-control': 'no-store' })
          res.end()
          return
        }
        await handler(req, res)
      } catch (error) {
        if (res.headersSent) {
          try { res.end() } catch { /* ignore */ }
          return
        }
        const status = error instanceof CompanyError ? 400 : 500
        sendJson(res, status, { ok: false, error: errText(error) || '服务器错误' })
        if (status === 500) ctx.logger?.warn?.(`ai-company: 请求处理失败：${errText(error)}`)
      }
    }
  }

  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: `/${PLUGIN_ID}/api/state`,
        handler: wrap(async (req, res) => {
          if (!guardRequest(req, res)) return
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, error: '仅支持 GET' })
            return
          }
          sendJson(res, 200, { ok: true, state: view() })
        }),
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: `/${PLUGIN_ID}/api/op`,
        handler: wrap(async (req, res) => {
          if (!guardRequest(req, res)) return
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: '仅支持 POST' })
            return
          }
          const ct = String(req.headers['content-type'] || '')
          if (!ct.toLowerCase().startsWith('application/json')) {
            sendJson(res, 415, { ok: false, error: 'Content-Type 必须是 application/json' })
            return
          }
          const body = await readJson(req)
          const op = typeof body.op === 'string' ? body.op : ''
          const { op: _ignored, ...payload } = body
          const result = await dispatch(op, payload)
          sendJson(res, 200, { ok: true, state: view(), result: result ?? null })
        }),
      }),
    ]
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* route already gone */ }
      }
    }
  })

  return {
    /** Test/diagnostic hooks (not exposed over HTTP). */
    _debug: { view, dispatch, getState: () => state },
  }
}

export const name = PLUGIN_ID

export function apply(ctx) {
  ctx.inject(['connection', 'webServer', 'workingDirectory', 'sessionController', 'workspaceRegistry'], hostCtx => {
    createRuntime(hostCtx)
    if (hostCtx.logger && typeof hostCtx.logger.info === 'function') {
      hostCtx.logger.info('ai-company: 插件已启动')
    }
  })
}
