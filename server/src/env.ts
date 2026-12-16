// .env 파일 읽기. main.ts에서 config.ts보다 먼저 import되어야 한다 (ESM은 import 순서대로 실행).
// - 찾는 순서: ENV_FILE로 지정한 파일 → 현재 폴더의 .env → 저장소 맨 위의 .env (처음 찾은 하나만)
// - 이미 셸에 있는 환경변수가 이긴다. 파일은 비어 있는 값만 채운다.
// - DATA_DIR·STATIC_DIR가 상대 경로면 .env 파일이 있는 폴더 기준으로 바꾼다.
// - 모르는 이름이 있으면 오타일 수 있어 경고한다.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export const KNOWN_ENV = [
  'PORT',
  'HOST',
  'ENTRY_CODE',
  'T0',
  'T0_OFFSET_SEC',
  'EVENT_MINUTES',
  'CLOSING_MINUTES',
  'LOBBY_MINUTES',
  'HOUR_MS',
  'PRESIM_MINUTES',
  'AGENT_COUNT',
  'MAX_PLAYERS',
  'ADMIN_TOKEN',
  'DATA_DIR',
  'STATIC_DIR',
  'AGENT_SEED',
  'INSECURE_COOKIES',
  'TRUST_PROXY',
  'SNAPSHOT_SEC',
  'ALLOWED_ORIGIN',
  'VI_ENABLED',
  'VI_MOVE_PCT',
  'VI_WINDOW_SEC',
  'VI_DURATION_SEC',
  'NODE_ENV',
] as const;

const PATH_KEYS = new Set(['DATA_DIR', 'STATIC_DIR']);

export function findEnvFile(env = process.env, cwd = process.cwd()): string | null {
  if (env.ENV_FILE) {
    const f = path.resolve(cwd, env.ENV_FILE);
    if (!fs.existsSync(f)) throw new Error(`ENV_FILE로 지정한 파일이 없어요: ${f}`);
    return f;
  }
  const root = path.resolve(new URL('../../', import.meta.url).pathname);
  for (const dir of [cwd, root]) {
    const f = path.join(dir, '.env');
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** 파일 내용을 env에 채우고, 채운 이름·무시한 이름·모르는 이름을 돌려준다 */
export function applyEnvFile(file: string, env: NodeJS.ProcessEnv = process.env) {
  const parsed = parseEnv(fs.readFileSync(file, 'utf8'));
  const dir = path.dirname(file);
  const applied: string[] = [];
  const shadowed: string[] = [];
  const unknown: string[] = [];
  for (const [k, raw] of Object.entries(parsed)) {
    if (!(KNOWN_ENV as readonly string[]).includes(k)) unknown.push(k);
    if (env[k] !== undefined) {
      shadowed.push(k);
      continue;
    }
    env[k] = PATH_KEYS.has(k) && raw && !path.isAbsolute(raw) ? path.resolve(dir, raw) : raw;
    applied.push(k);
  }
  return { applied, shadowed, unknown };
}

const file = findEnvFile();
if (file) {
  const { applied, shadowed, unknown } = applyEnvFile(file);
  console.log(`[env] ${file} 에서 ${applied.length}개 설정을 읽었어요${shadowed.length ? ` (셸 값이 우선: ${shadowed.join(', ')})` : ''}`);
  if (unknown.length) console.warn(`[env] 모르는 설정 이름이에요. 오타인지 확인하세요: ${unknown.join(', ')}`);
}
