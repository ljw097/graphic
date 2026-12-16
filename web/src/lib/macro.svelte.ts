// 매크로 차단 (클라이언트 쪽)
// 조립·강화·주문 입력을 지켜보다가 사람 손으로 보기 어려운 패턴이면 입력을 잠그고 확인 문제를 낸다.
//  1) 스크립트가 만든 가짜 입력 (isTrusted가 false): 바로 잠근다
//  2) 간격이 너무 일정한 입력: 최근 10번의 간격 편차가 아주 작으면 잠근다
//  3) 같은 좌표를 계속 누르면서 간격도 꽤 일정한 입력: 잠근다
// 잠금은 새로고침해도 풀리지 않고, 확인을 통과해야 풀린다. 자주 걸리면 확인 전에 기다리는 시간이 늘어난다.
// 이 검사는 화면을 거치는 입력만 막는다. API를 직접 부르는 매크로는 서버 쪽 검사로 막아야 한다.

export type MacroKind = 'assemble' | 'enhance' | 'order';

const WINDOW = 10; // 간격 몇 개를 보고 판단할지
const MIN_GAP = 120; // 이보다 빠른 간격은 연타로 보고 판단에서 뺀다 (ms)
const MAX_GAP = 15_000; // 이보다 긴 간격이 끼면 흐름이 끊긴 것으로 본다 (ms)
const SD_LIMIT = 20; // 간격 표준편차가 이보다 작으면 사람 손이 아니다 (ms)
const CV_LIMIT = 0.03; // 간격 변동계수가 이보다 작으면 사람 손이 아니다
const CV_SAME_SPOT = 0.1; // 같은 좌표를 계속 누를 때는 이 정도 일정해도 잠근다
const SAME_SPOT_RUN = 10; // 같은 좌표로 몇 번 연속 눌렀는지
const STRIKE_RESET_MS = 30 * 60_000; // 이 시간 동안 안 걸리면 누적 횟수를 지운다
const WAIT_BY_STRIKE = [0, 0, 20_000, 60_000, 180_000]; // 누적 횟수별 확인 전 대기 (ms)
const KEY = 'macroGuard';

interface Saved {
  locked: boolean;
  reason: string;
  strikes: number;
  lastAt: number;
  readyAt: number;
}

function load(): Saved {
  const empty: Saved = { locked: false, reason: '', strikes: 0, lastAt: 0, readyAt: 0 };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return empty;
  }
}

export const macro = $state<Saved>(typeof localStorage !== 'undefined' ? load() : { locked: false, reason: '', strikes: 0, lastAt: 0, readyAt: 0 });

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(macro));
  } catch {}
}

const times: Record<MacroKind, number[]> = { assemble: [], enhance: [], order: [] };
const spots: Record<MacroKind, { x: number; y: number; run: number } | null> = { assemble: null, enhance: null, order: null };

function lock(reason: string) {
  const now = Date.now();
  if (now - macro.lastAt > STRIKE_RESET_MS) macro.strikes = 0;
  macro.strikes++;
  macro.lastAt = now;
  macro.locked = true;
  macro.reason = reason;
  macro.readyAt = now + WAIT_BY_STRIKE[Math.min(macro.strikes, WAIT_BY_STRIKE.length - 1)];
  for (const k of Object.keys(times) as MacroKind[]) {
    times[k] = [];
    spots[k] = null;
  }
  save();
}

/** 확인 문제를 통과하면 잠금을 푼다 (누적 횟수는 남긴다) */
export function unlock() {
  macro.locked = false;
  macro.reason = '';
  macro.readyAt = 0;
  save();
}

function stats(a: number[]) {
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  const sd = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
  return { m, sd, cv: m ? sd / m : 0 };
}

/**
 * 입력 하나를 기록하고, 진행해도 되면 true를 돌려준다.
 * 잠겨 있거나 이번 입력으로 잠기면 false (확인 창이 뜬다).
 */
export function gate(kind: MacroKind, e?: Event | null): boolean {
  if (macro.locked) return false;
  // 1) 스크립트가 만든 입력
  if (e && e.isTrusted === false) {
    lock('자동으로 만들어진 입력이 감지됐어요');
    return false;
  }
  const now = performance.now();
  const t = times[kind];
  const prev = t[t.length - 1];
  if (prev !== undefined && now - prev < MIN_GAP) return true; // 연타는 기록하지 않는다
  if (prev !== undefined && now - prev > MAX_GAP) t.length = 0;
  t.push(now);
  if (t.length > WINDOW + 1) t.splice(0, t.length - WINDOW - 1);

  // 같은 좌표 연속 횟수 (키보드로 누른 클릭은 detail이 0이고 좌표가 없으니 뺀다)
  const pe = e as MouseEvent | undefined;
  if (pe && 'clientX' in pe && (pe.type.startsWith('pointer') || pe.detail > 0)) {
    const s = spots[kind];
    if (s && s.x === pe.screenX && s.y === pe.screenY) s.run++;
    else spots[kind] = { x: pe.screenX, y: pe.screenY, run: 1 };
  }

  if (t.length < WINDOW + 1) return true;
  const gaps = t.slice(1).map((v, i) => v - t[i]);
  const { sd, cv } = stats(gaps);
  // 2) 간격이 너무 일정함
  if (sd < SD_LIMIT || cv < CV_LIMIT) {
    lock('같은 간격으로 반복되는 입력이 감지됐어요');
    return false;
  }
  // 3) 같은 자리를 꽤 일정한 간격으로 계속 누름
  if ((spots[kind]?.run ?? 0) >= SAME_SPOT_RUN && cv < CV_SAME_SPOT) {
    lock('같은 자리를 같은 간격으로 반복해서 누르고 있어요');
    return false;
  }
  return true;
}
