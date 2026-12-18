// 등급별 그래픽카드 도트 스프라이트를 PNG로 만든다 (web/static/assets/cards/).
// 등급이 오를수록 세대가 올라가는 느낌. 등급마다 모양이 여러 개이고, 등급 안에서 레벨마다 번갈아 쓴다(VARIANTS).
// 실행: node web/scripts/gen-cards.mjs [--preview 미리보기.png]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FW = 40;
const FH = 24;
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
};

const GRADE = {
  common: hex('#8A8F98'),
  rare_g: hex('#2F9E6B'),
  rare: hex('#3B6FE0'),
  hero: hex('#8B5CF6'),
  legend: hex('#E8833A'),
  myth: hex('#C9A227'),
};

// ---------- 캔버스 ----------
class Sheet {
  constructor(frames) {
    this.frames = frames;
    this.w = FW * frames;
    this.data = new Uint8ClampedArray(this.w * FH * 4);
    this.f = 0;
  }
  set(x, y, c) {
    if (!c || x < 0 || y < 0 || x >= FW || y >= FH) return;
    this.data.set(c, (y * this.w + this.f * FW + x) * 4);
  }
  get(x, y) {
    const i = (y * this.w + this.f * FW + x) * 4;
    return this.data[i + 3] ? [...this.data.subarray(i, i + 4)] : null;
  }
  rect(x0, y0, x1, y1, c) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, c);
  }
  each(x0, y0, x1, y1, fn) {
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const c = fn(x, y);
        if (c) this.set(x, y, c);
      }
  }
}

// ---------- 공통 부품 ----------
function bracket(s) {
  for (let y = 1; y <= 20; y++)
    for (let x = 0; x <= 2; x++) {
      let c = x === 0 ? K.metalLo : K.metal;
      if ((y >= 4 && y <= 6) || (y >= 9 && y <= 11) || (y >= 14 && y <= 16)) c = x === 1 ? K.port : K.metalLo;
      s.set(x, y, c);
    }
  s.rect(1, 21, 2, 22, K.metalLo);
}

function board(s, { backplate } = {}) {
  for (let x = 3; x <= 39; x++)
    for (let y = 18; y <= 19; y++) {
      let c = y === 19 ? dim(K.pcb, 0.25) : K.pcb;
      if ((x * 7 + y * 3) % 11 === 0) c = K.pcbHi;
      if (x >= 33 && x <= 36 && y === 18) c = K.chip;
      if (backplate && y === 18) c = backplate;
      s.set(x, y, c);
    }
  for (let x = 8; x <= 31; x++) {
    if (x === 15) continue;
    if ((x - 8) % 2 === 1) s.set(x, 20, K.goldB);
    else {
      s.set(x, 20, K.goldA);
      s.set(x, 21, K.goldB);
    }
  }
}

function powerPlug(s, x0 = 31) {
  for (let x = x0; x <= x0 + 4; x++) {
    s.set(x, 1, K.outline);
    s.set(x, 2, x % 2 ? K.chip : K.port);
  }
}

/** 팬. ring: 테두리 색(없으면 생략), hub: 허브 색, accent: 허브 둘레 포인트 */
function fan(s, cx, cy, r, { blades = 7, ring, ringLo, hub = K.hub, hubHi = K.hubHi, accent, bladeC = K.blade, bladeHi = K.bladeHi, bladeLo = K.bladeLo, gap = K.gap, sweep = 0.18, fill = 0.42, hubR, still = false } = {}) {
  const gapAt = (a, d) => (typeof gap === 'function' ? gap(a, d) : gap);
  const f = still ? 0 : s.f;
  const x0 = Math.floor(cx - r - 1);
  const x1 = Math.ceil(cx + r + 1);
  const y0 = Math.floor(cy - r - 1);
  const y1 = Math.ceil(cy + r + 1);
  s.each(x0, y0, x1, y1, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > r + 0.2) return null;
    if (ring && d > r - 0.9) return ringLo && d > r - 0.35 ? ringLo : ring;
    const a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5;
    if (d > r - 1.4) return gapAt(a, d);
    const hr = hubR ?? Math.max(1.1, r * 0.26);
    if (accent && d < hr + 0.75 && d >= hr) return accent;
    if (d < hr) return d < hr * 0.55 ? hubHi : hub;
    const t = (((a * blades + d * sweep + f / FRAMES) % 1) + 1) % 1;
    if (t < fill) return t < 0.12 ? bladeHi : bladeC;
    if (t < fill + 0.08) return bladeLo;
    return gapAt(a, d);
  });
}

/** 반짝임: 가운데 흰 점과 십자 (small이면 점 하나) */
function sparkle(s, [x, y], small = false) {
  const W = hex('#FFFFFF');
  const Y = hex('#FFF3B0');
  s.set(x, y, W);
  if (small) return;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) s.set(x + dx, y + dy, Y);
}

/** 낡은 카드: 색이 바래고 먼지와 긁힌 자국 (프레임과 상관없이 같은 자리) */
function grime(s) {
  const dust = hex('#A08F72');
  for (let y = 1; y <= 19; y++)
    for (let x = 3; x <= 39; x++) {
      const c = s.get(x, y);
      if (!c) continue;
      const g = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
      let o = mix(c, [g, g * 0.97, g * 0.9, 255], 0.35);
      o = dim(o, 0.08);
      const n = ((x * 2654435761) ^ (y * 40503)) >>> 0;
      if (n % 11 === 0) o = mix(o, dust, 0.55); // 먼지
      if (Math.abs(y - (5 + x * 0.35)) < 0.5 && x > 18 && x < 34) o = lit(o, 0.25); // 긁힌 자국
      s.set(x, y, o);
    }
}

const inShroud = (x, y) => x >= 3 && x <= 39 && y >= 3 && y <= 17;
/** 덮개 바탕 (모서리 깎기) */
function shroud(s, body, { cut = 1, edge = K.outline } = {}) {
  s.each(3, 3, 39, 17, (x, y) => {
    const ex = Math.min(x - 3, 39 - x);
    const ey = Math.min(y - 3, 17 - y);
    if (ex + ey < cut) return null;
    if (ex === 0 || ey === 0 || ex + ey === cut) return typeof edge === 'function' ? edge(x, y) : edge;
    return typeof body === 'function' ? body(x, y) : body;
  });
}

// ---------- 등급별 디자인 ----------
const DESIGNS = {
  // 블로워형 단일팬: 은색 각진 덮개, 왼쪽 검은 방열핀
  silverBlower(s, G) {
    powerPlug(s);
    shroud(s, (x, y) => {
      // 각진 은색 패널: 대각선 면 분할
      const facet = (x + y) % 9 === 0 && x > 18;
      if (x >= 5 && x <= 14 && y >= 5 && y <= 15) return x % 2 ? K.black : K.dark2; // 방열핀
      if (y === 4) return K.silverHi;
      if (y === 16) return K.silverLo;
      if (facet) return K.silverLo;
      return x < 17 || y < 7 || y > 13 ? K.silver : lit(K.silver, 0.15);
    });
    // 방열핀 위아래 테
    for (let x = 5; x <= 14; x++) {
      s.set(x, 4, K.silverLo);
      s.set(x, 16, K.dark);
    }
    fan(s, 26.5, 10, 6.2, { ring: K.silverLo, ringLo: dim(K.silverLo, 0.3), accent: G, blades: 9, sweep: 0.12 });
    // 나사 4개
    for (const [x, y] of [[18, 5], [35, 5], [18, 15], [35, 15]]) s.set(x, y, K.silverLo);
    board(s);
  },

  // 2팬: 검은 덮개, 왼쪽 팬을 감싸는 등급 색 스우시, 오른쪽 사선 포인트
  swoosh(s, C) {
    const G = lit(C, 0.1);
    const GL = lit(C, 0.45);
    const GD = dim(C, 0.3);
    powerPlug(s);
    shroud(s, (x, y) => {
      const dx = x - 13.5;
      const dy = y - 10;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 6.2 && d < 8.2 && x < 22) return d < 7 ? GL : G; // 스우시
      if (y === 4) return K.dark2;
      // 오른쪽 사선 줄무늬
      if (y >= 14 && y <= 16 && x >= 24 && x <= 37 && (x - y) % 3 === 0) return G;
      if (y === 16) return K.black;
      return K.dark;
    }, { cut: 2 });
    fan(s, 13.5, 10, 6.2, { ring: GD, accent: G });
    fan(s, 30, 9.5, 5.6, { ring: K.gun, accent: G });
    board(s);
  },

  // 은색 팔각 2팬: 팬마다 은색 팔각 틀, 가운데 위아래 검은 다이아몬드
  silverOct(s, G) {
    const GL = lit(G, 0.35);
    powerPlug(s);
    const oct = (x, y, cx) => {
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - 10);
      return Math.max(dx, dy, (dx + dy) * 0.72);
    };
    shroud(s, (x, y) => {
      const o = Math.min(oct(x, y, 12.5), oct(x, y, 29.5));
      if (o <= 8.3) {
        // 팔각 틀: 윗면 밝게, 아랫면 어둡게
        if (o > 7.4) return y < 10 ? K.silverHi : K.silverLo;
        return y < 9 ? K.silver : lit(K.silverLo, 0.25);
      }
      // 가운데 다이아몬드
      const md = Math.abs(x - 21) + Math.abs(y - 10);
      if (md >= 4 && md <= 6 && (y < 7 || y > 13)) return K.black;
      return y < 10 ? K.dark2 : K.dark;
    }, { cut: 2 });
    fan(s, 12.5, 10, 6.4, { accent: GL, hub: K.dark2, hubHi: K.gun, blades: 9 });
    fan(s, 29.5, 10, 6.4, { accent: GL, hub: K.dark2, hubHi: K.gun, blades: 9 });
    board(s);
  },

  // RGB 2팬: 짙은 각진 덮개, 가운데 RGB 줄이 프레임마다 색이 흐른다
  rgbTwin(s, G) {
    const rgb = [hex('#B46CFF'), hex('#FF5FA8'), hex('#FF9A3C'), hex('#5FA8FF')];
    powerPlug(s);
    const oct = (x, y, cx) => {
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - 10);
      return Math.max(dx, dy, (dx + dy) * 0.74);
    };
    shroud(s, (x, y) => {
      const o = Math.min(oct(x, y, 12), oct(x, y, 30));
      if (o <= 8.2) return o > 7.3 ? (y < 10 ? lit(K.gunHi, 0.25) : K.gunHi) : K.gun;
      // 가운데 RGB 사선 줄 (위·아래)
      if (x >= 19 && x <= 23 && (y <= 6 || y >= 14)) {
        const k = (x - y + 40) % 3;
        if (k !== 2) return rgb[(s.f + (y > 10 ? 2 : 0) + (x - 19 > 2 ? 1 : 0)) % 4];
        return K.black;
      }
      if (y === 4) return K.gun;
      return y < 10 ? K.dark2 : K.dark;
    }, { cut: 3 });
    fan(s, 12, 10, 6.3, { ring: K.black, hub: K.silver, hubHi: K.silverHi, accent: dim(G, 0.1), blades: 7, sweep: 0.25 });
    fan(s, 30, 10, 6.3, { ring: K.black, hub: K.silver, hubHi: K.silverHi, accent: dim(G, 0.1), blades: 7, sweep: 0.25 });
    board(s, { backplate: K.dark2 });
  },

  // 3팬 플래그십: 길고 두꺼운 덮개, 윗면 등급 색 라이트바
  triple(s, G) {
    const GL = lit(G, 0.4);
    powerPlug(s, 33);
    shroud(s, (x, y) => {
      if (y === 4) return x >= 8 && x <= 34 ? ((x + s.f * 2) % 8 < 4 ? GL : G) : K.gunHi; // 라이트바
      if (y === 16) return K.black;
      // 팬 사이 V자 홈
      for (const mx of [15.5, 26.5]) if (Math.abs(Math.abs(x - mx) - (y - 5) * 0.12) < 0.5 && y >= 6 && y <= 15) return K.black;
      return y < 10 ? K.gun : K.dark2;
    }, { cut: 2 });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.5, { ring: K.black, hub: K.silverLo, hubHi: K.silverHi, blades: 7, sweep: 0.3 });
    board(s, { backplate: K.gun });
  },

  // X자 프레임: 건메탈 덮개, 금색 X 프레임과 큰 평면 허브, 끝에 빛나는 띠
  xFrame(s) {
    const A = hex('#C9A227');
    const B = hex('#F2D16B');
    const gold = (x) => mix(A, B, x / (FW - 1));
    powerPlug(s);
    // 팬 구멍: 바깥쪽은 둥근 사각, 가운데 쪽은 뾰족하게 모여 X를 만든다
    const hole = (x, y, cx, dir) => {
      const dx = x - cx;
      const dy = y - 10;
      const inward = dx * dir; // 가운데 방향이 양수
      return Math.max(Math.abs(dx) / 8, Math.abs(dy) / 6.2, (inward + Math.abs(dy) * 0.95) / 9.3);
    };
    shroud(s, (x, y) => {
      const h = Math.min(hole(x, y, 11.5, 1), hole(x, y, 30.5, -1));
      if (h <= 1) return K.black;
      if (h <= 1.14) return y < 10 ? lit(gold(x), 0.25) : gold(x);
      if (x >= 37 && y >= 6 && y <= 14) return (y + s.f) % 4 === 0 ? lit(B, 0.6) : B; // 끝 빛 띠
      return y < 10 ? K.gunHi : K.gun;
    }, { cut: 3, edge: dim(A, 0.55) });
    for (const cx of [11.5, 30.5]) fan(s, cx, 10, 5.8, { hub: K.gun, hubHi: K.gunHi, accent: dim(A, 0.2), blades: 7, sweep: 0.35, bladeC: hex('#555A64') });
    // 금 테두리를 따라 지나가는 광택
    for (let y = 3; y <= 17; y++)
      for (let x = 3; x <= 39; x++) {
        const c = s.get(x, y);
        if (!c || c[0] < 150 || c[2] > 140) continue; // 금색 픽셀만
        const band = (((x + y * 0.6 - s.f * 10) % 40) + 40) % 40;
        if (band < 2.5) s.set(x, y, lit(c, band < 1.2 ? 0.75 : 0.45));
      }
    sparkle(s, [[5, 4], [35, 15], [21, 3], [27, 16]][s.f]);
    sparkle(s, [[30, 2], [3, 17], [14, 16], [38, 5]][s.f], true);
    board(s, { backplate: dim(A, 0.4) });
  },

  // 초기 블로워: 짙은 초록 덮개, 오른쪽 끝이 둥글고 거기에 방사형 팬, 왼쪽에 세로 통풍구, 아래 구리 띠
  greenBlower(s, G) {
    const g0 = hex('#1F3A22');
    const g1 = hex('#2F5A2E');
    const g2 = hex('#6FBF3A');
    const cu = hex('#B8734A');
    const cuHi = hex('#E3A47A');
    powerPlug(s, 22);
    s.each(3, 3, 39, 17, (x, y) => {
      // 오른쪽 위 모서리를 크게 둥글린다
      const rx = x - 32;
      const ry = y - 10;
      if (x > 32 && y < 10 && rx * rx + ry * ry > 7.6 * 7.6) return null;
      if (x > 32 && y < 10 && rx * rx + ry * ry > 6.9 * 6.9) return K.outline;
      if (x === 3 || y === 3 || x === 39 || y === 17) return K.outline;
      if (y >= 15) return y === 15 ? cuHi : cu; // 구리 방열판
      // 세로 통풍구 4줄
      if (x >= 6 && x <= 13 && y >= 5 && y <= 12 && x % 2 === 0) return y === 5 || y === 12 ? K.dark : K.black;
      // 흐르는 초록 하이라이트
      const sw = Math.abs(y - 6 - (x - 14) * 0.25);
      if (x >= 14 && x <= 30 && sw < 1.2) return sw < 0.5 ? g2 : mix(g1, g2, 0.5);
      return y < 9 ? g1 : g0;
    });
    fan(s, 32, 10, 5.4, { blades: 18, fill: 0.5, sweep: 0.05, ring: K.black, hub: K.dark2, hubHi: K.gun, accent: G, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black });
    board(s);
  },

  // 갈색 저소음 2팬: 짙은 갈색 덮개, 베이지 팔각 링, 갈색 날개, 가운데 금속 V
  brownTwin(s, G) {
    const body = hex('#4A3A35');
    const bodyHi = hex('#5C4943');
    const beige = hex('#E6D2B0');
    const beigeLo = hex('#BFA987');
    const blade = hex('#8E5544');
    const bladeHi = hex('#B06E5A');
    const bladeLo = hex('#6A3D31');
    powerPlug(s);
    const oct = (x, y, cx) => {
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - 10);
      return Math.max(dx, dy, (dx + dy) * 0.74);
    };
    shroud(s, (x, y) => {
      const o = Math.min(oct(x, y, 12), oct(x, y, 30));
      if (o <= 7.6) return o > 6.7 ? (y < 10 ? beige : beigeLo) : hex('#2A2523');
      // 가운데 V자 금속
      const v = Math.abs(x - 21) - (y - 4) * 0.55;
      if (v < 1.2 && v > -1.4 && y <= 12) return y < 8 ? K.silverLo : K.gun;
      if (x >= 37 && y >= 6 && y <= 14) return K.silver; // 오른쪽 금속판
      return y < 10 ? bodyHi : body;
    }, { cut: 2 });
    for (const cx of [12, 30]) fan(s, cx, 10, 5.9, { blades: 7, fill: 0.55, sweep: 0.3, hub: blade, hubHi: K.silver, accent: G, bladeC: blade, bladeHi, bladeLo, gap: K.black, hubR: 1.6 });
    board(s);
  },

  // 블로워 + RGB 줄무늬: 왼쪽 검은 판에 사선 RGB 줄(프레임마다 흐름), 오른쪽 은회색 판에 방사형 팬
  stripeBlower(s, G) {
    const stripes = [hex('#FF9A3C'), hex('#FF5FA8'), hex('#B46CFF'), hex('#5FA8FF'), hex('#3CE0E0')];
    powerPlug(s);
    shroud(s, (x, y) => {
      const diag = x + (y - 10) * 0.9; // 사선 경계
      if (diag < 21) {
        if ((x + y) % 3 === 0 && x >= 5 && y >= 5 && y <= 15) {
          const k = Math.floor(((x - 5) / 16) * stripes.length + s.f * 0.5 + 0.0001) % stripes.length;
          return stripes[(k + 5) % stripes.length];
        }
        return K.black;
      }
      if (diag < 22.2) return K.silverHi;
      if (y <= 5 || y >= 15) return K.silverLo;
      return y < 10 ? K.gunHi : K.gun;
    }, { cut: 2 });
    fan(s, 30.5, 10, 5.6, { blades: 18, fill: 0.5, sweep: 0.05, ring: K.black, hub: K.black, hubHi: K.dark, accent: K.silverHi, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black, hubR: 2.2 });
    board(s);
  },

  // 흰색 RGB 3팬: 흰 덮개, 흰 날개 사이로 무지개빛, 윗면 무지개 띠
  whiteRgb(s, G) {
    const W = hex('#F1F2F4');
    const W2 = hex('#D9DCE1');
    const W3 = hex('#B9BEC6');
    const hue = (h) => {
      const k = (n) => (n + h * 6) % 6;
      const f = (n) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
      return [Math.round(255 * f(5)), Math.round(255 * f(3)), Math.round(255 * f(1)), 255];
    };
    powerPlug(s, 33);
    shroud(s, (x, y) => {
      if (y === 4 && x >= 7 && x <= 35) return hue(((x - 7) / 29 + s.f / 4) % 1);
      if ((x - y + 40) % 7 === 0 && y > 5) return W2; // 사선 무늬
      return y < 10 ? W : lit(W2, 0.3);
    }, { cut: 2, edge: W3 });
    [9.6, 21, 32.4].forEach((cx, i) =>
      fan(s, cx, 10.6, 5.5, {
        blades: 9, fill: 0.5, sweep: 0.35, ring: W3, hub: W2, hubHi: W, bladeC: W, bladeHi: hex('#FFFFFF'), bladeLo: W3,
        gap: (a) => lit(hue((a + i / 3 + s.f / 8) % 1), 0.2),
      }),
    );
    board(s, { backplate: W3 });
  },

  // 갈색 3팬: 베이지 사각 틀 3개, 갈색 날개, 검은 기판이 살짝 보임
  brownTriple(s, G) {
    const beige = hex('#E6D2B0');
    const beigeLo = hex('#BFA987');
    const blade = hex('#8E5544');
    powerPlug(s, 33);
    shroud(s, (x, y) => {
      const cell = x < 15 ? 9 : x < 27 ? 21 : 33;
      const dx = Math.abs(x - cell);
      const dy = Math.abs(y - 10);
      if ((x === 15 || x === 27) && y > 3 && y < 17) return K.black; // 틀 사이 틈
      if (dx >= 4 && dy >= 5) return K.outline; // 모서리 나사 구멍
      if (y === 4) return beige;
      return beigeLo;
    }, { cut: 1, edge: hex('#8C7A5E') });
    for (const cx of [9, 21]) fan(s, cx, 10, 5.6, { blades: 9, fill: 0.55, sweep: 0.3, hub: blade, hubHi: hex('#B06E5A'), accent: G, bladeC: blade, bladeHi: hex('#B06E5A'), bladeLo: hex('#6A3D31'), gap: hex('#3A3F45'), hubR: 1.8 });
    // 세 번째 팬: 짝이 안 맞는 회색 팬, 고장나서 안 돈다
    fan(s, 33, 10.5, 5.3, { still: true, blades: 5, fill: 0.5, sweep: 0.1, hub: K.gun, hubHi: K.blade, bladeC: hex('#6B6F75'), bladeHi: hex('#80848A'), bladeLo: hex('#4D5055'), gap: hex('#2A2D31'), hubR: 1.4 });
    // 케이블타이로 묶은 자국
    for (const x of [14, 15, 26, 27]) for (const y of [2, 3, 17, 18]) s.set(x, y, K.black);
    s.set(15, 1, K.black);
    s.set(27, 19, K.black);
    board(s, { backplate: K.black });
  },

  // 반투명 검은 2팬: 양 끝 스모크 아크릴, 가운데 방열핀이 비쳐 보임, 큰 평면 허브
  smoked(s, G) {
    const acryl = hex('#4A4F58');
    const acrylHi = hex('#646A75');
    powerPlug(s);
    shroud(s, (x, y) => {
      if ((x <= 7 || x >= 35) && y >= 5 && y <= 15) return y % 2 ? acryl : acrylHi; // 아크릴
      if (x >= 19 && x <= 23 && y >= 5 && y <= 15) return x % 2 ? K.blade : K.dark; // 방열핀
      if (y === 4) return K.gun;
      return y < 10 ? K.dark : K.black;
    }, { cut: 2, edge: K.silverLo });
    for (const cx of [12.5, 29.5]) fan(s, cx, 10, 6.2, { blades: 11, fill: 0.5, sweep: 0.3, ring: K.gun, hub: K.dark2, hubHi: K.gunHi, bladeC: hex('#484C55'), bladeHi: hex('#6E7480'), bladeLo: hex('#26282E'), gap: K.black, hubR: 2.0 });
    board(s);
  },

  // 워크스테이션 블로워: 무광 검정, 위쪽 금색 주름 방열핀이 물결치며 팬으로 이어짐, 금 테 팬
  workstation(s, G) {
    const gA = hex('#D9C08A');
    const gB = hex('#A89262');
    powerPlug(s, 20);
    shroud(s, (x, y) => {
      const yc = x < 20 ? 5 : 5 + (x - 20) * 0.45; // 물결
      if (x >= 4 && x <= 27 && Math.abs(y - yc) <= 1.1) return x % 2 ? gA : gB;
      if (x >= 36 && y === 15) return G; // 상태 LED
      return y < 10 ? hex('#1E1F23') : hex('#141518');
    }, { cut: 1, edge: hex('#0A0A0C') });
    fan(s, 31.5, 10.5, 5.6, { blades: 22, fill: 0.5, sweep: 0.04, ring: gB, ringLo: dim(gB, 0.3), hub: K.gun, hubHi: K.gunHi, bladeC: K.dark2, bladeHi: K.gun, bladeLo: K.black, hubR: 2.6 });
    board(s, { backplate: K.black });
  },

  // 각진 3팬 + RGB: 건메탈 패널, 위쪽과 팬 사이에 사선 RGB 막대가 흐른다
  trioRgb(s, G) {
    const rgb = [hex('#FF5FA8'), hex('#FFB13C'), hex('#FFE66B'), hex('#B46CFF')];
    powerPlug(s, 33);
    shroud(s, (x, y) => {
      if (y === 4 && x >= 6 && x <= 18) return rgb[(Math.floor((x - 6) / 3) + s.f) % 4];
      for (const [x0, y0] of [[25, 4], [24, 14]])
        if (y >= y0 && y <= y0 + 2 && x >= x0 && x <= x0 + 5 && (x - x0 + (y - y0)) % 2 === 0) return rgb[(Math.floor((x - x0) / 2) + s.f + y0) % 4];
      if (Math.abs(x - 3 - (y - 3) * 0.6) < 0.5) return K.gunHi; // 사선 패널선
      return y < 10 ? K.gun : K.dark2;
    }, { cut: 3 });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.5, { blades: 7, fill: 0.5, sweep: 0.3, ring: K.black, hub: K.silver, hubHi: K.silverHi, hubR: 1.3, bladeC: K.dark2, bladeHi: K.gunHi, bladeLo: K.black });
    board(s, { backplate: K.dark2 });
  },

  // 네온 그라데이션 3팬: 보라→분홍→주황 덮개에 홀로그램 무늬, 네온 테두리가 반짝이며 돈다
  neon(s, G) {
    const P = hex('#5B3BE0');
    const M = hex('#E0409A');
    const O = hex('#FF9A3C');
    const grad = (x) => { const t = x / 39; return t < 0.6 ? mix(P, M, t / 0.6) : mix(M, O, (t - 0.6) / 0.4); };
    powerPlug(s, 33);
    shroud(s, (x, y) => {
      const base = dim(grad(x), 0.42);
      if (((x * 3 + y * 5 + s.f * 3) % 9) === 0) return lit(base, 0.35); // 홀로그램 무늬
      return y < 10 ? lit(base, 0.08) : base;
    }, { cut: 3, edge: (x, y) => ((((x + y - s.f * 10) % 40) + 40) % 40 < 3 ? hex('#FFFFFF') : lit(grad(x), 0.25)) });
    for (const cx of [9.6, 21, 32.4]) fan(s, cx, 10.5, 5.6, { blades: 7, fill: 0.5, sweep: 0.3, ring: lit(grad(cx), 0.2), hub: lit(grad(cx), 0.5), hubHi: hex('#FFFFFF'), hubR: 1.3, bladeC: K.dark2, bladeHi: K.gunHi, bladeLo: K.black });
    board(s, { backplate: dim(P, 0.4) });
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
    shroud(s, (x, y) => {
      for (const ex of [7, 23]) {
        const d = Math.hypot(x - ex, y - 5.5);
        if (d < 2.4) return d > 1.4 ? ear : W2; // 곰 귀
      }
      if (x >= 26 && x <= 36 && y >= 9 && y <= 15) {
        if (x === 26 || y === 9) return hex('#E3B8F0');
        const c = holo[Math.floor((x + y) / 3 + s.f) % 4];
        // 작은 곰 얼굴 (3×2 얼굴 + 귀 2개)
        for (const [bx, by] of [[29, 11], [33, 11], [29, 14], [33, 14]]) {
          const inHead = Math.abs(x - bx) <= 1 && (y === by || y === by + 1 - 0);
          const inEar = y === by - 1 && Math.abs(x - bx) === 1;
          if (inHead || inEar) return dim(c, 0.18);
        }
        return lit(c, 0.25);
      }
      if (x >= 38 && y >= 5 && y <= 15) return y % 2 ? K.silverLo : W2; // 통풍 그릴
      if (y === 4 && x >= 26 && x <= 34 && x % 4 === 2) return K.silverLo; // 위쪽 구멍
      return y < 10 ? W : lit(W2, 0.4);
    }, { cut: 2, edge: hex('#9FB3D9') });
    fan(s, 15, 10.3, 6.3, { blades: 7, fill: 0.55, sweep: 0.3, ring: W2, hub: blue, hubHi: blue, bladeC: W, bladeHi: hex('#FFFFFF'), bladeLo: W2, gap: hex('#9AA3AE'), hubR: 2.2 });
    // 허브 곰 얼굴: 귀와 눈
    s.set(13, 8, blueLo);
    s.set(17, 8, blueLo);
    s.set(14, 10, W);
    s.set(16, 10, W);
    board(s, { backplate: blue });
  },
};

// 등급마다 쓸 모양. 등급 안에서 레벨이 오를 때마다 다음 모양으로 넘어간다.
// 낮은 등급은 낡고 투박하게(GRIMY), 높은 등급은 화려하게.
const VARIANTS = {
  common: ['brownTriple', 'brownTwin', 'greenBlower', 'silverBlower'],
  rare_g: ['swoosh', 'smoked', 'silverOct'],
  rare: ['stripeBlower', 'rgbTwin', 'workstation'],
  hero: ['trioRgb', 'triple', 'whiteRgb'],
  legend: ['neon', 'bear'],
  myth: ['xFrame'],
};
const GRIMY = new Set(['common']);
const GRADE_FROM = { common: 0, rare_g: 5, rare: 10, hero: 15, legend: 18, myth: 20 };
const GRADE_TO = { common: 4, rare_g: 9, rare: 14, hero: 17, legend: 19, myth: 20 };

// ---------- 탄 카드 ----------
function burn(s) {
  for (let y = 0; y < FH; y++)
    for (let x = 0; x < FW; x++) {
      const c = s.get(x, y);
      if (!c) continue;
      const g = Math.round(c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11);
      let v = Math.round(g * 0.75);
      const dx = x - 21;
      const dy = y - 10;
      const d = Math.sqrt(dx * dx * 0.55 + dy * dy);
      const n = ((x * 73856093) ^ (y * 19349663)) & 7;
      if (d < 6 + (n % 3)) v = Math.round(v * 0.35);
      else if (d < 10 && n < 3) v = Math.round(v * 0.5);
      let col = [v, Math.round(v * 0.96), Math.round(v * 0.92), 255];
      // 가운데 녹은 구멍 가장자리의 붉은 잔불
      if (d >= 2.4 && d < 3.4 && n < 4 && inShroud(x, y)) col = hex(n < 2 ? '#C2410C' : '#7C2D12');
      if (d < 2.4 && inShroud(x, y)) col = hex('#0A0A0B');
      s.set(x, y, col);
    }
}

export function render(grade, { burned = false, variant = VARIANTS[grade][0] } = {}) {
  const frames = burned ? 1 : FRAMES;
  const s = new Sheet(frames);
  for (let f = 0; f < frames; f++) {
    s.f = f;
    bracket(s);
    DESIGNS[variant](s, GRADE[grade]);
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
const grades = Object.keys(VARIANTS);
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (f.endsWith('.png')) fs.rmSync(path.join(out, f));
const sprites = {};
const entry = (src, burned) => ({ src, frameW: FW, frameH: FH, frames: burned ? 1 : FRAMES });
for (const g of grades) {
  for (const v of VARIANTS[g]) {
    for (const burned of [false, true]) {
      const sh = render(g, { burned, variant: v });
      fs.writeFileSync(path.join(out, `${g}_${v}${burned ? '_burned' : ''}.png`), png(sh.width, sh.height, sh.data));
    }
  }
  // 등급 키: 첫 모양 (레벨을 모르는 곳에서 쓰인다)
  const v0 = VARIANTS[g][0];
  sprites[g] = entry(`${g}_${v0}.png`, false);
  sprites[`${g}:burned`] = entry(`${g}_${v0}_burned.png`, true);
  // 레벨 키: 등급 안에서 레벨마다 모양을 돌린다
  for (let lv = GRADE_FROM[g]; lv <= GRADE_TO[g]; lv++) {
    const v = VARIANTS[g][(lv - GRADE_FROM[g]) % VARIANTS[g].length];
    sprites[`lv${lv}`] = entry(`${g}_${v}.png`, false);
    sprites[`lv${lv}:burned`] = entry(`${g}_${v}_burned.png`, true);
  }
}
const manifest = {
  _comment: 'web/scripts/gen-cards.mjs 가 만든 파일입니다. 그림을 고치려면 스크립트를 고치고 다시 실행하세요. 형식은 README의 "카드 도트 이미지 넣기" 절을 보세요.',
  sprites,
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('cards →', out);

// 미리보기: 모양마다 한 줄(4프레임 + 탄 카드), 8배 확대, 흰/검은 배경
if (process.argv.includes('--preview')) {
  const rows = grades.flatMap((g) => VARIANTS[g].map((v) => [g, v]));
  const S = 8;
  const cols = FRAMES + 1;
  const W = (FW + 4) * cols * S * 2;
  const H = (FH + 4) * rows.length * S;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) px.set(i % W < W / 2 ? [255, 255, 255, 255] : [24, 24, 27, 255], i * 4);
  rows.forEach(([g, v], row) => {
    const a = render(g, { variant: v });
    const b = render(g, { burned: true, variant: v });
    for (const half of [0, 1])
      for (let col = 0; col < cols; col++) {
        const sh = col < FRAMES ? a : b;
        const fx = col < FRAMES ? col : 0;
        for (let y = 0; y < FH; y++)
          for (let x = 0; x < FW; x++) {
            const si = (y * sh.width + fx * FW + x) * 4;
            if (!sh.data[si + 3]) continue;
            const ox = half * (W / 2) + (col * (FW + 4) + 2) * S;
            const oy = (row * (FH + 4) + 2) * S;
            for (let dy = 0; dy < S; dy++)
              for (let dx = 0; dx < S; dx++) px.set(sh.data.subarray(si, si + 4), ((oy + y * S + dy) * W + ox + x * S + dx) * 4);
          }
      }
  });
  const dest = process.argv[process.argv.indexOf('--preview') + 1];
  fs.writeFileSync(dest, png(W, H, px));
  console.log('preview →', dest);
}
