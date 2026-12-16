// 실행 설정. 모두 환경변수로 바꿀 수 있다.
const env = process.env;
const num = (k: string, d: number) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : d);

const boot = Date.now();
const t0 = env.T0 ? Date.parse(env.T0) : boot + num('T0_OFFSET_SEC', 120) * 1000;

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
  adminToken: env.ADMIN_TOKEN ?? '',
  dataDir: env.DATA_DIR ?? new URL('../data/', import.meta.url).pathname,
  staticDir: env.STATIC_DIR ?? new URL('../../web/build/', import.meta.url).pathname,
  /** 결정적 실행용 AI 시드 */
  agentSeed: num('AGENT_SEED', 20261216),
  /** 개발 편의: 보안 쿠키 Secure 속성 끄기 */
  insecureCookies: env.INSECURE_COOKIES === '1' || env.NODE_ENV !== 'production',
  allowedOrigin: env.ALLOWED_ORIGIN ?? '',
};
export type Config = typeof config;
