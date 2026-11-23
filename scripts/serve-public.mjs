// Public gateway for the TeleGlance glasses app (judges' route).
//
// Serves the production build in dist/ as static files and proxies /api/*
// and /health to the TeleGlance backend on 127.0.0.1:8797, so the app and
// its API share one public origin and the app's relative /api calls work
// exactly as they do behind the Vite dev proxy. Exposed publicly through
// Tailscale Funnel on https://node1.taild90918.ts.net:10000.
//
// Node standard library only. No secrets are read or served here: the bot
// token and Gemini key stay inside the backend process. Static serving is
// read-only, path-traversal-guarded, and there is no directory listing.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist')
const API_HOST = '127.0.0.1'
const API_PORT = Number(process.env.TELEGLANCE_API_PORT || 8797)
const PORT = Number(process.env.PUBLIC_PORT || 8798)

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

function proxy(req, res) {
  const up = http.request(
    { host: API_HOST, port: API_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `${API_HOST}:${API_PORT}` } },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers)
      upRes.pipe(res)
    },
  )
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'backend_unavailable' }))
  })
  req.pipe(up)
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    const p = url.pathname
    if (p === '/health' || p.startsWith('/api/')) return proxy(req, res)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: 'method_not_allowed' }))
    }
    const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '')
    const file = path.resolve(dist, rel)
    if (!file.startsWith(dist + path.sep) && file !== dist) {
      res.writeHead(403, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ error: 'forbidden' }))
    }
    fs.stat(file, (err, st) => {
      const target = !err && st.isFile() ? file : path.join(dist, 'index.html')
      fs.readFile(target, (e, data) => {
        if (e) {
          res.writeHead(404, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ error: 'not_found' }))
        }
        res.writeHead(200, {
          'content-type': TYPES[path.extname(target)] || 'application/octet-stream',
          'cache-control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
        })
        res.end(req.method === 'HEAD' ? undefined : data)
      })
    })
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'bad_request' }))
  }
})

server.listen(PORT, '127.0.0.1', () => console.log(`[teleglance-web] serving dist + /api proxy on 127.0.0.1:${PORT}`))
