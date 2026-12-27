// Serves part of the repo for the app tests: node serve.js <port> [folder,
// 'quartz' unless given]. Python's http.server only queues five
// connections, so on a fast Mac the browser's module requests were dropped and
// the first tests of every run timed out.
const http = require('http')
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..', process.argv[3] || 'quartz')
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
}
http.createServer((req, res) => {
  let p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (p.endsWith('/')) p += 'index.html'
  // The bank bonus app's deal list is another repo's page on the same site.
  const deals = p === '/bank-bonus-deals/deals.json'
  const file = deals ? path.join(__dirname, '..', 'bank-bonus', 'fixtures', 'deals.json') : path.join(ROOT, p)
  if (!deals && !file.startsWith(ROOT)) { res.writeHead(403).end(); return }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404).end('not found'); return }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body)
  })
}).listen(+process.argv[2], '127.0.0.1')
