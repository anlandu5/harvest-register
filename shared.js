const el = (id) => document.getElementById(id)
const dom = (tag, text, cls) => {
  const item = document.createElement(tag)
  if (text !== undefined) item.textContent = text
  if (cls) item.className = cls
  return item
}
let skew = 0
function calibrate(server, start = Date.now()) {
  skew = server + Math.max(0, Date.now() - start) / 2 - Date.now()
  tick()
}
const nowMs = () => Date.now() + skew
const localTime = () => new Date(nowMs() + 28800000).toISOString().slice(0, 19)
const stampMs = (t) => Date.parse(t.replace(' ', 'T') + '+08:00')
function remaining(seconds) {
  if (seconds <= 0) return '可收菜'
  const days = Math.floor(seconds / 86400)
  return (
    (days ? days + '天 ' : '') +
    [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':')
  )
}
function tick() {
  el('wall').textContent = localTime().slice(11)
  const now = nowMs()
  for (const span of document.querySelectorAll('[data-target]')) {
    const s = Math.ceil((Number(span.dataset.target) - now) / 1000)
    span.textContent = remaining(s)
    span.classList.toggle('ready', s <= 0)
  }
  window.onGardenTick?.(now)
}
function countdown(time) {
  const span = dom('span', '', 'countdown')
  span.dataset.target = stampMs(time)
  return span
}
function runClock() {
  tick()
  setTimeout(runClock, Math.max(50, 1005 - (nowMs() % 1000)))
}
runClock()
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) tick()
})
function fieldInputs(root, fields, item) {
  root.replaceChildren()
  for (const f of fields.filter((x) => x.active)) {
    const label = dom('label', f.label)
    const value = f.key === 'grower' ? item?.grower : item?.extra?.[f.key]
    const input = dom(f.type === 'select' ? 'select' : f.type === 'memo' ? 'textarea' : 'input')
    input.id = 'input-' + f.key
    label.htmlFor = input.id
    label.append(
      dom('small', (f.required ? '必填 · ' : '选填 · ') + (f.public ? '公开' : '不公开'))
    )
    if (f.type === 'select') {
      input.add(new Option('请选择', ''))
      for (const option of f.options) input.add(new Option(option, option))
      if (value && !f.options.includes(value)) input.add(new Option(value, value))
    } else {
      if (f.type === 'number') {
        input.type = 'number'
        input.step = 'any'
      }
      if (f.type === 'date') input.type = 'date'
      input.maxLength = f.key === 'grower' ? 40 : f.type === 'memo' ? 500 : 120
      input.placeholder = '请输入' + f.label
    }
    input.autocomplete = 'off'
    input.required = f.required && (!item || !!value)
    input.value = value || ''
    root.append(label, input)
  }
}
function getValues(fields) {
  const result = { name: '', extra: {} }
  for (const f of fields.filter((x) => x.active)) {
    const value = el('input-' + f.key).value.trim()
    if (f.key === 'grower') result.name = value
    else result.extra[f.key] = value
  }
  return result
}
const editURL = (token) => location.origin + '/#edit=' + token
async function copyPrivateLink(token, input, status) {
  try {
    await navigator.clipboard.writeText(editURL(token))
    status.textContent = '修改链接已复制，请妥善保管'
  } catch {
    input.value = editURL(token)
    input.hidden = false
    input.select()
    status.textContent = '请手动复制选中的链接'
  }
}
