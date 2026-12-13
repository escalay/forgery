#!/usr/bin/env bash
set -euo pipefail
image=${1:?image}
id=$(docker run --rm --detach -p 127.0.0.1::8080 --read-only --memory=512m \
  -e FORGERY_TOKEN=fixture-0123456789abcdef0123456789abcdef \
  -e S3_ENDPOINT=https://example.invalid -e S3_BUCKET=fixture \
  -e S3_ACCESS_KEY_ID=test -e S3_SECRET_ACCESS_KEY=test "$image")
trap 'docker stop "$id" >/dev/null' EXIT
port=$(docker port "$id" 8080/tcp)
for _ in {1..15}; do
  if curl -fs --max-time 2 "http://$port/api/health" >/dev/null; then break; fi
  sleep 1
done
curl -fsS --max-time 3 "http://$port/api/health" | jq -e '.service == "forgery" and .api == 1'
test "$(curl -sS -X POST -o /dev/null -w '%{http_code}' "http://$port/v1/images")" = 401
