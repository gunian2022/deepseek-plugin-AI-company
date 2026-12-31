/**
 * AI Company — Web client half.
 * Sidebar entry + main panel; talks to the host half over same-origin JSON routes.
 */
window.__ModuleLoader__.load({
  id: 'deepseek-plugin-ai-company',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useCallback } = React
    const h = React.createElement

    // ------------------------------------------------------------------ API
    async function api(op, payload) {
      const response = await fetch('/ai-company/api/op', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(payload || {}), op }),
      })
      let data = null
      try { data = await response.json() } catch { /* non-JSON error body */ }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || `请求失败（HTTP ${response.status}）`)
      }
      return data
    }
    async function fetchState() {
      const response = await fetch('/ai-company/api/state', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      let data = null
      try { data = await response.json() } catch { /* non-JSON error body */ }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || `加载失败（HTTP ${response.status}）`)
      }
      return data.state
    }

    // ------------------------------------------------------------------ helpers
    const fmt = n => Number(n || 0).toLocaleString('zh-CN')
    const when = ts => {
      if (!ts) return '—'
      try { return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch { return String(ts) }
    }
    const STATUS_LABEL = { active: '在岗', hiring: '入职中', fired: '已离职' }
    const STATUS_TONE = { active: 'success', hiring: 'warn', fired: 'neutral' }
    const OBJ_LABEL = { pending: '待开始', in_progress: '进行中', done: '已完成', blocked: '受阻' }
    const OBJ_TONE = { pending: 'neutral', in_progress: 'warn', done: 'success', blocked: 'error' }
    const KIND_LABEL = {
      hired: '招聘', fired: '离职', salary: '调薪', dispatch: '派发', report: '汇报', usage: '消耗',
      approval: '审批', 'company-update': '公司更新', 'objective-created': '新建目标', 'objective-done': '目标完成',
      error: '错误', position: '岗位',
    }

    function tag(tone, text, key) {
      return h('span', { key, className: `ac-tag ac-tag-${tone || 'neutral'}` }, text)
    }
    function empName(s, id) {
      const e = (s.employees || []).find(x => x.id === id)
      return e ? e.name : '（未指派）'
    }
    function stat(label, value, sub) {
      return h('div', { className: 'ac-stat', key: label },
        h('div', { className: 'ac-stat-label' }, label),
        h('div', { className: 'ac-stat-value' }, value),
        sub ? h('div', { className: 'ac-stat-sub' }, sub) : null,
      )
    }
    function Field({ label, hint, children }) {
      return h('label', { className: 'ac-field' },
        h('span', { className: 'ac-field-label' }, label),
        children,
        hint ? h('span', { className: 'ac-hint' }, hint) : null,
      )
    }
    function Bar({ value, max, danger }) {
      const pct = max > 0 ? Math.max(0, Math.min(100, (Number(value) || 0) / max * 100)) : 100
      const tone = danger ? 'danger' : pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : ''
      return h('div', { className: 'ac-bar' }, h('div', { className: 'ac-bar-fill ' + tone, style: { width: pct + '%' } }))
    }

    const CSS = `
.ac-root { height: 100%; overflow: auto; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; }
.ac-root * { box-sizing: border-box; }
.ac-wrap { max-width: 1060px; margin: 0 auto; padding: 22px 20px 72px; }
.ac-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.ac-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ac-title { font-size: 22px; font-weight: 650; margin: 0; letter-spacing: -0.01em; }
.ac-badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.ac-badge-green { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }
.ac-sub { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; max-width: 560px; }
.ac-head-right { display: flex; align-items: center; gap: 14px; }
.ac-budget { min-width: 230px; }
.ac-budget-line { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; color: var(--dsw-alias-label-secondary); margin-bottom: 5px; }
.ac-budget-line b { color: var(--dsw-alias-label-primary); font-weight: 600; }
.ac-bar { height: 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.ac-bar-fill { height: 100%; border-radius: 999px; background: var(--dsw-alias-brand-primary); transition: width .25s ease; }
.ac-bar-fill.warn { background: var(--dsw-alias-state-warn-primary); }
.ac-bar-fill.danger { background: var(--dsw-alias-state-error-primary); }
.ac-tabs { display: flex; gap: 2px; margin: 18px 0 14px; border-bottom: 1px solid var(--dsw-alias-border-l1); overflow-x: auto; }
.ac-tab { background: transparent; border: 0; border-bottom: 2px solid transparent; padding: 8px 12px; color: var(--dsw-alias-label-secondary); font-size: 13px; cursor: pointer; white-space: nowrap; display: flex; align-items: center; gap: 6px; font-family: inherit; }
.ac-tab:hover { color: var(--dsw-alias-label-primary); }
.ac-tab-active { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.ac-count { font-size: 11px; min-width: 18px; text-align: center; padding: 0 5px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.ac-count-alert { background: var(--dsw-alias-state-warn-primary); color: #fff; }
.ac-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 16px; margin-bottom: 14px; }
.ac-card-title { font-size: 13.5px; font-weight: 600; margin: 0 0 10px; display: flex; align-items: center; gap: 8px; justify-content: space-between; }
.ac-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 14px; }
.ac-stat { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 12px 14px; }
.ac-stat-label { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.ac-stat-value { font-size: 20px; font-weight: 650; margin-top: 2px; font-variant-numeric: tabular-nums; }
.ac-stat-sub { font-size: 11.5px; color: var(--dsw-alias-label-secondary); margin-top: 2px; }
.ac-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 6px 11px; font-size: 12.5px; cursor: pointer; line-height: 1.2; font-family: inherit; white-space: nowrap; }
.ac-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.ac-btn:disabled { opacity: .5; cursor: default; }
.ac-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: #fff; }
.ac-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary); filter: brightness(1.08); }
.ac-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); }
.ac-btn-small { padding: 4px 8px; font-size: 12px; }
.ac-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.ac-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
.ac-field-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.ac-input, .ac-textarea, .ac-select { width: 100%; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 6px 9px; font-size: 12.5px; font-family: inherit; outline: none; }
.ac-input:focus, .ac-textarea:focus, .ac-select:focus { border-color: var(--dsw-alias-brand-primary); }
.ac-textarea { min-height: 68px; resize: vertical; }
.ac-form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0 12px; }
.ac-hint { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.ac-muted { color: var(--dsw-alias-label-secondary); }
.ac-tag { display: inline-flex; align-items: center; font-size: 11px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); line-height: 1.5; white-space: nowrap; }
.ac-tag-success { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }
.ac-tag-warn { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
.ac-tag-error { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.ac-tag-brand { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.ac-tag-neutral { }
.ac-emp { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 13px 14px; margin-bottom: 10px; background: var(--dsw-alias-bg-layer-1); }
.ac-emp-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
.ac-emp-name { font-weight: 650; font-size: 14px; display: flex; gap: 7px; align-items: center; flex-wrap: wrap; }
.ac-emp-meta { font-size: 11.5px; color: var(--dsw-alias-label-secondary); margin-top: 2px; }
.ac-emp-body { margin-top: 10px; display: grid; gap: 8px; }
.ac-salary-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ac-salary-row .ac-input { width: 140px; }
.ac-notice { border-radius: 10px; padding: 9px 12px; margin-bottom: 12px; font-size: 12.5px; border: 1px solid; }
.ac-notice-ok { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, transparent); }
.ac-notice-error { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); }
.ac-warn { color: var(--dsw-alias-state-warn-primary); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent); border-radius: 10px; padding: 9px 12px; margin-bottom: 12px; font-size: 12.5px; }
.ac-empty { padding: 26px 16px; text-align: center; color: var(--dsw-alias-label-secondary); border: 1px dashed var(--dsw-alias-border-l2); border-radius: 12px; margin-bottom: 12px; }
.ac-obj { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 13px 14px; margin-bottom: 10px; background: var(--dsw-alias-bg-layer-1); }
.ac-obj-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ac-obj-title { font-weight: 600; font-size: 13.5px; }
.ac-obj-desc { margin: 6px 0 8px; white-space: pre-wrap; font-size: 12.5px; color: var(--dsw-alias-label-secondary); max-height: 140px; overflow: auto; }
.ac-obj-updates { margin: 8px 0 0; padding-left: 16px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.ac-obj-updates li { margin-bottom: 3px; }
.ac-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.ac-table th { text-align: left; font-weight: 500; color: var(--dsw-alias-label-secondary); padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1); white-space: nowrap; }
.ac-table td { padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1); vertical-align: top; }
.ac-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; color: var(--dsw-alias-label-secondary); word-break: break-all; }
.ac-linkbtn { background: transparent; border: 0; padding: 0; color: var(--dsw-alias-brand-primary); cursor: pointer; font-size: 12px; font-family: inherit; }
.ac-spacer { height: 8px; }
`

    // ------------------------------------------------------------------ overview
    function OverviewTab({ s, run, busy, goTab, openSession }) {
      const [intervalMin, setIntervalMin] = useState(String(s.company.intervalMinutes || 30))
      useEffect(() => { setIntervalMin(String(s.company.intervalMinutes || 30)) }, [s.company.intervalMinutes])
      const d = s.derived || {}
      const ceo = (s.employees || []).find(e => e.id === s.company.ceoId) || null
      const active = (s.employees || []).filter(e => e.status === 'active')
      const budget = Number(s.company.monthlyBudgetTokens) || 0
      const usage = Number(s.usageTokens) || 0
      const pct = budget > 0 ? usage / budget * 100 : 100
      const open = (s.objectives || []).filter(o => o.status !== 'done').slice().reverse().slice(0, 5)

      const toggleAuto = () => run('autorun', { autoRun: !s.company.autoRun }, r => r.company.autoRun ? '已开启自动巡检。CEO 会按间隔自动推进公司目标。' : '已关闭自动巡检。')
      const saveInterval = () => run('autorun', { autoRun: s.company.autoRun, intervalMinutes: Number(intervalMin) }, r => `自动巡检间隔已设为 ${r.company.intervalMinutes} 分钟。`)
      const runCeo = () => run('ceo.run', {}, r => r.warning || r.message || '已通知 CEO。')

      return h('div', null,
        d.budgetExhausted ? h('div', { className: 'ac-warn' }, '本月预算已用尽：已中断员工执行并暂停派发。可在「设置」提高月度预算，或等待下月 1 日重置。') : null,
        h('div', { className: 'ac-grid' },
          stat('本月已用', fmt(usage), `${Math.round(pct)}% 月度预算`),
          stat('月度预算', fmt(budget), `剩余 ${fmt(Math.max(0, budget - usage))}`),
          stat('在岗员工', String(d.activeCount != null ? d.activeCount : active.length), `月薪承诺 ${fmt(d.payrollTokens)}`),
          stat('未完成目标', String(d.openObjectives != null ? d.openObjectives : 0), '待开始 / 进行中 / 受阻'),
          stat('待审批', String(d.pendingApprovals != null ? d.pendingApprovals : 0), (d.pendingApprovals || 0) > 0 ? '需要老板决定' : '暂无'),
          stat('账本记录', String((s.ledger || []).length), `周期 ${s.usagePeriod || '—'}`),
        ),
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, 'CEO 与自动运转', h('span', { className: 'ac-muted' }, ceo ? `${ceo.name} · ${ceo.title}` : '未任命')),
          ceo
            ? h('div', { className: 'ac-row', style: { marginBottom: '10px' } },
                tag('brand', 'CEO'),
                h('span', null, ceo.name),
                h('span', { className: 'ac-muted' }, `月薪 ${fmt(ceo.salaryTokensPerMonth)} · 本月已用 ${fmt(ceo.usedTokens)}`),
              )
            : h('div', { className: 'ac-empty' },
                '还没有 CEO。招聘一位 CEO 后，它可以自动拆解目标、委派员工并向你汇报。',
                h('div', { className: 'ac-spacer' }),
                h('button', { className: 'ac-btn ac-btn-primary', onClick: () => goTab('team') }, '去团队页招聘 CEO'),
              ),
          h('div', { className: 'ac-row', style: { marginBottom: '10px' } },
            ceo ? h('button', { className: 'ac-btn', onClick: () => { const ok = openSession(ceo.sessionId); if (ok === false) window.alert('无法打开该会话，请到会话列表里查找。') } }, '打开 CEO 对话') : null,
            ceo ? h('button', { className: 'ac-btn ac-btn-primary', disabled: busy, onClick: runCeo }, '立即执行一轮') : null,
            h('button', { className: 'ac-btn', disabled: busy || !ceo, onClick: toggleAuto }, s.company.autoRun ? '暂停自动巡检' : '开启自动巡检'),
            h('span', { className: 'ac-muted' }, s.company.autoRun ? '自动巡检运行中' : '自动巡检已关闭'),
          ),
          h('div', { className: 'ac-row' },
            h('span', { className: 'ac-hint' }, '巡检间隔（分钟，5–1440）'),
            h('input', { className: 'ac-input', type: 'number', min: 5, max: 1440, style: { width: '110px' }, value: intervalMin, onChange: e => setIntervalMin(e.target.value) }),
            h('button', { className: 'ac-btn ac-btn-small', disabled: busy, onClick: saveInterval }, '保存间隔'),
            h('span', { className: 'ac-hint' }, `上次巡检：${when(s.company.lastAutoRunAt)}`),
          ),
        ),
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, '进行中的目标', h('button', { className: 'ac-linkbtn', onClick: () => goTab('objectives') }, '查看全部 →')),
          open.length === 0
            ? h('div', { className: 'ac-muted' }, '还没有未完成的目标。去「目标」页创建一个，并指派给 CEO 或员工。')
            : open.map(o => h('div', { key: o.id, className: 'ac-row', style: { marginBottom: '8px', alignItems: 'flex-start' } },
                tag(OBJ_TONE[o.status] || 'neutral', OBJ_LABEL[o.status] || o.status),
                h('div', { style: { flex: 1, minWidth: 0 } },
                  h('div', { className: 'ac-obj-title' }, o.title),
                  h('div', { className: 'ac-emp-meta' }, `负责人 ${empName(s, o.assignedTo)} · 已派发 ${o.dispatchCount || 0} 次 · 更新 ${when(o.updatedAt)}`),
                ),
              )),
        ),
      )
    }

    // ------------------------------------------------------------------ team
    function EmployeeCard({ emp, s, run, busy, openSession }) {
      const [salary, setSalary] = useState(String(emp.salaryTokensPerMonth || 0))
      useEffect(() => { setSalary(String(emp.salaryTokensPerMonth || 0)) }, [emp.salaryTokensPerMonth])
      const active = emp.status === 'active'
      const pendingFire = (s.approvals || []).some(a => a.type === 'fire' && a.status === 'pending' && a.payload && a.payload.employeeId === emp.id)
      const salaryNum = Number(salary)
      const used = Number(emp.usedTokens) || 0
      const sal = Number(emp.salaryTokensPerMonth) || 0
      const saveSalary = () => run('employee.salary', { employeeId: emp.id, salaryTokensPerMonth: salaryNum }, '月薪已更新。')
      const fire = () => {
        if (!window.confirm(`确认解雇 ${emp.name}？这会提交到审批，批准后生效。`)) return
        run('employee.fire', { employeeId: emp.id, reason: '老板发起解雇' }, () => '已提交解雇审批，请到「审批」页批准。')
      }
      return h('div', { className: 'ac-emp', style: active ? undefined : { opacity: .65 } },
        h('div', { className: 'ac-emp-head' },
          h('div', { style: { minWidth: 0 } },
            h('div', { className: 'ac-emp-name' },
              emp.name,
              emp.role === 'ceo' ? tag('brand', 'CEO') : null,
              tag(STATUS_TONE[emp.status] || 'neutral', STATUS_LABEL[emp.status] || emp.status),
              pendingFire ? tag('warn', '解雇审批中') : null,
            ),
            h('div', { className: 'ac-emp-meta' }, `${emp.title} · ${emp.id} · 入职 ${when(emp.startedAt || emp.createdAt)} · 最近活动 ${when(emp.lastActiveAt)}`),
            emp.bio ? h('div', { className: 'ac-emp-meta' }, emp.bio) : null,
          ),
          h('div', { className: 'ac-row' },
            h('button', { className: 'ac-btn', onClick: () => { const ok = openSession(emp.sessionId); if (ok === false) window.alert('无法打开该会话，请到会话列表里查找。') } }, '打开对话'),
          ),
        ),
        active ? h('div', { className: 'ac-emp-body' },
          h('div', null,
            h('div', { className: 'ac-budget-line' }, h('span', null, '本月用量'), h('span', null, h('b', null, fmt(used)), ` / 月薪 ${fmt(sal)} tokens`)),
            h('div', { className: 'ac-bar' }, h('div', { className: `ac-bar-fill ${sal > 0 && used >= sal ? 'danger' : sal > 0 && used >= sal * 0.8 ? 'warn' : ''}`, style: { width: Math.max(0, Math.min(100, sal > 0 ? used / sal * 100 : 0)) + '%' } })),
          ),
          h('div', { className: 'ac-salary-row' },
            h('span', { className: 'ac-hint' }, '月薪（tokens/月）'),
            h('input', { className: 'ac-input', type: 'number', min: 1, value: salary, onChange: e => setSalary(e.target.value) }),
            h('button', { className: 'ac-btn ac-btn-small', disabled: busy || !Number.isFinite(salaryNum) || salaryNum <= 0 || salaryNum === sal, onClick: saveSalary }, '保存月薪'),
            h('span', { style: { flex: 1 } }),
            h('button', { className: 'ac-btn ac-btn-danger ac-btn-small', disabled: busy || pendingFire, onClick: fire }, pendingFire ? '解雇审批中' : '解雇…'),
          ),
        ) : null,
      )
    }

    function TeamTab({ s, run, busy, openSession }) {
      const active = (s.employees || []).filter(e => e.status === 'active')
      const fired = (s.employees || []).filter(e => e.status !== 'active')
      const ceoExists = !!s.company.ceoId
      const [showForm, setShowForm] = useState(false)
      const [name, setName] = useState('')
      const [positionId, setPositionId] = useState((s.positions || [])[0] ? s.positions[0].id : 'custom')
      const [title, setTitle] = useState('')
      const [salary, setSalary] = useState('')
      const [role, setRole] = useState('staff')
      const [bio, setBio] = useState('')

      useEffect(() => {
        if (!(s.positions || []).some(p => p.id === positionId) && positionId !== 'custom') setPositionId('custom')
      }, [s.positions, positionId])
      useEffect(() => { if (ceoExists && role === 'ceo') setRole('staff') }, [ceoExists, role])

      const choosePosition = id => {
        setPositionId(id)
        const position = (s.positions || []).find(p => p.id === id)
        if (position) {
          setTitle(position.title)
          setSalary(String(position.salaryTokensPerMonth))
        }
      }
      const submit = async () => {
        const finalTitle = role === 'ceo' ? 'CEO' : title.trim()
        if (!name.trim() || !finalTitle) {
          window.alert('请填写姓名与职位名称。')
          return
        }
        const salaryNum = Number(salary)
        if (!Number.isFinite(salaryNum) || salaryNum <= 0) {
          window.alert('月薪必须是正数（tokens/月）。')
          return
        }
        const result = await run('hire', { name: name.trim(), title: finalTitle, salaryTokensPerMonth: salaryNum, role, bio: bio.trim() },
          r => (r && r.pending) ? '该招聘需要老板审批，已加入「审批」页；批准后会自动入职。' : '招聘成功，已创建员工会话。')
        if (result) {
          setName(''); setTitle(''); setSalary(''); setBio(''); setRole('staff'); setShowForm(false)
        }
      }
      const cancel = () => { setShowForm(false); setName(''); setTitle(''); setSalary(''); setBio(''); setRole('staff') }

      return h('div', null,
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, `在岗员工（${active.length}）`,
            h('button', { className: 'ac-btn ac-btn-primary ac-btn-small', onClick: () => setShowForm(v => !v) }, showForm ? '收起' : '＋ 招聘员工')),
          showForm ? h('div', null,
            h('div', { className: 'ac-form-grid' },
              h(Field, { label: '姓名 *' },
                h('input', { className: 'ac-input', value: name, onChange: e => setName(e.target.value), placeholder: '例如：林晓' })),
              h(Field, { label: '岗位模板' },
                h('select', { className: 'ac-select', value: positionId, onChange: e => choosePosition(e.target.value) },
                  (s.positions || []).map(p => h('option', { key: p.id, value: p.id }, `${p.title}（建议 ${fmt(p.salaryTokensPerMonth)}）`)),
                  h('option', { key: 'custom', value: 'custom' }, '自定义岗位'),
                )),
              h(Field, { label: '职位名称 *' },
                h('input', { className: 'ac-input', value: role === 'ceo' ? 'CEO' : title, disabled: role === 'ceo', onChange: e => setTitle(e.target.value), placeholder: '例如：工程师' })),
              h(Field, { label: '月薪（tokens/月）*' },
                h('input', { className: 'ac-input', type: 'number', min: 1, value: salary, onChange: e => setSalary(e.target.value), placeholder: '例如：120000' })),
              h(Field, { label: '职级' },
                h('select', { className: 'ac-select', value: role, onChange: e => setRole(e.target.value) },
                  h('option', { value: 'staff' }, '普通员工'),
                  h('option', { value: 'ceo', disabled: ceoExists }, ceoExists ? 'CEO（已有在岗 CEO）' : 'CEO'),
                )),
            ),
            h(Field, { label: '简介 / 职责（可选）' },
              h('textarea', { className: 'ac-textarea', value: bio, onChange: e => setBio(e.target.value), placeholder: '这位员工擅长什么？负责什么？' })),
            h('div', { className: 'ac-row' },
              h('button', { className: 'ac-btn ac-btn-primary', disabled: busy, onClick: submit }, '提交招聘'),
              h('button', { className: 'ac-btn', disabled: busy, onClick: cancel }, '取消'),
              h('span', { className: 'ac-hint' }, '招聘会创建一个可见会话；月薪超过月度预算 20% 时进入审批。'),
            ),
            h('div', { className: 'ac-spacer' }),
          ) : null,
          active.length === 0
            ? h('div', { className: 'ac-empty' }, '还没有在岗员工。先招聘一位 CEO（职级选 CEO），再招聘其他岗位的员工。')
            : active.map(emp => h(EmployeeCard, { key: emp.id, emp, s, run, busy, openSession })),
        ),
        fired.length > 0 ? h('div', { className: 'ac-card' },
          h('details', null,
            h('summary', { className: 'ac-muted', style: { cursor: 'pointer' } }, `已离职（${fired.length}）`),
            h('div', { className: 'ac-spacer' }),
            fired.map(emp => h(EmployeeCard, { key: emp.id, emp, s, run, busy, openSession })),
          ),
        ) : null,
      )
    }

    // ------------------------------------------------------------------ positions
    function PositionsTab({ s, run, busy }) {
      const [editing, setEditing] = useState(null)
      const startNew = () => setEditing({ id: '', title: '', salaryTokensPerMonth: '', description: '' })
      const startEdit = p => setEditing({ id: p.id, title: p.title, salaryTokensPerMonth: String(p.salaryTokensPerMonth), description: p.description || '' })
      const save = async () => {
        const payload = { title: (editing.title || '').trim(), salaryTokensPerMonth: Number(editing.salaryTokensPerMonth), description: (editing.description || '').trim() }
        if (!editing.id) delete payload.id
        else payload.id = editing.id
        if (!payload.title) { window.alert('请填写岗位名称。'); return }
        if (!Number.isFinite(payload.salaryTokensPerMonth) || payload.salaryTokensPerMonth <= 0) { window.alert('建议月薪必须是正数（tokens/月）。'); return }
        const result = await run('position.save', payload, '岗位已保存。')
        if (result) setEditing(null)
      }
      const remove = p => {
        if (!window.confirm(`确认删除岗位「${p.title}」？不影响已入职员工。`)) return
        run('position.delete', { id: p.id }, '岗位已删除。')
      }
      return h('div', null,
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, `岗位（${(s.positions || []).length}）`,
            editing ? null : h('button', { className: 'ac-btn ac-btn-primary ac-btn-small', onClick: startNew }, '＋ 新增岗位')),
          h('div', { className: 'ac-hint', style: { marginBottom: '10px' } }, '岗位是招聘模板；修改岗位不会影响已入职员工的职位与月薪。'),
          editing ? h('div', null,
            h('div', { className: 'ac-form-grid' },
              h(Field, { label: '岗位名称 *' },
                h('input', { className: 'ac-input', value: editing.title, onChange: e => setEditing({ ...editing, title: e.target.value }), placeholder: '例如：工程师' })),
              h(Field, { label: '建议月薪（tokens/月）*' },
                h('input', { className: 'ac-input', type: 'number', min: 1, value: editing.salaryTokensPerMonth, onChange: e => setEditing({ ...editing, salaryTokensPerMonth: e.target.value }) })),
            ),
            h(Field, { label: '岗位描述' },
              h('textarea', { className: 'ac-textarea', value: editing.description, onChange: e => setEditing({ ...editing, description: e.target.value }), placeholder: '这个岗位负责什么？' })),
            h('div', { className: 'ac-row' },
              h('button', { className: 'ac-btn ac-btn-primary', disabled: busy, onClick: save }, '保存岗位'),
              h('button', { className: 'ac-btn', disabled: busy, onClick: () => setEditing(null) }, '取消'),
            ),
            h('div', { className: 'ac-spacer' }),
          ) : null,
          (s.positions || []).length === 0
            ? h('div', { className: 'ac-empty' }, '还没有岗位模板。可以新增岗位，招聘时直接套用。')
            : (s.positions || []).map(p => h('div', { key: p.id, className: 'ac-emp' },
                h('div', { className: 'ac-emp-head' },
                  h('div', { style: { minWidth: 0 } },
                    h('div', { className: 'ac-emp-name' }, p.title, tag('neutral', `建议月薪 ${fmt(p.salaryTokensPerMonth)}`)),
                    p.description ? h('div', { className: 'ac-emp-meta' }, p.description) : null,
                  ),
                  h('div', { className: 'ac-row' },
                    h('button', { className: 'ac-btn ac-btn-small', onClick: () => startEdit(p) }, '编辑'),
                    h('button', { className: 'ac-btn ac-btn-danger ac-btn-small', disabled: busy, onClick: () => remove(p) }, '删除'),
                  ),
                ))),
        ),
      )
    }

    // ------------------------------------------------------------------ objectives
    function ObjectivesTab({ s, run, busy }) {
      const active = (s.employees || []).filter(e => e.status === 'active')
      const activeIds = active.map(e => e.id).join(',')
      const [title, setTitle] = useState('')
      const [description, setDescription] = useState('')
      const [assignedTo, setAssignedTo] = useState(s.company.ceoId || (active[0] ? active[0].id : ''))
      const [runNow, setRunNow] = useState(false)
      useEffect(() => {
        if (!active.some(e => e.id === assignedTo)) {
          setAssignedTo(s.company.ceoId || (active[0] ? active[0].id : ''))
        }
      }, [assignedTo, activeIds, s.company.ceoId])
      const submit = async () => {
        if (!title.trim() || !description.trim()) { window.alert('请填写目标标题与说明。'); return }
        if (!assignedTo) { window.alert('请先招聘员工并指定负责人。'); return }
        const result = await run('objective.save', { title: title.trim(), description: description.trim(), assignedTo, runNow },
          r => (r && r.run && r.run.warning) ? r.run.warning : (runNow ? '目标已创建并派发。' : '目标已创建，可稍后点「立即执行」。'))
        if (result) { setTitle(''); setDescription(''); setRunNow(false) }
      }
      const list = (s.objectives || []).slice().reverse()
      const execute = o => run('objective.run', { id: o.id }, r => (r && r.warning) || '已派发给负责人，请在其会话或进展中查看结果。')
      const setDone = o => run('objective.status', { id: o.id, status: o.status === 'done' ? 'pending' : 'done' }, () => o.status === 'done' ? '已重新打开目标。' : '已标记为完成。')
      const remove = o => {
        if (!window.confirm(`确认删除目标「${o.title}」？`)) return
        run('objective.delete', { id: o.id }, '目标已删除。')
      }
      return h('div', null,
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, '新建目标'),
          active.length === 0
            ? h('div', { className: 'ac-empty' }, '需要先招聘在岗员工（建议一位 CEO）才能创建并派发目标。')
            : h('div', null,
                h(Field, { label: '标题 *' },
                  h('input', { className: 'ac-input', value: title, onChange: e => setTitle(e.target.value), placeholder: '例如：做出公司官网首页' })),
                h(Field, { label: '说明 *' },
                  h('textarea', { className: 'ac-textarea', value: description, onChange: e => setDescription(e.target.value), placeholder: '目标要达成什么？交付什么？有哪些约束？' })),
                h('div', { className: 'ac-form-grid' },
                  h(Field, { label: '负责人' },
                    h('select', { className: 'ac-select', value: assignedTo, onChange: e => setAssignedTo(e.target.value) },
                      active.map(e => h('option', { key: e.id, value: e.id }, `${e.name} · ${e.role === 'ceo' ? 'CEO' : e.title}`)),
                    )),
                  h(Field, { label: '创建后' },
                    h('label', { className: 'ac-row', style: { paddingTop: '6px' } },
                      h('input', { type: 'checkbox', checked: runNow, onChange: e => setRunNow(e.target.checked) }),
                      h('span', { className: 'ac-hint' }, '立即派发（会消耗 token）'),
                    )),
                ),
                h('div', { className: 'ac-row' },
                  h('button', { className: 'ac-btn ac-btn-primary', disabled: busy, onClick: submit }, '创建目标'),
                ),
              ),
        ),
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, `目标（${list.length}）`),
          list.length === 0
            ? h('div', { className: 'ac-empty' }, '还没有目标。写下你希望公司达成的事，交给 CEO 或合适的员工。')
            : list.map(o => {
                const assignee = (s.employees || []).find(e => e.id === o.assignedTo)
                const assigneeActive = assignee && assignee.status === 'active'
                const updates = Array.isArray(o.updates) ? o.updates.slice().reverse() : []
                return h('div', { key: o.id, className: 'ac-obj' },
                  h('div', { className: 'ac-obj-head' },
                    tag(OBJ_TONE[o.status] || 'neutral', OBJ_LABEL[o.status] || o.status),
                    h('span', { className: 'ac-obj-title' }, o.title),
                    h('span', { className: 'ac-hint' }, `${o.id} · 负责人 ${empName(s, o.assignedTo)}${assigneeActive ? '' : '（不在岗）'}`),
                  ),
                  h('div', { className: 'ac-obj-desc' }, o.description),
                  h('div', { className: 'ac-row', style: { marginBottom: '4px' } },
                    h('span', { className: 'ac-hint' }, `已派发 ${o.dispatchCount || 0} 次 · 更新 ${when(o.updatedAt)}`),
                    h('span', { style: { flex: 1 } }),
                    h('button', { className: 'ac-btn ac-btn-primary ac-btn-small', disabled: busy || !assigneeActive, onClick: () => execute(o) }, '立即执行'),
                    h('button', { className: 'ac-btn ac-btn-small', disabled: busy, onClick: () => setDone(o) }, o.status === 'done' ? '重新打开' : '标记完成'),
                    h('button', { className: 'ac-btn ac-btn-danger ac-btn-small', disabled: busy, onClick: () => remove(o) }, '删除'),
                  ),
                  updates.length > 0 ? h('details', null,
                    h('summary', { className: 'ac-hint', style: { cursor: 'pointer' } }, `进展（${updates.length}）`),
                    h('ul', { className: 'ac-obj-updates' },
                      updates.slice(0, 5).map((u, i) => h('li', { key: i }, `${when(u.ts)} · ${empName(s, u.by)}：${u.text}`)),
                    ),
                  ) : null,
                )
              }),
        ),
      )
    }

    // ------------------------------------------------------------------ approvals
    function ApprovalsTab({ s, run, busy }) {
      const all = (s.approvals || []).slice().reverse()
      const pending = all.filter(a => a.status === 'pending')
      const decided = all.filter(a => a.status !== 'pending')
      const decide = (a, decision) => run('approval.decide', { id: a.id, decision }, () => decision === 'approve' ? '已批准并执行。' : '已拒绝。')
      const describe = a => a.type === 'hire'
        ? `招聘 ${a.payload.name} · ${a.payload.title} · 月薪 ${fmt(a.payload.salaryTokensPerMonth)} tokens${a.payload.role === 'ceo' ? '（CEO）' : ''}`
        : `解雇 ${a.payload.name}${a.payload.title ? `（${a.payload.title}）` : ''}`
      return h('div', null,
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, `待审批（${pending.length}）`),
          pending.length === 0
            ? h('div', { className: 'ac-empty' }, '没有待审批事项。单次招聘月薪超过月度预算 20% 以及所有解雇会出现在这里。')
            : pending.map(a => h('div', { key: a.id, className: 'ac-emp' },
                h('div', { className: 'ac-emp-head' },
                  h('div', null,
                    h('div', { className: 'ac-emp-name' }, tag('warn', a.type === 'hire' ? '招聘' : '解雇'), describe(a)),
                    h('div', { className: 'ac-emp-meta' }, `${a.note || ''}${a.note ? ' · ' : ''}${when(a.createdAt)}`),
                  ),
                  h('div', { className: 'ac-row' },
                    h('button', { className: 'ac-btn ac-btn-primary ac-btn-small', disabled: busy, onClick: () => decide(a, 'approve') }, '批准'),
                    h('button', { className: 'ac-btn ac-btn-danger ac-btn-small', disabled: busy, onClick: () => decide(a, 'reject') }, '拒绝'),
                  ),
                ))),
        ),
        decided.length > 0 ? h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, '审批记录'),
          decided.slice(0, 20).map(a => h('div', { key: a.id, className: 'ac-row', style: { marginBottom: '6px', alignItems: 'flex-start' } },
            tag(a.status === 'approved' ? 'success' : 'neutral', a.status === 'approved' ? '已批准' : '已拒绝'),
            h('span', null, describe(a)),
            h('span', { className: 'ac-hint' }, when(a.decidedAt)),
          )),
        ) : null,
      )
    }

    // ------------------------------------------------------------------ ledger
    function LedgerTab({ s }) {
      const rows = (s.ledger || []).slice().reverse()
      return h('div', { className: 'ac-card' },
        h('div', { className: 'ac-card-title' }, `账本（最近 ${rows.length} 条）`),
        rows.length === 0
          ? h('div', { className: 'ac-empty' }, '还没有记录。招聘、派发、汇报与真实 token 消耗都会出现在这里。')
          : h('table', { className: 'ac-table' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '类型'), h('th', null, '员工'), h('th', null, 'tokens'), h('th', null, '说明'),
              )),
              h('tbody', null, rows.map(l => h('tr', { key: l.id || `${l.ts}-${l.note}` },
                h('td', { style: { whiteSpace: 'nowrap' } }, when(l.ts)),
                h('td', null, tag('neutral', KIND_LABEL[l.kind] || l.kind)),
                h('td', null, l.employeeId ? empName(s, l.employeeId) : '—'),
                h('td', { style: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, l.tokens ? fmt(l.tokens) : '—'),
                h('td', null, l.note || '—'),
              ))),
            ),
      )
    }

    // ------------------------------------------------------------------ settings
    function SettingsTab({ s, run, busy }) {
      const [name, setName] = useState(s.company.name || '')
      const [mission, setMission] = useState(s.company.mission || '')
      const [budget, setBudget] = useState(String(s.company.monthlyBudgetTokens || 0))
      const [intervalMin, setIntervalMin] = useState(String(s.company.intervalMinutes || 30))
      useEffect(() => {
        setName(s.company.name || '')
        setMission(s.company.mission || '')
        setBudget(String(s.company.monthlyBudgetTokens || 0))
        setIntervalMin(String(s.company.intervalMinutes || 30))
      }, [s.company.name, s.company.mission, s.company.monthlyBudgetTokens, s.company.intervalMinutes])
      const save = async () => {
        const budgetNum = Number(budget)
        if (!name.trim()) { window.alert('公司名称不能为空。'); return }
        if (!Number.isFinite(budgetNum) || budgetNum <= 0) { window.alert('月度预算必须是正数（tokens）。'); return }
        const intervalNum = Number(intervalMin)
        if (!Number.isFinite(intervalNum) || intervalNum < 5 || intervalNum > 1440) { window.alert('自动巡检间隔需在 5–1440 分钟之间。'); return }
        await run('company.save', { name: name.trim(), mission: mission.trim(), monthlyBudgetTokens: budgetNum, intervalMinutes: intervalNum, autoRun: s.company.autoRun }, '公司设置已保存。')
      }
      return h('div', null,
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, '公司设置'),
          h(Field, { label: '公司名称 *' },
            h('input', { className: 'ac-input', value: name, onChange: e => setName(e.target.value) }),
            h('span', { className: 'ac-hint' }, '修改名称不会移动已创建的公司工作区。')),
          h(Field, { label: '公司使命' },
            h('textarea', { className: 'ac-textarea', value: mission, onChange: e => setMission(e.target.value), placeholder: '这家公司存在的意义？' })),
          h('div', { className: 'ac-form-grid' },
            h(Field, { label: '月度预算（tokens）*' },
              h('input', { className: 'ac-input', type: 'number', min: 1, value: budget, onChange: e => setBudget(e.target.value) }),
              h('span', { className: 'ac-hint' }, `当前在岗月薪合计 ${fmt(s.derived && s.derived.payrollTokens)} tokens；预算不得低于它。`)),
            h(Field, { label: '自动巡检间隔（分钟）' },
              h('input', { className: 'ac-input', type: 'number', min: 5, max: 1440, value: intervalMin, onChange: e => setIntervalMin(e.target.value) }),
              h('span', { className: 'ac-hint' }, '仅在开启自动巡检时生效。')),
          ),
          h('div', { className: 'ac-row' },
            h('button', { className: 'ac-btn ac-btn-primary', disabled: busy, onClick: save }, '保存设置'),
          ),
        ),
        h('div', { className: 'ac-card' },
          h('div', { className: 'ac-card-title' }, '数据位置'),
          h('div', { className: 'ac-field' },
            h('span', { className: 'ac-field-label' }, '公司工作区'),
            h('div', { className: 'ac-code' }, (s.paths && (s.paths.workspaceDir || s.paths.companyRoot)) || '—')),
          h('div', { className: 'ac-field' },
            h('span', { className: 'ac-field-label' }, '状态文件'),
            h('div', { className: 'ac-code' }, (s.paths && s.paths.stateFile) || '—')),
          h('div', { className: 'ac-hint' }, 'token 按「新增输入 + 输出 + 缓存写入」计费，缓存命中不计入；员工会话与消息保存在 DSH 自身的会话数据中。'),
        ),
      )
    }

    // ------------------------------------------------------------------ panel
    function CompanyPanel(props) {
      const openSession = props.openSession
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState(null)
      const [tab, setTab] = useState('overview')
      const [busy, setBusy] = useState(false)

      const load = useCallback(async silent => {
        try {
          const next = await fetchState()
          setData(next)
          setError('')
        } catch (e) {
          if (!silent) setError(String((e && e.message) || e))
        }
      }, [])
      useEffect(() => {
        load(false)
        const id = setInterval(() => { if (!document.hidden) load(true) }, 5000)
        return () => clearInterval(id)
      }, [load])
      useEffect(() => {
        if (!notice) return
        const id = setTimeout(() => setNotice(null), 6000)
        return () => clearTimeout(id)
      }, [notice])

      const run = useCallback(async (op, payload, okText) => {
        setBusy(true)
        try {
          const response = await api(op, payload)
          if (response.state) setData(response.state)
          else load(true)
          const result = response.result
          if (okText) {
            const text = typeof okText === 'function' ? okText(result) : okText
            if (text) setNotice({ type: 'ok', text: String(text) })
          }
          return result
        } catch (e) {
          setNotice({ type: 'error', text: String((e && e.message) || e) })
          return null
        } finally {
          setBusy(false)
        }
      }, [load])

      if (!data) {
        return h('div', { className: 'ac-root' },
          h('style', null, CSS),
          h('div', { className: 'ac-wrap' },
            error
              ? h('div', { className: 'ac-notice ac-notice-error' }, error)
              : h('div', { className: 'ac-empty' }, '正在加载公司数据…'),
          ),
        )
      }
      const s = data
      const d = s.derived || {}
      const budget = Number(s.company.monthlyBudgetTokens) || 0
      const usage = Number(s.usageTokens) || 0
      const pct = budget > 0 ? usage / budget * 100 : 100
      const tabs = [
        { id: 'overview', label: '总览' },
        { id: 'team', label: '团队', badge: (s.employees || []).filter(e => e.status === 'active').length },
        { id: 'positions', label: '岗位', badge: (s.positions || []).length },
        { id: 'objectives', label: '目标', badge: (s.objectives || []).filter(o => o.status !== 'done').length },
        { id: 'approvals', label: '审批', badge: d.pendingApprovals || 0, alert: (d.pendingApprovals || 0) > 0 },
        { id: 'ledger', label: '账本' },
        { id: 'settings', label: '设置' },
      ]
      let content
      if (tab === 'team') content = h(TeamTab, { s, run, busy, openSession })
      else if (tab === 'positions') content = h(PositionsTab, { s, run, busy })
      else if (tab === 'objectives') content = h(ObjectivesTab, { s, run, busy })
      else if (tab === 'approvals') content = h(ApprovalsTab, { s, run, busy })
      else if (tab === 'ledger') content = h(LedgerTab, { s })
      else if (tab === 'settings') content = h(SettingsTab, { s, run, busy })
      else content = h(OverviewTab, { s, run, busy, goTab: setTab, openSession })

      return h('div', { className: 'ac-root' },
        h('style', null, CSS),
        h('div', { className: 'ac-wrap' },
          h('div', { className: 'ac-head' },
            h('div', null,
              h('div', { className: 'ac-title-row' },
                h('h1', { className: 'ac-title' }, s.company.name || 'AI 公司'),
                h('span', { className: 'ac-badge' }, 'AI 公司'),
                s.company.autoRun
                  ? h('span', { className: 'ac-badge ac-badge-green' }, '自动巡检运行中')
                  : h('span', { className: 'ac-badge' }, '自动巡检已暂停'),
              ),
              h('p', { className: 'ac-sub' }, s.company.mission || '还没有使命，去「设置」补充。'),
            ),
            h('div', { className: 'ac-head-right' },
              h('div', { className: 'ac-budget' },
                h('div', { className: 'ac-budget-line' },
                  h('span', null, '本月用量'),
                  h('span', null, h('b', null, fmt(usage)), ` / ${fmt(budget)} tokens · ${Math.round(pct)}%`),
                ),
                h('div', { className: 'ac-bar' }, h('div', { className: `ac-bar-fill ${pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : ''}`, style: { width: Math.max(0, Math.min(100, pct)) + '%' } })),
              ),
              h('button', { className: 'ac-btn ac-btn-small', onClick: () => load(false) }, '刷新'),
            ),
          ),
          error ? h('div', { className: 'ac-notice ac-notice-error', style: { marginTop: '12px' } }, error) : null,
          notice ? h('div', { className: `ac-notice ac-notice-${notice.type}`, style: { marginTop: '12px' } }, notice.text) : null,
          h('div', { className: 'ac-tabs' },
            tabs.map(t => h('button', {
              key: t.id,
              className: `ac-tab ${tab === t.id ? 'ac-tab-active' : ''}`,
              onClick: () => setTab(t.id),
            }, t.label,
              t.badge ? h('span', { className: `ac-count ${t.alert ? 'ac-count-alert' : ''}` }, t.badge) : null,
            )),
          ),
          h('div', { className: 'ac-panel' }, content),
        ),
      )
    }

    function CompanyIcon({ size = 20, active } = {}) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 64 64', fill: 'none', 'aria-hidden': 'true',
        style: { opacity: active === false ? 0.8 : 1, flex: 'none' },
      },
        h('rect', { x: 7, y: 26, width: 22, height: 30, rx: 5, fill: 'currentColor', opacity: 0.55 }),
        h('rect', { x: 31, y: 12, width: 26, height: 44, rx: 6, fill: 'currentColor' }),
        h('rect', { x: 37, y: 20, width: 5, height: 5, rx: 1, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 46, y: 20, width: 5, height: 5, rx: 1, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 37, y: 29, width: 5, height: 5, rx: 1, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 46, y: 29, width: 5, height: 5, rx: 1, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 37, y: 38, width: 5, height: 5, rx: 1, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 46, y: 38, width: 5, height: 5, rx: 1, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 22, y: 47, width: 11, height: 9, rx: 2, fill: 'var(--dsw-alias-bg-base)', opacity: 0.9 }),
        h('rect', { x: 12, y: 33, width: 13, height: 5, rx: 1.5, fill: 'var(--dsw-alias-bg-base)', opacity: 0.85 }),
        h('rect', { x: 12, y: 42, width: 13, height: 5, rx: 1.5, fill: 'var(--dsw-alias-bg-base)', opacity: 0.85 }),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const openSession = sessionId => {
          try {
            const ui = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
            if (ui && typeof ui.openSession === 'function') {
              ui.openSession(sessionId)
              return true
            }
          } catch (error) {
            console.warn('[ai-company] openSession failed', error)
          }
          return false
        }
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'ai-company', order: 2, label: 'AI 公司',
        }, CompanyIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'ai-company', inject: () => ({ openSession }),
        }, CompanyPanel))
      },
    }
  },
})
