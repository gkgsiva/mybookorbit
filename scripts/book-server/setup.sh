#!/usr/bin/env bash
# Sets up the book server of docs/GET_BOOK_FILES.md in ~/book-server and starts it.
# Run as yourself on the server. Run it again after the server's address has changed: the secret key stays.
set -euo pipefail

[ "$(id -u)" -ne 0 ] || { echo "Run this as yourself, not as root or with sudo." >&2; exit 1; }

google() {
  curl -fsS -m 3 -H 'Metadata-Flavor: Google' \
    http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip 2>/dev/null
}
ip="${SERVER_IP:-$(google || true)}"
[[ "$ip" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || { echo "Could not find the external IP address. Run again with SERVER_IP=... in front of bash." >&2; exit 1; }

umask 077
mkdir -p "$HOME/book-server/certs"
cd "$HOME/book-server"

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
  -subj /CN=book-server -addext "subjectAltName=IP:$ip" \
  -keyout certs/key.pem -out certs/cert.pem 2>/dev/null
[ -f .env ] || printf 'BOOKS_FOLDER=%s\nBOOK_SERVER_SECRET_KEY=%s\n' "$HOME" "$(openssl rand -hex 32)" > .env

[ -f docker-compose.yml ] || cat > docker-compose.yml <<'YAML'
services:
  book-server:
    image: rclone/rclone:1.76
    restart: unless-stopped
    mem_limit: 256m
    command:
      - serve
      - s3
      - /data
      - --read-only
      - --etag-hash=
      - --dir-cache-time=10s
      - --addr=:8443
      - --cert=/certs/cert.pem
      - --key=/certs/key.pem
      - --ignore-case
      # Hidden files and folders stay private, and of the rest only book files are handed out.
      - --filter=- .*
      - --filter=- .*/**
      - --filter=+ *.{epub,kepub,pdf,mobi,azw,azw3,fb2,cbz,cbr,cb7,djvu,mp3,m4a,m4b,ogg,opus,flac}
      - --filter=- *
    environment:
      GOMEMLIMIT: 200MiB
      RCLONE_AUTH_KEY: '"bookorbit,${BOOK_SERVER_SECRET_KEY}"'
    ports:
      - '8443:8443'
    volumes:
      - ./certs:/certs:ro
      - ${BOOKS_FOLDER}:/data/books:ro
YAML

docker=(docker)
docker info >/dev/null 2>&1 || docker=(sudo docker)
"${docker[@]}" compose up -d --force-recreate

cat <<END

The book server is running. Add these config vars to the app on Heroku, and keep them private:

BOOK_SERVER_URL
https://$ip:8443

BOOK_SERVER_ACCESS_KEY
bookorbit

BOOK_SERVER_SECRET_KEY
$(sed -n 's/^BOOK_SERVER_SECRET_KEY=//p' .env)

BOOK_SERVER_CERT
$(base64 -w0 certs/cert.pem)
END
