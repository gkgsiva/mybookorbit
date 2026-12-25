#!/usr/bin/env bash
# Temporary: runs the storage checks on a real bucket, only inside siva/data/trial/run-<number>/.
# The S3 settings come from the environment. The repository's logs are public, so all output is
# collected first and printed without account numbers, key ids or addresses.
set -uo pipefail
cd "$(dirname "$0")/../../server"
export S3_BASE_FOLDER="siva/data/trial/run-${RUN_NUMBER:?}"
log=$(mktemp)
clean() {
  sed -E 's/\x1b\[[0-9;]*m//g; s/[0-9]{12}/<account>/g; s/arn:aws[^ "]*/<arn>/g; s/(AKIA|ASIA)[A-Z0-9]+/<key>/g; s#https?://[^ "]*#<url>#g' "$log" \
    | { if [ -n "${S3_BUCKET_NAME:-}" ]; then S="$S3_BUCKET_NAME" perl -pe 's/\Q$ENV{S}\E/<bucket>/g'; else cat; fi; }
}
status=0
npx tsx test/s3-trial.ts check >"$log" 2>&1 || status=1
clean
sed "s#process.env.S3_BASE_FOLDER = .*#process.env.S3_BASE_FOLDER = '/$S3_BASE_FOLDER';#" test/cloud-storage-folders.e2e-spec.ts >test/s3-trial.e2e-spec.ts
grep -q "'/$S3_BASE_FOLDER'" test/s3-trial.e2e-spec.ts || exit 1
E2E_STORAGE_DRIVER=s3 timeout 900 npx vitest run --config vitest.config.e2e.ts --reporter=verbose test/s3-trial.e2e-spec.ts >"$log" 2>&1 || status=1
clean | grep -E '✓|×|✗|Tests |Error|expected' | grep -v '^\[' | cut -c1-300 | head -80
npx tsx test/s3-trial.ts clean >"$log" 2>&1 || status=1
clean
rm -f "$log" test/s3-trial.e2e-spec.ts
exit $status
