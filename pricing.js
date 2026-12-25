// Per-seat, pre-tax monthly prices are frozen at build time. No runtime price feed.
const priceBook = __TEAM_PRICE_BOOK__
const fxFallback = __FX_BACKUP__
function keyOf(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s/、_.\-·]+/g, '')
}
const countryNames = new Map()
for (const [code, entry] of Object.entries(priceBook.regions)) {
  for (const key of [code, entry.name, entry.en, entry.traditional]) {
    if (key) countryNames.set(keyOf(key), code)
  }
}
for (const [code, names] of Object.entries({
  US: ['USA', '美', '美利坚合众国'],
  GB: ['UK', '英', '大不列颠'],
  JP: ['日'],
  KR: ['南韩', '韩'],
  TW: ['中国台湾', '台', '中国台湾省'],
  TR: ['土', '土耳其共和国', 'Turkey'],
  IN: ['印'],
  CA: ['加'],
  DE: ['德'],
  FR: ['法'],
  AU: ['澳大利亚联邦', '澳洲'],
  SG: ['新加坡共和国', '狮城'],
  AE: ['阿拉伯联合酋长国'],
  VN: ['越'],
  TH: ['泰'],
  ID: ['印尼'],
  MY: ['大马'],
  AR: ['阿根廷共和国'],
  NL: ['尼德兰'],
  BR: ['巴西联邦共和国'],
  NZ: ['纽西兰'],
  PH: ['菲'],
})) {
  for (const name of names) countryNames.set(keyOf(name), code)
}
function regionCode(value) {
  // Leave stored fields untouched. Only a blank region gets the US monthly rate.
  if (value == null || String(value).trim() === '') return 'US'
  const text = String(value || '')
    .replace(/\p{Regional_Indicator}/gu, '')
    .trim()
  const direct =
    countryNames.get(keyOf(text)) || countryNames.get(keyOf(text).replace(/(地区|区)$/, ''))
  if (direct) return direct
  const pair = text.normalize('NFKC').match(/^(.+?)\s*\(([A-Za-z]{2})\)$/)
  if (pair && countryNames.get(keyOf(pair[1])) === pair[2].toUpperCase())
    return pair[2].toUpperCase()
}
function regionValue(fields, values) {
  const field = fields.find((f) =>
    [
      '国家',
      '国家或地区',
      '国家和地区',
      '国家地区',
      '地区',
      'country',
      'region',
      'countryregion',
    ].includes(keyOf(f.label))
  )
  return field && values[field.key]
}
function fullValue(code, rates) {
  const region = priceBook.regions[code]
  if (!region?.unit || !(rates[region.currency] > 0) || !(rates.CNY > 0)) return null
  const original = region.unit * priceBook.seats
  const usd = original / rates[region.currency]
  return { original, usd, cny: usd * rates.CNY }
}
function money(value, symbol) {
  const cents = Math.round(value * 100)
  if (!cents && value > 0) return '<' + symbol + '0.01'
  return symbol + (cents / 100).toFixed(2)
}
// Shift to Beijing wall time before changing the calendar day, even on overseas devices.
const beijingOffset = 8 * 3600000
function periodStart(due) {
  const d = new Date(due + beijingOffset)
  const day = d.getUTCDate()
  d.setUTCDate(0) // last day of the preceding calendar month
  d.setUTCDate(Math.min(day, d.getUTCDate()))
  return d.getTime() - beijingOffset
}
function beijingStamp(ms) {
  return new Date(ms + beijingOffset).toISOString().slice(0, 19).replace('T', ' ')
}
function remainingValue(due, now, full, start = periodStart(due)) {
  if (due <= now) return ['$0.00', '¥0.00']
  if (!full || !Number.isFinite(start) || !Number.isFinite(due) || due <= start) return null
  const share = Math.min(1, Math.ceil((due - now) / 1000) / ((due - start) / 1000))
  return [money(full.usd * share, '$'), money(full.cny * share, '¥')]
}
let fx = { ...fxFallback, fallback: true }
let requesting = false
function priceNode(due, location) {
  const price = dom('span', undefined, 'quote')
  price.dataset.priceDue = due
  price.dataset.region = regionCode(location) || ''
  price.dataset.start = periodStart(due)
  price.append(dom('span'), dom('span'))
  return price
}
function updatePrices(now) {
  for (const price of document.querySelectorAll('[data-price-due]')) {
    const due = Number(price.dataset.priceDue)
    const full = fullValue(price.dataset.region, fx.rates)
    const values = remainingValue(due, now, full, Number(price.dataset.start)) || ['待核对', '']
    if (price.firstChild.textContent !== values[0]) price.firstChild.textContent = values[0]
    if (price.lastChild.textContent !== values[1]) price.lastChild.textContent = values[1]
    price.parentElement.classList.toggle('zero', due <= now)
  }
}
function indicateRates() {
  const message = (fx.fallback ? '缓存汇率 ' : '汇率 ') + fx.date
  el('fxDate').textContent = message
  updatePrices(nowMs())
}
async function refreshRates() {
  if (requesting) return
  requesting = true
  try {
    const response = await fetch('/fx', { signal: AbortSignal.timeout(12000) })
    if (!response.ok) throw Error('rates')
    const newest = await response.json()
    if (!newest.rates?.CNY || newest.date < fx.date) throw Error('rates')
    fx = newest
  } catch {
    fx.fallback = true
  } finally {
    requesting = false
  }
  indicateRates()
}
window.onGardenTick = updatePrices
indicateRates()
refreshRates()
setInterval(() => {
  if (!document.hidden) refreshRates()
}, 3600000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshRates()
})
