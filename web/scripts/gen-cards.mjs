// 레벨별 그래픽카드 도트 스프라이트를 PNG로 만든다 (web/static/assets/cards/).
// +0부터 +20까지 레벨마다 모양이 하나씩 있다(LEVELS). 낮은 레벨은 낡고 투박하게, 높은 레벨은 화려하게.
// 좌표는 40×24 칸 기준(칸 중심이 정수)으로 쓰고, 실제 그림은 S배 해상도(80×48)로 찍는다.
// 실행: node web/scripts/gen-cards.mjs [--preview 미리보기.png]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const S = 2; // 해상도 배율 (board 등 일부 부품이 픽셀 행 번호를 쓰므로 2로 고정)
const P = 1 / S; // 한 픽셀의 칸 단위 크기
const FW = 40 * S;
const FH = 24 * S;
const FRAMES = 4;
const out = path.resolve(import.meta.dirname, '../static/assets/cards');

// ---------- 색 ----------
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)).concat(255);
const lit = (c, t) => mix(c, [255, 255, 255], t);
const dim = (c, t) => mix(c, [0, 0, 0], t);

const K = {
  outline: hex('#0E0F12'),
  black: hex('#17181C'),
  dark: hex('#22242A'),
  dark2: hex('#2C2F36'),
  gun: hex('#3A3D45'),
  gunHi: hex('#4C505A'),
  silver: hex('#C9CED6'),
  silverHi: hex('#E8EBEF'),
  silverLo: hex('#8E949E'),
  metal: hex('#B4BAC4'),
  metalLo: hex('#7E848F'),
  port: hex('#2A2D33'),
  pcb: hex('#1E5E45'),
  pcbHi: hex('#2E7D5C'),
  chip: hex('#15171B'),
  goldA: hex('#E2BE55'),
  goldB: hex('#A8862E'),
  blade: hex('#5E636E'),
  bladeHi: hex('#7A808C'),
  bladeLo: hex('#43474F'),
  gap: hex('#121317'),
  hub: hex('#9AA0AB'),
  hubHi: hex('#D5D9DF'),
  white: hex('#FFFFFF'),
};

const GRADE = {
  common: hex('#8A8F98'),
  rare_g: hex('#2F9E6B'),
  rare: hex('#3B6FE0'),
  hero: hex('#8B5CF6'),
  legend: hex('#E8833A'),
  myth: hex('#C9A227'),
};
const gradeOf = (lv) => (lv <= 4 ? 'common' : lv <= 9 ? 'rare_g' : lv <= 14 ? 'rare' : lv <= 17 ? 'hero' : lv <= 19 ? 'legend' : 'myth');

const hue = (h) => {
  const k = (n) => (n + h * 6) % 6;
  const f = (n) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [Math.round(255 * f(5)), Math.round(255 * f(3)), Math.round(255 * f(1)), 255];
};

// ---------- 캔버스 ----------
class Sheet {
  constructor(frames) {
    this.frames = frames;
    this.w = FW * frames;
    this.data = new Uint8ClampedArray(this.w * FH * 4);
    this.f = 0;
  }
  set(px, py, c) {
    if (!c || px < 0 || py < 0 || px >= FW || py >= FH) return;
    this.data.set(c, (py * this.w + this.f * FW + px) * 4);
  }
  get(px, py) {
    if (px < 0 || py < 0 || px >= FW || py >= FH) return null;
    const i = (py * this.w + this.f * FW + px) * 4;
    return this.data[i + 3] ? [...this.data.subarray(i, i + 4)] : null;
  }
}
const U = (px) => (px + 0.5) / S - 0.5; // 픽셀 → 칸 좌표
/** 칸 x0..x1, y0..y1 (양 끝 칸 포함) 안의 픽셀마다 fn(u, v, px, py) */
function paint(s, x0, y0, x1, y1, fn) {
  const pyA = Math.max(0, Math.floor((y0 - 0.5) * S));
  const pyB = Math.min(FH, Math.ceil((y1 + 1) * S));
  const pxA = Math.max(0, Math.floor((x0 - 0.5) * S));
  const pxB = Math.min(FW, Math.ceil((x1 + 1) * S));
  for (let py = pyA; py < pyB; py++)
    for (let px = pxA; px < pxB; px++) {
      const u = U(px);
      const v = U(py);
      if (u < x0 - 0.5 || u >= x1 + 0.5 || v < y0 - 0.5 || v >= y1 + 0.5) continue;
      const c = fn(u, v, px, py);
      if (c) s.set(px, py, c);
    }
}
const inR = (u, a, b) => u >= a - 0.5 && u < b + 0.5;
const near = (u, a) => Math.abs(u - a) < 0.5;
const rnd = Math.round;
/** 둥근 점 */
function dot(s, x, y, r, c, c2) {
  paint(s, x - r - 1, y - r - 1, x + r + 1, y + r + 1, (u, v) => {
    const d = Math.hypot(u - x, v - y);
    if (d > r) return null;
    return c2 && d < r * 0.45 ? c2 : c;
  });
}

// ---------- 공통 부품 ----------
function bracket(s) {
  paint(s, 0, 1, 2, 20, (u, v, px) => {
    if (px === 0) return K.metalLo;
    if (inR(v, 4, 6) || inR(v, 9, 11) || inR(v, 14, 16)) return px >= 2 && px <= 3 ? K.port : K.metalLo;
    return px === 1 ? lit(K.metal, 0.3) : K.metal;
  });
  paint(s, 1, 21, 2, 22, () => K.metalLo);
}

function board(s, { backplate } = {}) {
  paint(s, 3, 18, 39, 19, (u, v, px, py) => {
    if (backplate && py === 36) return backplate;
    if (backplate && py === 37) return dim(backplate, 0.35);
    if (inR(u, 33, 36) && v < 18.5) return K.chip;
    if ((px * 7 + py * 3) % 13 === 0) return K.pcbHi;
    return v > 18.5 ? dim(K.pcb, 0.25) : K.pcb;
  });
  paint(s, 8, 20, 31, 21, (u, v, px, py) => {
    if (inR(u, 15, 15)) return null; // 홈
    if (px % 2 === 1) return py === 40 ? K.goldB : null;
    if (py === 40 || py === 43) return K.goldB;
    return K.goldA;
  });
}

function powerPlug(s, x0 = 31) {
  paint(s, x0, 1, x0 + 4, 2, (u, v, px, py) => {
    if (py === 2) return K.outline;
    if (py === 3) return K.port;
    return px % 2 ? K.chip : K.port;
  });
}

/** 팬 */
function fan(s, cx, cy, r, o = {}) {
  const { blades = 7, ring, ringLo, ringW = 0.9, hub = K.hub, hubHi = K.hubHi, accent, bladeC = K.blade, bladeHi = K.bladeHi, bladeLo = K.bladeLo, gap = K.gap, sweep = 0.18, fill = 0.42, hubR, still = false, spec = true, frameOf, missing } = o;
  const f = still ? 0 : frameOf ? frameOf(s.f) : s.f;
  const gapAt = (a, d) => (typeof gap === 'function' ? gap(a, d) : gap);
  const hr = hubR ?? Math.max(1.1, r * 0.26);
  paint(s, cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1, (u, v) => {
    const dx = u - cx;
    const dy = v - cy;
    const d = Math.hypot(dx, dy);
    if (d > r + 0.1) return null;
    const a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5;
    if (ring && d > r - ringW) return ringLo && d > r - P * 1.1 ? ringLo : d < r - ringW + P && dy < 0 ? lit(ring, 0.25) : ring;
    if (d > r - ringW - 0.45) return gapAt(a, d);
    if (accent && d < hr + 0.55 && d >= hr) return accent;
    if (d < hr) {
      if (spec && Math.hypot(dx + hr * 0.35, dy + hr * 0.35) < hr * 0.35) return lit(hubHi, 0.5); // 허브 광택
      return d < hr * 0.6 ? hubHi : d > hr - P * 1.1 ? dim(hub, 0.3) : hub;
    }
    if (missing && a >= missing[0] && a < missing[1]) return gapAt(a, d); // 부러진 날개
    const t = (((a * blades + d * sweep + f / FRAMES) % 1) + 1) % 1;
    if (t < fill) return t < 0.1 ? bladeHi : bladeC;
    if (t < fill + 0.07) return bladeLo;
    return gapAt(a, d);
  });
}

/** 덮개 (모서리 깎기, 1픽셀 테두리, 위 밝은 선·아래 그림자) */
function shroud(s, body, { cut = 1, edge = K.outline, bevel = true } = {}) {
  paint(s, 3, 3, 39, 17, (u, v, px, py) => {
    const ex = Math.min(u + 0.5 - 3, 39.5 - u);
    const ey = Math.min(v + 0.5 - 3, 17.5 - v);
    if (ex + ey < cut) return null;
    if (ex < P || ey < P || ex + ey < cut + P * 1.4) return typeof edge === 'function' ? edge(u, v, px, py) : edge;
    const c = typeof body === 'function' ? body(u, v, px, py) : body;
    if (!c || !bevel) return c;
    if (ey < P * 2 && v < 10) return lit(c, 0.14);
    if (ey < P * 2 && v > 10) return dim(c, 0.18);
    return c;
  });
}

/** 반짝임 (칸 좌표) */
function sparkle(s, [x, y], small = false) {
  const cx = rnd((x + 0.5) * S - 0.5);
  const cy = rnd((y + 0.5) * S - 0.5);
  s.set(cx, cy, K.white);
  if (small) return;
  const Y = hex('#FFF3B0');
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) s.set(cx + dx, cy + dy, Y);
  for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) s.set(cx + dx, cy + dy, mix(Y, hex('#C9A227'), 0.4));
}

/** 낡은 카드: 색이 바래고 먼지·긁힘 (프레임과 상관없이 같은 자리) */
function grime(s) {
  const dust = hex('#A08F72');
  for (let py = 2; py < 40; py++)
    for (let px = 6; px < FW; px++) {
      const c = s.get(px, py);
      if (!c) continue;
      const u = U(px);
      const v = U(py);
      const g = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
      let o = dim(mix(c, [g, g * 0.97, g * 0.9, 255], 0.38), 0.08);
      const n = ((px * 2654435761) ^ (py * 40503)) >>> 0;
      if (n % 17 === 0) o = mix(o, dust, 0.6); // 먼지
      else if (n % 29 === 1) o = mix(o, dust, 0.3);
      if (Math.abs(v - (5 + u * 0.35)) < P * 0.6 && u > 18 && u < 34) o = lit(o, 0.3); // 긁힘
      if (Math.abs(v - (14 - u * 0.2)) < P * 0.6 && u > 6 && u < 14) o = lit(o, 0.25);
      s.set(px, py, o);
    }
}

/** 탄 카드: 회색으로 그을리고 가운데가 녹아 구멍 */
function burn(s) {
  for (let py = 0; py < FH; py++)
    for (let px = 0; px < FW; px++) {
      const c = s.get(px, py);
      if (!c) continue;
      const u = U(px);
      const v = U(py);
      const g = Math.round(c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11);
      let val = Math.round(g * 0.75);
      const d = Math.sqrt((u - 21) ** 2 * 0.55 + (v - 10) ** 2);
      const n = ((px * 73856093) ^ (py * 19349663)) & 7;
      if (d < 6 + (n % 3)) val = Math.round(val * 0.35);
      else if (d < 10 && n < 3) val = Math.round(val * 0.5);
      let col = [val, Math.round(val * 0.96), Math.round(val * 0.92), 255];
      const inS = u >= 2.5 && u < 39.5 && v >= 2.5 && v < 17.5;
      if (inS && d >= 2.4 && d < 3.4 && n < 4) col = hex(n < 2 ? '#E2571C' : '#7C2D12');
      if (inS && d < 2.4) col = hex('#0A0A0B');
      s.set(px, py, col);
    }
}

const oct = (u, v, cx, k = 0.72) => {
  const dx = Math.abs(u - cx);
  const dy = Math.abs(v - 10);
  return Math.max(dx, dy, (dx + dy) * k);
};

// ---------- 모양 ----------
const DESIGNS = {
  // 고장 난 DIY 3팬: 첫 팬은 덜덜 흔들리고, 둘째 팬은 걸려서 앞뒤로 떨고, 셋째 팬은 날개가 부러진 채 멈춰 내려앉았다.
  // 틀 모서리가 깨지고, 청테이프로 땜질하고, 전선이 늘어지고, 연기가 나고, 빨간 경고등이 깜빡인다.
  brownTriple(s, G) {
    const beige = hex('#E6D2B0');
    const beigeLo = hex('#BFA987');
    const blade = hex('#8E5544');
    const f = s.f;
    powerPlug(s, 33);
    shroud(s, (u, v) => {
      // 깨져 나간 오른쪽 위 모서리 (들쭉날쭉)
      const jag = (u - 34) * 0.9 + (6.5 - v) - (Math.floor(u * 2) % 2) * 0.5;
      if (u > 34 && v < 6.5 && jag > 1.2) return null;
      if (u > 34 && v < 6.5 && jag > 0.6) return hex('#6E604A'); // 깨진 단면
      const cell = u < 14.5 ? 9 : u < 26.5 ? 21 : 33;
      const dx = Math.abs(u - cell);
      const dy = Math.abs(v - 10);
      if ((near(u, 15) || near(u, 27)) && v > 3.5 && v < 16.5) return K.black;
      if (dx >= 4.3 && dy >= 5.3) return Math.hypot(dx - 5, dy - 6) < 0.6 ? K.black : K.outline; // 나사 구멍
      if (v < 4.5) return beige;
      return beigeLo;
    }, { cut: 1, edge: hex('#8C7A5E') });
    const brown = { blades: 9, fill: 0.55, sweep: 0.3, hub: blade, hubHi: hex('#B06E5A'), accent: G, bladeC: blade, bladeHi: hex('#B06E5A'), bladeLo: hex('#6A3D31'), gap: hex('#3A3F45'), hubR: 1.8 };
    fan(s, 9 + [0, 0.5, 0, -0.5][f], 10 + [0, -0.5, 0.5, 0][f], 5.5, brown); // 덜덜 흔들림
    fan(s, 21, 10, 5.5, { ...brown, frameOf: (k) => [0, 1, 0, 1][k] }); // 걸려서 앞뒤로 떪
    // 셋째 팬: 짝 안 맞는 회색, 날개 하나 부러짐, 멈춘 채 아래로 처짐
    fan(s, 33.4, 11.2, 5.2, { still: true, blades: 5, fill: 0.5, sweep: 0.1, hub: K.gun, hubHi: K.blade, bladeC: hex('#6B6F75'), bladeHi: hex('#80848A'), bladeLo: hex('#4D5055'), gap: hex('#202226'), hubR: 1.4, missing: [0.58, 0.82] });
    paint(s, 29, 7, 37, 15, (u, v) => (Math.abs(v - (8 + (u - 29) * 0.75)) < 0.28 && Math.hypot(u - 33.4, v - 11.2) < 5.2 ? K.black : null)); // 금
    if (f % 2) { // 스파크
      dot(s, 34, 10.6, 0.6, hex('#FFB020'), K.white);
      for (const [dx, dy] of [[1, -1], [-1, -1], [1.2, 0.6]]) paint(s, 34 + dx, 10.6 + dy, 34 + dx, 10.6 + dy, (u, v, px, py) => (px % 2 === 0 && py % 2 === 0 ? hex('#FFE066') : null));
    }
    // 청테이프 땜질 (팬 둘째와 셋째 사이 위쪽)
    paint(s, 23, 2, 31, 7, (u, v, px) => {
      const c = 2.6 + (u - 23) * 0.5;
      if (Math.abs(v - c) > 0.95) return null;
      if ((u < 23.6 || u > 30.4) && (px + Math.floor(v * 2)) % 2) return null; // 찢긴 끝
      return px % 3 === 0 ? hex('#8C9096') : hex('#A9ADB3');
    });
    // 케이블타이
    for (const x of [14.75, 26.75]) paint(s, x - 0.5, 16.5, x + 0.5, 18, () => K.black);
    paint(s, 14.25, 2, 15.25, 3.5, () => K.black);
    paint(s, 15.2, 0.6, 15.4, 1.5, () => K.dark2);
    paint(s, 27.2, 18.5, 27.4, 20, () => K.dark2);
    // 늘어진 전선 (빨강·검정): 전원 단자에서 깨진 모서리 너머로 축 처진다
    for (const [col, off] of [[hex('#C8352E'), 0], [K.black, 0.5]])
      paint(s, 33, 2, 39.4, 13, (u, v) => {
        const t = u - 33.5 - off;
        if (t < 0) return null;
        const yy = 2.6 + off * 0.3 + t * t * 0.32;
        return Math.abs(v - yy) < 0.3 && yy < 12.5 ? col : null;
      });
    // 연기 (위로 올라가며 옅어짐)
    const smoke = [[29, 1.6], [28.6, 1.0], [29.4, 0.5], [29, 0.0]];
    for (let i = 0; i < 2; i++) {
      const [x, y] = smoke[(f + i * 2) % 4];
      dot(s, x, y + 0.7, 1.05 - i * 0.25, mix(hex('#9A9A9A'), hex('#DADADA'), i * 0.6), hex('#BDBDBD'));
    }
    board(s, { backplate: K.black });
    // 빨간 경고등 깜빡임
    paint(s, 5, 18, 5.4, 18.4, () => (f % 2 ? hex('#4A1210') : hex('#FF3B30')));
  },

  // 갈색 2팬: 짙은 갈색 덮개, 베이지 팔각 링, 갈색 날개, 가운데 금속 V
  brownTwin(s, G) {
    const body = hex('#4A3A35');
    const bodyHi = hex('#5C4943');
    const beige = hex('#E6D2B0');
    const beigeLo = hex('#BFA987');
    const blade = hex('#8E5544');
    powerPlug(s);
    shroud(s, (u, v) => {
      const o = Math.min(oct(u, v, 12, 0.74), oct(u, v, 30, 0.74));
      if (o <= 7.6) return o > 6.7 ? (v < 10 ? beige : beigeLo) : hex('#2A2523');
      const vv = Math.abs(u - 21) - (v - 4) * 0.55;
      if (vv < 1.2 && vv > -1.4 && v <= 12.5) return v < 8 ? K.silverLo : K.gun;
      if (u >= 36.5 && inR(v, 6, 14)) return K.silver;
      return v < 10 ? bodyHi : body;
    }, { cut: 2 });
    for (const cx of [12, 30]) fan(s, cx, 10, 5.9, { blades: 7, fill: 0.55, sweep: 0.3, hub: blade, hubHi: K.silver, accent: G, bladeC: blade, bladeHi: hex('#B06E5A'), bladeLo: hex('#6A3D31'), gap: K.black, hubR: 1.6 });
    board(s);
  },

  // 초기 블로워: 짙은 초록 덮개, 오른쪽 끝이 둥글고 방사형 팬, 세로 통풍구, 아래 구리 띠
  greenBlower(s, G) {
    const g0 = hex('#1F3A22');
    const g1 = hex('#2F5A2E');
    const g2 = hex('#6FBF3A');
    const cu = hex('#B8734A');
    const cuHi = hex('#E3A47A');
    powerPlug(s, 22);
    paint(s, 3, 3, 39, 17, (u, v, px) => {
      const ex = Math.min(u + 0.5 - 3, 39.5 - u);
      const ey = Math.min(v + 0.5 - 3, 17.5 - v);
      if (u > 32 && v < 10) {
        const rr = Math.hypot(u - 32, v - 10);
        if (rr > 7.6) return null;
        if (rr > 7.6 - P * 1.2) return K.outline;
      }
      if (ex < P || ey < P) return K.outline;
      if (v >= 14.5) return v < 15.5 ? cuHi : cu;
      if (inR(u, 6, 13) && inR(v, 5, 12) && rnd(u) % 2 === 0) return near(v, 5) || near(v, 12) ? K.dark : px % 2 ? K.black : K.outline;
      const sw = Math.abs(v - 6 - (u - 14) * 0.25);
      if (u >= 13.5 && u <= 30.5 && sw < 1.2) return sw < 0.45 ? lit(g2, 0.2) : mix(g1, g2, 0.55);
      return v < 9 ? g1 : g0;
    });
    fan(s, 32, 10, 5.4, { blades: 24, fill: 0.5, sweep: 0.05, ring: K.black, hub: K.dark2, hubHi: K.gun, accent: g2, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black });
    board(s);
  },

  // 블로워형 단일팬: 은색 각진 덮개, 왼쪽 검은 방열핀
  silverBlower(s, G) {
    powerPlug(s);
    shroud(s, (u, v, px) => {
      if (inR(u, 5, 14) && inR(v, 5, 15)) return px % 2 ? K.black : K.dark2;
      if (inR(u, 5, 14) && near(v, 4)) return K.silverLo;
      if (inR(u, 5, 14) && near(v, 16)) return K.dark;
      if (near(v, 4)) return K.silverHi;
      if (near(v, 16)) return K.silverLo;
      if (u > 17.5 && ((u + v) % 9) < P * 1.2) return K.silverLo;
      return u < 17 || v < 7 || v > 13 ? K.silver : lit(K.silver, 0.15);
    });
    fan(s, 26.5, 10, 6.2, { ring: K.silverLo, ringLo: dim(K.silverLo, 0.3), accent: G, blades: 9, sweep: 0.12 });
    for (const [x, y] of [[18, 5], [35, 5], [18, 15], [35, 15]]) dot(s, x, y, 0.55, K.silverLo, K.gun);
    board(s);
  },

  // 수수한 회색 3팬: 둥근 구멍 3개, 구리빛 방열판이 비치고, 하늘색 허브, 오른쪽 위 연기색 유리
  eagle(s, G) {
    const body = hex('#5A5E66');
    const bodyLo = hex('#4A4E55');
    powerPlug(s, 33);
    shroud(s, (u, v) => {
      if (u > 25 && v < 6.2 && v - 3 < (u - 25) * 0.45) return v < 4.5 ? hex('#7C838E') : hex('#2E3238'); // 연기색 유리
      if ((Math.abs(u - 15.3) < P || Math.abs(u - 26.7) < P) && v > 4 && v < 16) return dim(body, 0.25);
      return v < 10 ? body : bodyLo;
    }, { cut: 2, edge: hex('#33363C') });
    for (const cx of [9.6, 21, 32.4])
      fan(s, cx, 10.6, 5.6, { blades: 13, fill: 0.45, sweep: 0.35, ring: hex('#3A3D43'), hub: hex('#C7D3DC'), hubHi: hex('#E6EDF2'), accent: hex('#6FA8D6'), bladeC: hex('#3C3F45'), bladeHi: hex('#55585F'), bladeLo: hex('#2A2C31'), gap: hex('#8A5A3C'), hubR: 1.7 });
    board(s);
  },

  // 라임 2팬: 검은 덮개, 왼쪽 팬을 감싸는 등급 색 스우시, 오른쪽 사선 포인트
  swoosh(s, C) {
    const G = lit(C, 0.1);
    const GL = lit(C, 0.45);
    const GD = dim(C, 0.3);
    powerPlug(s);
    shroud(s, (u, v, px, py) => {
      const d = Math.hypot(u - 13.5, v - 10);
      if (d >= 6.2 && d < 8.2 && u < 22) return d < 6.6 ? lit(GL, 0.4) : d < 7.1 ? GL : G;
      if (near(v, 4)) return K.dark2;
      if (inR(v, 14, 16) && inR(u, 24, 37) && ((px - py) % 6 + 6) % 6 < 2) return G;
      if (near(v, 16)) return K.black;
      return K.dark;
    }, { cut: 2 });
    fan(s, 13.5, 10, 6.2, { ring: GD, accent: G });
    fan(s, 30, 9.5, 5.6, { ring: K.gun, accent: G });
    board(s);
  },

  // 반투명 검은 2팬: 양 끝 스모크 아크릴, 가운데 방열핀이 비침, 큰 평면 허브
  smoked(s, G) {
    const acryl = hex('#4A4F58');
    const acrylHi = hex('#646A75');
    powerPlug(s);
    shroud(s, (u, v, px, py) => {
      if ((u <= 7.5 || u >= 34.5) && inR(v, 5, 15)) return py % 3 === 0 ? acrylHi : acryl;
      if (inR(u, 19, 23) && inR(v, 5, 15)) return px % 2 ? K.blade : K.dark;
      if (near(v, 4)) return K.gun;
      return v < 10 ? K.dark : K.black;
    }, { cut: 2, edge: K.silverLo });
    for (const cx of [12.5, 29.5]) fan(s, cx, 10, 6.2, { blades: 11, fill: 0.5, sweep: 0.3, ring: K.gun, hub: K.dark2, hubHi: K.gunHi, bladeC: hex('#484C55'), bladeHi: hex('#6E7480'), bladeLo: hex('#26282E'), gap: K.black, hubR: 2.0 });
    board(s);
  },

  // 은색 팔각 2팬: 팬마다 은색 팔각 틀, 가운데 위아래 검은 다이아몬드
  silverOct(s, G) {
    const GL = lit(G, 0.35);
    powerPlug(s);
    shroud(s, (u, v, px, py) => {
      const o = Math.min(oct(u, v, 12.5), oct(u, v, 29.5));
      if (o <= 8.3) {
        if (o > 7.4) return v < 10 ? K.silverHi : K.silverLo;
        const c = v < 9 ? K.silver : lit(K.silverLo, 0.25);
        return py % 3 === 0 ? lit(c, 0.1) : c; // 헤어라인
      }
      const md = Math.abs(u - 21) + Math.abs(v - 10);
      if (md >= 4 && md <= 6 && (v < 7 || v > 13)) return md < 4.5 ? K.gun : K.black;
      return v < 10 ? K.dark2 : K.dark;
    }, { cut: 2 });
    fan(s, 12.5, 10, 6.4, { accent: GL, hub: K.dark2, hubHi: K.gun, blades: 9 });
    fan(s, 29.5, 10, 6.4, { accent: GL, hub: K.dark2, hubHi: K.gun, blades: 9 });
    board(s);
  },

  // RGB 2팬: 짙은 각진 덮개, 가운데 RGB 줄이 프레임마다 색이 흐른다
  rgbTwin(s, G) {
    const rgb = [hex('#B46CFF'), hex('#FF5FA8'), hex('#FF9A3C'), hex('#5FA8FF')];
    powerPlug(s);
    shroud(s, (u, v, px, py) => {
      const o = Math.min(oct(u, v, 12, 0.74), oct(u, v, 30, 0.74));
      if (o <= 8.2) return o > 7.3 ? (v < 10 ? lit(K.gunHi, 0.25) : K.gunHi) : K.gun;
      if (inR(u, 19, 23) && (v <= 6.5 || v >= 13.5)) {
        if ((((px - py) % 4) + 4) % 4 < 2) return rgb[(s.f + (v > 10 ? 2 : 0) + (u > 21 ? 1 : 0)) % 4];
        return K.black;
      }
      if (near(v, 4)) return K.gun;
      return v < 10 ? K.dark2 : K.dark;
    }, { cut: 3 });
    for (const cx of [12, 30]) fan(s, cx, 10, 6.3, { ring: K.black, hub: K.silver, hubHi: K.silverHi, accent: dim(G, 0.1), blades: 7, sweep: 0.25 });
    board(s, { backplate: K.dark2 });
  },

  // 블로워 + RGB 줄무늬: 왼쪽 검은 판에 사선 RGB 줄, 오른쪽 은회색 판에 방사형 팬
  stripeBlower(s, G) {
    const stripes = [hex('#FF9A3C'), hex('#FF5FA8'), hex('#B46CFF'), hex('#5FA8FF'), hex('#3CE0E0')];
    powerPlug(s);
    shroud(s, (u, v, px, py) => {
      const diag = u + (v - 10) * 0.9;
      if (diag < 21) {
        const inside = u >= 4.5 && inR(v, 5, 15);
        if (inside && (px + py) % 4 === 0) {
          const k = Math.floor(((u - 5) / 16) * stripes.length + s.f * 0.5) % stripes.length;
          return stripes[(k + 5) % stripes.length];
        }
        if (inside && (px + py) % 4 === 1) return K.dark;
        return K.black;
      }
      if (diag < 22.2) return K.silverHi;
      if (v <= 5.5 || v >= 14.5) return K.silverLo;
      return v < 10 ? K.gunHi : K.gun;
    }, { cut: 2 });
    fan(s, 30.5, 10, 5.6, { blades: 24, fill: 0.5, sweep: 0.05, ring: K.black, hub: K.black, hubHi: K.dark, accent: K.silverHi, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black, hubR: 2.2, spec: false });
    board(s);
  },

  // 각진 검은 블로워 + 방열핀 창: 다면체 덮개, 왼쪽 창 안에 은색 가로 방열핀, 크롬 허브 블로워
  titan(s, G) {
    powerPlug(s, 20);
    shroud(s, (u, v, px, py) => {
      if (u >= 5 && u <= 22 && v >= 5.5 && v <= 14.5) {
        if (u < 5 + P || u > 22 - P || v < 5.5 + P || v > 14.5 - P) return K.silverLo; // 창 테
        return py % 2 ? K.silver : dim(K.silverLo, 0.2); // 가로 방열핀
      }
      const w = u * 0.55 + v;
      if (w % 4 < P * 0.9) return K.gun; // 면 경계
      return Math.floor(w / 4) % 2 ? hex('#24262C') : hex('#1A1B1F');
    }, { cut: 2, edge: K.black });
    fan(s, 31, 10, 5.8, { blades: 26, fill: 0.5, sweep: 0.04, ring: K.silverLo, ringW: 0.6, hub: K.silver, hubHi: K.silverHi, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black, hubR: 2.7, accent: G });
    board(s, { backplate: K.black });
  },

  // 워크스테이션 블로워: 무광 검정, 위쪽 금색 주름 방열핀이 물결치며 팬으로 이어짐, 금 테 팬
  workstation(s, G) {
    const gA = hex('#D9C08A');
    const gB = hex('#A89262');
    const gC = hex('#7E6B45');
    powerPlug(s, 20);
    shroud(s, (u, v, px) => {
      const yc = u < 20 ? 5 : 5 + (u - 20) * 0.45;
      if (inR(u, 4, 27) && Math.abs(v - yc) <= 1.1) return [gA, gB, gC][px % 3];
      if (u >= 36.5 && u < 37.5 && near(v, 15)) return G; // 상태 LED
      return v < 10 ? hex('#1E1F23') : hex('#141518');
    }, { cut: 1, edge: hex('#0A0A0C') });
    fan(s, 31.5, 10.5, 5.6, { blades: 26, fill: 0.5, sweep: 0.04, ring: gB, ringW: 0.6, ringLo: dim(gB, 0.3), hub: K.gun, hubHi: K.gunHi, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black, hubR: 2.6 });
    board(s, { backplate: K.black });
  },

  // 3팬 플래그십: 길고 두꺼운 덮개, 윗면 등급 색 라이트바
  triple(s, G) {
    const GL = lit(G, 0.4);
    powerPlug(s, 33);
    shroud(s, (u, v) => {
      if (near(v, 4)) return inR(u, 8, 34) ? (((u + s.f * 2) % 8) < 4 ? GL : G) : K.gunHi;
      if (near(v, 16)) return K.black;
      for (const mx of [15.5, 26.5]) if (Math.abs(Math.abs(u - mx) - (v - 5) * 0.12) < 0.35 && v >= 5.5 && v <= 15.5) return K.black;
      return v < 10 ? K.gun : K.dark2;
    }, { cut: 2 });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.5, { ring: K.black, hub: K.silverLo, hubHi: K.silverHi, blades: 7, sweep: 0.3 });
    board(s, { backplate: K.gun });
  },

  // 각진 3팬 + RGB: 건메탈 패널, 위쪽과 팬 사이 사선 RGB 막대가 흐른다
  trioRgb(s, G) {
    const rgb = [hex('#FF5FA8'), hex('#FFB13C'), hex('#FFE66B'), hex('#B46CFF')];
    powerPlug(s, 33);
    shroud(s, (u, v, px, py) => {
      if (near(v, 4) && inR(u, 6, 18)) return rgb[(Math.floor((u - 6) / 3) + s.f) % 4];
      for (const [x0, y0] of [[25, 4], [24, 14]])
        if (inR(v, y0, y0 + 2) && inR(u, x0, x0 + 5) && (((px + py) % 4) + 4) % 4 < 2) return rgb[(Math.floor((u - x0) / 2) + s.f + y0) % 4];
      if (Math.abs(u - 3 - (v - 3) * 0.6) < P * 0.7) return K.gunHi;
      return v < 10 ? K.gun : K.dark2;
    }, { cut: 3 });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.5, { blades: 7, fill: 0.5, sweep: 0.3, ring: K.black, hub: K.silver, hubHi: K.silverHi, hubR: 1.4, bladeC: K.dark2, bladeHi: K.gunHi, bladeLo: K.black });
    board(s, { backplate: K.dark2 });
  },

  // 흰색 RGB 3팬: 흰 덮개, 흰 날개 사이로 무지개빛, 윗면 무지개 띠
  whiteRgb(s, G) {
    const W = hex('#F1F2F4');
    const W2 = hex('#D9DCE1');
    const W3 = hex('#B9BEC6');
    powerPlug(s, 33);
    shroud(s, (u, v, px, py) => {
      if (near(v, 4) && inR(u, 7, 35)) return hue(((u - 7) / 29 + s.f / 4) % 1);
      if ((((px - py) % 10) + 10) % 10 === 0 && v > 5) return W2;
      return v < 10 ? W : lit(W2, 0.3);
    }, { cut: 2, edge: W3 });
    [9.6, 21, 32.4].forEach((cx, i) =>
      fan(s, cx, 10.6, 5.5, { blades: 9, fill: 0.5, sweep: 0.35, ring: W3, hub: W2, hubHi: W, bladeC: W, bladeHi: K.white, bladeLo: W3, gap: (a) => lit(hue((a + i / 3 + s.f / 8) % 1), 0.2) }),
    );
    board(s, { backplate: W3 });
  },

  // 화이트 3팬: 흰 덮개를 은색 알약 모양 테가 감싸고, 테 안 은색 빗살, 위로 분홍 조명이 비침
  aeroWhite(s, G) {
    const W = hex('#F4F3EF');
    const W2 = hex('#E2E0D9');
    const Sv = hex('#C9C4B5');
    const SvHi = hex('#EDE8DC');
    const pink = hex('#F3C6F0');
    powerPlug(s, 33);
    shroud(s, (u, v, px, py) => {
      const qx = Math.max(Math.abs(u - 21) - 11.5, 0);
      const pd = Math.hypot(qx, v - 10.5);
      if (pd > 6.1 && pd < 6.9) return v < 10 ? SvHi : Sv; // 알약 테
      if (pd <= 6.1) return (((px - py) % 3) + 3) % 3 === 0 ? Sv : W2; // 빗살
      if (v < 5) return mix(W, pink, 0.35); // 분홍 조명
      return v < 10 ? W : W2;
    }, { cut: 3, edge: Sv });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.5, { blades: 9, fill: 0.55, sweep: 0.35, hub: Sv, hubHi: SvHi, hubR: 1.8, bladeC: W, bladeHi: K.white, bladeLo: hex('#C8C6C0'), gap: hex('#7D7F86') });
    for (const [x, y] of [[36.2, 4.3], [37.2, 4.3], [36.7, 5.2]]) dot(s, x, y, 0.3, Sv);
    board(s, { backplate: W2 });
  },

  // 곰돌이: 흰 덮개, 곰 귀 달린 큰 흰 팬, 파란 곰 얼굴 허브, 오른쪽 파스텔 홀로그램 판에 작은 곰들
  bear(s, G) {
    const W = hex('#F4F5F7');
    const W2 = hex('#E1E4E9');
    const ear = hex('#C9CDD4');
    const blue = hex('#5B7FBF');
    const blueLo = hex('#3F5F9E');
    const holo = [hex('#F5B8E0'), hex('#D9B8F5'), hex('#B8C8F5'), hex('#A8DDF2')];
    powerPlug(s, 33);
    const bears = [[28.6, 11.4], [32.8, 11.4], [28.6, 14.6], [32.8, 14.6]];
    shroud(s, (u, v, px, py) => {
      for (const ex of [7, 23]) {
        const d = Math.hypot(u - ex, v - 5.5);
        if (d < 2.4) return d > 1.6 ? ear : W2; // 곰 귀
      }
      if (inR(u, 26, 36) && inR(v, 9, 15)) {
        if (u < 25.5 + P * 1.5 || v < 8.5 + P * 1.5) return hex('#E3B8F0');
        const c = holo[(((Math.floor((u + v) / 3) + s.f) % 4) + 4) % 4];
        for (const [bx, by] of bears) {
          const head = Math.hypot(u - bx, (v - by) * 1.2) < 1.3;
          const ears = Math.hypot(Math.abs(u - bx) - 1.05, v - (by - 1.15)) < 0.5;
          if (head || ears) {
            if (head && Math.abs(v - by) < P * 0.6 && Math.abs(Math.abs(u - bx) - 0.5) < P * 0.6) return dim(c, 0.5); // 눈
            return dim(c, 0.2);
          }
        }
        return lit(c, 0.3);
      }
      if (u >= 37.5 && inR(v, 5, 15)) return py % 2 ? K.silverLo : W2; // 통풍 그릴
      if (near(v, 4) && inR(u, 26, 34) && Math.abs((u % 4) - 2) < 0.6) return K.silverLo;
      return v < 10 ? W : lit(W2, 0.4);
    }, { cut: 2, edge: hex('#9FB3D9') });
    fan(s, 15, 10.3, 6.3, { blades: 7, fill: 0.55, sweep: 0.3, ring: W2, hub: blue, hubHi: blue, bladeC: W, bladeHi: K.white, bladeLo: W2, gap: hex('#9AA3AE'), hubR: 2.3, spec: false });
    // 허브 곰 얼굴: 귀, 눈, 입
    dot(s, 13.6, 8.3, 0.55, blueLo);
    dot(s, 16.4, 8.3, 0.55, blueLo);
    dot(s, 14.3, 10.1, 0.3, W);
    dot(s, 15.7, 10.1, 0.3, W);
    paint(s, 14.6, 11, 15.4, 11, (u, v, px, py) => (py === 22 ? hex('#D9E3F5') : null));
    board(s, { backplate: blue });
  },

  // 네온 그라데이션 3팬: 보라→분홍→주황 덮개에 홀로그램 무늬, 테두리를 따라 빛이 돈다
  neon(s, G) {
    const Pp = hex('#5B3BE0');
    const M = hex('#E0409A');
    const O = hex('#FF9A3C');
    const grad = (u) => { const t = Math.min(1, Math.max(0, u / 39)); return t < 0.6 ? mix(Pp, M, t / 0.6) : mix(M, O, (t - 0.6) / 0.4); };
    powerPlug(s, 33);
    shroud(s, (u, v, px, py) => {
      const base = dim(grad(u), 0.42);
      const k = (px * 3 + py * 5 + s.f * 5) % 13;
      if (k === 0) return lit(base, 0.4);
      if (k === 1) return lit(base, 0.15);
      return v < 10 ? lit(base, 0.08) : base;
    }, { cut: 3, edge: (u, v) => ((((u + v - s.f * 10) % 40) + 40) % 40 < 2.5 ? K.white : lit(grad(u), 0.3)) });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.6, { blades: 7, fill: 0.5, sweep: 0.3, ring: lit(grad(cx), 0.2), ringW: 0.6, hub: lit(grad(cx), 0.5), hubHi: K.white, hubR: 1.3, bladeC: K.dark2, bladeHi: K.gunHi, bladeLo: K.black });
    board(s, { backplate: dim(Pp, 0.4) });
  },

  // 데이터센터 카드: 팬 없이 샴페인색 주름 방열판 통째, 위쪽 검은 판, 광택이 천천히 지나간다
  a100(s, G) {
    const cA = hex('#E5D3AE');
    const cB = hex('#BFA77A');
    const cC = hex('#8E7A55');
    powerPlug(s, 33);
    shroud(s, (u, v, px) => {
      if (v < 6) {
        if (inR(u, 5, 13) && v > 3.6 && v < 5.4) return hex('#2A2B30');
        return v < 4 ? hex('#2E2F34') : hex('#1A1A1C');
      }
      let c = [cA, cB, cC][px % 3];
      if (v > 15.5) c = dim(c, 0.25);
      const band = (((u - s.f * 10 + (v - 6) * 0.8) % 40) + 40) % 40;
      if (band < 3) c = lit(c, band < 1.5 ? 0.45 : 0.25);
      return c;
    }, { cut: 1, edge: hex('#5C4E36') });
    paint(s, 36, 4, 36.4, 4.4, () => G); // 상태 LED
    board(s, { backplate: hex('#1A1A1C') });
  },

  // 은색 X 프레임: 검은 덮개, 은색 X 틀, 끝에 흰 빛 띠
  xSilver(s) {
    xFrame(s, { A: hex('#9AA0AA'), B: hex('#E8EBEF'), body: [K.dark2, K.dark], strip: hex('#E8EBEF'), deluxe: false });
  },

  // 금색 X 프레임: 건메탈 덮개, 금 테두리 광택과 반짝임
  xGold(s) {
    xFrame(s, { A: hex('#C9A227'), B: hex('#F2D16B'), body: [K.gunHi, K.gun], strip: hex('#F2D16B'), deluxe: true });
  },
};

function xFrame(s, { A, B, body, strip, deluxe }) {
  const gold = (u) => mix(A, B, Math.min(1, Math.max(0, u / 39)));
  powerPlug(s);
  const hole = (u, v, cx, dir) => {
    const dx = u - cx;
    const dy = v - 10;
    return Math.max(Math.abs(dx) / 8, Math.abs(dy) / 6.2, (dx * dir + Math.abs(dy) * 0.95) / 9.3);
  };
  shroud(s, (u, v, px, py) => {
    const h = Math.min(hole(u, v, 11.5, 1), hole(u, v, 30.5, -1));
    if (h <= 1) return K.black;
    if (h <= 1.14) return h < 1.04 ? dim(gold(u), 0.25) : v < 10 ? lit(gold(u), 0.3) : gold(u);
    if (u >= 36.5 && inR(v, 6, 14)) return (rnd(v) + s.f) % 4 === 0 ? lit(strip, 0.6) : strip;
    const c = v < 10 ? body[0] : body[1];
    return py % 4 === 0 ? lit(c, 0.05) : c; // 헤어라인
  }, { cut: 3, edge: dim(A, 0.55) });
  for (const cx of [11.5, 30.5]) fan(s, cx, 10, 5.8, { hub: K.gun, hubHi: K.gunHi, accent: dim(A, 0.2), blades: 7, sweep: 0.35, bladeC: hex('#555A64') });
  if (deluxe) {
    for (let py = 6; py < 36; py++)
      for (let px = 6; px < FW; px++) {
        const c = s.get(px, py);
        if (!c || c[0] < 150 || c[2] > 140) continue; // 금색 픽셀만
        const band = (((U(px) + U(py) * 0.6 - s.f * 10) % 40) + 40) % 40;
        if (band < 2.5) s.set(px, py, lit(c, band < 1.2 ? 0.75 : 0.45));
      }
    sparkle(s, [[5, 4], [35, 15], [21, 3.5], [27, 16]][s.f]);
    sparkle(s, [[30, 2.5], [3.5, 16.5], [14, 16], [38, 5]][s.f], true);
  }
  board(s, { backplate: dim(A, 0.4) });
}

// 레벨마다 쓸 모양 (+0 ~ +20)
const LEVELS = [
  'brownTriple', 'brownTwin', 'greenBlower', 'silverBlower', 'eagle', // common +0~4
  'swoosh', 'smoked', 'silverOct', 'rgbTwin', 'stripeBlower', // rare_g +5~9
  'titan', 'workstation', 'triple', 'trioRgb', 'whiteRgb', // rare +10~14
  'aeroWhite', 'bear', 'neon', // hero +15~17
  'a100', 'xSilver', // legend +18~19
  'xGold', // myth +20
];
const GRIMY = new Set(['common']); // 낡게 그릴 등급

export function render(level, { burned = false } = {}) {
  const grade = gradeOf(level);
  const frames = burned ? 1 : FRAMES;
  const s = new Sheet(frames);
  for (let f = 0; f < frames; f++) {
    s.f = f;
    bracket(s);
    DESIGNS[LEVELS[level]](s, GRADE[grade]);
    if (GRIMY.has(grade)) grime(s);
    if (burned) burn(s);
  }
  return { width: s.w, height: FH, data: s.data };
}

// ---------- PNG ----------
function crc32(buf) {
  const t = crc32.t ?? (crc32.t = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (const b of buf) crc = t[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- 실행 ----------
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (f.endsWith('.png')) fs.rmSync(path.join(out, f));
const sprites = {};
const entry = (src, burned) => ({ src, frameW: FW, frameH: FH, frames: burned ? 1 : FRAMES });
for (let lv = 0; lv < LEVELS.length; lv++) {
  const g = gradeOf(lv);
  const base = `lv${String(lv).padStart(2, '0')}_${LEVELS[lv]}`;
  for (const burned of [false, true]) {
    const sh = render(lv, { burned });
    fs.writeFileSync(path.join(out, `${base}${burned ? '_burned' : ''}.png`), png(sh.width, sh.height, sh.data));
  }
  sprites[`lv${lv}`] = entry(`${base}.png`, false);
  sprites[`lv${lv}:burned`] = entry(`${base}_burned.png`, true);
  // 등급 키: 등급의 첫 레벨 그림 (레벨을 모르는 곳에서 쓰인다)
  if (!sprites[g]) {
    sprites[g] = entry(`${base}.png`, false);
    sprites[`${g}:burned`] = entry(`${base}_burned.png`, true);
  }
}
const manifest = {
  _comment: 'web/scripts/gen-cards.mjs 가 만든 파일입니다. 그림을 고치려면 스크립트를 고치고 다시 실행하세요. 형식은 README의 "카드 도트 이미지 넣기" 절을 보세요.',
  sprites,
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`cards (${FW}×${FH}) →`, out);

// 미리보기: 레벨마다 한 줄(4프레임 + 탄 카드), 4배 확대, 흰/검은 배경
if (process.argv.includes('--preview')) {
  const Z = 4;
  const cols = FRAMES + 1;
  const gx = FW + 8;
  const gy = FH + 8;
  const W = gx * cols * Z * 2;
  const H = gy * LEVELS.length * Z;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) px.set(i % W < W / 2 ? [255, 255, 255, 255] : [24, 24, 27, 255], i * 4);
  LEVELS.forEach((_, row) => {
    const a = render(row);
    const b = render(row, { burned: true });
    for (const half of [0, 1])
      for (let col = 0; col < cols; col++) {
        const sh = col < FRAMES ? a : b;
        const fx = col < FRAMES ? col : 0;
        for (let y = 0; y < FH; y++)
          for (let x = 0; x < FW; x++) {
            const si = (y * sh.width + fx * FW + x) * 4;
            if (!sh.data[si + 3]) continue;
            const ox = half * (W / 2) + (col * gx + 4) * Z;
            const oy = (row * gy + 4) * Z;
            for (let dy = 0; dy < Z; dy++)
              for (let dx = 0; dx < Z; dx++) px.set(sh.data.subarray(si, si + 4), ((oy + y * Z + dy) * W + ox + x * Z + dx) * 4);
          }
      }
  });
  const dest = process.argv[process.argv.indexOf('--preview') + 1];
  fs.writeFileSync(dest, png(W, H, px));
  console.log('preview →', dest);
}
