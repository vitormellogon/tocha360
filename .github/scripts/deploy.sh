#!/usr/bin/env bash
# Corre no servidor, chamado por .github/workflows/deploy.yml depois de o código ser copiado para /opt/tocha360.
# Se a versão nova não responder, volta à imagem anterior e termina com erro.
set -euo pipefail
cd /opt/tocha360

image=tocha360-app

running_image() {
  docker inspect --format '{{.Image}}' "$(docker compose ps -q app)" 2>/dev/null || true
}

app_responds() {
  for _ in $(seq 1 30); do
    if docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/config').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" </dev/null >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

previous=$(running_image)
# Sem uma etiqueta, a imagem em uso é apagada assim que a nova fica com o nome "latest".
if [ -n "$previous" ]; then
  docker tag "$previous" "$image:rollback"
fi

docker compose build --pull app
docker compose up -d --no-build --remove-orphans

# O Caddyfile é montado como ficheiro: o Caddy só lê a versão nova depois de reiniciar.
if ! docker compose exec -T caddy cat /etc/caddy/Caddyfile </dev/null | cmp -s - Caddyfile; then
  docker compose restart caddy
fi

if ! app_responds; then
  echo "A versão nova não respondeu. A voltar à anterior." >&2
  docker compose logs --tail=100 app >&2 || true
  if [ -n "$previous" ]; then
    docker tag "$image:rollback" "$image:latest"
    docker compose up -d --no-build app
  fi
  exit 1
fi

if [ -n "$previous" ]; then
  if [ "$previous" = "$(running_image)" ]; then
    # A app não mudou (o build dá sempre um ID novo): "latest" volta a apontar para a imagem em uso.
    docker tag "$image:rollback" "$image:latest"
  else
    docker tag "$image:rollback" "$image:previous"
  fi
  docker rmi "$image:rollback" >/dev/null
fi
docker image prune -f >/dev/null
docker builder prune -f --filter until=720h >/dev/null
docker compose ps
