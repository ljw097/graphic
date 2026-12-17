// REST 클라이언트. 액세스 토큰은 메모리에만 둔다(localStorage 사용 안 함).
import { goto } from '$app/navigation';

let accessToken = '';
let accessExp = 0;
/** 'ok' 갱신됨 · 'denied' 세션 없음(다시 입장 필요) · 'retry' 일시적 실패(속도 제한·연결 끊김) */
export type RefreshResult = 'ok' | 'denied' | 'retry';
let refreshing: Promise<RefreshResult> | null = null;
let retryAfterUntil = 0;
/** 정지 응답을 받으면 부르는 함수 (state가 등록한다: 순환 참조를 피하려고) */
let onSuspended: (d: { reason: string; at: number }) => void = () => {};
let suspendedFlag = false;
export function setSuspendHandler(f: typeof onSuspended) {
  onSuspended = (d) => {
    suspendedFlag = true;
    f(d);
  };
}
export function clearSuspended() {
  suspendedFlag = false;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: any,
  ) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  INSUFFICIENT_GOLD: '골드가 부족해요',
  INSUFFICIENT_CARDS: '카드가 부족해요',
  POWER_EMPTY: '전력이 모자라요',
  DEALER_LIMIT: '매입 한도를 넘어요',
  INVALID_TICK: '가격 단위가 맞지 않아요',
  PRICE_OUT_OF_BAND: '가격 제한 범위를 벗어났어요',
  ORDER_LIMIT: '미체결 주문이 너무 많아요',
  PHASE_CLOSED: '지금은 할 수 없어요',
  MAX_LEVEL: '최대 단계예요',
  RATE_LIMITED: '너무 빨라요. 잠시 후 다시 해 주세요',
  CAPTCHA_REQUIRED: '사람인지 확인할게요',
  SUSPENDED: '이용이 정지된 계정이에요',
  ITEM_LEVEL: '이 단계에서는 쓸 수 없는 아이템이에요',
  INSUFFICIENT_ITEMS: '아이템이 부족해요',
  ITEM_BUY_LIMIT: '구매 한도를 넘어요',
  ITEM_HOLD_LIMIT: '더 가질 수 없어요',
  ITEMS_PAUSED: '잠시 쉬는 중이에요',
  NETWORK: '연결이 잠깐 끊겼어요. 다시 잇는 중…',
};

export function setToken(t: string, exp: number) {
  accessToken = t;
  accessExp = exp;
}
export function hasToken() {
  return !!accessToken;
}
export function clearToken() {
  accessToken = '';
  accessExp = 0;
}

/**
 * 리프레시 쿠키로 액세스 토큰을 다시 받는다. 같은 페이지 안의 동시 호출은 하나로 묶는다.
 * 서버가 401로 '세션 없음'이라고 답할 때만 'denied'이고, 속도 제한·서버 오류·연결 끊김은 'retry'다.
 */
export async function refreshSession(): Promise<RefreshResult> {
  if (refreshing) return refreshing;
  if (Date.now() < retryAfterUntil) return 'retry';
  refreshing = (async (): Promise<RefreshResult> => {
    try {
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' });
      if (r.status === 401) return 'denied';
      if (r.status === 403) {
        const j = await r.json().catch(() => null);
        if (j?.code === 'SUSPENDED') {
          onSuspended(j.details ?? { reason: '', at: 0 });
          return 'denied';
        }
      }
      if (!r.ok) {
        const ra = Number(r.headers.get('Retry-After'));
        retryAfterUntil = Date.now() + (Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000);
        return 'retry';
      }
      const j = await r.json();
      setToken(j.accessToken, j.expiresAt);
      return 'ok';
    } catch {
      return 'retry';
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

/** 예전 호출부용: 갱신에 성공했는지만 돌려준다 */
export async function refresh(): Promise<boolean> {
  return (await refreshSession()) === 'ok';
}

export const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now();

type Opts = { method?: string; body?: unknown; key?: string | boolean; auth?: boolean; retry?: boolean };

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  if (opts.auth !== false && accessToken && accessExp - Date.now() < 60_000) await refresh();
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (opts.key) headers['Idempotency-Key'] = typeof opts.key === 'string' ? opts.key : newKey();
  let r: Response;
  try {
    r = await fetch('/api/v1' + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError('NETWORK', MESSAGES.NETWORK, 0);
  }
  if (r.status === 401 && opts.auth !== false && opts.retry !== false) {
    const rr = await refreshSession();
    if (rr === 'ok') return api(path, { ...opts, retry: false, key: opts.key ? headers['Idempotency-Key'] : undefined });
    if (rr === 'retry') {
      // 갱신이 잠깐 막혔을 뿐 세션은 살아 있을 수 있다: 로그아웃하지 않고 다시 시도하게 한다
      throw new ApiError('NETWORK', MESSAGES.NETWORK, 0);
    }
    clearToken();
    if (!suspendedFlag && !location.pathname.startsWith('/login')) goto('/login');
  }
  let j: any = null;
  try {
    j = await r.json();
  } catch {
    /* 빈 응답 */
  }
  if (r.status === 403 && j?.code === 'SUSPENDED') onSuspended(j.details ?? { reason: '', at: 0 });
  if (!r.ok) throw new ApiError(j?.code ?? 'ERROR', j?.message ?? MESSAGES[j?.code] ?? '잠시 문제가 생겼어요', r.status, j?.details);
  return j as T;
}
