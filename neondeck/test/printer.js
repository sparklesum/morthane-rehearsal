// A pretend Bambu printer (MQTT over TLS) to test bambu.js
const tls = require('tls'), fs = require('fs');
const { createPrinter } = require('../com.sparklesum.neondeck.sdPlugin/bin/bambu.js');
const got = [];
const srv = tls.createServer({ key: fs.readFileSync('/tmp/k.pem'), cert: fs.readFileSync('/tmp/c.pem') }, s => {
  s.on('data', b => {
    let i = 0;
    while (i < b.length) {
      const type = b[i] >> 4; let mult = 1, len = 0, j = i + 1, x;
      do { x = b[j++]; len += (x & 127) * mult; mult *= 128; } while (x & 128);
      const body = b.subarray(j, j + len); i = j + len;
      if (type === 1) { const pw = body.toString('latin1'); got.push(pw.includes('bblp') && pw.includes('12345678') ? 'login ok' : 'login bad'); s.write(Buffer.from([0x20, 2, 0, 0])); }
      if (type === 8) { got.push('subscribe ' + body.subarray(4, 4 + body.readUInt16BE(2)).toString()); s.write(Buffer.from([0x90, 3, 0, 1, 0])); }
      if (type === 3) {
        const tl = body.readUInt16BE(0), msg = JSON.parse(body.subarray(2 + tl).toString()); got.push('request ' + JSON.stringify(msg).slice(0, 60));
        if (msg.pushing) {
          const send = obj => { const t = Buffer.from('device/SERIAL1/report'), p = Buffer.from(JSON.stringify(obj)), l = Buffer.alloc(2); l.writeUInt16BE(t.length); const bodyB = Buffer.concat([l, t, p]); const len = []; let n = bodyB.length; do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n); s.write(Buffer.concat([Buffer.from([0x30, ...len]), bodyB])); };
          send({ print: { gcode_state: 'RUNNING', mc_percent: 42, mc_remaining_time: 83, subtask_name: 'drum bracket.3mf', layer_num: 120, total_layer_num: 300, nozzle_temper: 219.6, nozzle_target_temper: 220, bed_temper: 59.8, bed_target_temper: 60, lights_report: [{ node: 'chamber_light', mode: 'on' }] } });
          setTimeout(() => send({ print: { mc_percent: 43 } }), 100);   // a partial update
        }
      }
    }
  });
});
srv.listen(8883, '127.0.0.1', () => {
  const p = createPrinter();
  p.configure({ ip: '127.0.0.1', serial: 'SERIAL1', code: '12345678' });
  setTimeout(() => { p.pause(); }, 600);
  setTimeout(() => { console.log(got.join('\n')); console.log(JSON.stringify(p.view())); process.exit(); }, 1200);
});
