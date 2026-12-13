/* =====================================================================
   NEON DECK – BAMBU LAB PRINTER (P2S)
   ---------------------------------------------------------------------
   Talks to the printer on your own network, the same way Bambu Studio
   does in LAN mode: MQTT over TLS on port 8883, user "bblp", password =
   the printer's access code. The printer must be in LAN-only mode with
   Developer Mode on (printer screen: Settings > Network).
   It only READS the status, and can pause / resume and switch the light.
   Nothing else is ever sent (no speed, no temperatures, no stop).
   A tiny MQTT client is built in, so nothing extra has to be installed.
   ===================================================================== */
'use strict';
const tls = require('tls');
const EventEmitter = require('events');

function createPrinter() {
  const ev = new EventEmitter();
  let cfg = null, sock = null, buf = Buffer.alloc(0), timer = null, ping = null, seq = 1;
  const st = { online: false, error: '', data: {} };

  const str = s => { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
  const len = n => { const out = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; out.push(d); } while (n > 0); return Buffer.from(out); };
  const packet = (type, body) => Buffer.concat([Buffer.from([type]), len(body.length), body]);

  function merge(a, b) {
    for (const k of Object.keys(b)) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], b[k]);
      else a[k] = b[k];
    }
    return a;
  }

  function onPacket(type, body) {
    if (type === 2) {                                        // CONNACK
      if (body[1] !== 0) { st.error = body[1] === 4 || body[1] === 5 ? 'Access code not accepted' : 'Printer refused (' + body[1] + ')'; ev.emit('change'); return; }
      st.online = true; st.error = '';
      const topic = 'device/' + cfg.serial + '/report';
      sock.write(packet(0x82, Buffer.concat([Buffer.from([0, 1]), str(topic), Buffer.from([0])])));
      request({ pushing: { sequence_id: String(seq++), command: 'pushall' } });
      ev.emit('change');
    } else if (type === 3) {                                 // PUBLISH
      const tl = body.readUInt16BE(0);
      const payload = body.subarray(2 + tl).toString('utf8');
      try { const m = JSON.parse(payload); if (m.print) { merge(st.data, m.print); ev.emit('change'); } } catch (e) {}
    }
  }

  function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      let mult = 1, value = 0, i = 1, byte;
      do { if (i >= buf.length) return; byte = buf[i++]; value += (byte & 127) * mult; mult *= 128; } while (byte & 128);
      if (buf.length < i + value) return;
      const type = buf[0] >> 4, body = buf.subarray(i, i + value);
      buf = buf.subarray(i + value);
      onPacket(type, body);
    }
  }

  function connect() {
    clearTimeout(timer); clearInterval(ping);
    if (sock) { sock.removeAllListeners(); sock.destroy(); sock = null; }
    if (!cfg || !cfg.ip || !cfg.serial || !cfg.code) { st.online = false; st.error = ''; ev.emit('change'); return; }
    buf = Buffer.alloc(0);
    sock = tls.connect({ host: cfg.ip, port: 8883, rejectUnauthorized: false, timeout: 8000 });  // the printer has its own certificate
    sock.on('secureConnect', () => {
      const body = Buffer.concat([str('MQTT'), Buffer.from([4, 0xC2, 0, 60]), str('neondeck-' + Math.random().toString(16).slice(2, 8)), str('bblp'), str(cfg.code)]);
      sock.write(packet(0x10, body));
      ping = setInterval(() => { if (sock) sock.write(Buffer.from([0xC0, 0])); }, 30000);
    });
    sock.on('data', onData);
    sock.on('timeout', () => { st.error = 'Printer not answering at ' + cfg.ip; sock.destroy(); });
    sock.on('error', e => { st.error = /ECONNREFUSED/.test(e.code) ? 'Developer Mode off? (port closed)' : e.code === 'EHOSTUNREACH' || e.code === 'ETIMEDOUT' ? 'Printer not found at ' + cfg.ip : e.message; });
    sock.on('close', () => { st.online = false; ev.emit('change'); clearInterval(ping); timer = setTimeout(connect, 15000); });
  }

  function request(obj) { if (sock && st.online) sock.write(packet(0x30, Buffer.concat([str('device/' + cfg.serial + '/request'), Buffer.from(JSON.stringify(obj))]))); }

  return {
    ev, st,
    configure(c) { cfg = c && c.ip ? { ip: String(c.ip).trim(), serial: String(c.serial || '').trim(), code: String(c.code || '').trim() } : null; st.data = {}; connect(); },
    configured: () => !!(cfg && cfg.ip && cfg.serial && cfg.code),
    pause: () => request({ print: { sequence_id: String(seq++), command: 'pause', param: '' } }),
    resume: () => request({ print: { sequence_id: String(seq++), command: 'resume', param: '' } }),
    light(on) { request({ system: { sequence_id: String(seq++), command: 'ledctrl', led_node: 'chamber_light', led_mode: on ? 'on' : 'off', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 } }); },
    // Friendly summary for the keys and the strip
    view() {
      const d = st.data;
      const lights = Array.isArray(d.lights_report) ? d.lights_report : [];
      const nozzle = d.nozzle_temper != null ? d.nozzle_temper : ((((d.device || {}).extruder || {}).info || [])[0] || {}).temp;
      return {
        online: st.online, error: st.error,
        state: String(d.gcode_state || (st.online ? 'IDLE' : 'OFFLINE')).toUpperCase(),
        pct: Number(d.mc_percent || 0), left: Number(d.mc_remaining_time || 0),
        name: String(d.subtask_name || '').replace(/\.(gcode|3mf)$/i, ''),
        layer: Number(d.layer_num || 0), layers: Number(d.total_layer_num || 0),
        nozzle: nozzle != null ? Math.round(Number(nozzle) > 1000 ? Number(nozzle) % 65536 : Number(nozzle)) : null,
        nozzleT: d.nozzle_target_temper != null ? Math.round(d.nozzle_target_temper) : null,
        bed: d.bed_temper != null ? Math.round(d.bed_temper) : null, bedT: d.bed_target_temper != null ? Math.round(d.bed_target_temper) : null,
        light: (lights.find(l => l.node === 'chamber_light') || {}).mode === 'on',
      };
    },
  };
}
module.exports = { createPrinter };
