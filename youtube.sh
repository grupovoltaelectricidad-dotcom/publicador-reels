#!/usr/bin/env bash
# Prepara el calendario, los tokens y la lista de publicados, y ejecuta youtube.js.
# Lo publicado se guarda en la rama "estado-youtube", aparte de la cola de Instagram y Facebook.
set -uo pipefail
RAMA=estado-youtube
git config user.name "Publicador"
git config user.email "publicador@users.noreply.github.com"

export ESTADO_DIR="$PWD/estado" ESTADO_YT="$PWD/estado-yt" CALENDARIO="$PWD/youtube.json"
mkdir -p "$ESTADO_DIR"
if git fetch -q --depth=1 origin refs/heads/estado:refs/remotes/origin/estado; then
  git show origin/estado:tokens.enc.json > "$ESTADO_DIR/tokens.enc.json" 2>/dev/null || rm -f "$ESTADO_DIR/tokens.enc.json"
fi
gh api -H 'Accept: application/vnd.github.raw+json' "repos/$GITHUB_REPOSITORY/contents/youtube.json?ref=almacen" > "$CALENDARIO" || exit 1

if git ls-remote --exit-code --heads origin "$RAMA" >/dev/null 2>&1; then
  git fetch -q --depth=1 origin "refs/heads/$RAMA:refs/remotes/origin/$RAMA" || exit 1
  git worktree add -q --detach "$ESTADO_YT" "origin/$RAMA" || exit 1
else
  git worktree add -q --detach "$ESTADO_YT" HEAD
  (cd "$ESTADO_YT" && git checkout -q --orphan estado-youtube-nueva && git rm -rqf .)
fi

node youtube.js
SALIDA=$?

cd "$ESTADO_YT"
git add -A
if ! git diff --cached --quiet; then
  git commit -qm "Actualizar vídeos de YouTube"
  git push -q origin "HEAD:refs/heads/$RAMA" || { sleep 5; git push -q origin "HEAD:refs/heads/$RAMA"; } || { echo "::error::No se pudo guardar la lista de publicados"; SALIDA=1; }
fi
exit $SALIDA
