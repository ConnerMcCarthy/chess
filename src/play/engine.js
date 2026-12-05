// Fairy-Stockfish (threaded WebAssembly) for the analysis board. The engine files are Hill Lab's
// (/hill/engine/, GPL-3.0, see hill/THIRD_PARTY.md); the site's COOP/COEP headers make the page
// cross-origin isolated, which threaded WASM needs. Based on Hill Lab's KothEngine, but live: a new position
// stops the current search and starts the next one.

// The public build (chesseffects.app) has no Hill Lab: build.mjs copies the engine files to /engine/ there.
const SCRIPT = __PUBLIC__ ? '/engine/stockfish.js' : '/hill/engine/stockfish.js';
const UCI_VARIANT = { standard: 'chess', chess960: 'chess', kingOfTheHill: 'kingofthehill' };

let scriptLoad = null;
function loadScript() {
  if (typeof window.Stockfish === 'function') return Promise.resolve();
  scriptLoad ||= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = SCRIPT;
    s.onload = () => (typeof window.Stockfish === 'function' ? ok() : fail(new Error('Engine script loaded but Stockfish is missing.')));
    s.onerror = () => { scriptLoad = null; fail(new Error(`Could not load the engine (${SCRIPT}).`)); };
    document.head.appendChild(s);
  });
  return scriptLoad;
}

export class Engine {
  constructor() {
    const cores = navigator.hardwareConcurrency || 2, mem = navigator.deviceMemory || 4;
    this.threads = Math.min(8, Math.max(1, cores - 1));   // leave a core for the page (and OBS)
    this.hash = mem >= 8 ? 256 : mem >= 4 ? 128 : 64;
    this.sf = null;
    this.ready = null;
    this.running = null;     // job being searched
    this.pending = null;     // job waiting for the current search to stop
    this.listeners = [];
    this.variant = null;
  }

  get label() { return `Fairy-Stockfish · ${this.threads} threads · ${this.hash} MB`; }

  init() {
    this.ready ||= (async () => {
      if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') throw new Error('This page isn\'t cross-origin isolated, so the engine can\'t start.');
      await loadScript();
      this.sf = await window.Stockfish();
      this.sf.addMessageListener((line) => this.onLine(String(line)));
      this.send('uci');
      await this.waitFor((l) => l === 'uciok');
      this.send(`setoption name Threads value ${this.threads}`);
      this.send(`setoption name Hash value ${this.hash}`);
      this.send('setoption name UCI_AnalyseMode value true');
      this.send('isready');
      await this.waitFor((l) => l === 'readyok');
    })().catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }

  send(cmd) { this.sf?.postMessage(cmd); }

  waitFor(pred, ms = 20000) {
    return new Promise((ok, fail) => {
      const l = (line) => { if (pred(line)) { clearTimeout(timer); this.listeners = this.listeners.filter((x) => x !== l); ok(line); } };
      const timer = setTimeout(() => { this.listeners = this.listeners.filter((x) => x !== l); fail(new Error('The engine did not respond.')); }, ms);
      this.listeners.push(l);
    });
  }

  onLine(line) {
    for (const l of [...this.listeners]) l(line);
    const job = this.running;
    if (!job) return;
    if (line.startsWith('bestmove')) {
      this.running = null;
      if (this.pending) this.start();
      else job.onDone?.();
      return;
    }
    if (this.pending || !line.startsWith('info ') || !line.includes(' pv ')) return;
    const info = parseInfo(line, job.fen);
    if (info) job.onInfo(info);
  }

  // job: { fen, variant, multiPv, depth, onInfo(info), onDone() }
  async analyze(job) {
    await this.init();
    this.pending = job;
    if (this.running) this.send('stop');   // its bestmove starts the pending job
    else this.start();
  }

  start() {
    const job = this.pending;
    this.pending = null;
    if (!job) return;
    this.running = job;
    if (this.variant !== job.variant) {
      this.send(`setoption name UCI_Variant value ${UCI_VARIANT[job.variant] || 'chess'}`);
      this.send(`setoption name UCI_Chess960 value ${job.variant === 'chess960'}`);
      this.variant = job.variant;
    }
    this.send(`setoption name MultiPV value ${job.multiPv || 3}`);
    this.send(`position fen ${job.fen}`);
    this.send(`go depth ${job.depth || 24}`);
  }

  stop() {
    this.pending = null;
    if (this.running) this.send('stop');
  }
}

// "info depth 18 ... multipv 2 score cp -34 ... pv e2e4 e7e5" -> { depth, multiPv, cp|mate (White's view), pv }
function parseInfo(line, fen) {
  const depth = Number(line.match(/\bdepth (\d+)/)?.[1]);
  const multiPv = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
  const score = line.match(/\bscore (cp|mate) (-?\d+)/);
  const pv = line.split(' pv ')[1]?.trim().split(/\s+/) || [];
  if (!depth || !score || !pv.length) return null;
  const sign = fen.split(' ')[1] === 'b' ? -1 : 1;
  const v = Number(score[2]) * sign;
  return { depth, multiPv, pv, ...(score[1] === 'cp' ? { cp: v } : { mate: v }) };
}

// One engine for the whole page (it's big): the analysis board, and the quick checks in judge.js.
let shared = null;
export const sharedEngine = () => (shared ||= new Engine());
