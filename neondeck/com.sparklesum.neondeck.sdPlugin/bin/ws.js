/* =====================================================================
   A SMALL WEBSOCKET CLIENT
   ---------------------------------------------------------------------
   The Stream Deck app talks to plugins over a WebSocket on this computer
   itself (127.0.0.1). Newer Node.js versions have a WebSocket built in,
   older ones don't, so this file uses the built-in one when it exists
   and otherwise this tiny version. No downloads or extra packages needed.
   ===================================================================== */

'use strict';
const net = require('net');
const crypto = require('crypto');

function connect(port, onOpen, onMessage, onClose) {
  // 1. Use Node's own WebSocket when it's available (Node 22 and newer)
  if (typeof globalThis.WebSocket === 'function' && !process.env.NEON_MINI_WS) {
    const ws = new globalThis.WebSocket('ws://127.0.0.1:' + port);
    ws.addEventListener('open', () => onOpen());
    ws.addEventListener('message', e => onMessage(String(e.data)));
    ws.addEventListener('close', () => onClose());
    return { send: text => ws.send(text) };
  }

  // 2. Otherwise: a minimal client (only what the Stream Deck needs: text messages)
  const socket = net.connect(port, '127.0.0.1');
  const key = crypto.randomBytes(16).toString('base64');
  let open = false;
  let buffer = Buffer.alloc(0);

  socket.on('connect', () => {
    socket.write('GET / HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + 'Sec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
  });

  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!open) {                                       // first comes the HTTP "switching protocols" answer
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      buffer = buffer.subarray(end + 4);
      open = true;
      onOpen();
    }
    // Read every complete frame in the buffer
    while (buffer.length >= 2) {
      const opcode = buffer[0] & 0x0f;
      let length = buffer[1] & 0x7f, offset = 2;
      if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
      else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
      if (buffer.length < offset + length) return;     // wait for the rest
      const payload = buffer.subarray(offset, offset + length);
      buffer = buffer.subarray(offset + length);
      if (opcode === 0x1) onMessage(payload.toString('utf8'));        // text
      else if (opcode === 0x8) socket.end();                           // close
      else if (opcode === 0x9) send(payload, 0xA);                     // ping -> pong
    }
  });

  socket.on('close', () => onClose());
  socket.on('error', () => {});

  // Messages from a client must be "masked" (scrambled with a random key)
  function send(data, opcode = 0x1) {
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
    socket.write(Buffer.concat([header, mask, masked]));
  }

  return { send: text => send(text) };
}

module.exports = { connect };
