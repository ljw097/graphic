// 화면 설정: 기기에 저장 + 서버에 동기화
import { api } from './api';

export interface Prefs {
  enhanceFx: 'full' | 'fast' | 'off';
  particles: boolean;
  shake: boolean;
  flash: boolean;
  reduce: 'auto' | 'on' | 'off';
  broadcast: 'all' | '18' | 'off';
  sound: boolean;
  volume: number;
  haptics: boolean;
  theme: 'auto' | 'light' | 'dark';
  updown: 'red' | 'green';
  expert: boolean;
  /** 가격 차트 (봉 기본). 키를 바꿔 이번 이벤트는 모두 봉으로 시작한다 */
  chartV2: 'candle' | 'line';
  saver: boolean;
  favorites: number[];
  marketHint: boolean;
  /** 첫 접속 사용 안내를 끝냈거나 건너뜀 */
  tourDone: boolean;
}

const DEFAULTS: Prefs = {
  enhanceFx: 'full',
  particles: true,
  shake: true,
  flash: true,
  reduce: 'auto',
  broadcast: 'all',
  sound: false,
  volume: 0.6,
  haptics: true,
  theme: 'auto',
  updown: 'red',
  expert: false,
  chartV2: 'candle',
  saver: false,
  favorites: [],
  marketHint: true,
  tourDone: false,
};

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('prefs') ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export const prefs = $state<Prefs>(typeof localStorage !== 'undefined' ? load() : { ...DEFAULTS });

let syncTimer: ReturnType<typeof setTimeout> | null = null;
export function savePrefs(remote = true) {
  localStorage.setItem('prefs', JSON.stringify(prefs));
  applyPrefs();
  if (!remote) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => api('/me/settings', { method: 'PUT', body: { prefs: { ...prefs } }, key: true }).catch(() => {}), 800);
}

export function mergeRemote(p: Partial<Prefs> | undefined) {
  if (!p || typeof p !== 'object') return;
  // 사용 안내는 계정마다: 같은 기기를 다른 사람이 써도(기기 저장값이 남아 있어도) 서버에 기록이 없으면 다시 보여 준다
  prefs.tourDone = p.tourDone === true;
  for (const k of Object.keys(DEFAULTS) as (keyof Prefs)[]) if (k in p) (prefs as any)[k] = (p as any)[k];
  savePrefs(false);
}

const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
const rq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
export function reduced() {
  return prefs.reduce === 'on' || (prefs.reduce === 'auto' && !!rq?.matches);
}
export function applyPrefs() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && !!mq?.matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.updown = prefs.updown;
  root.dataset.reduce = reduced() ? '1' : '0';
  document.querySelector('meta[name=theme-color]:not([media])')?.remove();
}
mq?.addEventListener?.('change', applyPrefs);
rq?.addEventListener?.('change', applyPrefs);

export const fx = {
  get particles() {
    return prefs.particles && !reduced();
  },
  get shake() {
    return prefs.shake && !reduced();
  },
  get flash() {
    return prefs.flash && !reduced();
  },
  get enhanceMs() {
    if (prefs.enhanceFx === 'off') return 0;
    if (prefs.enhanceFx === 'fast' || reduced()) return 600;
    return 1800;
  },
  /**
   * 이 단계를 강화할 때의 연출 길이. +10 이상은 '짧게'여도 전체(암전·스포트라이트) 연출로 보여 준다.
   * '끄기'와 움직임 줄이기는 그대로 따른다.
   */
  enhanceMsFor(level: number) {
    if (level >= FULL_FX_FROM && prefs.enhanceFx === 'fast' && !reduced()) return 1800;
    return this.enhanceMs;
  },
};
/** 이 단계부터는 '짧게' 설정이어도 전체 강화 연출 */
export const FULL_FX_FROM = 10;
