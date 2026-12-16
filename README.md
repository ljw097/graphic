# 그래픽카드 강화 거래소

그래픽카드를 조립하고(+0), 강화하고(+1 ~ +20), 사고팔아 6시간 안에 총자산 1위를 노리는 모바일 웹 게임입니다.
사람 참가자 약 100명과 규칙 기반 AI 1,024명이 같은 호가창에서 거래합니다. 가상 골드(G)만 쓰고, 현금으로 바꿀 수 없습니다.

## 빠르게 실행

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

- 브라우저에서 `http://localhost:8787` 을 엽니다. 입장 코드는 `GPU2026` 입니다.
- 기본값으로 서버가 켜진 뒤 **2분 후 개장**하고 6시간 동안 진행합니다 (마지막 10분은 마감 경매).
- 부팅할 때 AI만으로 시장을 90분 미리 돌려(몇 초 걸림) 가격과 호가가 차 있는 상태로 시작합니다.

기본값은 운영용으로 안전하게 잡혀 있습니다. 리프레시 쿠키에 `Secure`를 붙이고 HSTS를 보냅니다. 그래서 HTTP로 접속하면(예: 같은 와이파이의 휴대폰에서 `http://192.168.x.x:8787`) 로그인이 유지되지 않습니다. 로컬·사내 시험에서는 이렇게 실행하세요. 운영(HTTPS)에서는 켜지 마세요.

```bash
INSECURE_COOKIES=1 npm start
```

개발 중에는 서버와 Vite 개발 서버를 따로 띄웁니다 (Vite가 `/api`, `/ws` 를 8787로 넘깁니다).

```bash
INSECURE_COOKIES=1 npm run dev:server
```

```bash
npm run dev:web
```

테스트와 타입 검사:

```bash
npm test
```

```bash
npm run check && npm run check -w web
```

## 환경 변수

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | 서버 주소 |
| `ENTRY_CODE` | `GPU2026` | 입장 코드 |
| `T0` | – | 개장 시각 (ISO 8601). 없으면 `T0_OFFSET_SEC` 사용 |
| `T0_OFFSET_SEC` | `120` | 부팅 후 몇 초 뒤 개장할지 |
| `EVENT_MINUTES` | `360` | 이벤트 길이(마감 경매 포함) |
| `CLOSING_MINUTES` | `10` | 마감 경매 길이 |
| `LOBBY_MINUTES` | `30` | 로비(개장 전) 길이 |
| `HOUR_MS` | `3600000` | 시간 단위 규칙(정각 보너스·기준가) 길이. 짧은 시연용 |
| `PRESIM_MINUTES` | `90` | 부팅 때 AI만으로 미리 돌리는 시간 |
| `AGENT_COUNT` | `1024` | AI 수 |
| `MAX_PLAYERS` | `300` | 사람 참가자 상한 |
| `ADMIN_TOKEN` | (없음) | 관리자 API(`/admin/v1`) Bearer 토큰. 비우면 관리자 API 꺼짐 |
| `DATA_DIR` | `server/data` | 상태 스냅샷·장부 CSV 저장 위치 |
| `STATIC_DIR` | `web/build` | 프런트 빌드 위치 |
| `AGENT_SEED` | `20261216` | AI 행동 난수 시드 |
| `INSECURE_COOKIES` | – | `1` 이면 쿠키 `Secure`와 HSTS를 끔 (로컬 HTTP 시험용). 기본은 켜짐 |
| `TRUST_PROXY` | `0` | 앞단 프록시를 몇 단 믿을지. `0`이면 `X-Forwarded-For`를 무시함(누구나 꾸밀 수 있음). 로드밸런서·Cloudflare 뒤에서는 `1` |
| `SNAPSHOT_SEC` | `10` | 상태 스냅샷 주기(초). 부팅 직후와 단계 전환 때도 저장함 |
| `ALLOWED_ORIGIN` | – | 다른 출처에서 접속할 때 허용할 Origin |

## 구조

```
server/   Node 22 + TypeScript (tsx로 바로 실행), 의존성은 ws 하나
  src/rules.ts          확률·비용·기준 가치·호가 단위·수수료 등 게임 규칙 상수
  src/game.ts           계정, 조립·강화·납품, 주문 검증, 체결 정산, 순위, 소문, 단계 전환
  src/ledger.ts         복식 장부 (거래마다 합계 0, 음수 잔고 거절) → data/ledger.csv
  src/market/           호가창(가격·시간 우선), 개장/VI/마감 단일가 경매, 평가 가격, 봉, GPU 지수
  src/agents/           AI 24유형 1,024명: 일정 큐, 심리 지수, 주문 예산, 은퇴·교체
  src/auth.ts           입장 코드 + 닉네임 + PIN(scrypt), Ed25519 JWT, 회전 리프레시 쿠키, WS 1회용 티켓
  src/http/             REST API(/api/v1, /admin/v1), 웹소켓 채널, 정적 파일·CSP
  src/persist.ts        주기적 JSON 스냅샷, 재시작 시 복구(강화 번호·장부 번호를 기록 파일에 맞춰 당김)
  test/core.test.ts     장부·체결·강화·공정성·AI 시뮬레이션 정합성 테스트
web/      SvelteKit 2 + Svelte 5 (정적 SPA, adapter-static), PWA
  src/routes/           로그인·로비·홈·작업실·거래(목록/상세/주문)·보관함·순위·설정·결과·공정성 확인
  src/lib/pixel/        도트 그래픽카드 생성기(등급별 스프라이트 시트) + 외부 이미지 덮어쓰기
  src/lib/fx.ts         캔버스 입자 효과(불꽃·색종이·연기·금가루)
  src/lib/sound.ts      Web Audio 합성 효과음 (파일 없음)
```

### 기획서와 다른 점

| 기획서 | 이 구현 | 이유 |
| --- | --- | --- |
| NestJS API + Go 매칭 엔진 + PostgreSQL + Redis | Node 단일 프로세스, 메모리 상태 + JSON 스냅샷 + 장부 CSV | 사람 100명·AI 1,024명·6시간 규모는 한 프로세스로 충분하고, 설치·운영이 단순함. 매칭 엔진·장부·AI는 모듈로 분리돼 있어 나중에 옮길 수 있음 |
| 결과 이미지 서버 생성 | 기기에서 캔버스로 PNG 생성 후 공유/저장 | 서버 부하·폰트 의존 없음 |
| 효과음 파일 | Web Audio로 합성 | 애셋 없이 동작. 기본값은 꺼짐 |
| 카드 그림 | 코드로 그린 도트 스프라이트(40×24, 팬 4프레임) | 실제 도트 이미지가 들어오면 아래 방법으로 교체 |

## 현장 운영 메모

- **공유 IP**: 현장에서는 참가자 대부분이 공유기 IP 하나를 함께 씁니다. 그래서 입장은 닉네임당 분당 10회, 토큰 갱신은 세션당 분당 10회로 제한합니다. IP 단위 제한은 공격 차단용으로 넉넉하게만 둡니다(`server/src/http/api.ts`의 `IP_LIMITS`). PIN이 틀린 시도는 IP당 분당 60회까지입니다.
- **리프레시 토큰**: 토큰은 쓸 때마다 바뀝니다. 탭 두 개가 동시에 갱신하거나 응답이 유실된 경우를 위해, 바로 전 토큰은 60초 동안 받아 줍니다. 그 뒤에 옛 토큰이 다시 오면 탈취로 보고 그 세션을 폐기합니다.
- **재시작**: 상태는 `SNAPSHOT_SEC`마다 저장되므로, 서버가 죽으면 마지막 저장 뒤의 거래·강화는 되돌아갑니다. 다만 사람의 강화 번호는 강화할 때마다 `data/enhance-nonce.log`에 바로 기록되므로, 이미 본 강화 결과가 다시 나오지 않습니다. 장부·주문·체결·계정 번호도 장부 CSV 끝에서 읽어 겹치지 않게 합니다. 되돌아간 구간의 장부 줄은 `restore` 줄로 무효 표시됩니다.
- **새 이벤트**: `DATA_DIR`에 `state.json`이 있으면 그 상태에서 이어서 시작합니다. 리허설 뒤 실제 이벤트 전에는 데이터 폴더를 비우세요.

## 공정성

강화 결과는 `HMAC-SHA256(비밀 씨앗, "계정번호:시도번호")` 의 앞 6바이트를 2⁴⁸로 나눈 값이 성공 확률보다 작으면 성공입니다.
씨앗의 SHA-256 지문은 개장 때 공개되고, 씨앗 자체는 이벤트가 끝난 뒤 공개됩니다. `/verify` 화면에서 브라우저(WebCrypto)로 직접 다시 계산할 수 있습니다.

## 카드 도트 이미지 넣기

기본 그림은 코드로 그립니다. 직접 만든 도트 이미지로 바꾸려면 `web/static/assets/cards/` 에 PNG를 넣고 `manifest.json` 에 등록합니다.

```json
{
  "sprites": {
    "common": { "src": "common.png", "frameW": 40, "frameH": 24, "frames": 4 },
    "common:burned": { "src": "common_burned.png", "frameW": 40, "frameH": 24, "frames": 1 },
    "rare_g": { "src": "rare_g.png", "frameW": 40, "frameH": 24, "frames": 4 }
  }
}
```

- 키: 등급 `common`(+0~4) · `rare_g`(+5~9) · `rare`(+10~14) · `hero`(+15~17) · `legend`(+18~19) · `myth`(+20), 탄 카드는 `등급:burned`.
- 한 장의 PNG에 프레임을 **가로로** 이어 붙입니다 (팬 회전 애니메이션). `frames: 1` 이면 정지 그림.
- 등록하지 않은 등급은 기본 그림을 씁니다. 다시 빌드(`npm run build`)하면 반영됩니다.
- 기본 그림 미리 보기: `node web/scripts/gen-icons.mjs --preview preview.png`
