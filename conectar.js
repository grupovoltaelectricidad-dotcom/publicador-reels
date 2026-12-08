// Conecta una cuenta de TikTok o YouTube: cambia el código de autorización por tokens y los guarda cifrados.
// Variables: RED (tiktok|youtube), MARCA, CODIGO, REDIRECT
'use strict';
const T = require('./tokens');
const { RED, MARCA, CODIGO, REDIRECT } = process.env;

(async () => {
  if (!/^[a-z0-9]+$/.test(MARCA || '')) throw new Error('Marca no válida');
  if (RED === 'tiktok') {
    const j = await T.form(T.TT + '/v2/oauth/token/', {
      client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET,
      code: CODIGO, grant_type: 'authorization_code', redirect_uri: REDIRECT
    });
    if (!String(j.scope || '').includes('video.publish')) throw new Error('No se concedió el permiso video.publish');
    T.guardarToken('tiktok/' + MARCA, { access_token: j.access_token, refresh_token: j.refresh_token, expira: Date.now() + j.expires_in * 1000, open_id: j.open_id });
    const d = await T.infoCreador(MARCA, j.access_token);
    console.log(`TikTok conectado para ${MARCA}: ${d.creator_nickname} (@${d.creator_username})`);
  } else if (RED === 'youtube') {
    const j = await T.form('https://oauth2.googleapis.com/token', {
      client_id: process.env.YT_CLIENT_ID, client_secret: process.env.YT_CLIENT_SECRET,
      code: CODIGO, grant_type: 'authorization_code', redirect_uri: REDIRECT
    });
    if (!j.refresh_token) throw new Error('Google no devolvió refresh_token. Quita el acceso de la app en tu cuenta de Google y vuelve a conectar.');
    T.guardarToken('youtube/' + MARCA, { refresh_token: j.refresh_token });
    const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: 'Bearer ' + j.access_token } });
    const c = await r.json().catch(() => ({}));
    const canal = c.items && c.items[0] ? c.items[0].snippet.title : '(canal)';
    T.guardarCuenta('youtube', MARCA, { canal });
    console.log(`YouTube conectado para ${MARCA}: ${canal}`);
  } else {
    throw new Error('Red no válida');
  }
})().catch(e => { console.error('::error::' + e.message); process.exit(1); });
