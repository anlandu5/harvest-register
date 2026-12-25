import assert from 'node:assert/strict'
import fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import { once } from 'node:events'
import { createPreview } from './preview.mjs'

const password = crypto.randomUUID()
const newPassword = crypto.randomUUID()
const code = crypto.randomUUID()
const newCode = crypto.randomUUID()
const server = createPreview({ password, code })
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const root = 'http://127.0.0.1:' + server.address().port
try {
  const page = await (await fetch(root)).text()
  const adminPage = await (await fetch(root + '/admin')).text()
  for (const html of [page, adminPage]) {
    assert(html.includes('收菜'))
    assert(!html.includes(password) && !html.includes(code))
    assert(!/\/\*\s*(admin|shared|excel)\s*\*\//.test(html))
  }
  assert.equal((await fetch(root + '/bundle')).status, 404)
  const nextMonth = runInNewContext(
    page.slice(page.indexOf('function nextMonth('), page.indexOf('function fillHarvestTime(')) +
      '\nnextMonth'
  )
  assert.equal(nextMonth('2028-01-31T14:05:06'), '2028-02-29T14:05:06')
  assert.equal(nextMonth('2027-01-31T14:05:06'), '2027-02-28T14:05:06')
  assert.equal(nextMonth('2027-12-31T23:59:59'), '2028-01-31T23:59:59')

  // Exercise the same page aggregation and boundary logic as the public list.
  const { readList, partition, publicColumns } = runInNewContext(
    page.slice(page.indexOf('async function readList('), page.indexOf('function renderList(')) +
      '\n;({readList,partition,publicColumns})'
  )
  const fieldsForList = ['种菜人', 'Team类型', '邮箱', '国家地区'].map((label, key) => ({
    label,
    key,
  }))
  const picked = publicColumns(fieldsForList)
  assert.deepEqual(
    Array.from(picked.inline, (f) => f.key),
    [0, 2]
  )
  assert.deepEqual(
    Array.from(picked.details, (f) => f.key),
    [3, 1]
  )
  assert.equal(fieldsForList.length, 4)
  assert.equal(publicColumns([{ label: '国家/地区' }, { label: 'TEAM 类型' }]).details.length, 2)
  assert.equal(publicColumns([{ label: '邮箱' }]).details.length, 0)
  assert.equal(publicColumns([]).details.length, 0)
  const data = Array.from({ length: 128 }, (_, i) => ({ due: Math.floor(i / 2) }))
  const offsets = []
  const full = await readList(
    async (offset) => {
      offsets.push(offset)
      return {
        items: data.slice(offset, offset + 50),
        more: offset + 50 < data.length,
        version: '1',
        fields: [],
      }
    },
    () => {}
  )
  assert.deepEqual(offsets, [0, 50, 100])
  assert.equal(full.items.length, 128)
  assert.equal(partition(full.items, -1).expired.length, 0)
  assert.equal(partition(full.items, 24).pending.length, 78)
  const split = partition(full.items, 25)
  assert.equal(split.expired.length, 52)
  assert.equal(split.pending[0].due, 26)
  assert.equal(split.pending.length, 76)
  assert.equal(partition(full.items, 63).pending.length, 0)
  assert.equal(partition([], 0).pending.length, 0)
  await assert.rejects(
    readList(
      async (offset) => ({ version: String(offset), items: [{}], more: true }),
      () => {}
    )
  )
  let cookie = ''
  const post = async (path, body = {}, expected = 200) => {
    const res = await fetch(root + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    })
    const result = await res.json()
    assert.equal(res.status, expected, path + ' ' + JSON.stringify(result.error))
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    return result
  }
  const admin = (p, ...rest) => post('/admin/api/' + p, ...rest)
  const pub = () => fetch(root + '/harvests').then((r) => r.json())
  for (const p of [
    'list',
    'fields',
    'edit',
    'delete',
    'expired',
    'purge',
    'code',
    'password',
    'issue',
  ])
    await admin(p, {}, 401)
  await admin('login', { password: code }, 401)
  await admin('login', { password: password })
  let { fields, version } = await admin('list')
  const field = (label, type, required, visible) => ({
    key: 'f' + crypto.randomUUID().replaceAll('-', ''),
    label,
    type,
    public: visible,
    active: true,
    required,
  })
  const veg = { ...field('蔬菜', 'select', true, true), options: ['番茄', '白菜'] }
  const note = field('备注', 'memo', false, false)

  fields = fields.concat(veg, note)
  await admin('fields', { fields, version })
  version = (await admin('list')).version
  await post('/verify', { code: 'aa' }, 403)
  await admin('code', { code: newCode })
  await post('/verify', { code: code }, 403)
  const test = {
    id: crypto.randomUUID(),
    code: newCode,
    version,
    name: '小青',
    time: '2022-01-01 01:02:03',
  }
  await post('/submit', test, 400)
  test.extra = { [veg.key]: '白菜', [note.key]: 'private-testing' }
  await post('/submit', test)
  await post('/submit', { ...test, id: crypto.randomUUID(), time: '9998-01-01 00:00:00' })
  assert(!JSON.stringify(await pub()).includes('private-testing'))
  assert(!JSON.stringify(await pub()).includes('备注'))
  assert.equal((await pub()).items[0].values[veg.key], '白菜')
  await admin('edit', {
    version,
    uid: test.id,
    name: '=2+2',
    time: '2023-04-05 09:03:04',
    extra: test.extra,
  })
  let { items } = await admin('list')
  assert.equal(items[0].grower, '=2+2')
  const workbook = runInNewContext(
    fs.readFileSync(new URL('./excel.js', import.meta.url), 'utf8') + '\nworkbook',
    { TextEncoder, Blob }
  )
  const xlsx = new Uint8Array(await workbook(fields, items).arrayBuffer())
  assert.deepEqual([...xlsx.slice(0, 4)], [80, 75, 3, 4])
  const expired = await admin('expired')
  assert.equal(expired.n, 1)
  await admin('purge', { ...expired, n: 2 }, 409)
  assert.equal((await admin('purge', expired)).removed, 1)
  assert.equal((await pub()).items.length, 1)
  await admin('delete', { version, uid: items[1].request_id })
  assert.equal((await pub()).items.length, 0)
  await admin('code', { code: code })
  for (const [time, name] of [
    ['2020-01-01 09:00:00', '秋葵'],
    [new Date(Date.now() + 28800000 + 600000).toISOString().slice(0, 19).replace('T', ' '), '小满'],
    ['2030-12-31 23:59:59', '小新'],
  ]) {
    await post('/submit', { ...test, name, time, code: code, id: crypto.randomUUID() })
  }
  const active = cookie
  const recordA = (await admin('list')).items[0]
  const issued = await admin('issue', { uid: recordA.request_id, version })
  const first = await post('/mine', issued)
  assert.equal(first.item.grower, recordA.grower)
  const replacement = await admin('issue', { uid: recordA.request_id, version })
  await post('/mine', issued, 404)
  await post('/amend', { ...issued, rev: first.rev, version }, 404)
  await post('/mine', replacement)
  const token = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '')
  const fresh = {
    ...test,
    name: '新提交',
    time: '9999-01-01 00:01:02',
    id: crypto.randomUUID(),
    code: code,
    token,
  }
  const receipt = await post('/submit', fresh)
  assert.equal((await post('/submit', fresh)).tag, receipt.tag)
  assert.equal((await pub()).items.at(-1).tag, receipt.tag)
  assert(!JSON.stringify(await pub()).includes(token))
  await post('/mine', { token: receipt.tag }, 404)
  await post('/amend', { ...fresh, token: undefined }, 404)
  const mine = await post('/mine', { token })
  assert.equal(mine.item.extra[note.key], 'private-testing')
  const change = {
    ...fresh,
    rev: mine.rev,
    name: '已修改',
    time: '2033-03-03 03:03:03',
    uid: recordA.request_id,
  }
  await post('/amend', change)
  assert.equal((await post('/mine', { token })).item.grower, '已修改')
  assert.equal((await post('/mine', replacement)).item.grower, recordA.grower)
  await post('/amend', change, 409)
  await admin('login', { password: password })
  const old = cookie
  const pwd = { current: password, next: newPassword, confirm: newPassword }
  await admin('password', { ...pwd, current: 'bad' }, 400)
  await admin('password', { ...pwd, confirm: 'other' }, 400)
  await admin('password', pwd)
  for (const c of [old, active]) {
    cookie = c
    await admin('list', {}, 401)
  }
  await admin('login', { password: pwd.current }, 401)
  await admin('login', { password: pwd.next })
  await admin('list')
  await admin('code', { code: pwd.next }, 400)
  await admin('password', { current: pwd.next, next: pwd.current, confirm: pwd.current })
  await admin('login', { password: pwd.current })
  const last = cookie
  await admin('logout')
  cookie = last
  await admin('list', {}, 401)
  console.log('All local checks passed')
} finally {
  server.close()
}
