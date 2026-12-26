#!/usr/bin/env bash
# Temporary: a fresh local Postgres of the given major version, on the runner only.
set -euo pipefail
VERSION="$1"
sudo apt-get install -y -qq "postgresql-$VERSION" "postgresql-$VERSION-pgvector" >/dev/null 2>&1
pg_lsclusters -h | awk '{print $1, $2}' | while read -r v c; do sudo pg_dropcluster --stop "$v" "$c"; done
sudo pg_createcluster --port 5432 "$VERSION" main >/dev/null
sudo sed -i '1i local all bookorbit scram-sha-256' "/etc/postgresql/$VERSION/main/pg_hba.conf"
sudo pg_ctlcluster "$VERSION" main start
sudo -u postgres psql -qc "CREATE ROLE bookorbit SUPERUSER LOGIN PASSWORD 'bookorbit'"
