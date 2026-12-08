#!/usr/bin/env bash
set -euo pipefail
export COMPOSE_PROJECT_NAME="nexo-smoke-${RANDOM}"
export NEXO_PORT="${NEXO_SMOKE_PORT:-13000}"
base="http://127.0.0.1:$NEXO_PORT"
jar=$(mktemp)
cleanup() {
  rm -f "$jar"
  docker compose down --volumes
}
trap cleanup EXIT

docker compose up --build --wait
curl -fsS "$base/" | grep -Fq 'id="root"'
curl -fsS -c "$jar" -H 'Content-Type: application/json' \
  -d '{"email":"ana@nexo.com.br","password":"demo"}' "$base/api/login" >/dev/null
conversation=$(curl -fsS -b "$jar" "$base/api/conversations/current" | node -pe 'JSON.parse(require("node:fs").readFileSync(0)).conversation.id')
curl -fsS -b "$jar" -H 'Content-Type: application/json' \
  -d '{"content":"Quero falar com um analista"}' "$base/api/conversations/$conversation/messages" |
  node -e 'const assert=require("node:assert/strict"); assert.equal(JSON.parse(require("node:fs").readFileSync(0)).conversation.state,"waiting")'
docker compose restart nexo
docker compose up --wait --no-build
curl -fsS -b "$jar" "$base/api/conversations/current" |
  node -e 'const assert=require("node:assert/strict"); const body=JSON.parse(require("node:fs").readFileSync(0)); assert.equal(body.conversation.state,"waiting"); assert.equal(body.messages.length,2)'
echo 'Docker smoke test passed'
