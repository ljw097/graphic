// PWA 아이콘을 도트 그래픽카드 그림으로 만든다 (외부 도구 없이 PNG 인코딩)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { renderSheet, FRAME_W, FRAME_H } from '../src/lib/pixel/gpuArt.js';

const out = path.resolve(import.meta.dirname, '../static/icons');
fs.mkdirSync(out, { recursive: true });

function crc32(buf) {
  let c;
  const table = crc32.t ?? (crc32.t = Array.from({ length: 256 }, (_, n) => {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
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
export function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function icon(size, grade = 'myth') {
  const sheet = renderSheet(grade, { frames: 1 });
  const scale = Math.floor((size * 0.8) / FRAME_W);
  const ox = Math.floor((size - FRAME_W * scale) / 2);
  const oy = Math.floor((size - FRAME_H * scale) / 2);
  const px = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) px.set([17, 17, 19, 255], i * 4);
  for (let y = 0; y < FRAME_H; y++)
    for (let x = 0; x < FRAME_W; x++) {
      const s = (y * sheet.width + x) * 4;
      if (!sheet.data[s + 3]) continue;
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const d = ((oy + y * scale + dy) * size + ox + x * scale + dx) * 4;
          px.set(sheet.data.subarray(s, s + 4), d);
        }
    }
  return encodePng(size, size, px);
}

fs.writeFileSync(path.join(out, 'icon-192.png'), icon(192));
fs.writeFileSync(path.join(out, 'icon-512.png'), icon(512));

// 미리보기: 등급별 스프라이트 시트 (개발 확인용, 확대 8배)
if (process.argv.includes('--preview')) {
  const grades = ['common', 'rare_g', 'rare', 'hero', 'legend', 'myth'];
  const S = 8;
  const W = FRAME_W * 4 * S;
  const H = (FRAME_H + 2) * (grades.length + 1) * S;
  const px = new Uint8ClampedArray(W * H * 4).fill(255);
  [...grades.map((g) => [g, false]), ['rare', true]].forEach(([g, burned], row) => {
    const sh = renderSheet(g, { burned });
    for (let y = 0; y < sh.height; y++)
      for (let x = 0; x < sh.width; x++) {
        const s = (y * sh.width + x) * 4;
        if (!sh.data[s + 3]) continue;
        for (let dy = 0; dy < S; dy++)
          for (let dx = 0; dx < S; dx++) px.set(sh.data.subarray(s, s + 4), (((row * (FRAME_H + 2) + y) * S + dy) * W + x * S + dx) * 4);
      }
  });
  const dest = process.argv[process.argv.indexOf('--preview') + 1];
  fs.writeFileSync(dest, encodePng(W, H, px));
  console.log('preview →', dest);
}
console.log('icons →', out);
