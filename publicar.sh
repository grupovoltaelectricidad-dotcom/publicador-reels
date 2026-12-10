#!/usr/bin/env bash
# Publica el siguiente vídeo en cola de cada marca.
# Cola: ramas cola/<marca>/<fecha-id>  (cada rama = video.* + info.json)
set -uo pipefail

source ./estado.sh
abrir_estado
trap guardar_estado EXIT

RAMAS=$(git ls-remote --heads origin | awk '{print $2}' | grep '^refs/heads/cola/' | sed 's#^refs/heads/##' | sort || true)
if [ -z "$RAMAS" ]; then
  echo "La cola está vacía. Nada que publicar."
  exit 0
fi

FALLOS=0
for M in $(echo "$RAMAS" | cut -d/ -f2 | sort -u); do
  # primer vídeo de la marca que no esté pausado ("pausado": true en info.json)
  RAMA=""
  for R in $(echo "$RAMAS" | grep "^cola/$M/"); do
    git fetch -q --depth=1 origin "refs/heads/$R:refs/remotes/origin/$R"
    if git show "origin/$R:info.json" | grep -q '"pausado": *true'; then echo "En pausa: $R"; continue; fi
    RAMA=$R; break
  done
  if [ -z "$RAMA" ]; then echo "Marca $M: todo en pausa"; continue; fi
  ID=${RAMA#cola/}
  W="trabajo-$M"
  echo "::group::$RAMA"
  git fetch -q --depth=1 origin "refs/heads/$RAMA:refs/remotes/origin/$RAMA"
  git worktree add -q --detach "$W" "origin/$RAMA"
  rm -f estado.txt
  RAMA="$RAMA" node publicar.js "$W"
  ESTADO=$(cat estado.txt 2>/dev/null || echo reintentar)

  case "$ESTADO" in
    hecho)
      git push -q origin --delete "$RAMA"
      echo "Publicado y quitado de la cola: $ID" ;;
    error)
      (cd "$W" && git add info.json && git commit -qm "Error al publicar $ID")
      git -C "$W" push -q origin "HEAD:refs/heads/error/$ID" && git push -q origin --delete "$RAMA"
      echo "::error::$ID ha fallado 3 veces. Movido a error/$ID"
      FALLOS=1 ;;
    *)
      (cd "$W" && git add info.json && git commit -qm "Reintentar $ID")
      git -C "$W" push -q origin "HEAD:refs/heads/$RAMA"
      echo "::warning::$ID falló; se reintentará en la próxima hora programada"
      FALLOS=1 ;;
  esac

  git worktree remove --force "$W"
  echo "::endgroup::"
done
exit $FALLOS
