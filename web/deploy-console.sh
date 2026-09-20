#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKFLOW_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
HTTP_SQL_QUERY_ROOT="${HTTP_SQL_QUERY_ROOT:-$WORKFLOW_ROOT/../http/sql_query}"
CONSOLE_DIST="$HTTP_SQL_QUERY_ROOT/dist/console"
CONTAINER_NAME="${CONTAINER_NAME:-sql-query-frontend}"
BASE_URL="${BASE_URL:-http://www.swiftlc.com}"

log() {
  printf '\033[0;32m[console-deploy]\033[0m %s\n' "$*"
}

fail() {
  printf '\033[0;31m[console-deploy] ERROR:\033[0m %s\n' "$*" >&2
  exit 1
}

command -v pnpm >/dev/null 2>&1 || fail "未找到 pnpm"
command -v docker >/dev/null 2>&1 || fail "未找到 docker"
docker compose version >/dev/null 2>&1 || fail "当前 Docker 不支持 docker compose"

[[ -f "$HTTP_SQL_QUERY_ROOT/docker-compose.yml" ]] || fail "找不到 $HTTP_SQL_QUERY_ROOT/docker-compose.yml"
[[ -f "$HTTP_SQL_QUERY_ROOT/nginx.conf" ]] || fail "找不到 $HTTP_SQL_QUERY_ROOT/nginx.conf"

log "构建 Console"
cd "$SCRIPT_DIR"
pnpm exec vite build

[[ -f "$WORKFLOW_ROOT/data/web/index.html" ]] || fail "Console 构建产物不存在"

log "同步静态资源到 Nginx 目录: $CONSOLE_DIST"
rm -rf "$CONSOLE_DIST"
mkdir -p "$(dirname "$CONSOLE_DIST")"
cp -R "$WORKFLOW_ROOT/data/web" "$CONSOLE_DIST"

log "重建 Nginx 容器"
cd "$HTTP_SQL_QUERY_ROOT"
docker compose up -d --force-recreate nginx

log "等待 Nginx 健康"
for _ in {1..30}; do
  status="$(docker inspect --format '{{.State.Health.Status}}' "$CONTAINER_NAME" 2>/dev/null || true)"
  [[ "$status" == "healthy" ]] && break
  sleep 1
done

status="$(docker inspect --format '{{.State.Health.Status}}' "$CONTAINER_NAME" 2>/dev/null || true)"
[[ "$status" == "healthy" ]] || fail "Nginx 容器未达到 healthy，当前状态: ${status:-unknown}"

log "验证 Console 路由"
for path in /console/ /console/monitor /console/shepherd; do
  code="$(curl -fsS -o /dev/null -w '%{http_code}' "$BASE_URL$path")"
  [[ "$code" == "200" ]] || fail "$path 返回 HTTP $code"
  log "$path -> $code"
done

log "部署完成: $BASE_URL/console/"
