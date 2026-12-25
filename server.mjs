const recent = new Map()
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
function limited(ip) {
  const t = Date.now()
  let entry = recent.get(ip)
  if (!entry || t >= entry.until) {
    if (recent.size >= 4096) recent.delete(recent.keys().next().value)
    recent.set(ip, (entry = { count: 0, until: t + 60000 }))
  }
  return ++entry.count > 40
}
function validTime(t) {
  if (
    typeof t !== 'string' ||
    !/^(?!0000)\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t)
  )
    return false
  const iso = t.replace(' ', 'T') + 'Z'
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) + 'Z' === iso
}
// Optional public navigation only. Service authentication never uses this URL.
function withSiteLink(page, address) {
  if (!address) return page
  try {
    const url = new URL(address)
    if (url.protocol !== 'https:' || url.username || url.password) return page
    return page.replace('hidden data-peer-link', () => 'href="' + url.origin + '/"')
  } catch {
    return page
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (
      ['/', '/admin', '/admin/'].includes(url.pathname) &&
      ['HEAD', 'GET'].includes(request.method)
    )
      return new Response(
        request.method === 'HEAD'
          ? null
          : url.pathname === '/'
            ? withSiteLink(PAGE, env.EAT_URL)
            : ADMIN,
        {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy':
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
          },
        }
      )
    const path = url.pathname
    const admin = path.startsWith('/admin/api/')
    if (path === '/fx' && request.method === 'GET') {
      try {
        return json(await latestRates(env.DB))
      } catch {
        return json({ ...fxBackup, fallback: true })
      }
    }
    if (path === '/harvests' && request.method === 'GET') {
      try {
        return await publicRows(env.DB, url)
      } catch {
        return bad('暂时无法读取收菜记录', 503)
      }
    }
    if (!admin && !['/verify', '/submit', '/mine', '/amend'].includes(path))
      return new Response('Not found', { status: 404 })
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    const origin = request.headers.get('Origin')
    if (
      (origin && origin !== url.origin) ||
      !request.headers.get('Content-Type')?.startsWith('application/json')
    )
      return bad('请求格式不正确')
    if (!admin || path === '/admin/api/login') {
      if (limited((admin ? 'a' : 'p') + (request.headers.get('CF-Connecting-IP') || 'local')))
        return bad('请求过多，请稍后重试', 429)
    }
    let data
    try {
      const reader = request.body.getReader(),
        decoder = new TextDecoder()
      let total = 0,
        body = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if ((total += value.length) > (path === '/admin/api/fields' ? 262144 : 49152)) {
          reader.cancel()
          return bad('内容过长', 413)
        }
        body += decoder.decode(value, { stream: true })
      }
      data = JSON.parse(body + decoder.decode())
      if (!data || typeof data !== 'object') return bad('请求格式不正确')
    } catch {
      return bad('无法读取内容')
    }
    try {
      if (path === '/mine' || path === '/amend') return await owner(path, data, env.DB)
      return admin
        ? await manage(path.slice(11), data, request, env.DB, env.FILL_CODE)
        : await publicWrite(path, data, env)
    } catch {
      return bad('服务暂时不可用，请稍后重试', 503)
    }
  },
}
