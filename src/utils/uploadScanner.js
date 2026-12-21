'use strict';

const net = require('node:net');
const { HttpError } = require('./httpError');

let active = 0;
const unavailable = () => new HttpError(503, 'File scanning unavailable. Please retry later.', { code: 'scan_unavailable' });

// Require an explicit clean verdict from a trusted, private ClamD endpoint.
// Bound both the in-flight file buffers and the total time per request.
async function scanBuffer(buffer) {
  if (active >= 8) throw unavailable();
  active++;
  try {
    await new Promise((resolve, reject) => {
      const socket = net.createConnection({
        host: process.env.CLAMAV_HOST || '127.0.0.1',
        port: Number(process.env.CLAMAV_PORT || 3310),
      });
      const timer = setTimeout(() => socket.destroy(), 15000);
      let reply = '';
      socket.once('connect', () => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(buffer.length);
        socket.write('zINSTREAM\0');
        socket.write(length);
        socket.write(buffer);
        socket.write(Buffer.alloc(4));
      });
      socket.on('data', chunk => {
        reply += chunk.toString('utf8');
        if (reply.length > 4096) return socket.destroy();
        if (!reply.includes('\0')) return;
        if (reply === 'stream: OK\0') resolve();
        else if (/^stream: .+ FOUND\0$/.test(reply)) {
          reject(HttpError.badRequest('File blocked by antivirus.', { code: 'upload_blocked' }));
        }
        socket.destroy();
      });
      socket.once('error', () => socket.destroy());
      socket.once('close', () => {
        clearTimeout(timer);
        reject(unavailable());
      });
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw unavailable();
  } finally {
    active--;
  }
}

module.exports = { scanBuffer };
