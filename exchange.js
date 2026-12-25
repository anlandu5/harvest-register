// Only the generic currency feed is fetched. No registration data leaves the app.
const fxFeeds = [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
  'https://latest.currency-api.pages.dev/v1/currencies/usd.json',
]
function parseRates(data, minimumDate) {
  const date = data?.date
  if (
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    date < minimumDate ||
    date > new Date().toISOString().slice(0, 10) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    return null
  const rates = {}
  for (const iso of Object.keys(fxBackup.rates)) {
    const value = data?.usd?.[iso.toLowerCase()]
    if (!Number.isFinite(value) || value <= 0) return null
    rates[iso] = value
  }
  return rates.USD === 1 ? { date, rates } : null
}
async function latestRates(db, fetcher = fetch) {
  const now = Date.now()
  const old = JSON.parse((await readState(db, 'team-fx-v1')) || 'null')
  if (old && now < old.retryAt) return old
  const prior = old && old.date >= fxBackup.date ? old : fxBackup
  let found
  for (const url of fxFeeds) {
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(4500) })
      if (!response.ok) continue
      const quote = parseRates(await response.json(), prior.date)
      if (quote && (!found || quote.date > found.date)) found = quote
      if (found?.date === new Date(now).toISOString().slice(0, 10)) break
    } catch {
      /* Retry with the mirror, then use the dated local copy. */
    }
  }
  const next = {
    ...(found || prior),
    fallback: !found,
    retryAt: now + (found ? 3600000 : 300000),
  }
  await putState(db, 'team-fx-v1', JSON.stringify(next))
  return next
}
