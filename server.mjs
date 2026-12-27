import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'
import QR from './qr/index.js'
import { pack, apply, fresh, view } from './game.mjs'

const port = Number(process.env.PORT || 3210)
const interfaces = os.networkInterfaces()
const ip =
  process.env.LAN_IP ||
  [...(interfaces.en0 ?? []), ...Object.values(interfaces).flat()].find(
    (x) => x.family === 'IPv4' && !x.internal
  )?.address ||
  '127.0.0.1'
export const join = 'http://' + ip + ':' + port + '/play'
const qr = new QR(-1, 0)
qr.addData(join)
qr.make()
const path = qr.modules
  .flatMap((row, y) => row.map((v, x) => (v ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')))
  .join('')
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ' +
  (qr.modules.length + 8) +
  ' ' +
  (qr.modules.length + 8) +
  '" shape-rendering="crispEdges"><rect x="-4" y="-4" width="100%" height="100%" fill="white"/><path d="' +
  path +
  '"/></svg>'
const file =
  '.state-' + createHash('sha256').update(JSON.stringify(pack)).digest('hex').slice(0, 16) + '.json'
function save(state) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 })
  fs.renameSync(file + '.tmp', file)
}

export function room(state = fresh(), persist = () => {}) {
  const sockets = new Set()
  const online = (p) => [...sockets].some((c) => c.token === p.token)
  function broadcast() {
    for (const c of sockets)
      if (c.readyState === 1)
        c.send(
          JSON.stringify({
            ...view(state, c.role, c.token, online),
            token: c.token,
            join,
          })
        )
  }
  return (c, role, token) => {
    c.role = role
    // A client may resume an existing seat, but cannot supply another player's public id.
    if (role === 'play') c.token = state.players.some((p) => p.token === token) ? token : randomUUID()
    sockets.add(c)
    c.on('error', () => c.terminate())
    c.on('close', () => {
      sockets.delete(c)
      broadcast()
    })
    c.on('message', (raw) => {
      let m
      try {
        m = JSON.parse(raw.toString())
      } catch {
        return
      }
      if (!m || typeof m.action !== 'string') return
      const next = structuredClone(state)
      if (!apply(next, m, role, c.token, online)) {
        if (m.action !== 'buzz')
          c.send(
            JSON.stringify({
              error:
                m.action === 'join'
                  ? 'Проверь имя и наличие мест в лобби'
                  : 'Действие недоступно. Проверьте данные.',
            })
          )
        return
      }
      state = next
      broadcast()
      try {
        persist(state)
      } catch (e) {
        console.error(e)
        for (const h of sockets)
          if (h.role === 'host') h.send(JSON.stringify({ error: 'Не удалось сохранить игру на диск' }))
      }
    })
    broadcast()
  }
}

export function serve() {
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fresh()
  // Invalidate pre-restart taps and commands while keeping the current phase.
  state.revision = randomUUID()
  if (state.phase === 'open') state.window = randomUUID()
  const attach = room(state, save)
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    res.setHeader('Cache-Control', 'no-store')
    if (url === '/qr.svg') {
      res.setHeader('Content-Type', 'image/svg+xml')
      return res.end(svg)
    }
    const page = ['/', '/play', '/tv', '/host'].includes(url)
    const asset = /^\/assets\/[\w.-]+\.(js|css)$/.test(url)
    if (!page && !asset) return res.writeHead(404).end()
    res.setHeader(
      'Content-Type',
      page ? 'text/html; charset=utf-8' : url.endsWith('.js') ? 'application/javascript' : 'text/css'
    )
    fs.createReadStream(page ? 'dist/index.html' : 'dist' + url)
      .on('error', () => res.writeHead(404).end())
      .pipe(res)
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL('http://local' + req.url)
    const role = url.pathname.slice(1)
    const local =
      req.socket.remoteAddress === '127.0.0.1' &&
      ['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host)
    if (
      req.headers.origin !== 'http://' + req.headers.host ||
      !['host', 'tv', 'play'].includes(role) ||
      (role === 'host' && !local)
    )
      return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    wss.handleUpgrade(req, socket, head, (c) => {
      c.alive = true
      c.on('pong', () => (c.alive = true))
      attach(c, role, url.searchParams.get('token'))
    })
  })
  setInterval(() => {
    for (const c of wss.clients) {
      if (!c.alive) c.terminate()
      else {
        c.alive = false
        c.ping()
      }
    }
  }, 8000).unref()
  server.listen(port, '0.0.0.0', () =>
    console.log(
      'Ведущий  http://127.0.0.1:' +
        port +
        '/host\nТВ       http://127.0.0.1:' +
        port +
        '/tv\nИгроки   ' +
        join
    )
  )
  return server
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) serve()
