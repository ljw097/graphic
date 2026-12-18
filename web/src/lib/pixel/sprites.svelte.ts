// 등급별 스프라이트 시트(팬 4프레임)를 data URL로 만든다. static/assets/cards/manifest.json에
// 이미지가 등록돼 있으면 그쪽을 쓴다. 레벨 키(lv7, lv7:burned)가 등급 키(rare_g)보다 먼저다.
import { renderSheet, FRAME_W, FRAME_H, FRAMES } from './gpuArt.js';

export interface Sprite {
  src: string;
  frameW: number;
  frameH: number;
  frames: number;
}

const cache = new Map<string, Sprite>();
let custom: Record<string, Sprite> = {};
let loaded = false;

export async function loadCustomSprites() {
  if (loaded) return;
  loaded = true;
  try {
    const r = await fetch('/assets/cards/manifest.json');
    if (!r.ok) return;
    const j = await r.json();
    for (const [k, v] of Object.entries<any>(j.sprites ?? {})) {
      if (!v?.src) continue;
      custom[k] = { src: '/assets/cards/' + v.src, frameW: v.frameW ?? 40, frameH: v.frameH ?? 24, frames: v.frames ?? 1 };
    }
    cache.clear();
    version.v++;
  } catch {
    /* 기본 그림 사용 */
  }
}
export const version = $state({ v: 0 });

export function sprite(grade: string, burned = false, level?: number): Sprite {
  const key = grade + (burned ? ':burned' : '');
  const lv = level === undefined ? undefined : 'lv' + level;
  const c =
    (lv && custom[lv + (burned ? ':burned' : '')]) ??
    custom[key] ??
    (burned ? undefined : custom[grade]);
  if (c) return c;
  let s = cache.get(key);
  if (s) return s;
  const sheet = renderSheet(grade, { burned });
  const canvas = document.createElement('canvas');
  canvas.width = sheet.width;
  canvas.height = sheet.height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(sheet.data as any, sheet.width, sheet.height), 0, 0);
  s = { src: canvas.toDataURL('image/png'), frameW: FRAME_W, frameH: FRAME_H, frames: FRAMES };
  cache.set(key, s);
  return s;
}
