// .env 읽기: 셸 값 우선, 상대 경로 변환, 모르는 이름 경고, 숫자 검증
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyEnvFile, findEnvFile } from '../src/env.ts';

function tmpEnv(text: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envtest-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, text);
  return { dir, file };
}

test('.env 값은 비어 있는 것만 채우고, 셸 값이 우선한다', () => {
  const { dir, file } = tmpEnv('# 주석\nPORT=9000\nENTRY_CODE="ABC1234"\nADMIN_TOKEN=secret # 꼬리 주석\nDATA_DIR=./data\nPROT=1\n');
  const env: NodeJS.ProcessEnv = { PORT: '7000' };
  const r = applyEnvFile(file, env);
  assert.equal(env.PORT, '7000');
  assert.equal(env.ENTRY_CODE, 'ABC1234');
  assert.equal(env.ADMIN_TOKEN, 'secret');
  assert.equal(env.DATA_DIR, path.join(dir, 'data'));
  assert.deepEqual(r.shadowed, ['PORT']);
  assert.deepEqual(r.unknown, ['PROT']);
});

test('ENV_FILE이 있으면 그 파일을, 없으면 현재 폴더의 .env를 찾는다', () => {
  const { dir, file } = tmpEnv('PORT=1\n');
  assert.equal(findEnvFile({}, dir), file);
  assert.equal(findEnvFile({ ENV_FILE: '.env' }, dir), file);
  assert.throws(() => findEnvFile({ ENV_FILE: 'nope.env' }, dir), /ENV_FILE/);
});

test('숫자 설정이 숫자가 아니면 시작하지 않는다', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', "await import('./src/config.ts')"], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: '80a' },
    encoding: 'utf8',
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /PORT=80a/);
});
