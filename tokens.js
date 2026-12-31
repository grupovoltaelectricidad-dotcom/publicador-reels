// Guarda y lee los tokens de TikTok y YouTube cifrados (AES-256-GCM) en la rama "estado".
// La clave está en el secreto TOKENS_KEY (o, si no existe, YT_CLIENT_SECRET). Sin ella los tokens no se pueden leer.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = () => process.env.ESTADO_DIR || 'estado';
const F_TOKENS = () => path.join(DIR(), 'tokens.enc.json');
const F_CUENTAS = () => path.join(DIR(), 'cuentas.json');

function clave() {
  // Sin TOKENS_KEY vale la clave secreta de Google: también es larga, aleatoria y solo está en los secretos.
  const k = process.env.TOKENS_KEY || process.env.YT_CLIENT_SECRET;
  if (!k) throw new Error('Falta el secreto TOKENS_KEY o YT_CLIENT_SECRET');
  return crypto.createHash('sha256').update(k).digest();
}
function cifrar(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function descifrar(s) {
  const b = Buffer.from(s, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', clave(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
const leerJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };

function leerToken(id) {
  const t = leerJSON(F_TOKENS())[id];
  return t ? descifrar(t) : null;
}
function guardarToken(id, obj) {
  fs.mkdirSync(DIR(), { recursive: true });
  const all = leerJSON(F_TOKENS());
  all[id] = cifrar(obj);
  fs.writeFileSync(F_TOKENS(), JSON.stringify(all, null, 2));
}
function guardarCuenta(red, marca, datos) {
  fs.mkdirSync(DIR(), { recursive: true });
  const all = leerJSON(F_CUENTAS());
  all[red] = all[red] || {};
  all[red][marca] = { ...datos, actualizado: new Date().toISOString() };
  fs.writeFileSync(F_CUENTAS(), JSON.stringify(all, null, 2));
}

async function form(url, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`${url}: ${j.error_description || (j.error && (j.error.message || j.error)) || 'HTTP ' + r.status}`);
  return j;
}

// ---------- TikTok ----------
const TT = 'https://open.tiktokapis.com';
async function ttPost(ruta, body, token) {
  const r = await fetch(TT + ruta, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.error && j.error.code && j.error.code !== 'ok')) throw new Error(`TikTok ${ruta}: ${(j.error && (j.error.message || j.error.code)) || 'HTTP ' + r.status}`);
  return j.data || {};
}
async function tokenTikTok(marca) {
  const id = 'tiktok/' + marca;
  const t = leerToken(id);
  if (!t) throw new Error(`TikTok de ${marca} no está conectado`);
  if (t.expira && Date.now() < t.expira - 5 * 60 * 1000) return t.access_token;
  const j = await form(TT + '/v2/oauth/token/', {
    client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET,
    grant_type: 'refresh_token', refresh_token: t.refresh_token
  });
  guardarToken(id, { access_token: j.access_token, refresh_token: j.refresh_token || t.refresh_token, expira: Date.now() + j.expires_in * 1000, open_id: j.open_id || t.open_id });
  return j.access_token;
}
async function infoCreador(marca, token) {
  const d = await ttPost('/v2/post/publish/creator_info/query/', {}, token);
  guardarCuenta('tiktok', marca, {
    nickname: d.creator_nickname, usuario: d.creator_username, avatar: d.creator_avatar_url,
    privacidad: d.privacy_level_options || [], comentarios_desactivados: !!d.comment_disabled,
    duo_desactivado: !!d.duet_disabled, stitch_desactivado: !!d.stitch_disabled,
    duracion_max: d.max_video_post_duration_sec || null
  });
  return d;
}

// ---------- YouTube ----------
async function tokenYouTube(marca) {
  const t = leerToken('youtube/' + marca);
  if (!t) throw new Error(`YouTube de ${marca} no está conectado`);
  const j = await form('https://oauth2.googleapis.com/token', {
    client_id: process.env.YT_CLIENT_ID, client_secret: process.env.YT_CLIENT_SECRET,
    refresh_token: t.refresh_token, grant_type: 'refresh_token'
  });
  return j.access_token;
}

module.exports = { leerToken, guardarToken, guardarCuenta, form, ttPost, tokenTikTok, infoCreador, tokenYouTube, TT };
