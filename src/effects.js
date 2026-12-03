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

// Banner text rendered once (with its blur) to an offscreen canvas, then just scaled each frame.
const bannerCache = new Map();
function bannerSprite(text, color, px) {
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
  g.shadowColor = color; g.shadowBlur = px * 0.45;
  g.fillStyle = color; g.fillText(text, c.width / 2, c.height / 2);
  g.shadowBlur = 0; g.globalAlpha = 0.85; g.fillStyle = '#ffffff'; g.fillText(text, c.width / 2, c.height / 2);
  bannerCache.set(key, c);
  return c;
}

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
    this.resize();
    addEventListener('resize', () => this.resize());
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.frame(dt, now / 1000);
      requestAnimationFrame(loop);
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

  add(item) { this.items.push(item); }

  frame(dt, t) {
    const ctx = this.ctx;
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

  banner(text, color, life = 2.6) {
    // Only one banner at a time: a new one replaces whatever is showing.
    let age = 0;
    const token = (this.bannerToken = {});
    this.add({
      update: (dt) => { age += dt; return age < life && this.bannerToken === token; },
      draw: (ctx) => {
        const { x, y, size } = this.getBoard();
        // Where is there room? 9:16 layouts have space below the board, 16:9 layouts beside it.
        const below = this.h - (y + size), right = this.w - (x + size), left = x;
        let cx = x + size / 2, cy = y + size / 2, room = size;   // default: over the board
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
        const scale = (0.7 + 0.3 * (1 - Math.pow(1 - inK, 3))) * fit;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(inK, outK);
        ctx.translate(cx, cy); ctx.scale(scale, scale);
        ctx.drawImage(img, -img.width / 2, -img.height / 2);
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
    // Heartbeat: two quick pulses per second-ish.
    const beat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2.2)), 8) * this.lowTime;
    const cx = x + size / 2, cy = y + size / 2;
    const g = ctx.createRadialGradient(cx, cy, size * 0.45, cx, cy, size * 0.9);
    g.addColorStop(0, PALETTE.red + '0)');
    g.addColorStop(1, PALETTE.red + (0.15 + beat * 0.45) + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  // ---------- chess events ----------

  play(ev) {
    const pal = PALETTE[ev.color] || PALETTE.w;
    switch (ev.type) {
      case 'move': {
        this.trail(ev.from, ev.to, pal.glow, 0.45, 0.1);
        const c = this.center(ev.to);
        this.ring(c.x, c.y, { color: pal.main, maxR: c.s * 0.6, life: 0.4, width: 3 });
        break;
      }
      case 'capture': {
        const c = this.center(ev.square);
        const w = PIECE_WEIGHT[ev.victim] || 1;
        const victimPal = PALETTE[ev.victimColor] || PALETTE.b;
        this.squareFlash(ev.square, pal.glow, 0.5);
        this.burst(c.x, c.y, { count: Math.min(70, Math.round(24 * w)), speed: 220 + 60 * w, colors: [victimPal.main, victimPal.alt, '#ffffff'], size: 3 + w, gravity: 500 });
        this.ring(c.x, c.y, { color: victimPal.main, maxR: c.s * (0.7 + w * 0.25), width: 4 + w * 1.5 });
        if (w >= 3) { this.shake = Math.max(this.shake, 0.4); this.banner('QUEEN DOWN', victimPal.main, 1.6); }
        break;
      }
      case 'castle': {
        this.trail(ev.kingFrom, ev.kingTo, pal.glow, 0.9, 0.3);
        this.trail(ev.rookFrom, ev.rookTo, pal.glow, 0.9, 0.3);
        for (const sq of [ev.kingTo, ev.rookTo]) {
          const c = this.center(sq);
          this.burst(c.x, c.y, { count: 18, speed: 160, colors: [pal.main, pal.alt], gravity: -80, life: 0.8 });
        }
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
        this.burst(c.x, c.y, { count: 60, speed: 300, colors: [pal.main, pal.alt, '#ffffff'], gravity: -200, life: 1.2 });
        this.banner('PROMOTION', pal.main, 1.6);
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
        this.banner('CHECKMATE', win.main, 3.2);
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
        this.edgeGlow('rgba(255, 196, 80, ', 2.5, 1);
        this.banner('KING OF THE HILL', '#ffd36b', 3.2);
        break;
      }
      case 'stalemate':
      case 'draw':
        this.edgeGlow('rgba(120, 200, 255, ', 2, 0.8);
        this.banner(ev.type === 'stalemate' ? 'STALEMATE' : 'DRAW', '#8fd4ff', 2.4);
        break;
      case 'gameover': {
        const win = PALETTE[ev.winner] || { main: '#8fd4ff', glow: 'rgba(120, 200, 255, ' };
        this.edgeGlow(win.glow, 2, 0.9);
        this.banner(ev.text || 'GAME OVER', win.main, 2.6);
        break;
      }
    }
  }
}
