import './build.mjs'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { adminSQL } from './bootstrap.mjs'

// Import after the build has finished, including on a clean checkout.
const worker = (await import('./worker.mjs')).default

export function createPreview({ password, code }) {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
  db.exec(adminSQL(password))
  const env = {
    FILL_CODE: code,
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return {
          bind(...args) {
            return {
              run: () => ({ meta: stmt.run(...args) }),
              first: () => stmt.get(...args),
              all: () => ({ results: stmt.all(...args) }),
            }
          },
        }
      },
    },
  }
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    if (req.headers.host !== host) {
      res.writeHead(400)
      return res.end()
    }
    try {
      const request = new Request('http://' + host + req.url, {
        method: req.method,
        headers: req.headers,
        ...(req.method === 'POST' ? { body: req, duplex: 'half' } : {}),
      })
      const response = await worker.fetch(request, env)
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(await response.text())
    } catch {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    }
  })
  server.once('close', () => db.close())
  return server
}

if (import.meta.main) {
  const password = randomBytes(18).toString('base64url')
  const code = randomBytes(5).toString('hex')
  const server = createPreview({ password, code })
  server.listen(8796, '127.0.0.1', () => {
    console.log('仅限本机预览 http://127.0.0.1:8796/')
    console.log('临时填写码', code)
    console.log('临时管理密码', password)
  })
}

