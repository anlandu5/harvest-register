let items = [],
  fields = [],
  version = '',
  activePane = 'listPane',
  draft = [],
  dirty = false,
  modalAction,
  busy = false
const fieldTypes = {
  text: '短文本',
  number: '数字',
  select: '下拉单选',
  date: '日期',
  memo: '多行备注',
}
const message = (text, ok = false) => {
  const target = el('dashboard').hidden
    ? el('loginError')
    : el('dialog').open
      ? el('modalError')
      : el('status')
  target.textContent = text
  target.classList.toggle('good', ok)
}
function signOut() {
  if (el('issued').open) el('issued').close()
  el('passForm').reset()
  if (el('dialog').open) el('dialog').close()
  el('dashboard').hidden = true
  el('auth').hidden = false
  el('auth').reset()
  el('codeForm').reset()
  for (const id of ['records', 'options', 'editFields', 'question', 'status', 'loginError'])
    el(id).replaceChildren()
  fields = []
  items = []
  draft = []
  dirty = false
  modalAction = null
}
async function api(action, body = {}) {
  const r = await fetch('/admin/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  const data = await r.json()
  if (r.status === 401) {
    const initial = action === 'list' && el('dashboard').hidden
    signOut()
    if (initial) throw Error('')
  }
  if (!r.ok) throw Error(data.error || '操作未完成，请重试')
  return data
}
async function task(fn) {
  if (busy) return
  busy = true
  message('')
  const buttons = [...document.querySelectorAll('button:not(:disabled)')]
  buttons.forEach((b) => (b.disabled = true))
  try {
    await fn()
  } catch (e) {
    message(
      e instanceof TypeError || e.name === 'TimeoutError' ? '网络异常，请刷新后重试' : e.message
    )
    if (!el('dashboard').hidden && !el('dialog').open)
      el('status').scrollIntoView({ block: 'center' })
  } finally {
    busy = false
    buttons.forEach((b) => (b.disabled = false))
  }
}
const button = (title, fn, cls = '') => {
  const b = dom('button', title, cls)
  b.type = 'button'
  b.onclick = fn
  return b
}
function pane(id) {
  if (dirty && id !== 'fieldPane' && !confirm('字段设置还没保存，放弃本次修改？')) return
  activePane = id
  for (const b of document.querySelectorAll('[data-pane]')) {
    el(b.dataset.pane).hidden = b.dataset.pane !== id
    b.classList.toggle('on', b.dataset.pane === id)
  }
  if (id === 'fieldPane' && !dirty) {
    draft = structuredClone(fields)
    renderFields()
  }
  if (id !== 'fieldPane') dirty = false
  el('codeForm').reset()
  message('')
  el('passForm').reset()
}
for (const b of document.querySelectorAll('[data-pane]')) b.onclick = () => pane(b.dataset.pane)
async function load() {
  let all = [],
    result
  do {
    const start = Date.now()
    result = await api('list', { offset: all.length })
    calibrate(result.now, start)
    all.push(...result.items)
  } while (result.more)
  fields = result.fields
  version = result.version
  items = all
  el('auth').hidden = true
  el('dashboard').hidden = false
  renderRows()
}
const itemValue = (item, f) => (f.key === 'grower' ? item.grower : item.extra[f.key] || '')
function renderRows() {
  el('total').textContent = '收菜记录（' + items.length + '）'
  el('records').replaceChildren()
  items.forEach((item) => {
    const row = dom('div', undefined, 'row')
    const info = dom('div', undefined, 'data')
    fields.forEach((f) => {
      const value = itemValue(item, f)
      if (!value) return
      info.append(
        dom(
          f.key === 'grower' ? 'strong' : 'small',
          (f.active ? '' : '[已停用] ') + f.label + '：' + value
        )
      )
    })
    if (!info.childNodes.length) info.textContent = '记录 #' + item.id
    const when = dom('div', undefined, 'when')
    when.append(dom('div', item.harvest_time), countdown(item.harvest_time))
    const actions = dom('div', undefined, 'actions')
    actions.append(
      button('编辑', () => openEdit(item)),
      button('生成修改链接', () => issueLink(item)),
      button('删除', () => openDelete(item), 'danger')
    )
    row.append(info, when, actions)
    el('records').append(row)
  })
  tick()
}
function modal(title, description, submit, action, item) {
  modalAction = action
  el('modalTitle').textContent = title
  el('question').textContent = description
  el('confirm').textContent = submit
  el('confirm').className = item || submit === '确认生成' ? 'primary' : 'danger'
  el('editFields').replaceChildren()
  el('editTime').hidden = !item
  el('editDate').disabled = !item
  el('editDate').required = !!item
  if (item) {
    fieldInputs(el('editFields'), fields, item)
    el('editDate').value = item.harvest_time.replace(' ', 'T')
  }
  el('modalError').textContent = ''
  el('dialog').showModal()
  if (!item) el('cancel').focus()
}
el('cancel').onclick = () => el('dialog').close()
el('modalForm').onsubmit = (e) => {
  e.preventDefault()
  task(async () => {
    const status = await modalAction()
    el('dialog').close()
    if (!status) return
    await load()
    message(status, true)
  })
}
function openEdit(item) {
  modal(
    '编辑收菜记录',
    '修改后公开清单将同步更新。',
    '保存修改',
    async () => {
      let time = el('editDate').value.replace('T', ' ')
      if (time.length === 16) time += ':00'
      await api('edit', { uid: item.request_id, version, time, ...getValues(fields) })
      return '记录已更新'
    },
    item
  )
}
function openDelete(item) {
  modal(
    '删除这条记录？',
    (item.grower || '记录 #' + item.id) + '\n' + item.harvest_time + '\n删除后无法在后台撤销。',
    '确认删除',
    async () => {
      await api('delete', { uid: item.request_id, version })
      return '已删除 1 条记录'
    }
  )
}
function issueLink(item) {
  modal(
    '生成修改链接？',
    (item.grower || '记录 #' + item.id) +
      '　' +
      item.harvest_time +
      '\n此记录以前的修改链接会立即失效。请先核对提交者身份。',
    '确认生成',
    async () => {
      const { token } = await api('issue', { version, uid: item.request_id })
      el('issueLink').value = editURL(token)
      el('issueStatus').textContent = '关闭后无法再次查看此链接。'
      el('copyIssued').onclick = () => copyPrivateLink(token, el('issueLink'), el('issueStatus'))
      el('issued').showModal()
    }
  )
}
el('issued').onclose = () => {
  el('issueLink').value = ''
  el('copyIssued').onclick = null
}
el('closeLink').onclick = () => el('issued').close()
el('purge').onclick = () =>
  task(async () => {
    const { n, cutoff } = await api('expired')
    if (!n) {
      message('目前没有到期记录', true)
      return
    }
    modal(
      '删除 ' + n + ' 条已到期记录？',
      '仅删除北京时间 ' + cutoff + ' 及以前可收菜的记录。此操作无法在后台撤销，建议先导出 Excel。',
      '确认删除 ' + n + ' 条',
      async () => {
        const { removed } = await api('purge', { n, cutoff })
        return '已删除 ' + removed + ' 条到期记录'
      }
    )
  })
function renderFields() {
  const root = el('options')
  root.replaceChildren()
  draft.forEach((f, i) => {
    const row = dom('div', undefined, 'setting')
    const line = dom('div', undefined, 'flex')
    const name = dom('input')
    name.maxLength = 24
    name.placeholder = '字段名称'
    name.value = f.label
    name.setAttribute('aria-label', '字段名称 ' + (i + 1))
    name.oninput = () => {
      dirty = true
      f.label = name.value
    }
    const type = dom('select')
    type.setAttribute('aria-label', '字段类型 ' + (i + 1))
    for (const [k, t] of Object.entries(fieldTypes)) type.add(new Option(t, k))
    type.value = f.type
    const saved = fields.some((x) => x.key === f.key)
    type.disabled = saved
    type.onchange = () => {
      dirty = true
      f.type = type.value
      renderFields()
    }
    line.append(name, type)
    row.append(line)
    if (f.type === 'select') {
      const opts = dom('textarea')
      opts.placeholder = '每行一个选项，最多 50 项'
      opts.value = f.options.join('\n')
      opts.oninput = () => {
        dirty = true
        f.options = opts.value.split('\n')
      }
      row.append(opts)
    }
    const checks = dom('div', undefined, 'checks')
    for (const [key, label] of [
      ['active', '启用'],
      ['required', '必填'],
      ['public', '公开'],
    ]) {
      const l = dom('label', label),
        box = dom('input')
      box.type = 'checkbox'
      box.checked = f[key]
      box.disabled = key !== 'active' && !f.active
      box.onchange = () => {
        dirty = true
        f[key] = box.checked
        if (key === 'active') renderFields()
      }
      l.prepend(box)
      checks.append(l)
    }
    function move(to) {
      dirty = true
      draft.splice(i, 1)
      draft.splice(to, 0, f)
      renderFields()
    }
    if (i > 0) checks.append(button('上移', () => move(i - 1)))
    if (i < draft.length - 1) checks.append(button('下移', () => move(i + 1)))
    if (!saved)
      checks.append(
        button(
          '移除',
          () => {
            draft.splice(i, 1)
            dirty = true
            renderFields()
          },
          'danger'
        )
      )
    row.append(checks)
    root.append(row)
  })
}
el('add').onclick = () => {
  dirty = true
  draft.push({
    key: 'f' + crypto.randomUUID().replaceAll('-', ''),
    label: '',
    type: 'text',
    options: [],
    active: true,
    public: false,
    required: false,
  })
  renderFields()
  el('options').lastChild.querySelector('input').focus()
}
el('save').onclick = () =>
  task(async () => {
    if (
      draft.some(
        (f) => !f.label.trim() || (f.type === 'select' && !f.options.some((s) => s.trim()))
      )
    )
      throw Error('请填写字段名称和下拉选项')
    await api('fields', { version, fields: draft })
    dirty = false
    await load()
    pane('fieldPane')
    message('字段已保存，下次填写时生效', true)
    el('status').scrollIntoView({ block: 'center' })
  })
el('codeForm').onsubmit = (e) => {
  e.preventDefault()
  task(async () => {
    const code = el('newcode').value.trim()
    if (code !== el('repeat').value.trim()) throw Error('两次输入的填写码不一致')
    await api('code', { code })
    el('codeForm').reset()
    message('填写码已更新', true)
  })
}
el('passForm').onsubmit = (e) => {
  e.preventDefault()
  task(async () => {
    const next = el('nextPass').value,
      confirm = el('repeatPass').value
    if (next !== confirm) throw Error('两次输入的新密码不一致')
    await api('password', { current: el('current').value.trim(), next, confirm })
    signOut()
    message('密码已修改，请使用新密码登录', true)
    el('password').focus()
  })
}
el('auth').onsubmit = (e) => {
  e.preventDefault()
  task(async () => {
    await api('login', { password: el('password').value.trim() })
    el('auth').reset()
    await load()
    pane('listPane')
  })
}
el('logout').onclick = () =>
  task(async () => {
    await api('logout')
    signOut()
  })
el('reload').onclick = () => task(load)
el('export').onclick = () =>
  task(async () => {
    await load()
    exportRows(fields, items)
    message('已生成 ' + items.length + ' 条收菜记录的 Excel 文件', true)
  })
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
task(async () => {
  await load()
  pane('listPane')
})

