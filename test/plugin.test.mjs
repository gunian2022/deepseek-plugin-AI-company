// End-to-end host test for the AI-company DSH plugin with a stubbed Cordis context.
// Run: node tools/test-ai-company.mjs
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const { apply } = await import('../index.js')

const baseDir = await mkdtemp(join(tmpdir(), 'ai-company-test-'))
let passed = 0
function check(name, fn) {
  fn()
  passed += 1
  console.log(`PASS ${name}`)
}

function makeEnv() {
  const routes = new Map()
  const events = {}
  const cleanups = []
  const calls = { create: [], prompt: [], state: [], cancel: [] }
  const connection = { requestRejection: () => undefined }
  const services = {
    connection,
    webServer: {
      register(route) {
        if (routes.has(route.path)) throw new Error('duplicate route ' + route.path)
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    workingDirectory: { defaultDirectory: baseDir },
    workspaceRegistry: {
      resolveByPath: async () => null,
      create: async (p, title) => ({ id: 'ws-test', path: p, title }),
    },
    sessionController: {
      create: async (req) => { calls.create.push(req); return { sessionId: req.sessionId } },
      prompt: async (req) => { calls.prompt.push(req); return { accepted: true } },
      state: async (req) => {
        calls.state.push(req)
        return { cursor: 0, active: true, running: false, queue: null, pendingInput: [] }
      },
      cancel: async (req) => { calls.cancel.push(req); return { accepted: true } },
    },
  }
  const ctx = {
    connection,
    webServer: services.webServer,
    workingDirectory: services.workingDirectory,
    sessionController: services.sessionController,
    workspaceRegistry: services.workspaceRegistry,
    logger: { info: () => {}, warn: (...a) => console.warn('[plugin warn]', ...a), error: (...a) => console.error('[plugin error]', ...a) },
    inject(deps, cb) { return cb(ctx) },
    get(name) { return services[name] },
    on(name, fn) { (events[name] ||= []).push(fn); return () => {} },
    effect(fn) { const c = fn(); if (typeof c === 'function') cleanups.push(c) },
    dispose() { for (const c of cleanups.splice(0)) c() },
  }
  return { ctx, routes, events, calls, services, connection }
}

function mockRequest(env, method, path, body, extraHeaders = {}) {
  const route = env.routes.get(path)
  assert.ok(route, `route not registered: ${path}`)
  return new Promise((resolve, reject) => {
    const req = new EventEmitter()
    req.method = method
    req.url = path
    req.headers = { host: '127.0.0.1:56239', origin: 'http://127.0.0.1:56239', ...extraHeaders }
    if (body !== undefined) req.headers['content-type'] = 'application/json'
    req.socket = { remoteAddress: '127.0.0.1' }
    const res = {
      status: 0,
      text: '',
      writeHead(status, headers) { this.status = status; this.headers = headers },
      end(text) {
        this.text = text || ''
        let json = null
        try { json = this.text ? JSON.parse(this.text) : null } catch { /* not JSON */ }
        resolve({ status: this.status, text: this.text, json })
      },
    }
    req.destroy = () => {}
    Promise.resolve(route.handler(req, res)).catch(reject)
    setImmediate(() => {
      if (body !== undefined) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)))
      req.emit('end')
    })
  })
}

const op = (env, payload, headers) => mockRequest(env, 'POST', '/ai-company/api/op', payload, headers)
const getState = (env, headers) => mockRequest(env, 'GET', '/ai-company/api/state', undefined, headers)

// ------------------------------------------------------------------ runtime A
const env = makeEnv()
apply(env.ctx)
await new Promise(r => setTimeout(r, 30))

let res = await getState(env)
check('GET state works with trusted connection', () => {
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.state.positions.length, 5)
  assert.equal(res.json.state.employees.length, 0)
  assert.equal(res.json.state.company.monthlyBudgetTokens, 1_000_000)
})

res = await op(env, { op: 'hire', name: 'CEO 助理', title: 'CEO', salaryTokensPerMonth: 200000, role: 'ceo', bio: '创始成员' })
const ceo = res.json?.result?.employee
check('hire CEO under approval threshold', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.result.pending, false)
  assert.equal(ceo.role, 'ceo')
  assert.equal(ceo.status, 'active')
  assert.ok(ceo.sessionId)
  assert.equal(env.calls.create.length, 1)
  assert.equal(env.calls.create[0].workspaceId, 'ws-test')
})

res = await op(env, { op: 'hire', name: '工程师 A', title: '工程师', salaryTokensPerMonth: 100000 })
const staff = res.json?.result?.employee
check('hire staff under approval threshold', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(staff.status, 'active')
  assert.equal(staff.role, 'staff')
  assert.equal(env.calls.create.length, 2)
})

res = await op(env, { op: 'hire', name: '高薪员工', title: '架构师', salaryTokensPerMonth: 300000 })
const hireApprovalId = res.json?.result?.approval?.id
check('hire over 20% of budget creates approval', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.result.pending, true)
  assert.ok(hireApprovalId)
  assert.equal(res.json.state.approvals.filter(a => a.status === 'pending').length, 1)
})

res = await op(env, { op: 'approval.decide', id: hireApprovalId, decision: 'approve' })
const high = res.json?.state?.employees?.find(e => e.name === '高薪员工')
check('approved hire materializes employee', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.result.approval.status, 'approved')
  assert.ok(high && high.status === 'active')
})

res = await op(env, { op: 'employee.fire', employeeId: staff.id, reason: '测试解雇' })
const fireApprovalId = res.json?.result?.approval?.id
check('fire request creates approval', () => {
  assert.equal(res.status, 200, res.text)
  assert.ok(fireApprovalId)
})

res = await op(env, { op: 'approval.decide', id: fireApprovalId, decision: 'approve' })
check('approved fire marks employee fired', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.state.employees.find(e => e.id === staff.id).status, 'fired')
  assert.equal(res.json.state.employees.find(e => e.id === staff.id).firedAt != null, true)
})

res = await op(env, { op: 'employee.salary', employeeId: high.id, salaryTokensPerMonth: 150000 })
check('salary update', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.result.before, 300000)
  assert.equal(res.json.result.salary, 150000)
  assert.equal(res.json.state.derived.payrollTokens, 350000)
})

res = await op(env, { op: 'company.save', name: '测试 AI 公司', mission: '测试使命', monthlyBudgetTokens: 100000, intervalMinutes: 15, autoRun: false })
check('budget below payroll is rejected', () => {
  assert.equal(res.status, 400, res.text)
  assert.match(res.json.error, /月度预算不能低于/)
})

res = await op(env, { op: 'company.save', name: '测试 AI 公司', mission: '测试使命', monthlyBudgetTokens: 2000000, intervalMinutes: 15, autoRun: false })
check('company settings save', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.state.company.name, '测试 AI 公司')
  assert.equal(res.json.state.company.monthlyBudgetTokens, 2000000)
  assert.equal(res.json.state.company.intervalMinutes, 15)
})

res = await op(env, { op: 'objective.save', title: '测试目标', description: '完成一件测试任务', runNow: true })
const objectiveId = res.json?.result?.objective?.id
check('objective save + runNow dispatches to CEO', () => {
  assert.equal(res.status, 200, res.text)
  assert.ok(objectiveId)
  assert.equal(res.json.result.run.objective.status, 'in_progress')
  assert.equal(env.calls.prompt.length, 1)
  const prompt = env.calls.prompt[0]
  assert.equal(prompt.sessionId, ceo.sessionId)
  assert.equal(prompt.mode, 'queue')
  assert.ok(prompt.content[0].text.includes(objectiveId))
  assert.ok(prompt.content[0].text.includes('测试目标'))
})

res = await op(env, { op: 'ceo.run' })
check('manual CEO run dispatches', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(env.calls.prompt.length, 2)
  assert.match(env.calls.prompt[1].content[0].text, /CEO 手动巡检/)
})

// ------------------------------------------------------------------ agent registration
function fakeAgent(sessionId) {
  const sections = []
  const tools = []
  const toolDefs = []
  return {
    agent: { id: sessionId, ctx: { systemPrompt: { section(d) { sections.push(d) } }, tools: { register(d) { tools.push(d.name); toolDefs.push(d) } } } },
    sections,
    tools,
    toolDefs,
  }
}
const ceoAgent = fakeAgent(ceo.sessionId)
const staffAgent = fakeAgent(high.sessionId)
for (const fn of env.events['agent/created'] || []) {
  await fn({ agent: ceoAgent.agent, source: 'startup' })
  await fn({ agent: staffAgent.agent, source: 'startup' })
}
check('agent/created registers role prompts and scoped tools', () => {
  assert.equal(ceoAgent.sections.length, 1)
  assert.equal(ceoAgent.sections[0].name, 'ai-company-role')
  assert.ok(ceoAgent.sections[0].text().includes('CEO'))
  assert.deepEqual([...ceoAgent.tools].sort(), ['company_assign', 'company_fire', 'company_hire', 'company_info', 'company_report'])
  assert.equal(staffAgent.sections.length, 1)
  assert.ok(staffAgent.sections[0].text().includes('工程师') === false) // staff role prompt uses title of high = 架构师
  assert.deepEqual([...staffAgent.tools].sort(), ['company_info', 'company_report'])
})
check('registered tool schemas are plain JSON Schema', () => {
  for (const def of [...ceoAgent.toolDefs, ...staffAgent.toolDefs]) {
    assert.equal(def.parameters.type, 'object')
    assert.ok(def.parameters.required === undefined || Array.isArray(def.parameters.required))
    for (const property of Object.values(def.parameters.properties || {})) {
      assert.notEqual(typeof property.required, 'boolean', `${def.name} parameter still uses shorthand required:true`)
    }
    assert.equal(def.output.schema.type, 'object')
    assert.ok(def.output.schema.required === undefined || Array.isArray(def.output.schema.required))
    for (const property of Object.values(def.output.schema.properties || {})) {
      assert.notEqual(typeof property.required, 'boolean', `${def.name} output still uses shorthand required:true`)
    }
    assert.equal(typeof def.output.render, 'function')
  }
})

// tools callable by CEO with fake exec context
const ceoExec = { agent: { id: ceo.sessionId } }
const staffExec = { agent: { id: high.sessionId } }
const ceoTool = name => ceoAgent.toolDefs.find(d => d.name === name)
const staffTool = name => staffAgent.toolDefs.find(d => d.name === name)

let toolResult = await ceoTool('company_info').execute({}, ceoExec)
check('CEO tool company_info returns company snapshot', () => {
  assert.match(toolResult.text, /测试 AI 公司/)
  assert.match(toolResult.text, /CEO 助理/)
})

toolResult = await ceoTool('company_hire').execute({ name: '工具招聘员工', title: '测试工程师', salaryTokensPerMonth: 50000 }, ceoExec)
const toolHired = (await getState(env)).json.state.employees.find(e => e.name === '工具招聘员工')
check('CEO tool company_hire creates a real employee', () => {
  assert.match(toolResult.text, /已招聘 工具招聘员工/)
  assert.ok(toolHired && toolHired.status === 'active' && toolHired.sessionId)
})

toolResult = await ceoTool('company_assign').execute({ employeeId: toolHired.id, title: '工具目标', description: '由 CEO 工具指派' }, ceoExec)
const objective2 = (await getState(env)).json.state.objectives.find(o => o.title === '工具目标')
check('CEO tool company_assign creates objective and dispatches', () => {
  assert.match(toolResult.text, /已指派给 工具招聘员工/)
  assert.ok(objective2 && objective2.status === 'in_progress' && objective2.assignedTo === toolHired.id)
  assert.equal(env.calls.prompt.length, 3)
  assert.equal(env.calls.prompt[2].sessionId, toolHired.sessionId)
})

await assert.rejects(
  () => ceoTool('company_hire').execute({ name: '不应创建', title: 'x', salaryTokensPerMonth: 1000 }, staffExec),
  /只有 CEO 可以使用该工具/,
)
check('CEO-only tool call from staff session is denied', () => {})

await assert.rejects(
  () => ceoTool('company_info').execute({}, { agent: { id: 'not-a-company-session' } }),
  /公司工具只能在 AI 公司员工会话中使用/,
)
check('non-employee session is denied all company tools', () => {})

toolResult = await ceoTool('company_report').execute({ objectiveId, summary: '工具汇报：目标完成', status: 'done' }, ceoExec)
const afterReport = (await getState(env)).json
check('CEO tool company_report updates objective', () => {
  assert.match(toolResult.text, /目标/)
  assert.equal(afterReport.state.objectives.find(o => o.id === objectiveId).status, 'done')
})

toolResult = await ceoTool('company_fire').execute({ employeeId: toolHired.id, reason: '工具测试解雇' }, ceoExec)
const afterFire = (await getState(env)).json
check('CEO tool company_fire creates approval', () => {
  assert.match(toolResult.text, /已提交解雇审批/)
  assert.equal(afterFire.state.approvals.filter(a => a.status === 'pending').length, 1)
})

await assert.rejects(
  () => ceoTool('company_info').execute({}, { agent: { id: staff.sessionId } }),
  /你已离职/,
)
check('fired employee tool calls are denied', () => {})

res = await op(env, { op: 'info' })
check('info operation reflects ledger state', () => {
  assert.equal(res.status, 200)
  assert.match(res.json.result.text, /CEO 助理/)
})

// usage metering via session/event
for (const fn of env.events['session/event'] || []) {
  fn({ id: ceo.sessionId }, {
    type: 'assistant/message', seq: 1, time: Date.now(),
    data: { turn: 1, step: 1, message: { role: 'assistant' }, stream: [], usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 30, cacheWriteTokens: 0, totalTokens: 180 } },
  })
}
res = await getState(env)
check('usage event meters new input + output, excluding cache reads', () => {
  assert.equal(res.status, 200)
  assert.equal(res.json.state.usageTokens, 150)
  assert.equal(res.json.state.employees.find(e => e.id === ceo.id).usedTokens, 150)
})

// gate
res = await getState(env, { 'sec-fetch-site': 'cross-site' })
check('cross-site GET is rejected', () => {
  assert.equal(res.status, 403)
  assert.equal(res.json.ok, false)
})
res = await getState(env, { origin: 'http://evil.example' })
check('foreign Origin is rejected', () => {
  assert.equal(res.status, 403)
})
const previous = env.connection.requestRejection
env.connection.requestRejection = () => 401
res = await getState(env)
check('connection rejection fails closed', () => {
  assert.equal(res.status, 403)
})
env.connection.requestRejection = previous
res = await op(env, { op: 'info' }, { origin: 'null' })
check('null Origin is rejected', () => {
  assert.equal(res.status, 403)
})

// persistence
await new Promise(r => setTimeout(r, 700))
const statePath = join(baseDir, 'AI-Company', '.dsh-ai-company', 'company.json')
const saved = JSON.parse(await readFile(statePath, 'utf8'))
check('state persisted with employees and usage', () => {
  assert.equal(saved.usageTokens, 150)
  assert.equal(saved.employees.length, 4)
  assert.equal(saved.employees.filter(e => e.status === 'active').length, 3)
  assert.equal(saved.objectives.length, 2)
})

// second runtime loads persisted state
const env2 = makeEnv()
apply(env2.ctx)
await new Promise(r => setTimeout(r, 80))
res = await getState(env2)
check('state reload across runtime restart', () => {
  assert.equal(res.status, 200)
  assert.equal(res.json.state.usageTokens, 150)
  assert.equal(res.json.state.employees.length, 4)
  assert.equal(res.json.state.company.name, '测试 AI 公司')
  assert.equal(res.json.state.objectives[0].id, objectiveId)
})

// hard budget: company.save down to exactly payroll, then usage event pushes over budget
res = await op(env2, { op: 'company.save', name: '测试 AI 公司', mission: '测试使命', monthlyBudgetTokens: 400000, intervalMinutes: 15, autoRun: false })
check('budget can be lowered to current payroll', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(res.json.state.derived.payrollTokens, 400000)
})
const highSessionId = (await getState(env2)).json.state.employees.find(e => e.name === '高薪员工').sessionId
for (const fn of env2.events['session/event'] || []) {
  fn({ id: highSessionId }, {
    type: 'assistant/message', seq: 2, time: Date.now(),
    data: { turn: 1, step: 2, message: { role: 'assistant' }, stream: [], usage: { inputTokens: 500000, outputTokens: 0, cacheReadTokens: 100, cacheWriteTokens: 0, totalTokens: 600000 } },
  })
}
await new Promise(r => setTimeout(r, 30))
res = await getState(env2)
check('exhausting budget interrupts the employee session', () => {
  assert.equal(res.json.state.usageTokens, 500150)
  assert.deepEqual(env2.calls.cancel.map(c => c.sessionId), [highSessionId])
  assert.ok(res.json.state.ledger.some(l => l.kind === 'error' && l.note.includes('本月预算已用尽')))
})
res = await op(env2, { op: 'ceo.run' })
check('dispatch is paused after budget is exhausted', () => {
  assert.equal(res.status, 400, res.text)
  assert.match(res.json.error, /本月预算已用尽/)
})
res = await op(env2, { op: 'company.save', name: '测试 AI 公司', mission: '测试使命', monthlyBudgetTokens: 2000000, intervalMinutes: 15, autoRun: false })
res = await op(env2, { op: 'ceo.run' })
check('raising the budget resumes dispatch', () => {
  assert.equal(res.status, 200, res.text)
  assert.equal(env2.calls.prompt.length, 1)
})

// dispose
env.ctx.dispose()
env2.ctx.dispose()
check('route registrations are removed on dispose', () => {
  assert.equal(env.routes.size, 0)
  assert.equal(env2.routes.size, 0)
})
await new Promise(r => setTimeout(r, 80))
await rm(baseDir, { recursive: true, force: true })
console.log(`\nALL ${passed} CHECKS PASSED`)
