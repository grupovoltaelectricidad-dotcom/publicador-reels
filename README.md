# Publicador de reels

Sube los vídeos una vez desde el móvil y se publican solos en **Instagram (Reels)** y en la **página de Facebook (Reels)**, 1 o 2 al día, para cada marca (GrupoElec, GrupoFlow…).

- **Panel** (`index.html`, en GitHub Pages): subir vídeos, ver la cola con la hora de cada publicación, borrar, reintentar, publicar ahora.
- **Publicación** (`.github/workflows/publicar.yml` + `publicar.sh` + `publicar.js`): GitHub Actions publica a las horas del `cron`. Cada hora programada publica 1 vídeo por marca.
- **Cola**: cada vídeo es una rama `cola/<marca>/<fecha>`. Al publicarse, la rama se borra. Si falla 3 veces pasa a `error/<marca>/<fecha>`.

## Puesta en marcha (una vez)

1. **Pages**: Settings → Pages → Branch `main` / root → Save. El panel queda en `https://<usuario>.github.io/publicador-reels/`.
2. **Token de GitHub** (para el panel): Settings de tu cuenta → Developer settings → Fine-grained tokens → Generate. Solo este repositorio. Permisos: *Contents* y *Actions* en *Read and write*. Pégalo en el panel → Ajustes.
3. **App de Meta**: developers.facebook.com → Crear app (tipo Empresa). URL de política de privacidad: `https://<usuario>.github.io/publicador-reels/privacidad.html`. Pon la app en modo **Activo/Live**.
4. **Conectar cuentas**: panel → Ajustes → «Conectar Instagram y Facebook». Copia el resultado en Settings → Secrets and variables → Actions → New secret → nombre `META_CUENTAS`.
5. Prueba: sube un vídeo y pulsa «Publicar ahora» en la pestaña Cola.

## Cambiar horas

Edita las líneas `cron` de `.github/workflows/publicar.yml` (hora UTC; Madrid = UTC+1 en invierno, UTC+2 en verano). Una línea = 1 vídeo al día por marca. GitHub puede retrasar unos minutos la ejecución.

## Límites

- Vídeo vertical 9:16, MP4/MOV, menos de 95 MB (límite de GitHub para subir desde el panel).
- Facebook Reels acepta vídeos cortos (hasta 90 s).
- TikTok y YouTube no se publican desde aquí (van por Buffer).
