import { readFileSync, writeFileSync } from 'node:fs'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const snapshot = JSON.parse(read('regional-snapshot.json'))
const backup = JSON.parse(read('fx-backup.json'))
const names = (lang) => new Intl.DisplayNames(lang, { type: 'region' })
const en = names('en'),
  traditional = names('zh-TW')
const book = { date: snapshot.capturedAt.slice(0, 10), seats: snapshot.seats, regions: {} }
for (const [key, value] of Object.entries(snapshot.regions)) {
  const { region: name, currency, monthlyNet: unit } = value
  if (!(backup.rates[currency] > 0)) throw Error('Missing currency ' + currency)
  book.regions[key] = {
    name,
    currency,
    unit,
    en: key === 'US2' ? 'US2' : en.of(key),
    traditional: key === 'US2' ? 'US2' : traditional.of(key),
  }
}
function html(file) {
  const source = read(file)
    .replace('<!--garden-->', () => read('garden.svg'))
    .replace('/*public-value*/', () => read('public-value.js'))
    .replace('/*pricing*/', () => read('pricing.js'))
    .replace('__TEAM_PRICE_BOOK__', () => JSON.stringify(book))
    .replace('__FX_BACKUP__', () => JSON.stringify(backup))
    .replace(/\/\*(shared|admin|excel)\*\//g, (_, part) => read(part + '.js'))
  new Function(source.split('<script>')[1].split('</script>')[0])
  return JSON.stringify(source)
}
export const bundle =
  read('server.mjs') +
  '\n' +
  read('public-value.js') +
  '\n' +
  read('api.js') +
  '\nconst fxBackup = ' +
  JSON.stringify(backup) +
  ';\n' +
  read('exchange.js') +
  '\nconst PAGE=' +
  html('index.html') +
  ';\nconst ADMIN=' +
  html('admin.html') +
  ';\n'
writeFileSync(new URL('worker.mjs', import.meta.url), bundle)
