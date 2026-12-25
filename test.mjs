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
  assert(!page.includes('quoteDialog') && !page.includes('折算明细'))
  assert(page.includes('onGardenTick?.(now)'))
  assert(!page.includes('本地体验') && !page.includes('本地预览'))
  // Use a fixed sample rate table. No external service or live user data is needed.
  const {
    periodStart,
    beijingStamp,
    remainingValue,
    fullValue,
    regionCode,
    regionValue,
    priceBook,
    fxFallback,
  } = runInNewContext(
    page.slice(page.indexOf('const priceBook ='), page.indexOf('let fx =')) +
      '\n;({periodStart, beijingStamp, remainingValue, fullValue, regionCode, regionValue, priceBook, fxFallback})'
  )
  const rates = { USD: 1, CNY: 7, JPY: 150, EUR: 0.9, GBP: 0.8 }
  assert.equal(regionValue([{ key: 'abc', label: '国家/地区' }], { abc: '英国' }), '英国')
  assert.equal(regionCode('美区'), 'US')
  assert.equal(regionCode('🇯🇵 日本'), 'JP')
  assert.equal(regionCode('US'), 'US')
  assert.equal(regionCode('英国 (GB)'), 'GB')
  assert.equal(regionCode('未知'), undefined)
  for (const blank of [undefined, null, '', '  ', '　', regionValue([], {})]) {
    const price = fullValue(regionCode(blank), rates)
    assert.equal(price.original, 125)
    assert.equal(price.usd, 125)
    assert.equal(price.cny, 875)
    const end = Date.parse('2027-01-16T20:00:00+08:00')
    assert.equal(remainingValue(end, end - 15.5 * 86400000, price)[0], '$62.50')
    assert.equal(remainingValue(end, end - 15.5 * 86400000, price)[1], '¥437.50')
  }
  assert.equal(fullValue('EU', rates), null)
  assert.equal(fullValue('XX', rates), null)
  assert.equal(fullValue('JP', {}), null)
  assert.equal(fullValue('JP', rates).original, 19250)
  assert.equal(fullValue('US', rates).original, 125)
  assert.equal(fullValue('GB', rates).original, 90)
  assert.equal(fullValue('DE', rates).original, (26 / 1.19) * 5)
  assert.equal(fullValue('GB', rates).usd, 112.5)
  assert.equal(fullValue('GB', { ...rates, GBP: 1 }).usd, 90)
  assert.equal(fullValue('GB', { ...rates, GBP: 1 }).original, 90)
  const codes = Object.keys(priceBook.regions)
  assert.equal(codes.length, 234)
  for (const code of codes) {
    const entry = priceBook.regions[code]
    assert.equal(regionCode(entry.name), code, entry.name)
    assert.equal(Boolean(fullValue(code, fxFallback.rates)), !['EU', 'SM', 'VA'].includes(code))
  }
  const usQuote = fullValue('US', rates)
  const dayMs = 86400000
  const bj = (text) => Date.parse(text.replace(' ', 'T') + '+08:00')
  for (const [end, start, days] of [
    ['2027-01-16', '2026-12-16', 31],
    ['2027-03-16', '2027-02-16', 28],
    ['2028-03-16', '2028-02-16', 29],
    ['2027-05-16', '2027-04-16', 30],
    ['2027-03-31', '2027-02-28', 31],
    ['2028-03-30', '2028-02-29', 30],
    ['2027-03-01', '2027-02-01', 28],
    ['2027-02-28', '2027-01-28', 31],
  ]) {
    const due = bj(end + ' 00:18:36')
    assert.equal(beijingStamp(periodStart(due)), start + ' 00:18:36')
    assert.equal(due - periodStart(due), days * dayMs)
    assert.equal(remainingValue(due, due - (days * dayMs) / 2, usQuote)[0], '$62.50')
    assert.equal(remainingValue(due, due - (days * dayMs) / 2, usQuote)[1], '¥437.50')
    assert.equal(remainingValue(due, due - 45 * dayMs, usQuote)[0], '$125.00')
    assert.equal(remainingValue(due, due - 1000, usQuote)[0], '<$0.01')
    assert.equal(remainingValue(due, due, usQuote)[0], '$0.00')
    assert.equal(remainingValue(due, due + 1, usQuote)[1], '¥0.00')
  }
  const jan16 = bj('2027-01-16 12:34:56')
  assert.equal(remainingValue(jan16, jan16 - dayMs, usQuote)[0], '$4.03')
  assert.equal(remainingValue(jan16, jan16 - 10 * dayMs, usQuote)[0], '$40.32')
  assert.equal(remainingValue(jan16, jan16 - 10.5 * dayMs, usQuote)[0], '$42.34')
  assert.equal(remainingValue(jan16, jan16 - 1, null), null)
  const fakeDb = new Map()
  const latestRates = runInNewContext(
    fs.readFileSync(new URL('./exchange.js', import.meta.url), 'utf8') + '\nlatestRates',
    {
      fxBackup: fxFallback,
      AbortSignal,
      readState: (db, key) => db.get(key),
      putState: (db, key, v) => db.set(key, v),
    }
  )
  const failed = async () => {
    throw Error('offline')
  }
  const cached = await latestRates(fakeDb, failed)
  assert.equal(cached.fallback, true)
  assert.equal(cached.date, fxFallback.date)
  fakeDb.clear()
  let calls = 0
  const newRates = Object.fromEntries(
    Object.entries(fxFallback.rates).map(([k, v]) => [k.toLowerCase(), v])
  )
  newRates.cny = 7
  const freshFX = await latestRates(fakeDb, async () => {
    if (++calls === 1) return { ok: false }
    return {
      ok: true,
      json: async () => ({ date: new Date().toISOString().slice(0, 10), usd: newRates }),
    }
  })
  assert.equal(calls, 2)
  assert.equal(freshFX.rates.CNY, 7)
  assert.equal(freshFX.fallback, false)
  assert.equal((await latestRates(fakeDb, failed)).rates.CNY, 7)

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

  const email = field('邮箱', 'text', false, true)
  const address = 'abcdefgh' + '@example.com'
  const masked = 'abc*****@example.com'
  const publicValue = runInNewContext(
    fs.readFileSync(new URL('./public-value.js', import.meta.url), 'utf8') + '\npublicValue'
  )
  assert.equal(publicValue('邮箱', address), masked)
  assert.equal(publicValue('邮箱', 'abc@example.com'), '*****@example.com')
  assert.equal(publicValue('邮箱', '12345@example.com'), '*****@example.com')
  assert.equal(publicValue('E-mail', 'a12345@example.com'), 'a*****@example.com')
  assert.equal(publicValue('邮件地址', ''), '')
  assert.equal(publicValue('种菜人', '小青'), '小青')
  assert.equal(publicValue('邮箱', 'missing-domain'), '*****')
  assert.equal(publicValue('备注', address + '；' + address), masked + '；' + masked)
  fields = fields.concat(veg, note, email)
  await admin('fields', { fields, version })
  version = (await admin('list')).version
  await post('/verify', { code: crypto.randomUUID() }, 403)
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
  test.extra = { [veg.key]: '白菜', [note.key]: 'private-testing', [email.key]: address }
  await post('/submit', test)
  await post('/submit', { ...test, id: crypto.randomUUID(), time: '9998-01-01 00:00:00' })
  assert(!JSON.stringify(await pub()).includes('private-testing'))
  assert(!JSON.stringify(await pub()).includes('备注'))
  assert.equal((await pub()).items[0].values[veg.key], '白菜')
  const publicList = await pub()
  const crops = await (await fetch(root + '/harvests?crops=1')).json()
  assert.equal(crops.items.length, publicList.items.length)
  assert.deepEqual(Object.keys(crops.items[0]).sort(), [
    'grower',
    'harvest_time',
    'key',
    'number',
    'region',
    'team',
  ])
  assert.match(crops.items[0].key, /^[a-f0-9]{64}$/)
  assert(!JSON.stringify(crops).includes('@'))
  assert(!JSON.stringify(crops).includes('private-testing'))
  assert.equal(publicList.items[0].values[email.key], masked)
  assert(!JSON.stringify(publicList).includes(address))
  const offsetList = await (await fetch(root + '/harvests?offset=1')).json()
  assert.equal(offsetList.items[0].values[email.key], masked)
  assert(!JSON.stringify(offsetList).includes(address))
  await admin('edit', {
    version,
    uid: test.id,
    name: '=2+2',
    time: '2023-04-05 09:03:04',
    extra: test.extra,
  })
  let { items } = await admin('list')
  assert.equal(items[0].extra[email.key], address)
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
  assert.equal(mine.item.extra[email.key], address)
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
