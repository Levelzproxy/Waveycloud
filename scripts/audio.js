// Phone sound, in the browser.
//
// Why this exists: the streamer (ws-scrcpy) sends video only. Its maintainer
// says so plainly - "There is no audio support in ws-scrcpy" (issue #349). So
// the page had a picture and no sound, and no setting in the page could fix it.
//
// How sound gets out of the container: redroid has no speaker. It ships the
// r_submix audio HAL and an audio policy that exposes REMOTE_SUBMIX, which is
// exactly what scrcpy's audio capture uses. scrcpy (2.0+, installed by apt here)
// asks Android to route the sound to that capture, encodes it on the device and
// sends it to this process. Nothing is played on the runner: it is captured.
//
// redroid 11 has no Opus encoder, so the codec is AAC (the maintainer's own
// advice) and ffmpeg turns it into MP3, which every browser plays in an <audio>
// tag. This server is the last step: it fans one MP3 stream out to every page
// that asks, on the same tunnel the video already uses.
//
// If anything here fails, video is untouched: this is a separate process on a
// separate port, and the page keeps working with the picture only.
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.AUDIO_PORT || 8003);
const SERIAL = process.env.ADB_SERIAL || process.env.AUDIO_SERIAL || 'localhost:5555';
const MAX_RING = 256 * 1024;   // ~16s of 128kbps MP3, for late joiners

let ring = Buffer.alloc(0);
const clients = new Set();
let pipeline = null;
let pipelineTries = 0;
let bytes = 0;
let startedAt = 0;
let lastDataAt = 0;
let variant = 0;

// redroid has no Opus encoder. AAC is the codec that works there; the explicit
// encoder name is the one Android's software AAC encoder exposes. Each variant
// is a full "what to ask scrcpy for" line, tried in order.
const VARIANTS = [
  { label: 'aac/OMX.google.aac.encoder', args: ['--audio-codec=aac', '--audio-encoder=OMX.google.aac.encoder'] },
  { label: 'aac/default encoder', args: ['--audio-codec=aac'] },
  { label: 'opus', args: ['--audio-codec=opus'] },
];

function log(...parts) {
  console.log('[audio]', ...parts);
}

function startPipeline() {
  if (pipeline) return;
  const v = VARIANTS[variant % VARIANTS.length];
  pipelineTries += 1;
  log(`starting capture (${v.label}), try ${pipelineTries}`);

  // scrcpy records to a file, not to a pipe, so the hand-off is a named pipe:
  // scrcpy writes Matroska into it while ffmpeg reads it. Matroska is used
  // because it is made to be written by a live stream - it needs no seeking back
  // to fix up sizes, which an MP4 would (and that is exactly what fails when
  // recording to a pipe).
  const fifo = path.join(os.tmpdir(), `wavey-audio-${process.pid}.mka`);
  try { fs.unlinkSync(fifo); } catch {}
  spawnSync('mkfifo', [fifo]);
  // --no-video: sound only. --no-control: this process must never touch the
  // phone, the page does that. --no-playback: nothing is played on the runner.
  const scrcpyArgs = [
    '--no-video', '--no-control', '--no-playback',
    '--serial', SERIAL,
    '--audio-bit-rate=128K',
    '--audio-buffer=80',
    '--record', fifo,
    '--record-format=mka',
    ...v.args,
  ];
  // ffmpeg starts first and blocks on the pipe until scrcpy opens it.
  const ff = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-i', fifo,
    '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-f', 'mp3', 'pipe:1',
  ]);
  const sc = spawn('scrcpy', scrcpyArgs, {
    env: { ...process.env, SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' },
  });

  ff.stdout.on('data', append);
  sc.stderr.on('data', (b) => {
    const text = String(b).trim();
    if (text) log('scrcpy:', text.split('\n').slice(-2).join(' | ').slice(0, 300));
  });
  ff.stderr.on('data', (b) => {
    const text = String(b).trim();
    if (text) log('ffmpeg:', text.slice(0, 300));
  });

  let done = false;
  const finish = (why) => {
    if (done) return;
    done = true;
    pipeline = null;
    try { sc.kill('SIGKILL'); } catch {}
    try { ff.kill('SIGKILL'); } catch {}
    try { fs.unlinkSync(fifo); } catch {}
    // No data at all from this variant means the phone refused that codec, so
    // move to the next one instead of retrying the same thing forever.
    if (!bytes) variant += 1;
    log(`capture stopped (${why}) - restarting`);
    setTimeout(startPipeline, 3000);
  };
  sc.on('exit', (code) => finish(`scrcpy exit ${code}`));
  ff.on('exit', (code) => finish(`ffmpeg exit ${code}`));
  sc.on('error', (e) => { log('scrcpy not runnable:', e.message); finish('scrcpy missing'); });
  ff.on('error', (e) => { log('ffmpeg not runnable:', e.message); finish('ffmpeg missing'); });

  pipeline = { sc, ff, startedAt: Date.now() };
  log(`capture running (pid ${sc.pid} -> ffmpeg ${ff.pid})`);
}

function append(chunk) {
  bytes += chunk.length;
  lastDataAt = Date.now();
  ring = ring.length ? Buffer.concat([ring, chunk]) : chunk;
  if (ring.length > MAX_RING) {
    let cut = ring.length - MAX_RING;
    // Join a late listener on an MP3 frame header, never mid-frame.
    while (cut < ring.length - 1 && !(ring[cut] === 0xff && (ring[cut + 1] & 0xe0) === 0xe0)) cut += 1;
    ring = ring.subarray(cut);
  }
  for (const res of clients) {
    try { res.write(chunk); } catch { clients.delete(res); }
  }
}

const server = http.createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];

  if (path === '/health') {
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    return res.end(JSON.stringify({
      ok: true,
      audio: true,
      listeners: clients.size,
      bytes,
      lastDataSecondsAgo: lastDataAt ? Math.round((Date.now() - lastDataAt) / 1000) : null,
    }));
  }

  if (path === '/audio.mp3' || path === '/audio') {
    res.writeHead(200, {
      'content-type': 'audio/mpeg',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    });
    if (!pipeline) startPipeline();
    if (ring.length) {
      try { res.write(ring); } catch {}
    }
    clients.add(res);
    log(`listener joined (${clients.size} now)`);
    const drop = () => { clients.delete(res); };
    req.on('close', drop);
    res.on('close', drop);
    res.on('error', drop);
    return;
  }

  res.statusCode = 404;
  res.end('not found');
});

server.listen(PORT, '0.0.0.0', () => log(`listening on ${PORT} (stream at /audio.mp3)`));
server.on('error', (e) => {
  log('failed to bind:', e.message);
  process.exit(1);
});

// Nothing listens for minutes at a time (the launcher is open): say so in the
// log, so a silent session is easy to tell apart from a broken one.
setInterval(() => {
  if (!bytes) return;
  log(`status: ${clients.size} listener(s), ${(bytes / 1024).toFixed(0)} KB sent, last data ${Math.round((Date.now() - lastDataAt) / 1000)}s ago`);
}, 120000).unref();
