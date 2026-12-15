// Experiment: which Music Assistant command resumes an idle (paused) queue?
// Sends each candidate once, waits, reads the queue state, then pauses again,
// so every candidate starts from the same idle state. Run it next to
// capture-ma-kef.mjs to record what MA and the speaker do.
//
// Usage: MA_TOKEN=... node try-ma-resume.mjs <maBaseUrl> <queueId> [waitSeconds]
const [base, queueId, waitArg] = process.argv.slice(2);
const token = process.env.MA_TOKEN || '';
const wait = Number(waitArg || 8) * 1000;
if (!base || !queueId || !token) {
  console.error('usage: MA_TOKEN=... node try-ma-resume.mjs <maBaseUrl> <queueId> [waitSeconds]');
  process.exit(2);
}
const say = (s) => console.log(new Date().toTimeString().slice(0, 8), s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(command, args) {
  const r = await fetch(base.replace(/\/$/, '') + '/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ command, args }),
  });
  const text = await r.text();
  return { status: r.status, text, body: text.slice(0, 300) };
}

async function queueState() {
  const r = await call('player_queues/get', { queue_id: queueId });
  try {
    const q = JSON.parse(r.text);
    return `${q.state} · ${q.current_item?.name ?? '-'} · elapsed ${Math.round(q.elapsed_time)}`;
  } catch {
    return `HTTP ${r.status}`;
  }
}

say(`start: ${await queueState()}`);
for (const command of ['player_queues/play_pause', 'player_queues/resume', 'player_queues/play']) {
  const before = await queueState();
  if (!before.startsWith('idle') && !before.startsWith('paused')) {
    say(`skip ${command}: queue is ${before}, not idle`);
    continue;
  }
  const r = await call(command, { queue_id: queueId });
  say(`${command} -> HTTP ${r.status} ${r.body}`);
  await sleep(wait);
  say(`  after ${wait / 1000} s: ${await queueState()}`);
  const p = await call('player_queues/pause', { queue_id: queueId });
  say(`  player_queues/pause -> HTTP ${p.status} ${p.body}`);
  await sleep(4000);
  say(`  after pause: ${await queueState()}`);
}
say('done');
