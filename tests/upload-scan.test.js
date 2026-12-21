const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { validateUpload, validateLogo, MAX_BYTES } = require('../src/utils/uploadGuard');

test('only a complete clean scan permits an upload', async t => {
  const original = { ...process.env };
  const bytes = Buffer.from('%PDF-1.4 test\n%%EOF');
  const file = { base64: bytes.toString('base64'), filename: '../file.exe' };
  let reply, calls = 0;
  const server = net.createServer(socket => {
    calls++;
    let input = Buffer.alloc(0);
    socket.on('data', data => {
      input = Buffer.concat([input, data]);
      if (input.length < 18 + bytes.length) return;
      assert.equal(input.toString('ascii', 0, 10), 'zINSTREAM\0');
      assert.equal(input.readUInt32BE(10), bytes.length);
      assert.deepEqual(input.subarray(14, -4), bytes);
      assert.equal(input.readUInt32BE(input.length - 4), 0);
      socket.write('stream: ');
      setImmediate(() => socket.end(reply));
    });
  });
  t.after(() => {
    server.close();
    for (const key of ['CLAMAV_HOST', 'CLAMAV_PORT']) {
      if (original[key] == null) delete process.env[key];
      else process.env[key] = original[key];
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.CLAMAV_HOST = '127.0.0.1';
  process.env.CLAMAV_PORT = String(server.address().port);
  await assert.rejects(validateLogo('data:image/svg+xml;base64,PHN2Zz4='), { status: 400 });
  await assert.rejects(validateLogo('data:image/png;base64,' + file.base64), { status: 400 });
  await assert.rejects(validateUpload({ base64: 'bad', filename: 'file.pdf' }), { status: 400 });
  await assert.rejects(validateUpload({ base64: Buffer.alloc(MAX_BYTES + 1).toString('base64') }), { status: 400 });
  assert.equal(calls, 0);
  reply = 'OK\0';
  assert.equal((await validateUpload(file)).filename, 'file.exe.pdf');
  reply = 'Test FOUND\0';
  await assert.rejects(validateUpload(file), { status: 400, details: { code: 'upload_blocked' } });
  for (reply of ['OK', 'ERROR\0', 'UNKNOWN\0']) {
    await assert.rejects(validateUpload(file), { status: 503 });
  }
  await new Promise(resolve => server.close(resolve));
  await assert.rejects(validateUpload(file), { status: 503 });
});
