// 효과음: 파일 없이 Web Audio로 합성한다. 기본값은 끔.
import { prefs } from './settings.svelte';

let ctx: AudioContext | null = null;
let fan: { osc: OscillatorNode; gain: GainNode; noise: AudioBufferSourceNode; filter: BiquadFilterNode } | null = null;

function ac() {
  if (!prefs.sound) return null;
  if (!ctx) {
    const C = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function noiseBuffer(c: AudioContext, sec = 1) {
  const b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function env(c: AudioContext, g: GainNode, peak: number, a: number, d: number) {
  const t = c.currentTime;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * prefs.volume), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

export function click() {
  const c = ac();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'square';
  o.frequency.value = 1800;
  o.connect(g).connect(c.destination);
  env(c, g, 0.08, 0.002, 0.03);
  o.start();
  o.stop(c.currentTime + 0.05);
}

export function ding(high = false) {
  const c = ac();
  if (!c) return;
  for (const [f, delay] of [
    [high ? 1320 : 988, 0],
    [high ? 1760 : 1318, 0.09],
  ]) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    o.connect(g).connect(c.destination);
    const t = c.currentTime + delay;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25 * prefs.volume + 0.0002, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.start(t);
    o.stop(t + 0.7);
  }
}

export function burn() {
  const c = ac();
  if (!c) return;
  // '퍽' 뒤 지지직
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(140, c.currentTime);
  o.frequency.exponentialRampToValueAtTime(40, c.currentTime + 0.25);
  o.connect(g).connect(c.destination);
  env(c, g, 0.5, 0.005, 0.3);
  o.start();
  o.stop(c.currentTime + 0.35);
  const n = c.createBufferSource();
  n.buffer = noiseBuffer(c, 1);
  const f = c.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 2500;
  const g2 = c.createGain();
  n.connect(f).connect(g2).connect(c.destination);
  const t = c.currentTime + 0.2;
  g2.gain.setValueAtTime(0.0001, t);
  for (let i = 0; i < 8; i++) {
    g2.gain.setValueAtTime(Math.random() * 0.12 * prefs.volume + 0.0001, t + i * 0.06);
    g2.gain.setValueAtTime(0.0001, t + i * 0.06 + 0.03);
  }
  n.start(t);
  n.stop(t + 0.6);
}

export function fanStart() {
  const c = ac();
  if (!c || fan) return;
  const osc = c.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = 90;
  const noise = c.createBufferSource();
  noise.buffer = noiseBuffer(c, 2);
  noise.loop = true;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 400;
  filter.Q.value = 0.8;
  const gain = c.createGain();
  gain.gain.value = 0.0001;
  osc.connect(filter);
  noise.connect(filter);
  filter.connect(gain).connect(c.destination);
  gain.gain.exponentialRampToValueAtTime(0.05 * prefs.volume + 0.0002, c.currentTime + 0.2);
  osc.start();
  noise.start();
  fan = { osc, gain, noise, filter };
}
export function fanStep(step: number) {
  const c = ctx;
  if (!c || !fan) return;
  fan.osc.frequency.linearRampToValueAtTime(90 + step * 50, c.currentTime + 0.15);
  fan.filter.frequency.linearRampToValueAtTime(400 + step * 300, c.currentTime + 0.15);
  fan.gain.gain.linearRampToValueAtTime((0.05 + step * 0.02) * prefs.volume + 0.0002, c.currentTime + 0.15);
  click();
}
export function fanStop() {
  const c = ctx;
  if (!c || !fan) return;
  const f = fan;
  fan = null;
  f.gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.3);
  f.osc.stop(c.currentTime + 0.35);
  f.noise.stop(c.currentTime + 0.35);
}
