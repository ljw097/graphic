// 도트 그래픽카드 생성기 (DOM 없이 RGBA 배열을 만든다. 브라우저와 빌드 스크립트가 같이 쓴다)
// 한 프레임 40×24 픽셀: 왼쪽 브래킷, 팬 2개 달린 쿨러 덮개, 등급 색 팬 테두리와 옆면 띠, 기판, 금색 단자.

export const FRAME_W = 40;
export const FRAME_H = 24;
export const FRAMES = 4;

export const GRADE_HEX = {
  common: ['#8A8F98', '#8A8F98'],
  rare_g: ['#2F9E6B', '#2F9E6B'],
  rare: ['#3B6FE0', '#3B6FE0'],
  hero: ['#8B5CF6', '#8B5CF6'],
  legend: ['#E8833A', '#E8833A'],
  myth: ['#C9A227', '#F2D16B'],
};

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)).concat(255);

const C = {
  outline: hex('#121317'),
  body: hex('#2B2E36'),
  bodyHi: hex('#3B3F4A'),
  bodyLo: hex('#202228'),
  metal: hex('#B4BAC4'),
  metalLo: hex('#7E848F'),
  port: hex('#2A2D33'),
  pcb: hex('#1E5E45'),
  pcbHi: hex('#2E7D5C'),
  chip: hex('#15171B'),
  goldA: hex('#E2BE55'),
  goldB: hex('#A8862E'),
  blade: hex('#6A707C'),
  bladeLo: hex('#4A4F5A'),
  gap: hex('#17181C'),
  hub: hex('#9AA0AB'),
  white: hex('#FFFFFF'),
  black: hex('#000000'),
};

/** 등급 색 (+20은 x에 따라 금색 그라데이션) */
function gradeAt(grade, x) {
  const [a, b] = GRADE_HEX[grade] ?? GRADE_HEX.common;
  return mix(hex(a), hex(b), x / (FRAME_W - 1));
}

/**
 * @param {string} grade
 * @param {{burned?: boolean, frames?: number}} [opt]
 * @returns {{width:number,height:number,data:Uint8ClampedArray}}
 */
export function renderSheet(grade, opt = {}) {
  const frames = opt.frames ?? FRAMES;
  const W = FRAME_W * frames;
  const H = FRAME_H;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let f = 0; f < frames; f++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < FRAME_W; x++) {
        let c = pixel(grade, x, y, f, frames);
        if (opt.burned && c) c = burnPixel(c, x, y);
        if (!c) continue;
        const i = (y * W + f * FRAME_W + x) * 4;
        data[i] = c[0];
        data[i + 1] = c[1];
        data[i + 2] = c[2];
        data[i + 3] = c[3];
      }
    }
  }
  return { width: W, height: H, data };
}

function burnPixel(c, x, y) {
  const g = Math.round(c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11);
  let v = Math.round(g * 0.8);
  // 가운데에서 퍼진 그을음
  const dx = x - 20;
  const dy = y - 10;
  const d = Math.sqrt(dx * dx * 0.6 + dy * dy);
  const n = ((x * 73856093) ^ (y * 19349663)) & 7;
  if (d < 7 + (n % 3)) v = Math.round(v * 0.45);
  else if (d < 10 && n < 3) v = Math.round(v * 0.5);
  return [v, v, Math.round(v * 0.95), 255];
}

function pixel(grade, x, y, frame, frames) {
  const G = gradeAt(grade, x);
  const GL = mix(G, C.white, 0.45);
  const GD = mix(G, C.black, 0.35);

  // 전원 단자 (위쪽)
  if (y >= 1 && y <= 2 && x >= 31 && x <= 35) return y === 1 ? C.outline : x % 2 ? C.chip : C.port;

  // 브래킷
  if (x <= 2 && y >= 1 && y <= 20) {
    if (x === 0) return C.metalLo;
    if ((y >= 4 && y <= 6) || (y >= 9 && y <= 11) || (y >= 14 && y <= 16)) return x === 1 ? C.port : C.metalLo;
    return C.metal;
  }
  if (x >= 1 && x <= 2 && y >= 21 && y <= 22) return C.metalLo;

  // 쿨러 덮개 y 3..17
  if (x >= 3 && x <= 39 && y >= 3 && y <= 17) {
    if (y === 3 || y === 17 || x === 3 || x === 39) return C.outline;
    // 팬
    for (const cx of [13.5, 28.5]) {
      const dx = x - cx;
      const dy = y - 10;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= 6.2) {
        if (d > 5.2) return d > 5.8 ? GD : G; // 팬 테두리 = 등급 색
        if (d > 4.7) return C.gap;
        if (d < 1.3) return d < 0.8 ? GL : C.hub;
        const a = Math.atan2(dy, dx) / (Math.PI * 2) + 0.5; // 0..1
        const blades = 7;
        const t = (a * blades + d * 0.18 + frame / frames) % 1;
        if (t < 0.42) return t < 0.12 ? C.bodyHi : C.blade;
        if (t < 0.5) return C.bladeLo;
        return C.gap;
      }
    }
    // 옆면 띠 (등급 색)
    if (y === 15) return G;
    if (y === 16) return GD;
    if (y === 4) return x < 8 || x > 34 ? GL : C.bodyHi;
    // 가운데 장식 홈
    if (x >= 20 && x <= 22 && y >= 6 && y <= 13) return x === 21 ? C.bodyLo : C.body;
    if ((x === 5 || x === 37) && y >= 6 && y <= 13 && y % 2 === 0) return C.bodyLo;
    return C.body;
  }

  // 기판 y 18..19
  if (x >= 3 && x <= 39 && y >= 18 && y <= 19) {
    if (x >= 33 && x <= 36 && y === 18) return C.chip;
    if ((x * 7 + y * 3) % 11 === 0) return C.pcbHi;
    return y === 19 ? mix(C.pcb, C.black, 0.25) : C.pcb;
  }
  // 금색 단자 y 20..21
  if (y >= 20 && y <= 21 && x >= 8 && x <= 31) {
    if (x === 15) return null; // 홈
    if ((x - 8) % 2 === 1) return y === 20 ? C.goldB : null;
    return y === 20 ? C.goldA : C.goldB;
  }
  return null;
}
