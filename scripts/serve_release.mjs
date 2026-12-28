// The portable archive places this file beside index.html.
// Serve only built assets on loopback. No dependency install or directory listing.
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { extname } from 'node:path'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}
const files = new Map()
function add(path) {
  const type = types[extname(path)]
  if (type) files.set('/' + path, { type, data: readFileSync(new URL(path, import.meta.url)) })
}
add('index.html')
for (const dir of ['assets', 'models']) {
  for (const item of readdirSync(new URL(dir + '/', import.meta.url), {withFileTypes:true})) {
    if (item.isFile()) add(dir + '/' + item.name)
  }
}
const server = createServer((req, res) => {
  const path = req.url.split('?')[0]
  const file = files.get(path === '/' ? '/index.html' : path)
  if (!file || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(file ? 405 : 404).end()
    return
  }
  res.writeHead(200, {
    'Content-Type': file.type, 'Content-Length': file.data.length,
    'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
  })
  res.end(req.method === 'HEAD' ? undefined : file.data)
})
server.on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? 'Port busy. Try node serve_release.mjs 5281' : err.message)
  process.exitCode = 1
})
const open = process.argv.includes('--open')
const port = process.argv.slice(2).find(arg => arg !== '--open') ?? '5280'
server.listen(Number(port), '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  console.log('Open ' + url + '   (Ctrl+C to stop)')
  if (open && process.platform === 'win32') {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, error => {
      if (error) console.log('Please open the address above in your browser.')
    })
  }
})
