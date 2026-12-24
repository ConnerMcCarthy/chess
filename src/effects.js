// Canvas effects engine. Everything is drawn in CSS pixels of the overlay page.
import { squareToCell } from './events.js';

const PALETTE = {
  w: { main: '#ffd36b', glow: 'rgba(255, 196, 80, ', alt: '#fff3c4' },   // warm gold for white
  b: { main: '#9b7bff', glow: 'rgba(130, 100, 255, ', alt: '#5ee7ff' },  // violet/cyan for black
  red: 'rgba(255, 40, 60, ',
};
// Pre-rendered glow dots: far cheaper than shadowBlur on every particle.
const spriteCache = new Map();
function glowSprite(color) {
  let c = spriteCache.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.18, color);
  grad.addColorStop(0.45, color + '55');
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  spriteCache.set(color, c);
  return c;
}

// Fake glow without shadowBlur: wide faint stroke, medium stroke, then a sharp core.
function glowStroke(ctx, width, alpha) {
  const lw = ctx.lineWidth = width;
  ctx.globalAlpha = alpha * 0.18; ctx.lineWidth = lw * 5; ctx.stroke();
  ctx.globalAlpha = alpha * 0.4; ctx.lineWidth = lw * 2.2; ctx.stroke();
  ctx.globalAlpha = alpha; ctx.lineWidth = lw; ctx.stroke();
}

// Piece images (the play site's chosen set, cburnett by default), loaded once. Drawn only once loaded; effects
// skip them until then.
const pieceCache = new Map();
let pieceSetName = 'cburnett';
export function setPieceSet(name) { pieceSetName = name; }
function pieceImage(color, type) {
  const key = color + type.toUpperCase();
  let img = pieceCache.get(pieceSetName + key);
  if (!img) {
    img = new Image();
    img.src = `/assets/pieces/${pieceSetName}/${key}.svg`;
    pieceCache.set(pieceSetName + key, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

// Banner text rendered once (with its blur) to an offscreen canvas, then just scaled each frame.
const bannerCache = new Map();
function bannerSprite(text, color, px) {
  px = Math.max(1, px);   // a banner still up when its board goes away: too small to see, but not an empty canvas
  const key = text + color + px;
  let c = bannerCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = `900 ${px}px "Segoe UI", system-ui, sans-serif`;
  g.font = font;
  const pad = px;
  c.width = Math.ceil(g.measureText(text).width + pad * 2);
  c.height = Math.ceil(px * 1.4 + pad * 2);
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  const mid = [c.width / 2, c.height / 2];
  g.shadowColor = color; g.shadowBlur = px * 0.45;
  g.fillStyle = color; g.fillText(text, ...mid);
  // A dark edge and shadow under the letters, so pale text still reads on light squares.
  g.shadowColor = 'rgba(8, 11, 20, 0.9)'; g.shadowBlur = px * 0.22;
  g.lineJoin = 'round'; g.lineWidth = Math.max(2, px * 0.13); g.strokeStyle = 'rgba(8, 11, 20, 0.88)';
  g.strokeText(text, ...mid);
  g.shadowBlur = 0;
  g.fillStyle = color; g.fillText(text, ...mid);
  g.globalAlpha = 0.55; g.fillStyle = '#ffffff'; g.fillText(text, ...mid);
  bannerCache.set(key, c);
  return c;
}

// Banners from the same move stack (newest on top, at most three). Some say the same thing twice: showing the key
// hides the ones listed.
const STACK_MS = 200, STACK_MAX = 3;
const HIDES = { 'QUEEN TRADE!': ['FORK!'], 'QUEEN SAC!!': ['QUEEN DOWN'], "ALEKHINE'S GUN!": ['ROOKS DOUBLED!'], 'ZUGZWANG!': ['FROZEN PAWNS!'] };

const PIECE_WEIGHT = { p: 1, n: 1.6, b: 1.6, r: 2.2, q: 3.2, k: 3.5 };

export class Effects {
  constructor(canvas, getBoard, getOrientation) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.getBoard = getBoard;          // () => {x, y, size}
    this.getOrientation = getOrientation;
    this.items = [];                   // active effects: {update(dt,t) -> alive, draw(ctx,t)}
    this.shake = 0;
    this.lowTime = 0;                  // 0..1 intensity of the low-clock heartbeat
    this.maxFps = 0;                   // 0: every display frame; the stream page sets 30 (ffmpeg captures 30)
    this.resize();
    addEventListener('resize', () => this.resize());
    // A hidden tab gets no frames, so effects would pile up and all start at once on return: add() skips them while
    // hidden, and this drops whatever was running (and any shake built up) when the tab is hidden or shown.
    document.addEventListener('visibilitychange', () => this.clear());
    let last = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      if (this.maxFps && now - last < 1000 / this.maxFps - 4) return;   // the 4 ms: don't miss every other frame
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.frame(dt, now / 1000);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const dpr = devicePixelRatio || 1;
    this.w = innerWidth; this.h = innerHeight;
    this.canvas.width = this.w * dpr; this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Centre of a square in page pixels.
  center(square) {
    const { x, y, size } = this.getBoard();
    const { col, row } = squareToCell(square, this.getOrientation());
    const s = size / 8;
    return { x: x + (col + 0.5) * s, y: y + (row + 0.5) * s, s };
  }

  add(item) { if (!document.hidden) this.items.push(item); }

  // Stop every running effect (e.g. when the board jumps to another position). Timed follow-ups still queued
  // with setTimeout are short and harmless.
  clear() { this.items = []; this.shake = 0; this.batch = null; }

  frame(dt, t) {
    const ctx = this.ctx;
    // Idle (nothing to draw, canvas already clear): skip the frame. Clearing an empty canvas still makes the
    // browser redraw the whole screen, about a third of the stream server's Chrome CPU.
    if (!this.items.length && this.shake <= 0 && !(this.lowTime > 0)) { if (this.idleClean) return; this.idleClean = true; }
    else this.idleClean = false;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.restore();

    ctx.save();
    if (this.shake > 0) {
      const m = this.shake * 14;
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
      this.shake = Math.max(0, this.shake - dt * 2.2);
    }
    if (this.lowTime > 0) this.drawLowTime(ctx, t);
    ctx.globalCompositeOperation = 'lighter';
    this.items = this.items.filter((it) => it.update(dt, t) !== false);
    for (const it of this.items) { ctx.save(); it.draw(ctx, t); ctx.restore(); }
    ctx.restore();
  }

  // ---------- building blocks ----------

  burst(px, py, { count = 40, speed = 380, colors, life = 0.9, size = 4, gravity = 600, spread = Math.PI * 2, angle = 0 }) {
    const parts = [];
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = speed * (0.35 + Math.random() * 0.75);
      parts.push({
        x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: life * (0.6 + Math.random() * 0.6), age: 0,
        r: size * (0.5 + Math.random()), c: colors[i % colors.length],
      });
    }
    this.add({
      update(dt) {
        let alive = false;
        for (const p of parts) {
          p.age += dt; if (p.age >= p.life) continue;
          alive = true;
          p.vx *= 1 - dt * 1.8; p.vy = p.vy * (1 - dt * 1.8) + gravity * dt;
          p.x += p.vx * dt; p.y += p.vy * dt;
        }
        return alive;
      },
      draw(ctx) {
        for (const p of parts) {
          if (p.age >= p.life) continue;
          const k = 1 - p.age / p.life;
          ctx.globalAlpha = k;
          const d = p.r * (0.4 + k * 0.6) * 5;
          ctx.drawImage(glowSprite(p.c), p.x - d / 2, p.y - d / 2, d, d);
        }
      },
    });
  }

  ring(px, py, { color, maxR, life = 0.7, width = 6, delay = 0 }) {
    let age = -delay;
    this.add({
      update(dt) { age += dt; return age < life; },
      draw(ctx) {
        if (age < 0) return;
        const k = age / life;
        const ease = 1 - Math.pow(1 - k, 3);
        ctx.strokeStyle = color;
        ctx.beginPath(); ctx.arc(px, py, Math.max(1, ease * maxR), 0, Math.PI * 2);
        glowStroke(ctx, width * (1 - k) + 1, 1 - k);
      },
    });
  }

  squareFlash(square, glow, life = 0.5) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const { x, y, s } = this.center(square);
        const k = 1 - age / life;
        const g = ctx.createRadialGradient(x, y, 0, x, y, s * 0.9);
        g.addColorStop(0, glow + (0.85 * k) + ')');
        g.addColorStop(1, glow + '0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - s, y - s, s * 2, s * 2);
      },
    });
  }

  trail(fromSq, toSq, glow, life = 0.6, width = 0.18) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const a = this.center(fromSq), b = this.center(toSq);
        const k = 1 - age / life;
        const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        g.addColorStop(0, glow + '0)');
        g.addColorStop(1, glow + (0.9 * k) + ')');
        ctx.strokeStyle = g; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        glowStroke(ctx, a.s * width * (0.5 + k * 0.5), 1);
      },
    });
  }

  // overY: where it sits (0..1 of the board's height) when drawn over the board; 0.5 = middle.
  // sub: a smaller line above the main text (e.g. "WHITE WINS" over "RESIGNED").
  banner(text, color, life = 2.6, { overY = 0.5, sub = null } = {}) {
    // Banners from one move share the space, stacked; a later move's banner replaces them all.
    const now = performance.now();
    if (!this.batch || now - this.batch.at > STACK_MS) this.batch = { at: now, list: [], life: 0 };
    const batch = this.batch, entry = { text, sub };
    if (batch.list.some((b) => HIDES[b.text]?.includes(text))) return;
    batch.list = batch.list.filter((b) => b.text !== text && !HIDES[text]?.includes(b.text));
    batch.list.push(entry);
    if (batch.list.length > STACK_MAX) batch.list.shift();   // events come least important first
    batch.life = Math.max(batch.life, life);                 // they leave together
    let age = 0;
    this.add({
      update: (dt) => { age += dt; life = batch.life; return age < life && this.batch === batch && batch.list.includes(entry); },
      draw: (ctx) => {
        const { x, y, size } = this.getBoard();
        // Where is there room? 9:16 layouts have space below the board, 16:9 layouts beside it.
        const below = this.h - (y + size), right = this.w - (x + size), left = x;
        let cx = x + size / 2, cy = y + size * overY, room = size;   // default: over the board
        if (this.bannerOverBoard) { /* play site: the space around the board holds the UI */ }
        else if (below > size * 0.18) { cy = y + size + below / 2; room = this.w; }
        else if (Math.max(left, right) > size * 0.3) {
          const onRight = right >= left;
          room = onRight ? right : left;
          cx = onRight ? x + size + right / 2 : left / 2;
        }
        const inK = Math.min(1, age / 0.25), outK = Math.min(1, (life - age) / 0.5);
        const img = bannerSprite(text, color, Math.round(size * 0.11));
        const fit = Math.min(1, (room * 0.92) / (img.width - size * 0.11 * 2));  // sprite has padding
        // Stacked: each banner gets a row, newest on top, all a bit smaller.
        const n = batch.list.length, k = n === 1 ? 1 : n === 2 ? 0.85 : 0.72;
        if (n > 1) {
          const rowH = (b) => size * (b.sub ? 0.2 : 0.14) * k;
          const rows = [...batch.list].reverse();
          let top = cy - rows.reduce((h, b) => h + rowH(b), 0) / 2;
          for (const b of rows) { if (b === entry) break; top += rowH(b); }
          cy = top + rowH(entry) / 2 + (sub ? size * 0.03 * k : 0);
        }
        const scale = (0.7 + 0.3 * (1 - Math.pow(1 - inK, 3))) * Math.min(fit, k);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(inK, outK);
        ctx.translate(cx, cy); ctx.scale(scale, scale);
        ctx.drawImage(img, -img.width / 2, -img.height / 2);
        if (sub) {
          const si = bannerSprite(sub, color, Math.round(size * 0.055));
          ctx.drawImage(si, -si.width / 2, -img.height * 0.36 - si.height * 0.62);
        }
      },
    });
  }

  // A wiggling tentacle from one square toward a point; `reach` 0..1 of the way. Tapers, with sucker dots.
  tentacle(fromSq, target, { color, life = 2.2, delay = 0, reach = 1, curl = 1, width = 0.2 }) {
    let age = -delay;
    const phase = Math.random() * Math.PI * 2;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        if (age < 0) return;
        const a = this.center(fromSq);
        const b = typeof target === 'string' ? this.center(target) : { x: a.x + target.dx * a.s, y: a.y + target.dy * a.s };
        const grow = Math.min(1, age / 0.45), fade = Math.min(1, (life - age) / 0.5);
        const ease = 1 - Math.pow(1 - grow, 3);
        const len0 = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        // start at the edge of the knight's square so the arms don't pile up over the piece
        const ox = a.x + ((b.x - a.x) / len0) * a.s * 0.38, oy = a.y + ((b.y - a.y) / len0) * a.s * 0.38;
        const dx = b.x - ox, dy = b.y - oy, len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const n = 22, pts = [];
        for (let i = 0; i <= n; i++) {
          const u = (i / n) * ease * reach;
          // wave travels down the arm; amplitude grows toward the tip, then the tip curls
          const wave = Math.sin(u * 9 - t * 7 + phase) * a.s * 0.16 * u * curl;
          const hook = Math.sin(u * Math.PI) * a.s * 0.35 * curl * Math.sin(phase);
          pts.push({ x: ox + dx * u + nx * (wave + hook), y: oy + dy * u + ny * (wave + hook), u });
        }
        ctx.lineCap = 'round';
        // soft glow (additive), then the arm itself painted solid so overlapping arms stay pink, not white
        for (let i = 0; i < n; i++) {
          const p = pts[i], q = pts[i + 1];
          ctx.strokeStyle = color; ctx.globalAlpha = 0.16 * fade;
          ctx.lineWidth = (a.s * width * (1 - p.u * 0.75) + 1) * 3.2;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
        for (let i = 0; i < n; i++) {
          const p = pts[i], q = pts[i + 1];
          ctx.strokeStyle = color; ctx.globalAlpha = 0.92 * fade;
          ctx.lineWidth = a.s * width * (1 - p.u * 0.75) + 1;
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        for (let i = 3; i < n; i += 3) {
          const p = pts[i];
          ctx.globalAlpha = 0.55 * fade;
          ctx.beginPath(); ctx.arc(p.x, p.y, a.s * 0.035 * (1 - p.u * 0.6), 0, Math.PI * 2); ctx.fill();
        }
      },
    });
  }

  // A bolt that shoots from one square to another, then glows and flickers.
  prong(fromSq, toSq, { color, life = 1.5, delay = 0 }) {
    let age = -delay;
    const seed = Math.random() * 100;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        if (age < 0) return;
        const a = this.center(fromSq), b = this.center(toSq);
        const shoot = Math.min(1, age / 0.22), fade = Math.min(1, (life - age) / 0.45);
        const ex = a.x + (b.x - a.x) * shoot, ey = a.y + (b.y - a.y) * shoot;
        const dx = ex - a.x, dy = ey - a.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
        ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y);
        const segs = 7;
        for (let i = 1; i < segs; i++) {
          const u = i / segs, j = Math.sin(seed + i * 12.9 + t * 30) * a.s * 0.09;
          ctx.lineTo(a.x + dx * u + nx * j, a.y + dy * u + ny * j);
        }
        ctx.lineTo(ex, ey);
        glowStroke(ctx, a.s * 0.06 + 1, fade);
        // arrowhead-ish spark at the tip
        ctx.globalAlpha = fade;
        const d = a.s * 0.9;
        ctx.drawImage(glowSprite(color), ex - d / 2, ey - d / 2, d, d);
      },
    });
  }

  // A pin: beam from the pinner through the pinned piece to the piece behind, plus a needle stuck in.
  pinBeam(fromSq, pinnedSq, behindSq, { color, life = 2 }) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const a = this.center(fromSq), p = this.center(pinnedSq), c = this.center(behindSq);
        const run = Math.min(1, age / 0.35), fade = Math.min(1, (life - age) / 0.5);
        const ex = a.x + (c.x - a.x) * run, ey = a.y + (c.y - a.y) * run;
        // beam with marching dashes
        ctx.strokeStyle = color; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey);
        glowStroke(ctx, a.s * 0.05 + 1, 0.55 * fade);
        ctx.setLineDash([a.s * 0.18, a.s * 0.14]); ctx.lineDashOffset = -t * a.s * 1.6;
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey);
        ctx.globalAlpha = 0.8 * fade; ctx.lineWidth = a.s * 0.035 + 1; ctx.stroke();
        ctx.setLineDash([]);
        if (run < 1) return;
        // needle: drops in from above-right, then sticks with a small wobble
        const jab = Math.min(1, (age - 0.35) / 0.18);
        const wob = jab < 1 ? 0 : Math.sin((age - 0.53) * 26) * Math.exp(-(age - 0.53) * 5) * 0.25;
        // stick it in across the beam, from whichever side points more upward
        const beam = Math.atan2(c.y - a.y, c.x - a.x);
        let side = beam - Math.PI / 2;
        if (Math.sin(side) > 0) side += Math.PI;
        const ang = side + wob;
        const L = p.s * 0.95, tipX = p.x, tipY = p.y;
        const off = (1 - jab) * p.s * 0.8;
        const hx = tipX + Math.cos(ang) * (L + off), hy = tipY + Math.sin(ang) * (L + off);
        const tx = tipX + Math.cos(ang) * off, ty = tipY + Math.sin(ang) * off;
        ctx.strokeStyle = '#e8eefc';
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy);
        glowStroke(ctx, p.s * 0.05 + 1, fade);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(hx, hy, p.s * 0.17, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.beginPath(); ctx.arc(hx - p.s * 0.04, hy - p.s * 0.04, p.s * 0.045, 0, Math.PI * 2); ctx.fill();
        if (jab >= 1 && age < 0.75) {
          ctx.globalCompositeOperation = 'lighter';
          const k = 1 - (age - 0.53) / 0.22, d = p.s * 1.4 * (1.2 - k);
          ctx.globalAlpha = Math.max(0, k);
          ctx.drawImage(glowSprite(color), tipX - d / 2, tipY - d / 2, d, d);
        }
      },
    });
  }

  // Skewer: a spear thrusts from the attacker through the front piece into the one behind.
  spear(fromSq, frontSq, behindSq, { color, life = 1.9 }) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const a = this.center(fromSq), c = this.center(behindSq);
        const thrust = Math.min(1, age / 0.3), fade = Math.min(1, (life - age) / 0.5);
        const e = 1 - Math.pow(1 - thrust, 4);
        const ex = a.x + (c.x - a.x) * e, ey = a.y + (c.y - a.y) * e;
        const ang = Math.atan2(c.y - a.y, c.x - a.x);
        ctx.strokeStyle = color; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey);
        glowStroke(ctx, a.s * 0.07 + 1, fade);
        // spear head
        const h = a.s * 0.42, w = a.s * 0.17;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(ang) * h * 0.55, ey + Math.sin(ang) * h * 0.55);
        ctx.lineTo(ex - Math.cos(ang) * h * 0.45 + Math.cos(ang + Math.PI / 2) * w, ey - Math.sin(ang) * h * 0.45 + Math.sin(ang + Math.PI / 2) * w);
        ctx.lineTo(ex - Math.cos(ang) * h * 0.2, ey - Math.sin(ang) * h * 0.2);
        ctx.lineTo(ex - Math.cos(ang) * h * 0.45 - Math.cos(ang + Math.PI / 2) * w, ey - Math.sin(ang) * h * 0.45 - Math.sin(ang + Math.PI / 2) * w);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
      },
    });
  }

  // Discovered attack: a gate slides open on the vacated square, then a laser from the uncovered piece.
  gate(square, color, life = 0.7) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.35), fade = Math.min(1, (life - age) / 0.3);
        const open = (1 - Math.pow(1 - k, 3)) * s * 0.55;
        ctx.fillStyle = color; ctx.globalAlpha = 0.55 * fade;
        ctx.fillRect(x - s / 2 - open, y - s / 2, s / 2, s);
        ctx.fillRect(x + open, y - s / 2, s / 2, s);
        ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.9 * fade;
        ctx.beginPath(); ctx.moveTo(x - open, y - s / 2); ctx.lineTo(x - open, y + s / 2); ctx.moveTo(x + open, y - s / 2); ctx.lineTo(x + open, y + s / 2);
        glowStroke(ctx, 2, fade);
      },
    });
  }

  laser(fromSq, toSq, { color, life = 1.4, delay = 0, width = 0.08 }) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        if (age < 0) return;
        const a = this.center(fromSq), b = this.center(toSq);
        const k = Math.min(1, age / 0.15), fade = Math.min(1, (life - age) / 0.4);
        const ex = a.x + (b.x - a.x) * k, ey = a.y + (b.y - a.y) * k;
        const flick = 0.85 + Math.sin(t * 60) * 0.15;
        ctx.strokeStyle = color; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey);
        glowStroke(ctx, a.s * width * flick + 1, fade);
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ex, ey);
        ctx.globalAlpha = 0.8 * fade; ctx.lineWidth = a.s * width * 0.3 + 1; ctx.stroke();
        const d = a.s * 1.1;
        ctx.globalAlpha = fade;
        ctx.drawImage(glowSprite(color), ex - d / 2, ey - d / 2, d, d);
      },
    });
  }

  // Smothered mate: the knight leaps in on a high arc, leaving a glowing trail, and lands with a flash.
  knightLeap(fromSq, toSq, { color, life = 1.1 } = {}) {
    let age = 0;
    const fly = 0.32;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const a = this.center(fromSq), b = this.center(toSq);
        const k = Math.min(1, age / fly), fade = Math.min(1, (life - age) / 0.5);
        const lift = Math.hypot(b.x - a.x, b.y - a.y) * 0.6 + a.s * 0.5;
        const at = (u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u - Math.sin(u * Math.PI) * lift });
        ctx.strokeStyle = color; ctx.lineCap = 'round';
        ctx.beginPath();
        const p0 = at(0); ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i <= 24; i++) { const p = at((i / 24) * k); ctx.lineTo(p.x, p.y); }
        glowStroke(ctx, a.s * 0.05 + 1, fade);
        const tip = at(k), d = a.s * (k < 1 ? 0.9 : 0.9 + Math.min(1, (age - fly) / 0.25) * 1.2);
        ctx.globalAlpha = k < 1 ? 1 : Math.max(0, 1 - (age - fly) / 0.4);
        ctx.drawImage(glowSprite(color), tip.x - d / 2, tip.y - d / 2, d, d);
      },
    });
  }

  // Smothered mate: stone walls slam down onto the king's own pieces, boxing him in.
  bricks(square, { delay = 0, life = 2.6 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.18), fade = Math.min(1, (life - age) / 0.5);
        const scale = 1.5 - 0.5 * (k * k), half = (s / 2) * scale * 0.96;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.5 * k * fade;
        ctx.fillStyle = '#6e7890';
        ctx.fillRect(x - half, y - half, half * 2, half * 2);
        // brick courses: four rows, offset every other row
        ctx.globalAlpha = 0.85 * k * fade;
        ctx.strokeStyle = '#2b3140'; ctx.lineWidth = Math.max(1, s * 0.025);
        ctx.beginPath();
        for (let row = 0; row < 4; row++) {
          const y0 = y - half + (row / 4) * half * 2, y1 = y0 + half / 2;
          if (row) { ctx.moveTo(x - half, y0); ctx.lineTo(x + half, y0); }
          for (let c = row % 2 ? 0.25 : 0.5; c < 1; c += 0.5) { const bx = x - half + c * half * 2; ctx.moveTo(bx, y0); ctx.lineTo(bx, y1); }
        }
        ctx.rect(x - half, y - half, half * 2, half * 2);
        ctx.stroke();
        // dust puff when it lands
        if (age > 0.18 && age < 0.6) {
          ctx.globalCompositeOperation = 'lighter';
          const u = (age - 0.18) / 0.42, d = s * (1 + u * 0.8);
          ctx.globalAlpha = (1 - u) * 0.5;
          ctx.drawImage(glowSprite('#c9d2e3'), x - d / 2, y + half - d / 2, d, d);
        }
      },
    });
  }

  // Smothered mate: the board darkens around the king, leaving a closing circle of light on him.
  iris(square, { delay = 0, life = 3 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        if (age < 0) return;
        const { x: bx, y: by, size } = this.getBoard();
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.9), fade = Math.min(1, (life - age) / 0.6);
        const ease = 1 - Math.pow(1 - k, 3);
        const r = size * 1.2 - (size * 1.2 - s * 0.85) * ease;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.62 * fade * Math.min(1, age / 0.3);
        ctx.fillStyle = '#05070c';
        ctx.beginPath();
        ctx.rect(bx, by, size, size);
        ctx.arc(x, y, r, 0, Math.PI * 2, true);
        ctx.fill('evenodd');
        ctx.globalAlpha = 0.7 * fade;
        ctx.strokeStyle = '#c9d2e3';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
        glowStroke(ctx, 2, 0.6 * fade);
      },
    });
  }

  // King of the Hill: the four centre squares rise as a glowing stepped hill.
  hillRise(winGlow, { life = 3.2 } = {}) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const a = this.center('d4'), b = this.center('e5');
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, s = a.s;
        const fade = Math.min(1, (life - age) / 0.6);
        for (let i = 0; i < 4; i++) {
          // tiers rise one after another, widest first
          const k = Math.min(1, Math.max(0, (age - i * 0.12) / 0.35));
          if (!k) continue;
          const half = s * (1.25 - i * 0.28), lift = (1 - Math.pow(1 - k, 3)) * s * 0.12 * i;
          ctx.fillStyle = winGlow + (0.05 + i * 0.025) * fade * k + ')';
          ctx.fillRect(cx - half, cy - half - lift, half * 2, half * 2);
          ctx.strokeStyle = '#ffd36b';
          ctx.beginPath(); ctx.rect(cx - half, cy - half - lift, half * 2, half * 2);
          glowStroke(ctx, 2.5 + Math.sin(t * 8 + i) * 0.8, fade * k);
        }
      },
    });
  }

  // King of the Hill: slowly turning rays of light behind the king.
  rays(square, { color = 'rgba(255, 211, 107, ', life = 3.2, count = 12 } = {}) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const { x, y, s } = this.center(square);
        const fade = Math.min(1, age / 0.4, (life - age) / 0.7);
        const R = s * 3.2, spin = age * 0.5;
        const g = ctx.createRadialGradient(x, y, s * 0.3, x, y, R);
        g.addColorStop(0, color + 0.3 * fade + ')');
        g.addColorStop(1, color + '0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const a0 = spin + (i / count) * Math.PI * 2, w = (Math.PI / count) * 0.55;
          ctx.moveTo(x, y);
          ctx.arc(x, y, R, a0 - w, a0 + w);
          ctx.closePath();
        }
        ctx.fill();
      },
    });
  }

  // King of the Hill: a flag in the winner's colour is planted next to the king and waves.
  flag(square, { color, emblem = '#ffd36b', delay = 0.35, life = 3.2 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.22), fade = Math.min(1, (life - age) / 0.5);
        const baseX = x + s * 0.42, baseY = y + s * 0.42;
        const drop = (1 - k * k) * s * 1.5;
        const top = baseY - s * 1.25 - drop, bottom = baseY - drop;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.strokeStyle = '#3a2400'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, s * 0.05);
        ctx.beginPath(); ctx.moveTo(baseX, bottom); ctx.lineTo(baseX, top); ctx.stroke();
        ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = Math.max(1, s * 0.02);
        ctx.beginPath(); ctx.moveTo(baseX, bottom); ctx.lineTo(baseX, top); ctx.stroke();
        // waving cloth: top and bottom edges follow a travelling wave
        const fw = s * 0.62, fh = s * 0.38, n = 12;
        const wave = (u) => Math.sin(u * 5 - t * 7) * s * 0.05 * u;
        ctx.beginPath();
        for (let i = 0; i <= n; i++) { const u = i / n; ctx.lineTo(baseX + u * fw, top + wave(u)); }
        for (let i = n; i >= 0; i--) { const u = i / n; ctx.lineTo(baseX + u * fw, top + fh + wave(u)); }
        ctx.closePath();
        ctx.fillStyle = color; ctx.fill();
        ctx.strokeStyle = '#3a2400'; ctx.lineWidth = Math.max(1, s * 0.02); ctx.stroke();
        // a five-pointed star on the cloth, riding the wave
        const sx = baseX + fw * 0.5, sy = top + fh / 2 + wave(0.5), R = fh * 0.32;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? R * 0.45 : R; ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r); }
        ctx.closePath(); ctx.fillStyle = emblem; ctx.fill();
        ctx.lineWidth = Math.max(1, s * 0.012); ctx.stroke();
        ctx.fillStyle = '#ffd36b';
        ctx.beginPath(); ctx.arc(baseX, top, s * 0.05, 0, Math.PI * 2); ctx.fill();
      },
    });
    // dust where the pole lands
    setTimeout(() => {
      const { x, y, s } = this.center(square);
      this.burst(x + s * 0.42, y + s * 0.42, { count: 24, speed: 180, colors: ['#ffd36b', '#fff3c4'], gravity: 300, life: 0.6, size: 3, angle: -Math.PI / 2, spread: Math.PI });
    }, (delay + 0.22) * 1000);
  }

  // A firework: a rocket climbs from (x, y0) to (x, y1) and bursts.
  rocket(x, y0, y1, colors, delay = 0) {
    let age = -delay;
    const climb = 0.55;
    this.add({
      update: (dt) => { age += dt; return age < climb; },
      draw: (ctx) => {
        if (age < 0) return;
        const k = age / climb, ease = 1 - Math.pow(1 - k, 2);
        const yy = y0 + (y1 - y0) * ease;
        ctx.strokeStyle = colors[0]; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, yy); ctx.lineTo(x, yy + 40 * (1 - k) + 10);
        glowStroke(ctx, 2, 1);
        const d = 18;
        ctx.drawImage(glowSprite('#ffffff'), x - d / 2, yy - d / 2, d, d);
      },
    });
    setTimeout(() => {
      this.burst(x, y1, { count: 80, speed: 420, colors, gravity: 220, life: 1.3, size: 4 });
      this.ring(x, y1, { color: colors[0], maxR: 70, life: 0.5, width: 4 });
    }, (delay + climb) * 1000);
  }

  // Castling lost: a little castle tower above the square cracks, then crumbles into falling bricks.
  crumble(square, { life = 2 } = {}) {
    const crack = 0.45;
    let age = 0, bricks = null;
    const stone = ['#c9d2e3', '#9aa6bb', '#6e7890'];
    this.add({
      update: (dt) => {
        age += dt;
        if (bricks) for (const b of bricks) { b.vy += 1400 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt; }
        return age < life;
      },
      draw: (ctx) => {
        const { x, y, s } = this.center(square);
        const w = s * 0.66, h = s * 0.6, left = x - w / 2, base = y + s * 0.36, top = base - h;
        ctx.globalCompositeOperation = 'source-over';
        if (age < crack) {
          // tower pops up, wobbles, and a crack runs down it
          const pop = Math.min(1, age / 0.12), wob = Math.sin(age * 60) * (age > 0.25 ? s * 0.012 : 0);
          ctx.globalAlpha = pop;
          ctx.translate(wob, 0);
          ctx.fillStyle = '#9aa6bb'; ctx.strokeStyle = '#2b3140'; ctx.lineWidth = Math.max(1, s * 0.02);
          ctx.beginPath();
          ctx.moveTo(left, base); ctx.lineTo(left, top);
          for (let i = 0; i < 5; i++) { const mx = left + (i / 5) * w; ctx.lineTo(mx, i % 2 ? top : top - h * 0.18); ctx.lineTo(mx + w / 5, i % 2 ? top : top - h * 0.18); }
          ctx.lineTo(left + w, base); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#2b3140';
          ctx.beginPath(); ctx.arc(x, base, w * 0.16, Math.PI, 0); ctx.lineTo(x + w * 0.16, base); ctx.fill();   // doorway
          const c = Math.max(0, (age - 0.2) / 0.25);
          if (c > 0) {
            ctx.strokeStyle = '#ff3048'; ctx.lineWidth = Math.max(1.5, s * 0.025);
            ctx.beginPath(); ctx.moveTo(x + w * 0.05, top - h * 0.1);
            const pts = [[-0.08, 0.25], [0.1, 0.5], [-0.05, 0.75], [0.06, 1]];
            for (const [dx, dy] of pts.slice(0, Math.ceil(c * pts.length))) ctx.lineTo(x + dx * w, top + dy * h);
            ctx.stroke();
          }
          return;
        }
        if (!bricks) {
          bricks = [];
          for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
            bricks.push({ x: left + (c + 0.5) * (w / 3), y: top + (r + 0.5) * (h / 4), vx: (c - 1) * s * 1.6 + (Math.random() - 0.5) * s, vy: -s * (1 + Math.random() * 1.5), rot: 0, vr: (Math.random() - 0.5) * 12, col: stone[(r + c) % 3] });
          }
          this.burst(x, y - s * 0.35, { count: 30, speed: 200, colors: ['#c9d2e3', '#ffffff'], gravity: 200, life: 0.7, size: 4 });
        }
        const fade = Math.min(1, (life - age) / 0.6);
        ctx.globalAlpha = fade;
        for (const b of bricks) {
          ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot);
          ctx.fillStyle = b.col; ctx.fillRect(-w / 7, -h / 10, w / 3.5, h / 5);
          ctx.strokeStyle = '#2b3140'; ctx.lineWidth = 1; ctx.strokeRect(-w / 7, -h / 10, w / 3.5, h / 5);
          ctx.restore();
        }
      },
    });
  }

  // Underpromotion: a ghost queen rises over the square, is crossed out and shatters; then the piece really chosen
  // spins in large and settles on the square.
  underpromote(square, color, piece, { life = 2.2 } = {}) {
    let age = 0, shattered = false;
    pieceImage(color, 'q'); pieceImage(color, piece);   // start loading
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const { x, y, s } = this.center(square);
        ctx.globalCompositeOperation = 'source-over';
        // 0 – 0.6s: the queen that wasn't
        if (age < 0.6) {
          const rise = Math.min(1, age / 0.25), q = pieceImage(color, 'q');
          const qy = y - s * 0.9 * rise, size = s * 1.1;
          ctx.globalAlpha = 0.55 * rise;
          if (q) ctx.drawImage(q, x - size / 2, qy - size / 2, size, size);
          if (age > 0.28) {
            const k = Math.min(1, (age - 0.28) / 0.12), d = s * 0.42;
            ctx.globalAlpha = 1; ctx.strokeStyle = '#ff3048'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(3, s * 0.08);
            ctx.beginPath(); ctx.moveTo(x - d, qy - d); ctx.lineTo(x - d + 2 * d * k, qy - d + 2 * d * k);
            if (k === 1) { ctx.moveTo(x + d, qy - d); ctx.lineTo(x - d, qy + d); }
            ctx.stroke();
          }
          return;
        }
        if (!shattered) {
          shattered = true;
          this.burst(x, y - s * 0.9, { count: 50, speed: 320, colors: ['#ffffff', '#c9d2e3', '#ff3048'], gravity: 500, life: 0.9, size: 4 });
        }
        // 0.6s on: the chosen piece spins in big and shrinks onto its square, over a teal swirl
        const k = Math.min(1, (age - 0.6) / 0.55), ease = 1 - Math.pow(1 - k, 3), fade = Math.min(1, (life - age) / 0.5);
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#5ee7ff';
        for (let i = 0; i < 3; i++) {
          const a0 = t * 6 + (i * Math.PI * 2) / 3, r = s * (0.95 - 0.3 * ease);
          ctx.beginPath(); ctx.arc(x, y, r, a0, a0 + Math.PI * 0.7);
          glowStroke(ctx, 3, 0.8 * fade);
        }
        const p = pieceImage(color, piece);
        if (p && k < 1) {
          ctx.globalCompositeOperation = 'source-over';
          const size = s * (2.2 - 1.2 * ease), spin = (1 - ease) * Math.PI * 2;
          ctx.globalAlpha = Math.min(1, (age - 0.6) / 0.15);
          ctx.save(); ctx.translate(x, y); ctx.scale(Math.cos(spin), 1);   // a flip, like a coin
          ctx.drawImage(p, -size / 2, -size / 2, size, size);
          ctx.restore();
        }
      },
    });
  }

  // Stalemate: the board freezes: a cold veil, frost crystals growing in from the edges, snow drifting down.
  freeze({ life = 3.6 } = {}) {
    let age = 0;
    // frost branches from random points on the board's edges, each with two side shoots (fractions of the board)
    const rnd = Math.random;
    const branches = Array.from({ length: 16 }, () => {
      const side = Math.floor(rnd() * 4), u = rnd();
      const start = [[u, 0], [1, u], [u, 1], [0, u]][side];
      const inward = [[0, 1], [-1, 0], [0, -1], [1, 0]][side];
      const ang = Math.atan2(inward[1], inward[0]) + (rnd() - 0.5) * 1.1, len = 0.12 + rnd() * 0.16;
      return { start, ang, len, shoots: [0.4 + rnd() * 0.2, 0.65 + rnd() * 0.2].map((at, i) => ({ at, ang: ang + (i ? 0.7 : -0.7), len: len * 0.4 })) };
    });
    const flakes = Array.from({ length: 70 }, () => ({ x: rnd(), y: -rnd() * 0.6, v: 0.1 + rnd() * 0.12, sway: rnd() * 6, r: 0.003 + rnd() * 0.005 }));
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const { x, y, size } = this.getBoard();
        const fade = Math.min(1, age / 0.6, (life - age) / 0.8);
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, size, size); ctx.clip();
        // cold veil, deeper at the edges
        ctx.globalCompositeOperation = 'source-over';
        const g = ctx.createRadialGradient(x + size / 2, y + size / 2, size * 0.2, x + size / 2, y + size / 2, size * 0.75);
        g.addColorStop(0, `rgba(40, 70, 110, ${0.18 * fade})`);
        g.addColorStop(1, `rgba(200, 230, 255, ${0.45 * fade})`);
        ctx.fillStyle = g; ctx.fillRect(x, y, size, size);
        // frost crystals
        const grow = Math.min(1, age / 1.2);
        ctx.strokeStyle = '#eaf6ff'; ctx.lineCap = 'round';
        ctx.globalAlpha = 0.85 * fade; ctx.lineWidth = Math.max(1, size * 0.003);
        ctx.beginPath();
        for (const b of branches) {
          const sx = x + b.start[0] * size, sy = y + b.start[1] * size, L = b.len * size * grow;
          ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(b.ang) * L, sy + Math.sin(b.ang) * L);
          for (const s of b.shoots) {
            if (grow < s.at) continue;
            const px = sx + Math.cos(b.ang) * b.len * size * s.at, py = sy + Math.sin(b.ang) * b.len * size * s.at;
            const l = s.len * size * Math.min(1, (grow - s.at) / (1 - s.at + 0.01));
            ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(s.ang) * l, py + Math.sin(s.ang) * l);
          }
        }
        ctx.stroke();
        // snow
        ctx.fillStyle = '#ffffff';
        for (const f of flakes) {
          const fy = f.y + f.v * age, fx = f.x + Math.sin(t * 1.5 + f.sway) * 0.012;
          if (fy < 0 || fy > 1) continue;
          ctx.globalAlpha = 0.8 * fade;
          ctx.beginPath(); ctx.arc(x + fx * size, y + fy * size, f.r * size, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      },
    });
  }

  // Stalemate: the king is sealed in a block of ice.
  iceBlock(square, { delay = 0.4, life = 3.2 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.35), fade = Math.min(1, (life - age) / 0.6);
        const half = s * 0.5 * (0.6 + 0.4 * (1 - Math.pow(1 - k, 3))), r = s * 0.1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.beginPath(); ctx.roundRect(x - half, y - half, half * 2, half * 2, r);
        ctx.fillStyle = 'rgba(170, 220, 255, 0.38)'; ctx.fill();
        ctx.strokeStyle = 'rgba(235, 248, 255, 0.95)'; ctx.lineWidth = Math.max(1.5, s * 0.03); ctx.stroke();
        // glints
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'; ctx.lineWidth = Math.max(1, s * 0.02);
        ctx.beginPath();
        ctx.moveTo(x - half * 0.7, y - half * 0.35); ctx.lineTo(x - half * 0.35, y - half * 0.7);
        ctx.moveTo(x - half * 0.7, y - half * 0.05); ctx.lineTo(x - half * 0.05, y - half * 0.7);
        ctx.stroke();
      },
    });
  }

  // Time out: a big hourglass on the board drains its last grains, the glass turns red, then it shatters.
  // onShatter fires at the moment it breaks (the board centre is passed in).
  hourglass({ life = 2.1, onShatter } = {}) {
    let age = 0, broke = false;
    const drainEnd = 1.35, shatterAt = 1.75;
    this.add({
      update: (dt) => {
        age += dt;
        if (!broke && age >= shatterAt) {
          broke = true;
          const { x, y, size } = this.getBoard();
          // after this frame: effects added while the list is being updated would be lost
          setTimeout(() => onShatter?.(x + size / 2, y + size / 2, size), 0);
        }
        return age < Math.min(life, shatterAt + 0.04);
      },
      draw: (ctx, t) => {
        const { x, y, size } = this.getBoard();
        const cx = x + size / 2, cy = y + size / 2;
        const H = size * 0.42, W = H * 0.62, capH = H * 0.075;
        const h = H / 2 - capH, w = W * 0.44, nw = W * 0.045;
        const inK = Math.min(1, age / 0.35);
        const pop = 1 + 1.7 * Math.pow(inK - 1, 3) + 0.7 * Math.pow(inK - 1, 2);   // ease-out with a little overshoot
        const drain = Math.min(1, Math.max(0, (age - 0.3) / (drainEnd - 0.3)));
        const empty = age >= drainEnd;
        // after the sand runs out: a red pulse and a shiver before it breaks
        const tense = Math.max(0, (age - drainEnd) / (shatterAt - drainEnd));
        const shiver = tense * size * 0.006;
        ctx.save();
        ctx.translate(cx + (Math.random() - 0.5) * shiver, cy + (Math.random() - 0.5) * shiver);
        ctx.scale(pop, pop);
        ctx.rotate(Math.sin(t * 40) * 0.01 * tense);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(1, inK * 1.5);
        // shadowy backing so it reads over any board colours
        const back = ctx.createRadialGradient(0, 0, 0, 0, 0, H * 0.8);
        back.addColorStop(0, 'rgba(10, 8, 20, 0.55)'); back.addColorStop(1, 'rgba(10, 8, 20, 0)');
        ctx.fillStyle = back; ctx.fillRect(-H, -H, H * 2, H * 2);
        const glass = () => {
          ctx.beginPath();
          ctx.moveTo(-w, -h);
          ctx.bezierCurveTo(-w, -h * 0.35, -nw, -h * 0.18, -nw, 0);
          ctx.bezierCurveTo(-nw, h * 0.18, -w, h * 0.35, -w, h);
          ctx.lineTo(w, h);
          ctx.bezierCurveTo(w, h * 0.35, nw, h * 0.18, nw, 0);
          ctx.bezierCurveTo(nw, -h * 0.18, w, -h * 0.35, w, -h);
          ctx.closePath();
        };
        // glass body
        glass();
        ctx.fillStyle = 'rgba(190, 225, 255, 0.16)'; ctx.fill();
        // sand, clipped to the glass
        ctx.save();
        glass(); ctx.clip();
        const sand = ctx.createLinearGradient(0, -h, 0, h);
        sand.addColorStop(0, '#ffe2a0'); sand.addColorStop(1, '#f0a13a');
        ctx.fillStyle = sand;
        const top = h * 0.62 * (1 - drain);               // depth of sand left in the top bulb, down to the neck
        if (top > 0.5) {
          ctx.beginPath();
          ctx.moveTo(-w, -top); ctx.quadraticCurveTo(0, -top + h * 0.12 * (1 - drain), w, -top);
          ctx.lineTo(w, 0); ctx.lineTo(-w, 0); ctx.closePath(); ctx.fill();
        }
        const fill = h * (0.3 + 0.32 * drain);            // bottom pile, with a mound in the middle
        ctx.beginPath();
        ctx.moveTo(-w, h); ctx.lineTo(-w, h - fill * 0.75);
        ctx.quadraticCurveTo(0, h - fill * 1.45, w, h - fill * 0.75);
        ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
        if (!empty && age > 0.25) {
          // falling stream with a few bright grains
          const surf = h - fill * 1.1;
          ctx.fillStyle = '#ffd98a';
          ctx.fillRect(-W * 0.012, 0, W * 0.024, surf);
          ctx.fillStyle = '#fff6dc';
          for (let i = 0; i < 6; i++) {
            const gy = ((t * 2.6 + i / 6) % 1) * surf;
            ctx.fillRect(-W * 0.014, gy, W * 0.028, W * 0.028);
          }
        }
        ctx.restore();
        // glass outline: white, turning red once the time is gone
        const red = empty ? 0.5 + 0.5 * Math.sin(t * 22) : 0;
        glass();
        ctx.strokeStyle = empty ? `rgba(255, ${Math.round(90 - 60 * red)}, 70, 1)` : 'rgba(235, 248, 255, 1)';
        ctx.lineJoin = 'round';
        glowStroke(ctx, Math.max(1.5, size * 0.005), 0.95);
        ctx.globalAlpha = 0.6;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'; ctx.lineWidth = Math.max(1, size * 0.003);
        ctx.beginPath(); ctx.moveTo(-w * 0.72, -h * 0.85); ctx.quadraticCurveTo(-w * 0.75, -h * 0.5, -w * 0.4, -h * 0.25); ctx.stroke();
        ctx.globalAlpha = Math.min(1, inK * 1.5);
        // frame: two gold caps and posts
        const gold = ctx.createLinearGradient(-W * 0.6, 0, W * 0.6, 0);
        gold.addColorStop(0, '#8a5a1c'); gold.addColorStop(0.45, '#ffd36b'); gold.addColorStop(1, '#8a5a1c');
        ctx.fillStyle = gold;
        for (const sy of [-1, 1]) {
          ctx.beginPath(); ctx.roundRect(-W * 0.58, sy * (H / 2) - (sy > 0 ? capH : 0), W * 1.16, capH, capH * 0.35); ctx.fill();
        }
        for (const sx of [-1, 1]) ctx.fillRect(sx * W * 0.53 - W * 0.025, -h, W * 0.05, h * 2);
        ctx.restore();
      },
    });
  }

  // Glass shards flying out from a point, spinning, falling.
  shards(px, py, size, { count = 26, life = 1.6, color = 'rgba(220, 240, 255, ' } = {}) {
    const parts = Array.from({ length: count }, () => {
      const a = Math.random() * Math.PI * 2, v = size * (0.35 + Math.random() * 0.9);
      const r = size * (0.012 + Math.random() * 0.03);
      return { x: px + Math.cos(a) * size * 0.05, y: py + Math.sin(a) * size * 0.12, vx: Math.cos(a) * v, vy: Math.sin(a) * v - size * 0.3,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14, pts: [0, 1, 2].map((i) => [Math.cos(i * 2.1 + Math.random()) * r, Math.sin(i * 2.1 + Math.random()) * r]) };
    });
    let age = 0;
    this.add({
      update: (dt) => {
        age += dt;
        for (const p of parts) { p.vy += size * 1.6 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.vx *= 1 - dt; }
        return age < life;
      },
      draw: (ctx) => {
        const k = 1 - age / life;
        ctx.globalCompositeOperation = 'source-over';
        for (const p of parts) {
          ctx.save();
          ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.beginPath(); ctx.moveTo(...p.pts[0]); ctx.lineTo(...p.pts[1]); ctx.lineTo(...p.pts[2]); ctx.closePath();
          ctx.globalAlpha = k;
          ctx.fillStyle = color + '0.35)'; ctx.fill();
          ctx.strokeStyle = color + '0.95)'; ctx.lineWidth = 1.2; ctx.stroke();
          ctx.restore();
        }
      },
    });
  }

  // Time out, on the flagged king: a clock whose hand races round and stops dead at twelve, then flashes red.
  stopwatch(square, { life = 2.6 } = {}) {
    let age = 0;
    const stopAt = 1.4;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const { x, y, s } = this.center(square);
        const inK = Math.min(1, age / 0.3), fade = Math.min(1, (life - age) / 0.5);
        const R = s * 0.46 * (0.6 + 0.4 * (1 - Math.pow(1 - inK, 3)));
        const stopped = age >= stopAt;
        const flash = stopped ? 0.5 + 0.5 * Math.cos((age - stopAt) * 18) : 0;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade * inK;
        // face
        ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2);
        ctx.fillStyle = stopped ? `rgba(${120 + 100 * flash}, 20, 30, 0.82)` : 'rgba(12, 14, 24, 0.82)'; ctx.fill();
        ctx.strokeStyle = stopped ? '#ff4a5a' : '#ffd36b';
        glowStroke(ctx, Math.max(1.5, s * 0.04), fade * inK);
        ctx.globalAlpha = fade * inK;
        // crown button
        ctx.fillStyle = stopped ? '#ff4a5a' : '#ffd36b';
        ctx.fillRect(x - s * 0.06, y - R - s * 0.11, s * 0.12, s * 0.09);
        // ticks
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'; ctx.lineCap = 'round';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2, big = i % 3 === 0;
          ctx.lineWidth = Math.max(1, s * (big ? 0.03 : 0.015));
          ctx.beginPath();
          ctx.moveTo(x + Math.sin(a) * R * (big ? 0.68 : 0.78), y - Math.cos(a) * R * (big ? 0.68 : 0.78));
          ctx.lineTo(x + Math.sin(a) * R * 0.88, y - Math.cos(a) * R * 0.88); ctx.stroke();
        }
        // hand: several fast turns that slow down and land exactly on twelve
        const k = Math.min(1, age / stopAt);
        const a = (1 - Math.pow(1 - k, 3)) * Math.PI * 2 * 4;
        ctx.strokeStyle = stopped ? '#ffffff' : '#ff6b5e'; ctx.lineWidth = Math.max(1.5, s * 0.035);
        ctx.beginPath(); ctx.moveTo(x - Math.sin(a) * R * 0.15, y + Math.cos(a) * R * 0.15);
        ctx.lineTo(x + Math.sin(a) * R * 0.8, y - Math.cos(a) * R * 0.8); ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y, s * 0.04, 0, Math.PI * 2); ctx.fill();
      },
    });
  }

  // Smothered mate: walls close in on the king's square.
  squeeze(square, color, life = 1.2) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.6), fade = Math.min(1, (life - age) / 0.4);
        const half = s * (1.6 - 1.05 * (1 - Math.pow(1 - k, 3)));
        ctx.strokeStyle = color;
        ctx.beginPath(); ctx.rect(x - half, y - half, half * 2, half * 2);
        glowStroke(ctx, 5, fade);
      },
    });
  }

  // Trapped queen: a cage drops over the square and slams shut.
  cage(square, color, { life = 2.2, delay = 0 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.28), fade = Math.min(1, (life - age) / 0.5);
        const bounce = k < 1 ? 1 - Math.pow(1 - k, 2) : 1 + Math.sin(Math.min(1, (age - 0.28) / 0.3) * Math.PI) * 0.06;
        const half = s * 0.5, top = y - half - s * 1.4 * (1 - bounce), bottom = top + s;
        ctx.strokeStyle = color; ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i <= 4; i++) { const bx = x - half + (i / 4) * s; ctx.moveTo(bx, top); ctx.lineTo(bx, bottom); }
        ctx.moveTo(x - half, top); ctx.lineTo(x + half, top);
        ctx.moveTo(x - half, bottom); ctx.lineTo(x + half, bottom);
        glowStroke(ctx, Math.max(3, s * 0.05), fade);
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = 0.7 * fade; ctx.lineWidth = Math.max(1, s * 0.015); ctx.stroke();
      },
    });
  }

  // An escape square that's covered: a red cross.
  cross(square, color, { life = 1.4, delay = 0 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square);
        const k = Math.min(1, age / 0.15), fade = Math.min(1, (life - age) / 0.4);
        const d = s * 0.28 * (1.4 - 0.4 * k);
        ctx.strokeStyle = color; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d);
        glowStroke(ctx, Math.max(3, s * 0.07), fade * k);
      },
    });
  }

  // Back-rank mate: a laser wall along the king's rank.
  rankWall(square, color, life = 2.6) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const a = this.center('a' + square[1]), h = this.center('h' + square[1]);
        const k = Math.min(1, age / 0.4), fade = Math.min(1, (life - age) / 0.6);
        const mid = (a.x + h.x) / 2, half = ((h.x - a.x) / 2 + a.s / 2) * k;
        for (const off of [-0.42, 0.42]) {
          const yy = a.y + off * a.s;
          ctx.strokeStyle = color;
          ctx.beginPath(); ctx.moveTo(mid - half, yy); ctx.lineTo(mid + half, yy);
          glowStroke(ctx, 4 + Math.sin(t * 20) * 1.5, fade);
        }
        ctx.fillStyle = color; ctx.globalAlpha = 0.18 * fade * (0.7 + Math.sin(t * 12) * 0.3);
        ctx.fillRect(mid - half, a.y - a.s / 2, half * 2, a.s);
      },
    });
  }

  // Pawn mate: a gold cone of light from the top of the board down onto the pawn, with a glow pool at its base.
  spotlight(square, { life = 3, color = 'rgba(255, 211, 107, ' } = {}) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        const { x, y, s } = this.center(square);
        const top = this.getBoard().y;
        const fade = Math.min(1, age / 0.35, (life - age) / 0.6) * (0.9 + Math.sin(t * 5) * 0.1);
        const topHalf = s * 0.18, baseHalf = s * 0.62, baseY = y + s * 0.35;
        const g = ctx.createLinearGradient(x, top, x, baseY);
        g.addColorStop(0, color + 0.08 * fade + ')');
        g.addColorStop(0.7, color + 0.3 * fade + ')');
        g.addColorStop(1, color + 0.42 * fade + ')');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x - topHalf, top); ctx.lineTo(x + topHalf, top);
        ctx.lineTo(x + baseHalf, baseY); ctx.lineTo(x - baseHalf, baseY);
        ctx.closePath(); ctx.fill();
        // pool of light at the pawn's feet
        ctx.save();
        ctx.translate(x, baseY); ctx.scale(1, 0.32);
        const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, baseHalf * 1.15);
        pool.addColorStop(0, color + 0.65 * fade + ')');
        pool.addColorStop(1, color + '0)');
        ctx.fillStyle = pool;
        ctx.beginPath(); ctx.arc(0, 0, baseHalf * 1.15, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      },
    });
  }

  // Pawn mate: a gold crown drops onto the pawn's head (lands at delay + 0.45s), bounces, then bobs gently.
  crown(square, { life = 3, delay = 0.5 } = {}) {
    let age = -delay;
    const fall = 0.45;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square);
        const restY = y - s * 0.52;                       // just above the pawn's head
        const startY = this.getBoard().y - s * 0.6;
        let cy;
        if (age < fall) { const k = age / fall; cy = startY + (restY - startY) * k * k; }   // eases in, like a drop
        else {
          const a = age - fall;
          const bounce = a < 0.3 ? -Math.sin((a / 0.3) * Math.PI) * s * 0.12 : 0;
          cy = restY + bounce + Math.sin(a * 3.2) * s * 0.03 * Math.min(1, a / 0.3);
        }
        const fade = Math.min(1, age / 0.1, (life - age) / 0.5);
        const w = s * 0.56, h = s * 0.34, band = h * 0.32, L = x - w / 2, R = x + w / 2, B = cy + h / 2, T = cy - h / 2;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.beginPath();
        ctx.moveTo(L, B);
        ctx.lineTo(L, T + h * 0.15);                     // left point
        ctx.lineTo(L + w * 0.27, B - band - h * 0.1);
        ctx.lineTo(x, T);                                // middle point
        ctx.lineTo(R - w * 0.27, B - band - h * 0.1);
        ctx.lineTo(R, T + h * 0.15);                     // right point
        ctx.lineTo(R, B);
        ctx.closePath();
        const g = ctx.createLinearGradient(x, T, x, B);
        g.addColorStop(0, '#fff3c4'); g.addColorStop(0.45, '#ffd36b'); g.addColorStop(1, '#d99a1e');
        ctx.fillStyle = g; ctx.fill();
        ctx.strokeStyle = '#3a2400'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.5, s * 0.025); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(L, B - band); ctx.lineTo(R, B - band); ctx.stroke();
        // pink jewels: on the band, and on each tip
        const jewel = (jx, jy, r) => {
          ctx.beginPath(); ctx.arc(jx, jy, r, 0, Math.PI * 2);
          ctx.fillStyle = '#ff5fa2'; ctx.fill(); ctx.lineWidth = Math.max(1, s * 0.015); ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.beginPath(); ctx.arc(jx - r * 0.3, jy - r * 0.3, r * 0.3, 0, Math.PI * 2); ctx.fill();
        };
        for (const jx of [L + w * 0.2, x, R - w * 0.2]) jewel(jx, B - band / 2, s * 0.04);
        for (const [jx, jy] of [[L, T + h * 0.15], [x, T], [R, T + h * 0.15]]) jewel(jx, jy, s * 0.03);
        // a little sparkle that drifts over the crown
        ctx.globalCompositeOperation = 'lighter';
        const sx = L + ((t * 0.6) % 1) * w, d = s * 0.25 * (0.6 + Math.sin(t * 9) * 0.4);
        ctx.globalAlpha = fade * 0.8;
        ctx.drawImage(glowSprite('#fff3c4'), sx - d / 2, B - band - d / 2, d, d);
      },
    });
  }

  edgeGlow(glow, life = 0.8, strength = 0.7) {
    let age = 0;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        const { x, y, size } = this.getBoard();
        const k = Math.sin((age / life) * Math.PI) * strength;
        ctx.strokeStyle = glow + '1)';
        ctx.beginPath(); ctx.rect(x, y, size, size);
        glowStroke(ctx, 6, Math.max(0, k));
      },
    });
  }

  drawLowTime(ctx, t) {
    const { x, y, size } = this.getBoard();
    // Heartbeat: one pulse about every 1.4 seconds (slower than before: a fast pulse was distracting).
    const beat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.4)), 8) * this.lowTime;
    const cx = x + size / 2, cy = y + size / 2;
    const g = ctx.createRadialGradient(cx, cy, size * 0.45, cx, cy, size * 0.9);
    g.addColorStop(0, PALETTE.red + '0)');
    g.addColorStop(1, PALETTE.red + (0.15 + beat * 0.45) + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    // Red frame on the board's edge, so the pulse shows even when the board fills the screen.
    const lw = size * (0.012 + beat * 0.02);
    ctx.save();
    ctx.strokeStyle = PALETTE.red + (0.35 + beat * 0.6) + ')';
    ctx.lineWidth = lw;
    ctx.shadowColor = PALETTE.red + '0.9)';
    ctx.shadowBlur = size * (0.02 + beat * 0.05);
    ctx.strokeRect(x + lw / 2, y + lw / 2, size - lw, size - lw);
    ctx.restore();
  }

  // Resign: a white flag goes up on the beaten king, waves a moment, then tips over onto the board (toward the
  // middle, so the cloth lands face up on the board) and hits it.
  flagFall(square, { life = 2.8, fallAt = 0.9, fallFor = 0.5, onLand } = {}) {
    let age = 0, landed = false;
    const dir = 'abcd'.includes(square[0]) ? 1 : -1;   // +1: falls to the right
    this.add({
      update: (dt) => {
        age += dt;
        if (!landed && age >= fallAt + fallFor) { landed = true; setTimeout(() => onLand?.(), 0); }
        return age < life;
      },
      draw: (ctx, t) => {
        const { x, y, s } = this.center(square);
        const rise = Math.min(1, age / 0.3), fade = Math.min(1, (life - age) / 0.5);
        const k = Math.max(0, Math.min(1, (age - fallAt) / fallFor));
        const H = s * 1.6 * (0.55 + 0.45 * (1 - Math.pow(1 - rise, 3)));
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade;
        ctx.translate(x - dir * s * 0.3, y + s * 0.42);
        ctx.rotate(dir * k * k * Math.PI * 0.47);         // tips over, faster and faster
        ctx.strokeStyle = '#5a4630'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, s * 0.06);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -H); ctx.stroke();
        ctx.strokeStyle = '#d9c3a0'; ctx.lineWidth = Math.max(1, s * 0.02);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -H); ctx.stroke();
        // the cloth (on the side away from the fall) goes limp as it falls
        const fw = s * 0.85 * -dir, fh = s * 0.52, n = 12, amp = s * 0.07 * (1 - k * 0.8);
        const wave = (u) => Math.sin(u * 5 - t * 6) * amp * u;
        ctx.beginPath();
        for (let i = 0; i <= n; i++) { const u = i / n; ctx.lineTo(u * fw, -H + wave(u)); }
        for (let i = n; i >= 0; i--) { const u = i / n; ctx.lineTo(u * fw, -H + fh + wave(u)); }
        ctx.closePath();
        ctx.fillStyle = '#f5f7fb'; ctx.fill();
        ctx.strokeStyle = '#6f7d90'; ctx.lineWidth = Math.max(1, s * 0.025); ctx.stroke();
        ctx.fillStyle = '#d9c3a0';
        ctx.beginPath(); ctx.arc(0, -H, s * 0.06, 0, Math.PI * 2); ctx.fill();
      },
    });
  }

  // A piece's ghost floating up off its square (a sacrifice).
  ghost(square, color, type, { life = 1.9, delay = 0.1 } = {}) {
    let age = -delay;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx, t) => {
        if (age < 0) return;
        const img = pieceImage(color, type);
        if (!img) return;
        const { x, y, s } = this.center(square);
        const k = age / life, sc = 1 + 0.3 * k, sway = Math.sin(t * 5) * s * 0.07 * k;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.8 * (1 - k) * Math.min(1, age / 0.15);
        ctx.drawImage(img, x - (s * sc) / 2 + sway, y - k * s * 1.7 - (s * sc) / 2, s * sc, s * sc);
      },
    });
  }

  // A flickering lightning bolt from above the board down onto a square.
  bolt(square, { color = '#fff3a0', life = 0.75, delay = 0 } = {}) {
    let age = -delay, pts = null, step = -1;
    this.add({
      update: (dt) => { age += dt; return age < life; },
      draw: (ctx) => {
        if (age < 0) return;
        const { x, y, s } = this.center(square), top = this.getBoard().y - s * 0.6;
        const now = Math.floor(age / 0.06);
        if (now !== step) {
          step = now;
          pts = Array.from({ length: 10 }, (_, i) => [x + (i && i < 9 ? (Math.random() - 0.5) * s * 0.9 : 0), top + ((y - top) * i) / 9]);
        }
        ctx.strokeStyle = color; ctx.lineJoin = 'round';
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        glowStroke(ctx, Math.max(2, s * 0.05), 1 - age / life);
      },
    });
  }

  // A balance over the board with a king in each pan: it rocks, then settles dead level.
  scales({ life = 3.4 } = {}) {
    let age = 0, settled = false;
    this.add({
      update: (dt) => {
        age += dt;
        if (!settled && age > 1.7) {
          settled = true;
          const { x, y, size } = this.getBoard();
          this.ring(x + size / 2, y + size * 0.3, { color: '#ffffff', maxR: size * 0.3, life: 0.8, width: 5 });
        }
        return age < life;
      },
      draw: (ctx) => {
        const { x, y, size } = this.getBoard();
        const tilt = 0.32 * Math.exp(-age * 1.9) * Math.cos(age * 6);
        const arm = size * 0.27, cx = x + size / 2, cy = y + size * 0.3, chain = size * 0.13, pan = size * 0.1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(1, age / 0.3, (life - age) / 0.5);
        ctx.fillStyle = 'rgba(8, 12, 20, 0.55)'; ctx.fillRect(x, y, size, size);
        ctx.strokeStyle = '#ffd36b'; ctx.fillStyle = '#ffd36b'; ctx.lineCap = 'round'; ctx.lineWidth = size * 0.012;
        const line = (...p) => { ctx.beginPath(); p.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke(); };
        line([cx, cy], [cx, cy + size * 0.36]); line([cx - size * 0.1, cy + size * 0.36], [cx + size * 0.1, cy + size * 0.36]);
        const dx = Math.cos(tilt) * arm, dy = Math.sin(tilt) * arm;
        line([cx - dx, cy - dy], [cx + dx, cy + dy]);
        ctx.beginPath(); ctx.arc(cx, cy, size * 0.02, 0, Math.PI * 2); ctx.fill();
        [[-1, 'w'], [1, 'b']].forEach(([side, color]) => {
          const px = cx + side * dx, py = cy + side * dy, by = py + chain;
          ctx.lineWidth = size * 0.005;
          line([px, py], [px - pan, by]); line([px, py], [px + pan, by]);
          ctx.beginPath(); ctx.ellipse(px, by, pan * 1.1, pan * 0.28, 0, 0, Math.PI); ctx.fill();
          const img = pieceImage(color, 'k');
          if (img) ctx.drawImage(img, px - pan * 0.75, by - pan * 1.45, pan * 1.5, pan * 1.5);
        });
      },
    });
  }

  // Both colours sweep in from the sides, meet exactly in the middle and stop: half each.
  halves({ life = 3.2 } = {}) {
    let age = 0, met = false;
    const MEET = 0.45;
    this.add({
      update: (dt) => {
        age += dt;
        if (!met && age >= MEET) {
          met = true;
          const { x, y, size } = this.getBoard();
          this.shake = Math.max(this.shake, 0.3);
          for (let i = 0; i < 6; i++) this.burst(x + size / 2, y + size * (i + 0.5) / 6, { count: 16, speed: 300, colors: [PALETTE.w.main, PALETTE.b.main, '#ffffff'], gravity: 60, life: 1, size: 4 });
        }
        return age < life;
      },
      draw: (ctx) => {
        const { x, y, size } = this.getBoard();
        const k = 1 - Math.pow(1 - Math.min(1, age / MEET), 2), w = (size / 2) * k, fade = Math.min(1, (life - age) / 0.6);
        ctx.globalCompositeOperation = 'source-over';
        for (const [x0, x1, pal] of [[x, x + w, PALETTE.w], [x + size, x + size - w, PALETTE.b]]) {
          const g = ctx.createLinearGradient(x0, 0, x1, 0);
          g.addColorStop(0, `${pal.glow}${0.15 * fade})`); g.addColorStop(1, `${pal.glow}${0.6 * fade})`);
          ctx.fillStyle = g; ctx.fillRect(Math.min(x0, x1), y, w, size);
        }
        if (met) {
          ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * fade * Math.max(0.35, 1 - (age - MEET) * 2)})`;
          ctx.fillRect(x + size / 2 - size * 0.004, y, size * 0.008, size);
        }
      },
    });
  }

  // ---------- chess events ----------

  play(ev) {
    const pal = PALETTE[ev.color] || PALETTE.w;
    switch (ev.type) {
      case 'move': {
        if (this.trade && --this.trade.left < 0) this.trade = null;
        this.trail(ev.from, ev.to, pal.glow, 0.45, 0.1);
        const c = this.center(ev.to);
        this.ring(c.x, c.y, { color: pal.main, maxR: c.s * 0.6, life: 0.4, width: 3 });
        break;
      }
      case 'capture': {
        if (ev.epSquare) {
          // En passant: the pawn that slipped past is pulled back sideways and taken from the square beside.
          const green = '#7dffb0';
          const ep = this.center(ev.epSquare), c = this.center(ev.square);
          this.ghost(ev.epSquare, ev.victimColor, 'p', { life: 1.5, delay: 0 });
          this.trail(ev.epSquare, ev.square, 'rgba(125, 255, 176, ', 0.9, 0.24);
          this.squareFlash(ev.epSquare, 'rgba(125, 255, 176, ', 0.7);
          this.squareFlash(ev.square, pal.glow, 0.5);
          this.burst(ep.x, ep.y, { count: 34, speed: 260, colors: [green, '#ffffff', (PALETTE[ev.victimColor] || PALETTE.b).main], size: 4, gravity: 420 });
          this.ring(ep.x, ep.y, { color: green, maxR: ep.s * 1.1, width: 6 });
          this.ring(c.x, c.y, { color: green, maxR: c.s * 0.8, width: 4, delay: 0.15 });
          this.banner('EN PASSANT!', green, 2.2);
          break;
        }
        const c = this.center(ev.square);
        const w = PIECE_WEIGHT[ev.victim] || 1;
        const victimPal = PALETTE[ev.victimColor] || PALETTE.b;
        this.squareFlash(ev.square, pal.glow, 0.5);
        this.burst(c.x, c.y, { count: Math.min(70, Math.round(24 * w)), speed: 220 + 60 * w, colors: [victimPal.main, victimPal.alt, '#ffffff'], size: 3 + w, gravity: 500 });
        this.ring(c.x, c.y, { color: victimPal.main, maxR: c.s * (0.7 + w * 0.25), width: 4 + w * 1.5 });
        if (w >= 3) { 
          this.shake = Math.max(this.shake, 0.4);
          // The queens coming off after QUEEN TRADE! (FORCED) isn't news.
          if (!this.trade?.squares.includes(ev.square)) this.banner('QUEEN DOWN', victimPal.main, 1.6);
        }
        break;
      }
      case 'castle': {
        const long = ev.kingTo?.[0] === 'c';
        this.trail(ev.kingFrom, ev.kingTo, pal.glow, long ? 1.2 : 0.9, long ? 0.4 : 0.3);
        this.trail(ev.rookFrom, ev.rookTo, pal.glow, long ? 1.2 : 0.9, long ? 0.4 : 0.3);
        for (const sq of [ev.kingTo, ev.rookTo]) {
          const c = this.center(sq);
          this.burst(c.x, c.y, { count: long ? 34 : 18, speed: long ? 220 : 160, colors: [pal.main, pal.alt], gravity: -80, life: long ? 1.1 : 0.8 });
        }
        if (long) {
          // Long castle: the king goes the far way round and lands in a burst of light.
          const k = this.center(ev.kingTo);
          this.rays(ev.kingTo, { color: pal.glow, life: 1.8, count: 10 });
          this.ring(k.x, k.y, { color: pal.main, maxR: k.s * 1.5, width: 6, delay: 0.2 });
          this.banner('LONG CASTLE!', pal.main, 2, { sub: 'O-O-O' });
        }
        break;
      }
      case 'uncastled': {
        // The check drove the king out: castling is gone for good.
        const red = '#ff4d5e';
        this.trail(ev.from, ev.to, PALETTE.red, 0.9, 0.22);
        this.crumble(ev.from);
        (ev.lost || []).forEach((sq, i) => this.cross(sq, red, { life: 1.8, delay: 0.5 + i * 0.12 }));
        this.banner('CASTLING LOST!', red, 2.2);
        break;
      }
      case 'promotion': {
        const c = this.center(ev.square);
        let age = 0; const life = 1.4;
        this.add({
          update: (dt) => { age += dt; return age < life; },
          draw: (ctx) => {
            const k = 1 - age / life;
            const g = ctx.createLinearGradient(0, c.y, 0, 0);
            g.addColorStop(0, pal.glow + 0.9 * k + ')'); g.addColorStop(1, pal.glow + '0)');
            ctx.fillStyle = g;
            ctx.fillRect(c.x - c.s * 0.35 * k, 0, c.s * 0.7 * k, c.y + c.s / 2);
          },
        });
        if (ev.piece && ev.piece !== 'q') {
          // Underpromotion: the queen everyone expected, crossed out, and the piece really chosen.
          this.underpromote(ev.square, ev.color, ev.piece);
          this.squareFlash(ev.square, 'rgba(94, 231, 255, ', 1.2);
          setTimeout(() => this.ring(c.x, c.y, { color: '#5ee7ff', maxR: c.s * 1.3, life: 0.7, width: 6 }), 1150);
          this.banner('UNDERPROMOTION!', '#5ee7ff', 2.4);
          break;
        }
        // Queen: the beam, a starburst at its top, a shockwave and a flash on the square.
        this.squareFlash(ev.square, pal.glow, 0.9);
        this.ring(c.x, c.y, { color: pal.main, maxR: c.s * 1.4, life: 0.7, width: 7 });
        this.ring(c.x, c.y, { color: '#ffffff', maxR: c.s * 1.0, life: 0.6, width: 4, delay: 0.15 });
        this.burst(c.x, c.y, { count: 80, speed: 340, colors: [pal.main, pal.alt, '#ffffff'], gravity: -200, life: 1.3 });
        const top = this.getBoard().y;
        this.burst(c.x, top, { count: 30, speed: 220, colors: ['#ffffff', pal.alt], gravity: 120, life: 0.9, size: 3 });
        this.banner('PROMOTION!', pal.main, 1.8);
        break;
      }
      case 'check': {
        if (!ev.square) break;
        const c = this.center(ev.square);
        for (let i = 0; i < 3; i++) {
          this.ring(c.x, c.y, { color: '#ff3048', maxR: c.s * 1.1, life: 0.8, width: 7, delay: i * 0.22 });
        }
        this.squareFlash(ev.square, PALETTE.red, 1.0);
        this.edgeGlow(PALETTE.red, 0.7, 0.6);
        break;
      }
      case 'checkmate': {
        const win = PALETTE[ev.winner] || PALETTE.w;
        const c = ev.square ? this.center(ev.square) : this.center('e4');
        const { size } = this.getBoard();
        this.shake = 1;
        for (let i = 0; i < 4; i++) this.ring(c.x, c.y, { color: i % 2 ? '#ffffff' : '#ff3048', maxR: size * (0.6 + i * 0.25), life: 1.1, width: 12, delay: i * 0.15 });
        this.burst(c.x, c.y, { count: 140, speed: 700, colors: ['#ff3048', '#ffffff', win.main], size: 5, gravity: 300, life: 1.6 });
        // Confetti fountain from below the board in the winner's colours.
        const b = this.getBoard();
        for (let i = 0; i < 5; i++) {
          setTimeout(() => this.burst(b.x + b.size * (0.1 + 0.2 * i), b.y + b.size, { count: 50, speed: 900, angle: -Math.PI / 2, spread: 0.7, colors: [win.main, win.alt, '#ffffff'], gravity: 900, life: 2 }), 300 + i * 120);
        }
        this.edgeGlow(win.glow, 2.5, 1);
        if (ev.kind === 'smothered') {
          // The knight leaps in and strikes, the king's own pieces turn to stone walls, the lights close in.
          const knightCol = '#b99bff';
          const strike = ev.knightFrom ? 0.32 : 0;
          if (ev.knightFrom && ev.knight) this.knightLeap(ev.knightFrom, ev.knight, { color: knightCol });
          if (ev.knight) this.laser(ev.knight, ev.square, { color: knightCol, life: 1.2, delay: strike, width: 0.1 });
          (ev.walls || []).forEach((sq, i) => this.bricks(sq, { delay: strike + 0.15 + i * 0.09, life: 2.8 }));
          this.iris(ev.square, { delay: strike + 0.1, life: 3.2 });
          this.squeeze(ev.square, '#c9d2e3', 1.4);
          setTimeout(() => {
            const k = this.center(ev.square);
            this.burst(k.x, k.y, { count: 90, speed: 170, colors: ['#9aa6bb', '#c9d2e3', '#6e7890'], gravity: -90, life: 2, size: 8 });
          }, (strike + 0.45) * 1000);
          this.banner('SMOTHERED MATE!', win.main, 3.6);
        } else if (ev.kind === 'pawn' && ev.pawn) {
          // The humblest piece delivers mate: spotlight, laser to the king, and a crown for the pawn.
          const gold = '#ffd36b';
          this.spotlight(ev.pawn, { life: 3 });
          this.laser(ev.pawn, ev.square, { color: gold, life: 1.8, delay: 0.15 });
          this.crown(ev.pawn, { life: 3, delay: 0.5 });
          setTimeout(() => {
            const p = this.center(ev.pawn), cy = p.y - p.s * 0.52;
            this.ring(p.x, cy, { color: gold, maxR: p.s * 0.9, life: 0.6, width: 6 });
            this.burst(p.x, cy, { count: 45, speed: 320, colors: [gold, '#ffffff', '#fff3c4'], gravity: 350, life: 0.9, size: 4 });
          }, 950);
          this.banner('PAWN MATE!', gold, 3.4);
        } else if (ev.kind === 'backrank') {
          this.rankWall(ev.square, '#ff3048');
          this.banner('BACK-RANK MATE!', win.main, 3.4);
        } else {
          this.banner('CHECKMATE', win.main, 3.2);
        }
        break;
      }
      case 'hill': {
        // King of the Hill win: golden rings from the hill, a rising burst, and a banner.
        const win = PALETTE[ev.winner] || PALETTE.w;
        const c = this.center(ev.square || 'e4');
        const { size } = this.getBoard();
        this.shake = 0.8;
        for (let i = 0; i < 4; i++) this.ring(c.x, c.y, { color: i % 2 ? '#ffffff' : '#ffd36b', maxR: size * (0.45 + i * 0.25), life: 1.1, width: 12, delay: i * 0.15 });
        this.burst(c.x, c.y, { count: 120, speed: 650, colors: ['#ffd36b', '#fff3c4', win.main], size: 5, gravity: -150, life: 1.6 });
        for (const sq of ['d4', 'e4', 'd5', 'e5']) this.squareFlash(sq, 'rgba(255, 196, 80, ', 1.4);
        this.edgeGlow('rgba(255, 196, 80, ', 3, 1);
        // The hill rises under the king, light pours out behind him, and he plants his flag.
        this.hillRise(win.glow);
        this.rays(ev.square || 'e4');
        this.flag(ev.square || 'e4', ev.winner === 'b' ? { color: '#3b2a7a', emblem: '#9b7bff' } : { color: '#fbfbf7', emblem: '#ffd36b' });
        // Fireworks from below the board, bursting above it.
        const b = this.getBoard();
        [0.15, 0.85, 0.35, 0.65, 0.5].forEach((u, i) => this.rocket(b.x + b.size * u, b.y + b.size, b.y + b.size * (0.12 + (i % 2) * 0.1), i % 2 ? ['#ffd36b', '#ffffff', win.alt] : [win.main, '#fff3c4', '#ffffff'], 0.5 + i * 0.32));
        this.banner('KING OF THE HILL', '#ffd36b', 3.6, { overY: 0.8 });   // keep the hill itself clear
        break;
      }
      case 'octopus': {
        const ink = '#ff5fd2';
        const c = this.center(ev.square);
        ev.targets.forEach((sq, i) => {
          this.tentacle(ev.square, sq, { color: ink, life: 2.4, delay: i * 0.08, width: 0.16 });
          const t = this.center(sq);
          for (let k = 0; k < 2; k++) this.ring(t.x, t.y, { color: ink, maxR: t.s * 0.55, life: 0.7, width: 5, delay: 0.4 + i * 0.08 + k * 0.5 });
        });
        // the other arms curl around in the air
        const free = 8 - ev.targets.length;
        for (let i = 0; i < free; i++) {
          const a = (i / free) * Math.PI * 2 + Math.random() * 0.4;
          this.tentacle(ev.square, { dx: Math.cos(a) * 1.1, dy: Math.sin(a) * 1.1 }, { color: '#b36bff', life: 2.2, delay: 0.05 * i, width: 0.11, curl: 1.8 });
        }
        this.burst(c.x, c.y, { count: 40, speed: 300, colors: [ink, '#b36bff'], gravity: -60, life: 1.1 });
        this.edgeGlow('rgba(255, 95, 210, ', 1.6, 0.8);
        this.shake = Math.max(this.shake, 0.25);
        this.banner('OCTOPUS!', ink, 2.4);
        break;
      }
      case 'fork': {
        const col = '#ff9a3c';
        ev.targets.forEach((sq, i) => {
          this.prong(ev.square, sq, { color: col, life: 1.6, delay: i * 0.06 });
          const t = this.center(sq);
          for (let k = 0; k < 3; k++) this.ring(t.x, t.y, { color: k % 2 ? '#ffffff' : col, maxR: t.s * 0.6, life: 0.6, width: 5, delay: 0.2 + k * 0.28 });
        });
        const c = this.center(ev.square);
        this.ring(c.x, c.y, { color: col, maxR: c.s * 0.9, life: 0.6, width: 6 });
        this.burst(c.x, c.y, { count: 30, speed: 240, colors: [col, '#ffffff'], gravity: 0, life: 0.8 });
        if (ev.royal) {
          // crown sparkles rising off the king and queen
          for (const sq of ev.targets) {
            const t = this.center(sq);
            this.burst(t.x, t.y - t.s * 0.3, { count: 26, speed: 200, angle: -Math.PI / 2, spread: 1.4, colors: ['#ffd36b', '#fff3c4', '#ffffff'], gravity: -120, life: 1.3, size: 4 });
            this.ring(t.x, t.y, { color: '#ffd36b', maxR: t.s * 0.9, life: 0.9, width: 7, delay: 0.25 });
          }
          this.edgeGlow('rgba(255, 196, 80, ', 1.4, 0.8);
          this.banner('ROYAL FORK!', '#ffd36b', 2.2);
        } else {
          this.banner('FORK!', col, 1.8);
        }
        break;
      }
      case 'pin': {
        const col = { r: '#ffb347', q: '#c78bff' }[ev.pinner] || (ev.absolute ? '#5ee7ff' : '#7fb2ff');
        this.pinBeam(ev.square, ev.pinned, ev.behind, { color: col, life: 2.1 });
        const b = this.center(ev.behind), pn = this.center(ev.pinned);
        this.ring(b.x, b.y, { color: col, maxR: b.s * 0.6, life: 0.8, width: 5, delay: 0.35 });
        for (let k = 0; k < 2; k++) this.ring(pn.x, pn.y, { color: '#ffffff', maxR: pn.s * 0.55, life: 0.5, width: 4, delay: 0.55 + k * 0.35 });
        this.squareFlash(ev.pinned, { r: 'rgba(255, 179, 71, ', q: 'rgba(199, 139, 255, ' }[ev.pinner] || 'rgba(94, 231, 255, ', 1.2);
        this.banner(ev.absolute ? 'PINNED!' : 'PIN!', col, 1.8);
        break;
      }
      case 'pinAttack': {
        // A pinned piece attacked by something cheaper that can't be taken: the pin lights up, the attacker
        // strikes, and a cage drops over the piece that can't get away.
        const col = '#ff9a3c';
        this.pinBeam(ev.pinner, ev.target, ev.behind, { color: '#7cc4ff', life: 2.2 });
        this.prong(ev.square, ev.target, { color: col, life: 1.8, delay: 0.3 });
        this.cage(ev.target, '#ff9a3c', { life: 2.2, delay: 0.55 });
        const c = this.center(ev.square);
        this.ring(c.x, c.y, { color: col, maxR: c.s * 0.9, life: 0.6, width: 6 });
        this.banner('NO ESCAPE!', col, 2.2);
        break;
      }
      case 'skewer': {
        const col = '#ff4d6d';
        this.spear(ev.square, ev.front, ev.behind, { color: col });
        const f = this.center(ev.front), b = this.center(ev.behind);
        this.ring(f.x, f.y, { color: '#ffffff', maxR: f.s * 0.7, life: 0.5, width: 6, delay: 0.18 });
        this.ring(b.x, b.y, { color: col, maxR: b.s * 0.75, life: 0.7, width: 6, delay: 0.3 });
        this.burst(b.x, b.y, { count: 30, speed: 260, colors: [col, '#ffffff'], gravity: 200, life: 0.8, delay: 0.3 });
        this.shake = Math.max(this.shake, 0.2);
        this.banner('SKEWER!', col, 1.9);
        break;
      }
      case 'discovered': {
        const col = ev.check ? '#ff3048' : '#45f0a0';
        this.gate(ev.from, col);
        this.laser(ev.square, ev.target, { color: col, life: 1.5, delay: 0.25 });
        const t = this.center(ev.target);
        this.ring(t.x, t.y, { color: col, maxR: t.s * 0.8, life: 0.7, width: 6, delay: 0.4 });
        if (ev.king) {
          // The king steps aside and joins the attack: a gold pulse on him, gold bolts to what he now hits.
          const gold = '#ffd36b', k = this.center(ev.moved);
          for (let i = 0; i < 3; i++) this.ring(k.x, k.y, { color: i % 2 ? '#ffffff' : gold, maxR: k.s * (0.8 + i * 0.3), life: 0.8, width: 6, delay: 0.3 + i * 0.15 });
          this.burst(k.x, k.y - k.s * 0.3, { count: 30, speed: 200, angle: -Math.PI / 2, spread: 1.4, colors: [gold, '#fff3c4', '#ffffff'], gravity: -120, life: 1.2, size: 4 });
          (ev.kingTargets || []).forEach((sq, i) => this.prong(ev.moved, sq, { color: gold, life: 1.6, delay: 0.35 + i * 0.1 }));
          this.edgeGlow('rgba(255, 196, 80, ', 1.4, 0.7);
          this.banner("KING'S DISCOVERY!", gold, 2.2);
          break;
        }
        this.banner(ev.check ? 'DISCOVERED CHECK!' : 'DISCOVERED ATTACK!', col, 2);
        break;
      }
      case 'doublecheck': {
        const col = '#ff3048';
        ev.attackers.forEach((sq, i) => this.laser(sq, ev.king, { color: col, life: 1.6, delay: i * 0.12, width: 0.1 }));
        const k = this.center(ev.king);
        for (let i = 0; i < 3; i++) this.ring(k.x, k.y, { color: i % 2 ? '#ffffff' : col, maxR: k.s * (1 + i * 0.35), life: 0.8, width: 8, delay: 0.25 + i * 0.12 });
        this.burst(k.x, k.y, { count: 60, speed: 420, colors: [col, '#ffffff'], gravity: 0, life: 1 });
        this.edgeGlow(PALETTE.red, 1.4, 1);
        this.shake = Math.max(this.shake, 0.45);
        this.banner('DOUBLE CHECK!', col, 2.2);
        break;
      }
      case 'trappedQueen': {
        const col = '#ffc23d';
        this.laser(ev.square, ev.queen, { color: col, life: 1.6, width: 0.07 });
        ev.escapes.forEach((sq, i) => this.cross(sq, '#ff3b4f', { delay: 0.15 + i * 0.06, life: 1.5 }));
        const slam = 0.25 + Math.min(ev.escapes.length, 8) * 0.06;
        this.cage(ev.queen, col, { delay: slam, life: 2.4 });
        setTimeout(() => {   // the cage hits the board
          const q = this.center(ev.queen);
          this.ring(q.x, q.y, { color: '#ffffff', maxR: q.s * 0.9, life: 0.6, width: 6 });
          this.burst(q.x, q.y + q.s * 0.5, { count: 30, speed: 260, colors: [col, '#ffffff'], gravity: 500, life: 0.7, spread: Math.PI, angle: -Math.PI / 2 });
          this.shake = Math.max(this.shake, 0.3);
        }, (slam + 0.28) * 1000);
        this.banner('QUEEN TRAPPED!', col, 2.2);
        break;
      }
      case 'stalemate': {
        // Frozen: nobody can win, the stalemated king can't move, the board ices over.
        const ice = '#bfe8ff';
        this.freeze();
        if (ev.square) {
          this.iceBlock(ev.square);
          (ev.frozen || []).forEach((sq, i) => this.cross(sq, '#d8efff', { life: 2.4, delay: 0.6 + i * 0.07 }));
          const k = this.center(ev.square);
          this.ring(k.x, k.y, { color: ice, maxR: k.s * 1.4, life: 0.9, width: 6, delay: 0.4 });
          setTimeout(() => this.burst(k.x, k.y, { count: 40, speed: 160, colors: ['#ffffff', ice, '#8fd4ff'], gravity: 60, life: 1.4, size: 4 }), 450);
        }
        this.edgeGlow('rgba(150, 215, 255, ', 3, 0.9);
        this.banner('STALEMATE!', ice, 3.2);
        break;
      }
      case 'draw': {
        // Halves when the players agreed, scales for every other draw (events.js drawStyle).
        if (ev.style === 'halves') { this.halves(); this.banner('DRAW', '#ffffff', 3.2, { sub: '½ – ½' }); break; }
        this.scales();
        this.banner('DRAW', '#8fd4ff', 3.4, { sub: '½ – ½', overY: 0.88 });
        break;
      }
      case 'fThree':
        // Never play f3: just the banner, no other effects. (The play site shows it only when the bingo card has the
        // square, once per card: see withMoveSounds.)
        this.banner('NEVER PLAY F3', '#ff6b6b', 2.2);
        break;
      case 'queenTrade': {
        // The queens lock onto each other (and the king is in check): they're coming off.
        const col = '#ff7ad9', q = this.center(ev.queen), m = this.center(ev.square);
        this.trade = { squares: [ev.square, ev.queen], left: 3 };   // the next few moves: no QUEEN DOWN there
        this.laser(ev.square, ev.queen, { color: col, life: 1.8, width: 0.09 });
        this.laser(ev.square, ev.king, { color: '#ff4a5a', life: 1.4, width: 0.05, delay: 0.15 });
        for (const c of [m, q]) this.ring(c.x, c.y, { color: col, maxR: c.s * 1.2, life: 0.9, width: 6, delay: 0.2 });
        this.burst((m.x + q.x) / 2, (m.y + q.y) / 2, { count: 40, speed: 240, colors: [col, '#ffffff'], gravity: 200, life: 1, size: 4 });
        this.banner('QUEEN TRADE!', col, 2.4, { sub: 'FORCED' });
        break;
      }
      case 'trapped': {
        // Like the trapped queen, for a rook, knight or bishop: every way out is crossed off, then the cage drops.
        const col = '#ffc23d', name = { r: 'ROOK', n: 'KNIGHT', b: 'BISHOP' }[ev.trapped] || 'PIECE';
        this.laser(ev.square, ev.target, { color: col, life: 1.4, width: 0.06 });
        ev.escapes.forEach((sq, i) => this.cross(sq, '#ff3b4f', { delay: 0.15 + i * 0.06, life: 1.4 }));
        const slam = 0.25 + Math.min(ev.escapes.length, 8) * 0.06;
        this.cage(ev.target, col, { delay: slam, life: 2.2 });
        setTimeout(() => {
          const c = this.center(ev.target);
          this.ring(c.x, c.y, { color: '#ffffff', maxR: c.s * 0.9, life: 0.6, width: 5 });
          this.burst(c.x, c.y + c.s * 0.5, { count: 24, speed: 220, colors: [col, '#ffffff'], gravity: 500, life: 0.7, spread: Math.PI, angle: -Math.PI / 2 });
          this.shake = Math.max(this.shake, 0.2);
        }, (slam + 0.28) * 1000);
        this.banner(`${name} TRAPPED!`, col, 2.2);
        break;
      }
      case 'removeDefender': {
        // The defender is gone: the line it held snaps, and the piece it guarded is left hanging.
        const col = '#ff8a3d', c = this.center(ev.square), tg = this.center(ev.target);
        this.ghost(ev.square, ev.defenderColor, ev.defender, { life: 1.5, delay: 0 });
        this.laser(ev.square, ev.target, { color: '#ffffff', life: 0.5, width: 0.04 });
        this.burst(c.x, c.y, { count: 30, speed: 240, colors: [col, '#ffffff'], gravity: 400, life: 0.8, size: 4 });
        setTimeout(() => {
          this.squareFlash(ev.target, PALETTE.red, 1.2);
          this.ring(tg.x, tg.y, { color: '#ff4a5a', maxR: tg.s * 1.2, life: 0.9, width: 6 });
          ev.attackers.forEach((a, i) => this.laser(a, ev.target, { color: col, life: 1.2, width: 0.05, delay: i * 0.1 }));
        }, 400);
        this.banner('DEFENDER REMOVED!', col, 2.4);
        break;
      }
      case 'castleCheck': {
        // The rook lands giving check: a bolt down its line to the king.
        const col = '#ffe066', k = this.center(ev.king);
        this.laser(ev.rook, ev.king, { color: col, life: 1.4, width: 0.08, delay: 0.25 });
        setTimeout(() => {
          this.squareFlash(ev.king, PALETTE.red, 0.9);
          this.ring(k.x, k.y, { color: col, maxR: k.s * 1.3, life: 0.8, width: 6 });
          this.burst(k.x, k.y, { count: 30, speed: 260, colors: [col, '#ffffff'], gravity: 300, life: 0.8 });
          this.shake = Math.max(this.shake, 0.2);
        }, 400);
        this.banner('CASTLE WITH CHECK!', col, 2.4);
        break;
      }
      case 'counterattack': {
        // Ignoring the threat: the pawn strikes back at a bigger piece while ours still hangs.
        const col = '#5effc8', c = this.center(ev.square);
        ev.targets.forEach((tg, i) => this.prong(ev.square, tg, { color: col, life: 1.6, delay: i * 0.1 }));
        this.ring(c.x, c.y, { color: col, maxR: c.s * 1.1, life: 0.8, width: 6 });
        if (ev.threatened) this.squareFlash(ev.threatened, PALETTE.red, 1.2);
        this.burst(c.x, c.y, { count: 28, speed: 220, colors: [col, '#ffffff'], gravity: -60, life: 0.9 });
        this.banner('COUNTERATTACK!', col, 2.2);
        break;
      }
      case 'tripled': {
        // Three pawns stacked on one file: each one lights up in turn.
        const col = '#c9a6ff';
        ev.squares.forEach((sq, i) => {
          const c = this.center(sq);
          this.squareFlash(sq, 'rgba(201, 166, 255, ', 1.6);
          this.ring(c.x, c.y, { color: col, maxR: c.s * 0.9, life: 0.8, width: 5, delay: i * 0.18 });
        });
        if (ev.squares.length >= 2) this.laser(ev.squares[0], ev.squares[ev.squares.length - 1], { color: col, life: 1.6, width: 0.05 });
        this.banner('TRIPLED PAWNS!', col, 2.2);
        break;
      }
      case 'endgame': {
        // A new phase: the pieces that define it light up, and the banner names it.
        const look = {
          rook: ['ROOK ENDGAME', '#ffb35c'], queen: ['QUEEN ENDGAME', '#ff7ad9'],
          knight: ['KNIGHT ENDGAME', '#8ff0b5'], bishopKnight: ['BISHOP VS KNIGHT', '#7dd3ff'], insufficient: ['INSUFFICIENT MATERIAL', '#8fd4ff'],
        }[ev.kind] || ['ENDGAME', '#ffffff'];
        (ev.squares || []).forEach((sq, i) => {
          const c = this.center(sq);
          this.ring(c.x, c.y, { color: look[1], maxR: c.s * 1.1, life: 1, width: 5, delay: i * 0.12 });
          this.squareFlash(sq, 'rgba(255, 255, 255, ', 1);
        });
        this.edgeGlow('rgba(255, 255, 255, ', 1.4, 0.4);
        this.banner(look[0], look[1], 2.4, ev.kind === 'insufficient' ? { sub: 'NOBODY CAN MATE' } : {});
        break;
      }
      case 'scramble': {
        // Both clocks are nearly out.
        const col = '#ff6b4a';
        this.edgeGlow('rgba(255, 80, 60, ', 1.8, 1);
        this.shake = Math.max(this.shake, 0.25);
        this.banner('TIME SCRAMBLE!', col, 2, { sub: ev.sub });
        break;
      }
      case 'timeout': {
        // Flag fell: the hourglass drains and shatters, the flagged king's clock stops at twelve.
        const win = PALETTE[ev.winner] || { main: '#8fd4ff', glow: 'rgba(120, 200, 255, ' };
        const sand = ['#ffe2a0', '#f0a13a', '#ffd36b'];
        if (ev.square) setTimeout(() => this.stopwatch(ev.square), 250);
        this.hourglass({
          onShatter: (cx, cy, size) => {
            this.onSound?.('shatter');
            this.shards(cx, cy, size);
            this.burst(cx, cy, { count: 110, speed: size * 0.9, colors: sand, gravity: size * 1.4, life: 1.6, size: 5 });
            this.ring(cx, cy, { color: '#ff4a5a', maxR: size * 0.45, life: 0.8, width: 8 });
            if (ev.square) { this.squareFlash(ev.square, PALETTE.red, 0.9); const k = this.center(ev.square); this.ring(k.x, k.y, { color: '#ff4a5a', maxR: k.s * 1.2, life: 0.7, width: 5 }); }
            this.shake = Math.max(this.shake, 0.5);
            this.edgeGlow(win.glow, 2, 0.9);
            this.banner(ev.text || 'TIME OUT!', ev.winner ? win.main : '#ffb347', 3, { sub: ev.sub });
          },
        });
        break;
      }
      case 'resign': {
        // The beaten side's white flag falls; the banner lands with it.
        const win = PALETTE[ev.winner] || { main: '#8fd4ff', glow: 'rgba(120, 200, 255, ' };
        const land = () => {
          this.onSound?.('resign');
          if (ev.square) {
            const k = this.center(ev.square);
            const side = 'abcd'.includes(ev.square[0]) ? 1 : -1;
            this.burst(k.x + side * k.s * 0.9, k.y + k.s * 0.4, { count: 30, speed: 200, colors: ['#ffffff', '#d9c3a0', '#c9d3e2'], gravity: 400, life: 0.7, size: 3, angle: -Math.PI / 2, spread: Math.PI });
            this.ring(k.x, k.y, { color: '#ffffff', maxR: k.s * 1.1, life: 0.6, width: 5 });
          }
          this.shake = Math.max(this.shake, 0.25);
          this.edgeGlow(win.glow, 2, 0.9);
          this.banner(ev.text || 'RESIGNED', win.main, 3, { sub: ev.sub });
        };
        if (ev.square) this.flagFall(ev.square, { onLand: land }); else land();
        break;
      }
      case 'doubledRooks': {
        // The two rooks link up, and the battery fires down the file (or along the seventh).
        const [a, b] = ev.squares;
        const FILES = 'abcdefgh';
        const other = a === ev.lead ? b : a;
        const end = ev.line === 'file' ? ev.lead[0] + (ev.color === 'w' ? '8' : '1') : (FILES.indexOf(ev.lead[0]) > FILES.indexOf(other[0]) ? 'h' : 'a') + ev.lead[1];
        this.laser(a, b, { color: pal.alt, life: 1.4, width: 0.12 });
        if (end !== ev.lead) this.laser(ev.lead, end, { color: pal.main, life: 1.6, delay: 0.25, width: 0.1 });
        for (const sq of ev.squares) {
          const c = this.center(sq);
          this.ring(c.x, c.y, { color: pal.main, maxR: c.s * 0.8, life: 0.7, width: 6 });
          this.burst(c.x, c.y, { count: 20, speed: 160, colors: [pal.main, pal.alt, '#ffffff'], gravity: -60, life: 0.8 });
        }
        this.edgeGlow(pal.glow, 1, 0.5);
        this.banner(ev.line === 'file' ? 'ROOKS DOUBLED!' : 'PIGS ON THE 7TH!', pal.main, 2);
        break;
      }
      case 'alekhineGun': {
        // Queen, rook, rook: each loads in turn from the back, then the whole stack fires down the file.
        const gold = '#ffd36b', hot = '#ff7a3c', front = ev.squares[2];
        const end = ev.target || front[0] + (ev.color === 'w' ? '8' : '1');
        ev.squares.forEach((sq, i) => {
          const c = this.center(sq);
          this.ring(c.x, c.y, { color: gold, maxR: c.s * 0.8, life: 0.5, width: 6, delay: i * 0.25 });
        });
        this.laser(ev.squares[0], front, { color: gold, life: 1.9, width: 0.12 });
        setTimeout(() => {
          const m = this.center(front), t = this.center(end);
          const up = Math.sign(t.y - m.y) || (this.getOrientation() === 'black' ? 1 : -1) * (ev.color === 'w' ? 1 : -1);
          this.burst(m.x, m.y + up * m.s * 0.5, { count: 60, speed: 620, angle: up * Math.PI / 2, spread: 0.6, colors: [gold, hot, '#ffffff'], gravity: 0, life: 0.6, size: 5 });
          if (end !== front) {
            this.laser(front, end, { color: hot, life: 1.3, width: 0.2 });
            this.burst(t.x, t.y, { count: 70, speed: 380, colors: [gold, hot, '#ffffff'], gravity: 300, life: 1.1, size: 5 });
            this.ring(t.x, t.y, { color: hot, maxR: t.s * 1.5, life: 0.7, width: 9 });
          }
          this.shake = Math.max(this.shake, 0.6);
          this.edgeGlow('rgba(255, 122, 60, ', 1.2, 0.9);
        }, 850);   // when the cannon goes off (fx-sounds.js GUN_FUSE)
        this.banner("ALEKHINE'S GUN!", gold, 3);
        break;
      }
      case 'frozen': {
        // Every pawn is stuck: each one ices over, in a wave.
        const ice = '#bfe8ff';
        this.freeze({ life: 3 });
        (ev.squares || []).forEach((sq, i) => this.iceBlock(sq, { delay: 0.25 + i * 0.07, life: 2.8 }));
        this.edgeGlow('rgba(150, 215, 255, ', 2.4, 0.8);
        this.banner('FROZEN PAWNS!', ice, 2.8);
        break;
      }
      case 'sacrifice': {
        // The piece given up drifts away as a ghost, in a flare of embers.
        const col = '#ff9a3c', c = this.center(ev.square);
        this.ghost(ev.square, ev.color, ev.piece);
        this.rays(ev.square, { color: 'rgba(255, 154, 60, ', life: 2.2, count: 10 });
        this.ring(c.x, c.y, { color: col, maxR: c.s * 1.3, life: 0.8, width: 7 });
        this.burst(c.x, c.y, { count: 50, speed: 240, colors: [col, '#ffd36b', '#ffffff'], gravity: -160, life: 1.4, size: 4 });
        this.edgeGlow('rgba(255, 140, 50, ', 1.6, 0.8);
        this.shake = Math.max(this.shake, ev.piece === 'q' ? 0.6 : 0.25);
        if (ev.piece === 'q') {
          // The queen: a second wave of embers and rays.
          this.rays(ev.square, { color: 'rgba(255, 90, 60, ', life: 2.8, count: 16 });
          this.ring(c.x, c.y, { color: '#ff4a3a', maxR: c.s * 2, life: 1.1, width: 8, delay: 0.25 });
          setTimeout(() => this.burst(c.x, c.y, { count: 80, speed: 340, colors: ['#ff4a3a', '#ffd36b', '#ffffff'], gravity: -120, life: 1.6, size: 5 }), 250);
          this.banner('QUEEN SAC!!', '#ff5a3a', 3);
        } else if (ev.exchange || ev.piece === 'r') {
          // Every rook sac is THE ROOOOK!, with what kind on the small line above it.
          this.banner('THE ROOOOK!', col, 2.8, { sub: ev.exchange ? 'EXCHANGE SAC' : 'ROOK SAC' });
        } else {
          this.banner('SACRIFICE!', col, 2.6);
        }
        break;
      }
      case 'upset': {
        // Winning on the board, lost on the clock: lightning strikes the flagged king.
        const col = '#ff5ad1', win = PALETTE[ev.winner] || PALETTE.w;
        if (ev.square) {
          this.bolt(ev.square);
          this.bolt(ev.square, { delay: 0.3, life: 0.5 });
          const k = this.center(ev.square);
          setTimeout(() => {
            this.squareFlash(ev.square, 'rgba(255, 90, 209, ', 1);
            for (let i = 0; i < 3; i++) this.ring(k.x, k.y, { color: i % 2 ? '#ffffff' : col, maxR: k.s * (1 + i * 0.4), life: 0.8, width: 7, delay: i * 0.12 });
            this.burst(k.x, k.y, { count: 70, speed: 380, colors: [col, win.main, '#ffffff'], gravity: 300, life: 1.2, size: 4 });
          }, 120);
        }
        this.shake = Math.max(this.shake, 0.55);
        this.edgeGlow('rgba(255, 90, 209, ', 2.2, 1);
        this.banner('UPSET!', col, 3.2, { sub: ev.sub });
        break;
      }
      case 'zugzwang': {
        // Any move makes it worse: every square the side to move could go to is crossed out, and its king is caged.
        const col = '#b48cff';
        (ev.squares || []).slice(0, 18).forEach((sq, i) => this.cross(sq, '#ff4d6a', { delay: 0.15 + i * 0.05, life: 1.7 }));
        if (ev.square) {
          const k = this.center(ev.square);
          for (let i = 0; i < 3; i++) this.ring(k.x, k.y, { color: col, maxR: k.s * 1.2, life: 0.9, width: 6, delay: i * 0.3 });
          this.cage(ev.square, col, { delay: 0.5, life: 2.4 });
        }
        this.edgeGlow('rgba(180, 140, 255, ', 2.6, 0.9);
        this.banner('ZUGZWANG!', col, 3, { sub: ev.sub });
        break;
      }
      case 'gameover': {
        const win = PALETTE[ev.winner] || { main: '#8fd4ff', glow: 'rgba(120, 200, 255, ' };
        this.edgeGlow(win.glow, 2, 0.9);
        this.banner(ev.text || 'GAME OVER', win.main, ev.sub ? 3 : 2.6, { sub: ev.sub });
        break;
      }
    }
  }
}
