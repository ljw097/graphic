// 실행 설정. 모두 환경변수나 .env 파일(src/env.ts, .env.example 참고)로 바꿀 수 있다.
const env = process.env;
const num = (k: string, d: number) => {
  const v = env[k];
  if (v === undefined || v.trim() === '') return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`설정 ${k}=${v} 는 숫자가 아니에요`);
  return n;
};

const boot = Date.now();
const t0 = env.T0 ? Date.parse(env.T0) : boot + num('T0_OFFSET_SEC', 120) * 1000;
if (!Number.isFinite(t0)) throw new Error(`설정 T0=${env.T0} 를 시각으로 읽지 못했어요. 예: 2026-12-20T13:00:00+09:00`);

export const config = {
  port: num('PORT', 8787),
  host: env.HOST ?? '0.0.0.0',
  /** 입장 코드 (7자리) */
  entryCode: (env.ENTRY_CODE ?? 'GPU2026').toUpperCase(),
  /** 개장 시각 T0 (ms) */
  t0,
  /** 정규 거래 + 마감 경매를 합친 이벤트 길이 */
  durationMs: num('EVENT_MINUTES', 360) * 60_000,
  closingMs: num('CLOSING_MINUTES', 10) * 60_000,
  lobbyMs: num('LOBBY_MINUTES', 30) * 60_000,
  /** 1시간 단위 규칙(정각 보너스, 기준가)의 길이. 짧은 시연에서 줄일 수 있다 */
  hourMs: num('HOUR_MS', 3_600_000),
  /** 부팅 때 AI만으로 미리 돌리는 시장 시간 (분) */
  presimMinutes: num('PRESIM_MINUTES', 90),
  agentCount: num('AGENT_COUNT', 1024),
  maxPlayers: num('MAX_PLAYERS', 300),
  adminToken: (env.ADMIN_TOKEN ?? '').trim(),
  dataDir: env.DATA_DIR ?? new URL('../data/', import.meta.url).pathname,
  staticDir: env.STATIC_DIR ?? new URL('../../web/build/', import.meta.url).pathname,
  /** 결정적 실행용 AI 시드 */
  agentSeed: num('AGENT_SEED', 20261216),
  /** 로컬 HTTP 개발용: 쿠키 Secure 속성과 HSTS 끄기. 명시적으로 켤 때만 꺼진다 (기본은 안전) */
  insecureCookies: env.INSECURE_COOKIES === '1',
  /**
   * 앞단 프록시(로드밸런서·Cloudflare 등)를 몇 단 믿을지. 0이면 X-Forwarded-For를 무시하고 접속 주소를 쓴다.
   * 1이면 X-Forwarded-For의 맨 오른쪽(바로 앞 프록시가 붙인) 주소를 쓴다.
   */
  trustProxy: Math.max(0, Math.floor(num('TRUST_PROXY', 0))),
  /** 상태 스냅샷 주기 (초) */
  snapshotSec: Math.max(1, num('SNAPSHOT_SEC', 10)),
  allowedOrigin: env.ALLOWED_ORIGIN ?? '',
  /**
   * 변동성 완화(VI) 기본값. 운영자 화면에서 바꾸면 그 값이 스냅샷에 저장돼 재시작 뒤에도 이어진다.
   * VI_ENABLED=0 이면 끈 채로 시작한다.
   */
  vi: {
    on: (env.VI_ENABLED ?? '1').trim() !== '0',
    move: num('VI_MOVE_PCT', 10) / 100,
    windowMs: num('VI_WINDOW_SEC', 120) * 1000,
    durationMs: num('VI_DURATION_SEC', 120) * 1000,
  },
};
export type Config = typeof config;
