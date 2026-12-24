import { readFileSync, writeFileSync } from 'node:fs'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
function html(file) {
  const source = read(file)
    .replace('<!--garden-->', () => read('garden.svg'))
    .replace(/\/\*(shared|admin|excel)\*\//g, (_, part) => read(part + '.js'))
  new Function(source.split('<script>')[1].split('</script>')[0])
  return JSON.stringify(source)
}
export const bundle =
  read('server.mjs') +
  '\n' +
  read('api.js') +
  '\nconst PAGE=' +
  html('index.html') +
  ';\nconst ADMIN=' +
  html('admin.html') +
  ';\n'
writeFileSync(new URL('worker.mjs', import.meta.url), bundle)

