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
const open = process.argv.includes('--open')
const explicitPort = process.argv.slice(2).find(arg => arg !== '--open')
const basePort = Number(explicitPort ?? '5280')
let currentPort = basePort
const maxFallbackPort = explicitPort !== undefined ? basePort : basePort + 10

server.on('error', err => {
  if (err.code === 'EADDRINUSE' && currentPort < maxFallbackPort) {
    currentPort += 1
    server.listen(currentPort, '127.0.0.1')
    return
  }
  console.error(err.code === 'EADDRINUSE' ? `端口 ${currentPort} 已被占用，请尝试 node serve_release.mjs 5291` : err.message)
  process.exitCode = 1
})

server.listen(currentPort, '127.0.0.1', () => {
  const actualPort = server.address().port
  const url = 'http://127.0.0.1:' + actualPort + '/'
  console.log('Open ' + url + '   (Ctrl+C to stop)')
  if (explicitPort === undefined && actualPort !== basePort) {
    console.log(`提示：默认端口 ${basePort} 已占用，已自动切换至 ${actualPort}（浏览器存档按站点端口独立保存）。`)
  }
  if (open && process.platform === 'win32') {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, error => {
      if (error) console.log('Please open the address above in your browser.')
    })
  }
})
