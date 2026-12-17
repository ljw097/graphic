// 운영자 화면 공용 상태: 로그인한 사람·역할, 잠김, 토스트, 확인 창, 화면 이동
import { admin, AdminError, can, type OpRole, type ScreenId } from '$lib/admin';

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'err';
  audit?: boolean;
}
export interface ConfirmReq {
  title: string;
  /** 참가자에게 보이는 결과 한 줄 */
  effect: string;
  /** 2단계: 이 문구를 그대로 쳐야 버튼이 켜짐 */
  phrase?: string;
  /** 사유 입력 (필수면 true) */
  reason?: boolean | 'optional';
  reasonMax?: number;
  danger?: boolean;
  confirmText?: string;
  resolve: (r: { ok: boolean; reason: string }) => void;
}

export const adm = $state({
  me: null as null | { name: string; role: OpRole; roleName: string; bootstrap: boolean },
  locked: false,
  screen: 'dash' as ScreenId,
  /** 참가자 상세로 바로 열 계정 번호 */
  focusAccount: null as number | null,
  focusRoll: '' as string,
  dash: null as any,
  toasts: [] as Toast[],
  confirm: null as ConfirmReq | null,
  refreshedAt: 0,
  refreshFailedSince: 0,
});

let seq = 0;
export function toast(text: string, tone: 'ok' | 'err' = 'ok', audit = tone === 'ok') {
  const t = { id: ++seq, text, tone, audit };
  adm.toasts = [...adm.toasts, t];
  if (tone === 'ok') setTimeout(() => dismiss(t.id), 4000);
}
export function dismiss(id: number) {
  adm.toasts = adm.toasts.filter((x) => x.id !== id);
}

/** 확인 창 */
export function ask(o: Omit<ConfirmReq, 'resolve'>): Promise<{ ok: boolean; reason: string }> {
  // 문구 입력·필수 사유 없이 한 번 확인만 한다
  return new Promise((resolve) => (adm.confirm = { ...o, phrase: undefined, reason: o.reason ? 'optional' : undefined, resolve }));
}

export const role = () => adm.me?.role;
export const allowed = (min: OpRole) => can(adm.me?.role, min);

/** 상태를 바꾸는 요청: 성공은 4초 토스트, 실패는 닫을 때까지 */
export async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const r = await fn();
    toast(`${label} 완료`);
    return r;
  } catch (e) {
    if (e instanceof AdminError && (e.code === 'ADMIN_IDLE' || e.code === 'FORBIDDEN')) return;
    toast(e instanceof Error ? e.message : '요청이 실패했어요', 'err', false);
  }
}

/** 주기 갱신. 실패가 30초 넘게 이어지면 상태 바의 갱신 시각이 회색이 된다 */
export function poll(fn: () => Promise<unknown>, ms: number) {
  let alive = true;
  let timer: ReturnType<typeof setTimeout>;
  const tick = async () => {
    if (!alive) return;
    if (!adm.locked && document.visibilityState !== 'hidden') {
      try {
        await fn();
        adm.refreshedAt = Date.now();
        adm.refreshFailedSince = 0;
      } catch {
        if (!adm.refreshFailedSince) adm.refreshFailedSince = Date.now();
      }
    }
    timer = setTimeout(tick, ms);
  };
  tick();
  return () => {
    alive = false;
    clearTimeout(timer);
  };
}

export function go(s: ScreenId, opts: { account?: number; roll?: string } = {}) {
  adm.screen = s;
  adm.focusAccount = opts.account ?? null;
  adm.focusRoll = opts.roll ?? '';
  try {
    history.replaceState(null, '', '#' + s + (opts.account ? '/' + opts.account : ''));
  } catch {
    /* 무시 */
  }
}

export { admin };
