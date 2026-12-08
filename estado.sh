#!/usr/bin/env bash
# Funciones para la rama "estado" (tokens cifrados y datos de las cuentas conectadas).
abrir_estado() {
  git config user.name "Publicador"
  git config user.email "publicador@users.noreply.github.com"
  if git ls-remote --exit-code --heads origin estado >/dev/null 2>&1; then
    git fetch -q --depth=1 origin refs/heads/estado:refs/remotes/origin/estado
    git worktree add -q --detach estado origin/estado
  else
    git worktree add -q --detach estado HEAD
    (cd estado && git checkout -q --orphan estado-nueva && git rm -rqf . && echo "Estado del publicador (tokens cifrados)." > README.md)
  fi
  export ESTADO_DIR="$PWD/estado"
}

guardar_estado() {
  (cd estado && git add -A && { git diff --cached --quiet || git commit -qm "Actualizar estado"; } && git push -q origin HEAD:refs/heads/estado) \
    || echo "::warning::No se pudo guardar el estado"
  git worktree remove --force estado || true
}
