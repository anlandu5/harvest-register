const defaultFields = [
  {
    key: 'grower',
    label: '种菜人',
    type: 'text',
    required: true,
    active: true,
    public: true,
    options: [],
  },
]
const bad = (error, status = 400) => json({ error }, status)
const hash = async (str) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))),
    (b) => b.toString(16).padStart(2, '0')
  ).join('')
const beijing = () => new Date(Date.now() + 28800000).toISOString().slice(0, 19).replace('T', ' ')
const readState = async (db, key) =>
  (
    await db
      .prepare('SELECT value FROM app_state WHERE key=? AND (expiry IS NULL OR expiry>?)')
      .bind(key, Date.now())
      .first()
  )?.value
const putState = (db, key, value, expiry = null) =>
  db
    .prepare('INSERT OR REPLACE INTO app_state(key,value,expiry) VALUES(?,?,?)')
    .bind(key, value, expiry)
    .run()
const config = async (db) =>
  JSON.parse((await readState(db, 'fields')) || 'null') || { version: '1', fields: defaultFields }
const clean = (s) => (typeof s === 'string' ? s.trim() : '')
async function passwordDigest(password, salt = crypto.randomUUID()) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bytes = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 100000, salt: enc.encode(salt) },
    key,
    256
  )
  return (
    'pbkdf2:' +
    salt +
    ':' +
    Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
  )
}
async function passwordOK(candidate, stored) {
  if (!stored || typeof candidate !== 'string' || !candidate || candidate.length > 128) return false
  return stored.startsWith('pbkdf2:')
    ? (await passwordDigest(candidate, stored.split(':')[1])) === stored
    : (await hash(candidate)) === stored
}
const sessionVersion = (stored) => (stored?.startsWith('pbkdf2:') ? stored.split(':')[1] : '1')
const editTag = (digest) => hash('tag:' + digest)
const tokenKey = async (token) =>
  typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? await hash('editor:' + token) : null
const revision = (row) =>
  hash(JSON.stringify([row.grower, row.harvest_time, row.extra, row.edit_hash]))
async function owner(path, data, db) {
  const key = await tokenKey(data.token)
  const old =
    key && (await db.prepare('SELECT * FROM harvests WHERE edit_hash=?').bind(key).first())
  if (!old) return bad('修改链接无效或记录已删除，请联系管理员', 404)
  const { fields, version } = await config(db)
  const active = fields.filter((f) => f.active)
  const tag = await editTag(key)
  const rev = await revision(old)
  if (path === '/mine') {
    const extra = JSON.parse(old.extra)
    const item = { harvest_time: old.harvest_time, extra: {} }
    for (const f of active) {
      if (f.key === 'grower') item.grower = old.grower
      else item.extra[f.key] = extra[f.key] || ''
    }
    return json({ fields: active, version, item, tag, rev, now: Date.now() })
  }
  const conflict = () => bad('记录或表单已更新，请返回清单重新打开修改', 409)
  if (data.version !== version || data.rev !== rev) return conflict()
  const row = record(data, fields, old)
  if (row.error) return bad(row.error)
  const result = await db
    .prepare(
      'UPDATE harvests SET grower=?,harvest_time=?,extra=? WHERE edit_hash=? AND grower=? AND harvest_time=? AND extra=?'
    )
    .bind(row.name, row.time, row.extra, key, old.grower, old.harvest_time, old.extra)
    .run()
  return result.meta.changes ? json({ ok: true, tag }) : conflict()
}
function fieldConfig(fields, prev) {
  if (!Array.isArray(fields) || fields.length > 41) return null
  const keys = new Set(),
    names = new Set(['收菜时间', '倒计时', '剩余时间', '登记时间'])
  const result = []
  for (const raw of fields) {
    if (!raw || typeof raw !== 'object') return null
    const { key, type } = raw,
      label = clean(raw.label)
    const old = prev.find((x) => x.key === key)
    if (
      typeof key !== 'string' ||
      !/^(grower|f[0-9a-f]{32})$/.test(key) ||
      keys.has(key) ||
      !label ||
      label.length > 24 ||
      names.has(label) ||
      /[\x00-\x1f]/.test(label)
    )
      return null
    if (!['text', 'number', 'select', 'date', 'memo'].includes(type) || (old && old.type !== type))
      return null
    const options =
      type === 'select' && Array.isArray(raw.options)
        ? [...new Set(raw.options.map(clean).filter(Boolean))]
        : []
    if (
      type === 'select' &&
      (!options.length || options.length > 50 || options.some((x) => x.length > 60))
    )
      return null
    keys.add(key)
    names.add(label)
    result.push({
      key,
      type,
      label,
      options,
      active: !!raw.active,
      required: !!raw.required,
      public: !!raw.public,
    })
  }
  if (prev.some((f) => !keys.has(f.key)) || result.filter((f) => f.active).length > 20) return null
  return result
}
function record(data, fields, old) {
  if (!validTime(data.time)) return { error: '请检查收菜日期和时分秒' }
  const extra = old ? JSON.parse(old.extra) : {}
  let name = old?.grower ?? ''
  for (const f of fields) {
    if (!f.active) continue
    const main = f.key === 'grower'
    const value = clean(main ? data.name : data.extra?.[f.key])
    const prior = main ? name : extra[f.key]
    if (old && value === (prior || '')) continue
    if (!value && f.required) return { error: '请填写' + f.label }
    if (
      value.length > (main ? 40 : f.type === 'memo' ? 500 : 120) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
    )
      return { error: f.label + ' 内容过长或含无效字符' }
    if (
      value &&
      ((f.type === 'select' && !f.options.includes(value)) ||
        (f.type === 'date' && !validTime(value + ' 00:00:00')) ||
        (f.type === 'number' && !/^-?\d+(\.\d+)?$/.test(value)))
    )
      return { error: '请检查' + f.label }
    if (main) name = value
    else extra[f.key] = value
  }
  return { name, time: data.time, extra: JSON.stringify(extra) }
}
async function publicRows(db, url) {
  const offset = Number(url.searchParams.get('offset') ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0) return bad('页码有误')
  const { fields, version } = await config(db)
  const visible = fields.filter((f) => f.active && f.public)
  // The meal register needs a stable key even after an edit link is reissued.
  if (url.searchParams.get('crops') === '1') {
    const { results } = await db
      .prepare(
        'SELECT id,request_id,grower,harvest_time,extra FROM harvests ORDER BY harvest_time,id LIMIT 51 OFFSET ?'
      )
      .bind(offset)
      .all()
    const items = await Promise.all(
      results.slice(0, 50).map(async (r) => {
        const extra = JSON.parse(r.extra)
        const field = (label) => {
          const f = visible.find((f) => f.label === label)
          return f ? publicValue(label, f.key === 'grower' ? r.grower : extra[f.key]) : ''
        }
        return {
          key: await hash('meal-crop:' + r.request_id),
          number: r.id,
          harvest_time: r.harvest_time,
          grower: field('种菜人'),
          region: field('国家地区'),
          team: field('Team类型'),
        }
      })
    )
    return json({ items, more: results.length > 50, now: Date.now() })
  }
  const { results } = await db
    .prepare(
      'SELECT grower, harvest_time, extra, edit_hash FROM harvests ORDER BY harvest_time, id LIMIT 51 OFFSET ?'
    )
    .bind(offset)
    .all()
  const items = await Promise.all(
    results.slice(0, 50).map(async (r) => {
      const extra = JSON.parse(r.extra)
      const values = Object.fromEntries(
        visible.map((f) => [
          f.key,
          publicValue(f.label, f.key === 'grower' ? r.grower : extra[f.key]),
        ])
      )
      return {
        harvest_time: r.harvest_time,
        values,
        tag: r.edit_hash ? await editTag(r.edit_hash) : null,
      }
    })
  )
  return json({
    items,
    version,
    fields: visible.map(({ key, label }) => ({ key, label })),
    more: results.length > 50,
    now: Date.now(),
  })
}
async function publicWrite(path, data, env) {
  const db = env.DB
  const override = await readState(db, 'code')
  if (
    !data ||
    typeof data.code !== 'string' ||
    !(override
      ? (await hash(data.code)) === override
      : !!env.FILL_CODE && data.code === env.FILL_CODE)
  )
    return bad('填写码不正确，请重新输入', 403)
  const { version, fields } = await config(db)
  if (path === '/verify')
    return json({ ok: true, version, fields: fields.filter((f) => f.active), now: Date.now() })
  if ((data.version ?? '1') !== version) return bad('表单已更新，请返回清单重新登记', 409)
  const row = record(data, fields)
  if (row.error) return bad(row.error)
  const { id } = data
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return bad('请刷新后重试')
  const key = await tokenKey(data.token)
  if (data.token !== undefined && !key) return bad('请刷新后重试')
  const write = await db
    .prepare(
      'INSERT INTO harvests(grower,harvest_time,extra,request_id,edit_hash) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING'
    )
    .bind(row.name, row.time, row.extra, id, key)
    .run()
  if (!write.meta.changes) {
    const same = await db
      .prepare(
        'SELECT 1 FROM harvests WHERE request_id=? AND grower=? AND harvest_time=? AND extra=? AND edit_hash IS ?'
      )
      .bind(id, row.name, row.time, row.extra, key)
      .first()
    if (!same) return bad('此表单已提交，请刷新后重新登记', 409)
  }
  return json({ ok: true, tag: key ? await editTag(key) : null })
}
const cookie = (token, ttl) =>
  '__Host-harvest=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + ttl
function sessionRes(token, ttl) {
  const r = json({ ok: true })
  r.headers.set('Set-Cookie', cookie(token, ttl))
  return r
}
async function manage(path, data, request, db, defaultCode) {
  if (path === 'login') {
    const stored = await readState(db, 'admin')
    if (!(await passwordOK(data.password, stored))) return bad('管理员密码不正确', 401)
    const token = crypto.randomUUID() + crypto.randomUUID()
    await db
      .prepare('DELETE FROM app_state WHERE expiry IS NOT NULL AND expiry<=?')
      .bind(Date.now())
      .run()
    await putState(
      db,
      'session:' + (await hash(token)),
      sessionVersion(stored),
      Date.now() + 8 * 3600000
    )
    return sessionRes(token, 28800)
  }
  const token = request.headers
    .get('Cookie')
    ?.match(/(?:^|;\s*)__Host-harvest=([a-f0-9-]{72})(?:;|$)/)?.[1]
  const key = token ? 'session:' + (await hash(token)) : ''
  const stored = key && (await readState(db, 'admin'))
  if (!stored || (await readState(db, key)) !== sessionVersion(stored))
    return bad('请登录管理后台', 401)
  if (path === 'logout') {
    await db.prepare('DELETE FROM app_state WHERE key=?').bind(key).run()
    return sessionRes('', 0)
  }
  if (path === 'password') {
    if (!(await passwordOK(data.current, stored))) return bad('当前管理员密码不正确')
    const next = clean(data.next)
    if (next.length < 10 || next.length > 128 || next !== data.next)
      return bad('新密码须为 10 至 128 个字符，首尾不能有空格')
    if (next !== data.confirm) return bad('两次输入的新密码不一致')
    if (next === data.current) return bad('新密码不能与当前密码相同')
    const code = await readState(db, 'code')
    if (code ? (await hash(next)) === code : next === defaultCode)
      return bad('管理员密码不能与填写码相同')
    const changed = await db
      .prepare("UPDATE app_state SET value=? WHERE key='admin' AND value=?")
      .bind(await passwordDigest(next), stored)
      .run()
    if (!changed.meta.changes) return bad('密码已变更，请重新登录', 401)
    return sessionRes('', 0)
  }
  const { fields, version } = await config(db)
  if (path === 'list') {
    const offset = data.offset ?? 0
    if (!Number.isSafeInteger(offset) || offset < 0) return bad('页码有误')
    const { results } = await db
      .prepare(
        'SELECT id,grower,harvest_time,submitted_at,extra,request_id FROM harvests ORDER BY harvest_time,id LIMIT 201 OFFSET ?'
      )
      .bind(offset)
      .all()
    return json({
      items: results.slice(0, 200).map((x) => ({ ...x, extra: JSON.parse(x.extra) })),
      more: results.length > 200,
      fields,
      version,
      now: Date.now(),
    })
  }
  if (path === 'code') {
    const code = clean(data.code)
    if (!code || code.length > 64 || /[\x00-\x1f]/.test(code)) return bad('请使用 1 至 64 个字符')
    const digest = await hash(code)
    if (await passwordOK(code, stored)) return bad('请使用与管理员密码不同的填写码')
    await putState(db, 'code', digest)
    return json({ ok: true })
  }
  if (path === 'expired') {
    const cutoff = beijing()
    const { n } = await db
      .prepare('SELECT count(*) n FROM harvests WHERE harvest_time<=?')
      .bind(cutoff)
      .first()
    return json({ cutoff, n })
  }
  if (path === 'purge') {
    if (!validTime(data.cutoff) || data.cutoff > beijing() || !Number.isInteger(data.n))
      return bad('请重新确认到期记录')
    const r = await db
      .prepare(
        'DELETE FROM harvests WHERE harvest_time<=? AND (SELECT COUNT(*) FROM harvests WHERE harvest_time<=?)=?'
      )
      .bind(data.cutoff, data.cutoff, data.n)
      .run()
    return r.meta.changes === data.n
      ? json({ removed: r.meta.changes })
      : bad('到期记录有变化，请刷新后重新确认', 409)
  }
  if (data.version !== version) return bad('字段已更新，请刷新后操作', 409)
  if (path === 'fields') {
    const updated = fieldConfig(data.fields, fields)
    if (!updated) return bad('检查字段名、选项和类型。名称不能重复，最多启用 20 个字段。')
    await putState(db, 'fields', JSON.stringify({ fields: updated, version: crypto.randomUUID() }))
    return json({ ok: true })
  }
  if (!['delete', 'edit', 'issue'].includes(path) || typeof data.uid !== 'string')
    return bad('无效操作')
  const old = await db.prepare('SELECT * FROM harvests WHERE request_id=?').bind(data.uid).first()
  if (!old) return bad('记录不存在，请刷新', 404)
  if (path === 'issue') {
    const token = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
    const result = await db
      .prepare('UPDATE harvests SET edit_hash=? WHERE request_id=?')
      .bind(await tokenKey(token), data.uid)
      .run()
    return result.meta.changes ? json({ token }) : bad('记录不存在，请刷新', 404)
  }
  if (path === 'delete')
    await db.prepare('DELETE FROM harvests WHERE request_id=?').bind(data.uid).run()
  else {
    const row = record(data, fields, old)
    if (row.error) return bad(row.error)
    await db
      .prepare('UPDATE harvests SET grower=?,harvest_time=?,extra=? WHERE request_id=?')
      .bind(row.name, row.time, row.extra, data.uid)
      .run()
  }
  return json({ ok: true })
}
