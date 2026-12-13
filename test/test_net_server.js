// Standalone loopback HTTP server for test_network_real.js (must be its own process —
// the engine does synchronous HTTP, so an in-process server would deadlock).
const http = require('http');
const BIN = Buffer.from([0, 1, 2, 250, 255, 7, 254, 128, 0, 99]);
const server = http.createServer((req, res) => {
  let body = [];
  req.on('data', (c) => body.push(c));
  req.on('end', () => {
    if (req.url === '/payload') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('secret-payload-42'); }
    else if (req.url === '/binary') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(BIN); }
    else if (req.url === '/echo') { res.writeHead(200, { 'content-type': 'text/plain', 'x-echo': 'yes' }); res.end(Buffer.concat(body)); }
    else if (req.url === '/status/418') { res.writeHead(418); res.end('teapot'); }
    else { res.writeHead(404); res.end('nope'); }
  });
});
server.listen(0, '127.0.0.1', () => { console.log('PORT=' + server.address().port); });
