// Read-only recorder: the KEF speaker's event queue and Music Assistant's WebSocket
// events, side by side, with wall-clock timestamps, so their order can be compared.
// Nothing is sent to either one except subscriptions and reads.
//
// Usage: MA_TOKEN=... node capture-ma-kef.mjs <speakerHost> <maBaseUrl> <seconds> <outFile>
// The token comes from the environment (never argv) and is removed from the output.
import fs from 'node:fs';

const [speaker, maBase, seconds, outFile] = process.argv.slice(2);
const token = process.env.MA_TOKEN || '';
if (!speaker || !maBase || !seconds || !outFile || !token) {
  console.error('usage: MA_TOKEN=... node capture-ma-kef.mjs <speakerHost> <maBaseUrl> <seconds> <outFile>');
  process.exit(2);
}
const redact = (s) => s.split(token).join('<TOKEN>');
const out = fs.openSync(outFile, 'w');
const record = (src, kind, data) => {
  fs.writeSync(out, redact(JSON.stringify({ t: Date.now(), src, kind, data })) + '\n');
};
const say = (s) => console.log(new Date().toISOString().slice(11, 23), s);

// ---------------------------------------------------------------- KEF speaker

const kefPaths = [
  'player:volume', 'settings:/mediaPlayer/mute', 'settings:/kef/play/physicalSource',
  'settings:/kef/host/speakerStatus', 'player:player/data', 'player:player/data/playTime',
];
let running = true;

async function kefLoop() {
  const base = `http://${speaker}`;
  for (const path of kefPaths) {
    const r = await fetch(`${base}/api/getData?path=${encodeURIComponent(path)}&roles=value`);
    record('kef', 'initial', { path, value: (await r.json())[0] });
  }
  const sub = await fetch(`${base}/api/event/modifyQueue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscribe: kefPaths.map((path) => ({ path, type: 'itemWithValue' })), unsubscribe: [] }),
  });
  const queueId = await sub.json();
  say(`kef: event queue ${queueId}`);
  while (running) {
    try {
      const r = await fetch(`${base}/api/event/pollQueue?queueId=${encodeURIComponent(queueId)}&timeout=10`);
      const items = await r.json();
      for (const item of Array.isArray(items) ? items : []) {
        // playTime ticks every second: keep it, but do not print it.
        record('kef', 'event', item);
        if (item.path !== 'player:player/data/playTime') {
          const v = item.itemValue || {};
          const brief = item.path === 'player:player/data'
            ? `${v.state} · ${v.trackRoles?.title ?? '-'} · icon=${v.trackRoles?.icon ? 'yes' : 'no'}`
            : JSON.stringify(v).slice(0, 80);
          say(`kef ${item.path}: ${brief}`);
        }
      }
    } catch (e) {
      record('kef', 'error', String(e));
      say(`kef error: ${e}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

// ---------------------------------------------------------------- Music Assistant

function maConnect() {
  const ws = new WebSocket(maBase.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws');
  let nextId = 1;
  const send = (command, args = {}) => {
    const message_id = `cap-${nextId++}`;
    ws.send(JSON.stringify({ message_id, command, args }));
    return message_id;
  };
  ws.onopen = () => send('auth', { token });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.message_id === 'cap-1') {
      const ok = m.result && m.result.authenticated;
      say(`ma: auth ${ok ? 'ok' : 'FAILED ' + JSON.stringify(m).slice(0, 200)}`);
      record('ma', 'auth', { ok: !!ok, error: m.error_code ?? m.details ?? null });
      if (ok) { send('players/all'); send('player_queues/all'); }
      return;
    }
    if (m.message_id) { record('ma', 'result', m); say(`ma: result ${m.message_id}`); return; }
    if (m.event) {
      record('ma', 'event', m);
      if (m.event.startsWith('player_') || m.event.startsWith('queue_')) {
        const d = m.data || {};
        const brief = m.event === 'queue_time_updated' ? null
          : m.event.startsWith('queue')
            ? `queue ${m.object_id ?? d.queue_id} state=${d.state} item=${d.current_item?.name ?? '-'}`
            : `player ${m.object_id ?? d.player_id} playback_state=${d.playback_state} state=${d.state}`;
        if (brief) say(`ma ${m.event}: ${brief}`);
      }
      return;
    }
    record('ma', 'other', m);
  };
  ws.onerror = (e) => { record('ma', 'error', String(e.message || e)); say(`ma error: ${e.message || e}`); };
  ws.onclose = () => { record('ma', 'closed', null); say('ma: closed'); };
  return ws;
}

// ---------------------------------------------------------------- run

const ws = maConnect();
kefLoop().catch((e) => { record('kef', 'fatal', String(e)); say(`kef fatal: ${e}`); });
say(`recording for ${seconds} s into ${outFile}`);
setTimeout(() => {
  running = false;
  ws.close();
  setTimeout(() => { fs.closeSync(out); say('done'); process.exit(0); }, 500);
}, Number(seconds) * 1000);
