#!/usr/bin/env bash
# 운영 서버 컨트롤. 이 컴퓨터에서 SSH로 서버를 다룬다.
#
#   ./ops.sh status                      지금 상태 (단계·개장·마감·참가자·컨테이너)
#   ./ops.sh logs [-f] [줄 수]            서버 로그 (-f 는 계속 보기)
#   ./ops.sh restart                     재시작 (데이터 유지)
#   ./ops.sh stop | start                멈추기 / 다시 켜기
#   ./ops.sh deploy                      지금 커밋을 빌드해 올리고 재시작 (데이터 유지)
#   ./ops.sh reset [일정]                 데이터 지우고 새 이벤트로 시작 (AI 사전 시뮬레이션부터)
#   ./ops.sh deploy --reset [일정]        올리면서 새 이벤트로 시작
#        일정: --in 10            10분 뒤 개장 (기본 2분)
#              --open "2026-12-20 13:00"   그 시각(한국 시간)에 개장
#              --hours 6          이벤트 길이(시간, 마감 경매 포함)
#              --backup           지우기 전에 데이터 백업
#   ./ops.sh backup                      데이터 백업 (서버 안에 data-backup-시각)
#   ./ops.sh backups [--clean]           백업 목록 / 모두 지우기
#   ./ops.sh env                         설정 보기 (토큰은 가림)
#   ./ops.sh env set 키=값 [...]          설정 바꾸고 재시작 (예: env set ENTRY_CODE=ABC1234)
#   ./ops.sh code | token                입장 코드 / 관리자 토큰 보기
#
# 이벤트가 돌아가는 중에 개장·마감 시각만 옮기려면 운영자 화면(/admin → 공지·이벤트)을 쓰세요.
# 서버 주소는 OPS_HOST(기본: ~/.ssh/config 의 oci), 설치 폴더는 OPS_DIR(기본: /opt/graphics-card)로 바꿀 수 있어요.
set -euo pipefail

HOST="${OPS_HOST:-oci}"
DIR="${OPS_DIR:-/opt/graphics-card}"
NAME="graphics-card"
ROOT="$(cd "$(dirname "$0")" && pwd)"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
remote() { ssh -o ConnectTimeout=15 "$HOST" "$@"; }

# 컨테이너 실행 명령 (서버 안에서)
RUN="sudo docker run -d --name $NAME --restart unless-stopped -p 127.0.0.1:8787:8787 --env-file $DIR/app.env -v $DIR/data:/data --memory 2g $NAME:latest >/dev/null"

wait_up() {
  say "켜지기를 기다리는 중 (새 이벤트면 AI 사전 시뮬레이션에 1분쯤 걸려요)…"
  remote "for i in \$(seq 1 90); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/ | grep -q 200 && exit 0; sleep 4; done; echo '시간 안에 켜지지 않았어요. ./ops.sh logs 로 확인하세요' >&2; exit 1"
  status
}

status() {
  remote "sudo docker ps -a --filter name=^/$NAME\$ --format '컨테이너: {{.Status}}'; curl -s --max-time 5 http://127.0.0.1:8787/api/v1/event | python3 -c '
import sys, json, datetime as d
try:
    e = json.load(sys.stdin)
except Exception:
    print(\"앱: 응답 없음\"); sys.exit()
kst = d.timezone(d.timedelta(hours=9))
f = lambda t: d.datetime.fromtimestamp(t / 1000, kst).strftime(\"%m-%d %H:%M\")
names = {\"presim\": \"준비 중\", \"lobby\": \"개장 전\", \"open\": \"정규 거래\", \"closing\": \"마감 경매\", \"closed\": \"종료\"}
print(\"단계:\", names.get(e[\"phase\"], e[\"phase\"]))
print(\"개장:\", f(e[\"t0\"]), \"  마감 경매:\", f(e[\"closingAt\"]), \"  마감:\", f(e[\"endsAt\"]))
vi = e.get(\"vi\") or {}
print(\"점검:\", \"전체 점검 중\" if e.get(\"halted\") else \"없음\", \"  VI:\", (\"켜짐 %g%%\" % (vi.get(\"move\", 0) * 100)) if vi.get(\"on\") else \"꺼짐\")
'; T=\$(sudo grep -E '^ADMIN_TOKEN=' $DIR/app.env | cut -d= -f2-); [ -n \"\$T\" ] && curl -s --max-time 5 -H \"Authorization: Bearer \$T\" http://127.0.0.1:8787/admin/v1/dashboard | python3 -c '
import sys, json
try:
    x = json.load(sys.stdin); print(\"참가자:\", x[\"players\"], \"명 (접속 중\", x[\"online\"], \"명)  경보:\", x.get(\"alerts\", 0))
except Exception:
    pass
'; echo \"데이터: \$(sudo du -sh $DIR/data 2>/dev/null | cut -f1)\""
}

# 일정 옵션 → app.env 에 쓸 줄
schedule_env() {
  local open="" in="" hours=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --open) open="${2:-}"; shift 2 ;;
      --in) in="${2:-}"; shift 2 ;;
      --hours) hours="${2:-}"; shift 2 ;;
      --backup) shift ;;
      *) die "모르는 옵션: $1" ;;
    esac
  done
  if [ -n "$open" ]; then
    [[ "$open" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\ [0-9]{2}:[0-9]{2}$ ]] || die '--open 은 "2026-12-20 13:00" 처럼 적어 주세요 (한국 시간)'
    echo "T0=${open/ /T}:00+09:00"
  else
    [[ -z "$in" || "$in" =~ ^[0-9]+$ ]] || die "--in 은 분 단위 숫자예요"
    echo "T0_OFFSET_SEC=$(( ${in:-2} * 60 ))"
  fi
  if [ -n "$hours" ]; then
    [[ "$hours" =~ ^[0-9]+([.][0-9]+)?$ ]] || die "--hours 는 숫자예요"
    echo "EVENT_MINUTES=$(python3 -c "print(round($hours*60))")"
  fi
}

has_flag() { local f="$1" x; shift; for x in "$@"; do [ "$x" = "$f" ] && return 0; done; return 1; }

backup_remote() { remote "cd $DIR && ts=\$(date +%Y%m%d-%H%M%S) && sudo cp -a data data-backup-\$ts && echo \"백업: $DIR/data-backup-\$ts (\$(sudo du -sh data-backup-\$ts | cut -f1))\""; }

reset() {
  local lines; lines="$(schedule_env "$@")"
  say "새 이벤트로 시작해요. 참가자·카드·거래 기록이 모두 지워져요."
  if [ -t 0 ]; then read -r -p "계속할까요? (y/N) " yn; [ "$yn" = "y" ] || die "그만뒀어요"; fi
  has_flag --backup "$@" && backup_remote
  # 일정 줄을 바꿔 쓰고 (예전 T0 가 남아 이미 지난 시각에 개장하는 일을 막는다) 데이터를 비운 뒤 다시 켠다
  printf '%s\n' "$lines" | remote "set -e; cd $DIR
    sudo sed -i -E '/^(T0|T0_OFFSET_SEC)=/d' app.env
    new=\$(cat)
    if printf '%s\n' \"\$new\" | grep -q '^EVENT_MINUTES='; then sudo sed -i -E '/^EVENT_MINUTES=/d' app.env; fi
    printf '%s\n' \"\$new\" | sudo tee -a app.env >/dev/null
    sudo docker rm -f $NAME >/dev/null 2>&1 || true
    sudo rm -rf data && sudo mkdir data && sudo chown 1000:1000 data
    $RUN"
  wait_up
}

deploy() {
  # 일정 옵션은 새 이벤트(--reset)일 때만 뜻이 있다. 빠뜨리면 조용히 무시되지 않게 먼저 막는다
  local a
  for a in "$@"; do
    case "$a" in
      --reset) ;;
      --in|--open|--hours|--backup)
        if ! has_flag --reset "$@"; then
          local shown="" x
          for x in "$@"; do [[ "$x" == *" "* ]] && shown+=" \"$x\"" || shown+=" $x"; done
          die "$a 는 새 이벤트를 시작할 때만 써요. 데이터를 지우고 시작하려면: ./ops.sh deploy --reset${shown}"
        fi ;;
      -*) die "deploy 에 없는 옵션: $a  (./ops.sh help)" ;;
    esac
  done
  cd "$ROOT"
  if [ -n "$(git status --porcelain)" ]; then
    say "커밋하지 않은 변경이 있어요. 올라가는 건 마지막 커밋($(git log -1 --format=%h))이에요."
  fi
  say "빌드 중…"
  npm run build >/dev/null
  local tmp; tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  git archive --format=tar HEAD > "$tmp/src.tar"
  tar --mode='a+rX' -rf "$tmp/src.tar" web/build
  say "올리는 중 ($(du -h "$tmp/src.tar" | cut -f1))…"
  tar -C "$tmp" -cf - src.tar | remote "set -e; cd $DIR
    sudo rm -rf app.new && sudo mkdir app.new && sudo tar -xf - -C app.new && sudo tar -xf app.new/src.tar -C app.new && sudo rm app.new/src.tar
    sudo cp app.new/deploy/Dockerfile app.new/Dockerfile
    sudo chmod -R a+rX app.new
    echo '이미지 만드는 중…'
    (cd app.new && sudo docker build -q -t $NAME:latest . >/dev/null)
    sudo rm -rf app && sudo mv app.new app"
  if has_flag --reset "$@"; then
    local rest=(); for a in "$@"; do [ "$a" != "--reset" ] && rest+=("$a"); done
    reset "${rest[@]+"${rest[@]}"}"
  else
    remote "sudo docker rm -f $NAME >/dev/null 2>&1 || true; $RUN"
    wait_up
  fi
}

env_cmd() {
  if [ "${1:-}" = "set" ]; then
    shift
    [ $# -gt 0 ] || die "예: ./ops.sh env set ENTRY_CODE=ABC1234"
    for kv in "$@"; do [[ "$kv" =~ ^[A-Z_][A-Z0-9_]*=.*$ ]] || die "키=값 형식이 아니에요: $kv"; done
    printf '%s\n' "$@" | remote "set -e; cd $DIR
      while IFS= read -r kv; do k=\${kv%%=*}; sudo sed -i -E \"/^\$k=/d\" app.env; printf '%s\n' \"\$kv\" | sudo tee -a app.env >/dev/null; done"
    say "바꿨어요. 재시작해요. (개장 시각·이벤트 길이·AI 설정은 ./ops.sh reset 때 적용돼요)"
    remote "sudo docker rm -f $NAME >/dev/null 2>&1 || true; $RUN"
    wait_up
  else
    remote "sudo sed -E 's|^(ADMIN_TOKEN)=.*|\\1=(가림: ./ops.sh token)|' $DIR/app.env"
  fi
}

cmd="${1:-help}"; shift || true
case "$cmd" in
  status) status ;;
  logs)
    if [ "${1:-}" = "-f" ]; then remote "sudo docker logs -f --tail ${2:-50} $NAME"; else remote "sudo docker logs --tail ${1:-80} $NAME 2>&1"; fi ;;
  restart) remote "sudo docker restart $NAME >/dev/null"; wait_up ;;
  stop) remote "sudo docker stop $NAME >/dev/null"; say "멈췄어요. 다시 켜려면 ./ops.sh start" ;;
  start) remote "sudo docker start $NAME >/dev/null"; wait_up ;;
  deploy) deploy "$@" ;;
  reset) reset "$@" ;;
  backup) backup_remote ;;
  backups)
    if [ "${1:-}" = "--clean" ]; then remote "cd $DIR && ls -d data-backup-* 2>/dev/null && sudo rm -rf data-backup-* && echo '모두 지웠어요' || echo '백업이 없어요'";
    else remote "cd $DIR && (ls -d data-backup-* >/dev/null 2>&1 && sudo du -sh data-backup-* || echo '백업이 없어요')"; fi ;;
  env) env_cmd "$@" ;;
  code) remote "sudo grep -E '^ENTRY_CODE=' $DIR/app.env | cut -d= -f2- || echo GPU2026" ;;
  token) remote "sudo grep -E '^ADMIN_TOKEN=' $DIR/app.env | cut -d= -f2-" ;;
  help|-h|--help) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "모르는 명령: $cmd  (./ops.sh help)" ;;
esac
