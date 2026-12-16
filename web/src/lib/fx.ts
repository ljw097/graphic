// 파티클: 화면 전체에 canvas 1개, 동시에 90개 이하
import { fx } from './settings.svelte';

interface P {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  kind: 'spark' | 'confetti' | 'smoke' | 'dust' | 'ray' | 'orb' | 'streak' | 'ember';
  rot: number;
  vr: number;
}

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
const ps: P[] = [];
let raf = 0;
let last = 0;
const MAX = 90;

function ensure() {
  if (canvas) return;
  canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '70' });
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resize();
  addEventListener('resize', resize);
}
function resize() {
  if (!canvas) return;
  const d = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * d;
  canvas.height = innerHeight * d;
  ctx?.setTransform(d, 0, 0, d, 0, 0);
}

function add(p: Omit<P, 'rot' | 'vr'> & Partial<P>) {
  if (!fx.particles) return;
  ensure();
  if (ps.length >= MAX) ps.shift();
  ps.push({ rot: 0, vr: 0, ...p } as P);
  if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }
}

function loop(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (!ctx || !canvas) return;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.life += dt * 1000;
    if (p.life >= p.max) {
      ps.splice(i, 1);
      continue;
    }
    const k = p.life / p.max;
    if (p.kind === 'confetti') {
      p.vy += 300 * dt;
      p.vx *= 0.99;
    } else if (p.kind === 'smoke') {
      p.vy -= 10 * dt;
      p.size += 14 * dt;
    } else if (p.kind === 'dust') p.vy += 60 * dt;
    else if (p.kind === 'streak') {
      p.vx *= 1 - 3 * dt;
      p.vy *= 1 - 3 * dt;
    } else if (p.kind === 'ember') {
      p.vy -= 40 * dt;
      p.vx += Math.sin((p.life + p.rot * 1000) / 120) * 30 * dt;
    }
    else if (p.kind === 'spark') p.vy += 200 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
    ctx.save();
    ctx.globalAlpha = p.kind === 'smoke' ? 0.45 * (1 - k) : p.kind === 'orb' ? Math.min(1, k * 3) : p.kind === 'ember' ? (1 - k) * (0.6 + 0.4 * Math.sin(p.life / 40)) : 1 - k * k;
    ctx.fillStyle = p.color;
    if (p.kind === 'orb' || p.kind === 'streak' || p.kind === 'ember') {
      // 빛나는 알갱이: 겹칠수록 밝아진다
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = p.color;
      ctx.lineCap = 'round';
      ctx.lineWidth = p.size;
      const tail = p.kind === 'ember' ? 0.02 : 0.05;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * tail, p.y - p.vy * tail);
      ctx.stroke();
      ctx.restore();
      continue;
    }
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    if (p.kind === 'spark') {
      ctx.fillRect(-p.size, -1, p.size * 2, 2);
      ctx.fillRect(-1, -p.size / 2, 2, p.size);
    } else if (p.kind === 'confetti') ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    else {
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  if (ps.length) raf = requestAnimationFrame(loop);
  else {
    raf = 0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** 전기 스파크 (파랑→흰색, 수명 300ms) */
export function sparks(x: number, y: number, n: number, w = 80, h = 40) {
  for (let i = 0; i < n; i++)
    add({
      x: x + rnd(-w / 2, w / 2),
      y: y + rnd(-h / 2, h / 2),
      vx: rnd(-120, 120),
      vy: rnd(-160, 40),
      life: 0,
      max: 300,
      size: rnd(2, 4),
      color: Math.random() < 0.5 ? '#8fb4ff' : '#ffffff',
      kind: 'spark',
    });
}
/** 종이 조각 */
export function confetti(n: number, colors: string[]) {
  for (let i = 0; i < n; i++)
    add({
      x: rnd(0, innerWidth),
      y: rnd(-40, 0),
      vx: rnd(-40, 40),
      vy: rnd(60, 200),
      life: 0,
      max: 1500,
      size: rnd(6, 10),
      color: colors[i % colors.length],
      kind: 'confetti',
      vr: rnd(-8, 8),
    });
}
/** 회색 연기 알갱이 */
export function smoke(x: number, y: number, n = 15) {
  for (let i = 0; i < n; i++)
    add({ x: x + rnd(-40, 40), y: y + rnd(-10, 10), vx: rnd(-15, 15), vy: rnd(-70, -30), life: rnd(0, 200), max: 1200, size: rnd(4, 9), color: '#8a8a8f', kind: 'smoke' });
}
/** 금가루 */
export function goldDust(n = 40) {
  for (let i = 0; i < n; i++)
    add({ x: rnd(0, innerWidth), y: rnd(-20, innerHeight * 0.3), vx: rnd(-20, 20), vy: rnd(20, 80), life: 0, max: 1600, size: rnd(1.5, 3), color: Math.random() < 0.5 ? '#F2D16B' : '#C9A227', kind: 'dust' });
}
/** 에너지 모으기: 둘레에서 생겨 가운데로 빨려 들어간다 */
export function charge(x: number, y: number, n: number, color: string, r = 160) {
  for (let i = 0; i < n; i++) {
    const a = rnd(0, Math.PI * 2);
    const d = rnd(r * 0.7, r * 1.2);
    const max = rnd(380, 560);
    add({
      x: x + Math.cos(a) * d,
      y: y + Math.sin(a) * d,
      vx: (-Math.cos(a) * d) / (max / 1000),
      vy: (-Math.sin(a) * d) / (max / 1000),
      life: 0,
      max,
      size: rnd(1.5, 3),
      color: Math.random() < 0.3 ? '#ffffff' : color,
      kind: 'orb',
    });
  }
}
/** 터지는 빛줄기: 가운데에서 사방으로 퍼진다 */
export function burst(x: number, y: number, n: number, colors: string[]) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd(-0.1, 0.1);
    const v = rnd(380, 720);
    add({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: rnd(450, 700), size: rnd(2, 3.5), color: colors[i % colors.length], kind: 'streak' });
  }
}
/** 불씨: 흔들리며 위로 올라간다 */
export function embers(x: number, y: number, n = 16) {
  for (let i = 0; i < n; i++)
    add({
      x: x + rnd(-60, 60),
      y: y + rnd(-20, 30),
      vx: rnd(-20, 20),
      vy: rnd(-90, -30),
      life: rnd(0, 150),
      max: rnd(900, 1400),
      size: rnd(1.5, 2.5),
      color: Math.random() < 0.5 ? '#ff8a3d' : '#ffcf5a',
      kind: 'ember',
      rot: Math.random(),
    });
}
