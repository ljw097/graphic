// 등급별 그래픽카드 도트 스프라이트를 PNG로 만든다 (web/static/assets/cards/).
// 등급이 오를수록 세대가 올라가는 느낌: 블로워 단일팬 → 라임 2팬 → 은색 팔각 2팬 → RGB 2팬 → 3팬 플래그십 → X자 프레임.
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
function fan(s, cx, cy, r, { blades = 7, ring, ringLo, hub = K.hub, hubHi = K.hubHi, accent, bladeC = K.blade, sweep = 0.18 } = {}) {
  const f = s.f;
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
    if (d > r - 1.4) return K.gap;
    const hr = Math.max(1.1, r * 0.26);
    if (accent && d < hr + 0.75 && d >= hr) return accent;
    if (d < hr) return d < hr * 0.55 ? hubHi : hub;
    const a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5;
    const t = (((a * blades + d * sweep + f / FRAMES) % 1) + 1) % 1;
    if (t < 0.42) return t < 0.12 ? K.bladeHi : bladeC;
    if (t < 0.5) return K.bladeLo;
    return K.gap;
  });
}

const inShroud = (x, y) => x >= 3 && x <= 39 && y >= 3 && y <= 17;
/** 덮개 바탕 (모서리 깎기) */
function shroud(s, body, { cut = 1, edge = K.outline } = {}) {
  s.each(3, 3, 39, 17, (x, y) => {
    const ex = Math.min(x - 3, 39 - x);
    const ey = Math.min(y - 3, 17 - y);
    if (ex + ey < cut) return null;
    if (ex === 0 || ey === 0 || ex + ey === cut) return edge;
    return typeof body === 'function' ? body(x, y) : body;
  });
}

// ---------- 등급별 디자인 ----------
const DESIGNS = {
  // +0~4 블로워형 단일팬: 은색 각진 덮개, 왼쪽 검은 방열핀
  common(s) {
    const G = GRADE.common;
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

  // +5~9 라임 2팬: 검은 덮개, 왼쪽 팬을 감싸는 등급 색 스우시, 오른쪽 사선 포인트
  rare_g(s) {
    const G = lit(GRADE.rare_g, 0.1);
    const GL = lit(GRADE.rare_g, 0.45);
    const GD = dim(GRADE.rare_g, 0.3);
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

  // +10~14 은색 팔각 2팬: 팬마다 은색 팔각 틀, 가운데 위아래 검은 다이아몬드
  rare(s) {
    const G = GRADE.rare;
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

  // +15~17 RGB 2팬: 짙은 각진 덮개, 가운데 RGB 줄이 프레임마다 색이 흐른다
  hero(s) {
    const G = GRADE.hero;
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

  // +18~19 3팬 플래그십: 길고 두꺼운 덮개, 윗면 등급 색 라이트바
  legend(s) {
    const G = GRADE.legend;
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

  // +20 X자 프레임: 건메탈 덮개, 금색 X 프레임과 큰 평면 허브, 끝에 빛나는 띠
  myth(s) {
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
    board(s, { backplate: dim(A, 0.4) });
  },
};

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

export function render(grade, { burned = false } = {}) {
  const frames = burned ? 1 : FRAMES;
  const s = new Sheet(frames);
  for (let f = 0; f < frames; f++) {
    s.f = f;
    bracket(s);
    DESIGNS[grade](s);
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
const grades = Object.keys(DESIGNS);
fs.mkdirSync(out, { recursive: true });
const sprites = {};
for (const g of grades) {
  for (const burned of [false, true]) {
    const sh = render(g, { burned });
    const name = burned ? `${g}_burned.png` : `${g}.png`;
    fs.writeFileSync(path.join(out, name), png(sh.width, sh.height, sh.data));
    sprites[burned ? `${g}:burned` : g] = { src: name, frameW: FW, frameH: FH, frames: burned ? 1 : FRAMES };
  }
}
const manifest = {
  _comment: 'web/scripts/gen-cards.mjs 가 만든 파일입니다. 그림을 고치려면 스크립트를 고치고 다시 실행하세요. 형식은 README의 "카드 도트 이미지 넣기" 절을 보세요.',
  sprites,
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('cards →', out);

// 미리보기: 등급별 4프레임 + 탄 카드, 8배 확대, 흰/검은 배경 두 줄
if (process.argv.includes('--preview')) {
  const S = 8;
  const cols = FRAMES + 1;
  const W = (FW + 4) * cols * S * 2;
  const H = (FH + 4) * grades.length * S;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) px.set(i % W < W / 2 ? [255, 255, 255, 255] : [24, 24, 27, 255], i * 4);
  grades.forEach((g, row) => {
    const a = render(g);
    const b = render(g, { burned: true });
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
