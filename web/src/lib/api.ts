// REST 클라이언트. 액세스 토큰은 메모리에만 둔다(localStorage 사용 안 함).
import { goto } from '$app/navigation';

let accessToken = '';
let accessExp = 0;
let refreshing: Promise<boolean> | null = null;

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
  DEALER_LIMIT: '납품 한도를 넘어요',
  INVALID_TICK: '가격 단위가 맞지 않아요',
  PRICE_OUT_OF_BAND: '이번 시간에 가능한 가격 범위를 벗어났어요',
  ORDER_LIMIT: '기다리는 주문이 너무 많아요',
  PHASE_CLOSED: '지금은 할 수 없어요',
  MAX_LEVEL: '최대 단계예요',
  RATE_LIMITED: '너무 빨라요. 잠시 후 다시 해 주세요',
  CAPTCHA_REQUIRED: '사람인지 확인할게요',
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

export async function refresh(): Promise<boolean> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' });
      if (!r.ok) return false;
      const j = await r.json();
      setToken(j.accessToken, j.expiresAt);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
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
    if (await refresh()) return api(path, { ...opts, retry: false, key: opts.key ? headers['Idempotency-Key'] : undefined });
    clearToken();
    if (!location.pathname.startsWith('/login')) goto('/login');
  }
  let j: any = null;
  try {
    j = await r.json();
  } catch {
    /* 빈 응답 */
  }
  if (!r.ok) throw new ApiError(j?.code ?? 'ERROR', j?.message ?? MESSAGES[j?.code] ?? '잠시 문제가 생겼어요', r.status, j?.details);
  return j as T;
}
