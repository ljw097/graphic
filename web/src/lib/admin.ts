// 운영자 화면용 관리자 API 클라이언트. 토큰은 이 탭의 sessionStorage에만 둔다(탭을 닫으면 지워짐).
const KEY = 'adminToken';

export class AdminError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function getToken() {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}
export function setToken(t: string) {
  try {
    if (t) sessionStorage.setItem(KEY, t);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장 못 해도 메모리 토큰으로 계속 */
  }
}

export async function admin<T = any>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const token = opts.token ?? getToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  let r: Response;
  try {
    r = await fetch('/admin/v1' + path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'same-origin',
    });
  } catch {
    throw new AdminError('NETWORK', '서버에 연결할 수 없어요', 0);
  }
  let j: any = null;
  try {
    j = await r.json();
  } catch {
    /* 빈 응답 */
  }
  if (!r.ok) throw new AdminError(j?.code ?? 'ERROR', j?.message ?? `요청이 실패했어요 (${r.status})`, r.status);
  return j as T;
}

export const ALERT_TYPES: Record<string, string> = {
  macro: '매크로 의심',
  wash: '자전거래 의심',
  integrity: '정합성 오류',
  ai_replace_cap: 'AI 교체 상한 도달',
};

export const RUMOR_KINDS = [
  ['collectors', '하이엔드 카드 수집가들이 몰려온대요'],
  ['dump0', '중고 +0 카드가 쏟아진대요'],
  ['mining', '채굴 붐이 다시 온대요'],
  ['defect', '오버클럭 카드 불량 의혹'],
  ['whale', '큰손이 +n 카드를 사 모은대요'],
] as const;

export const PHASE_NAMES: Record<string, string> = {
  presim: '사전 시뮬레이션',
  lobby: '로비(개장 전)',
  open: '정규 거래',
  closing: '마감 경매',
  closed: '종료',
};
