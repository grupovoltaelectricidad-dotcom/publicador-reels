// Lee las estadísticas de los vídeos ya publicados en Instagram, Facebook y YouTube. Solo consulta: no publica ni cambia nada.
// El repositorio es público: el resultado se guarda cifrado con "estadisticas.pem" y en el registro solo salen cantidades.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const T = require('./tokens');

const MARCA = 'grupoelec';
const MAX = 60;
const G = `https://graph.facebook.com/${process.env.GRAPH_VERSION || 'v23.0'}`;
const IG = ['views', 'reach', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time', 'reels_skip_rate', 'likes', 'comments', 'shares', 'saved'];
const FB = ['blue_reels_play_count', 'post_impressions_unique', 'post_video_avg_time_watched', 'post_video_view_time', 'post_video_retention_graph'];

async function leer(url, cabeceras = {}) {
  const r = await fetch(url, { headers: cabeceras, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
  return j;
}
const graph = (ruta, token, p = {}) => leer(`${G}/${ruta}?${new URLSearchParams({ ...p, access_token: token })}`);

// Si una métrica no existe o no está permitida, falla la petición entera: entonces se piden de una en una.
async function metricas(ruta, token, lista) {
  const valor = d => Object.fromEntries((d.data || []).map(x => [x.name, x.values && x.values[0] ? x.values[0].value : null]));
  try { return valor(await graph(ruta, token, { metric: lista.join(',') })); } catch { /* de una en una */ }
  const v = {}, errores = {};
  await Promise.all(lista.map(m => graph(ruta, token, { metric: m }).then(d => Object.assign(v, valor(d)), e => { errores[m] = e.message; })));
  return { ...v, errores };
}

async function porTandas(lista, f, n = 6) {
  const r = [];
  for (let i = 0; i < lista.length; i += n) r.push(...await Promise.all(lista.slice(i, i + n).map(f)));
  return r;
}

async function instagram(c) {
  const cuenta = await graph(c.ig_id, c.page_token, { fields: 'followers_count,media_count' });
  const l = await graph(`${c.ig_id}/media`, c.page_token, { fields: 'id,caption,timestamp,media_product_type', limit: MAX });
  const reels = (l.data || []).filter(m => m.media_product_type === 'REELS');
  return { cuenta, videos: await porTandas(reels, async m => ({ texto: (m.caption || '').slice(0, 120), fecha: m.timestamp, ...await metricas(`${m.id}/insights`, c.page_token, IG) })) };
}

async function facebook(c) {
  const l = await graph(`${c.page_id}/video_reels`, c.page_token, { fields: 'id,description,created_time,length,views', limit: MAX });
  return { videos: await porTandas(l.data || [], async v => ({ texto: (v.description || '').slice(0, 120), fecha: v.created_time, dura: v.length, vistas: v.views, ...await metricas(`${v.id}/video_insights`, c.page_token, FB) })) };
}

async function permisos(c) {
  const d = await graph('debug_token', c.page_token, { input_token: c.page_token });
  return d.data && d.data.scopes;
}

async function youtube() {
  const h = { Authorization: 'Bearer ' + await T.tokenYouTube(MARCA) };
  const API = 'https://www.googleapis.com/youtube/v3/';
  const canal = (await leer(API + 'channels?part=contentDetails,statistics&mine=true', h)).items[0];
  const p = await leer(`${API}playlistItems?part=contentDetails&maxResults=50&playlistId=${canal.contentDetails.relatedPlaylists.uploads}`, h);
  const ids = (p.items || []).map(i => i.contentDetails.videoId);
  const v = await leer(`${API}videos?part=snippet,statistics,contentDetails,status&maxResults=50&id=${ids}`, h);
  const r = { cuenta: canal.statistics, videos: (v.items || []).map(x => ({ id: x.id, texto: x.snippet.title, fecha: x.snippet.publishedAt, dura: x.contentDetails.duration, estado: x.status.privacyStatus, ...x.statistics })) };
  const q = new URLSearchParams({ ids: 'channel==MINE', startDate: '2026-11-01', endDate: new Date().toISOString().slice(0, 10), dimensions: 'video', metrics: 'views,averageViewDuration,averageViewPercentage', sort: '-views', maxResults: '50' });
  try { r.retencion = (await leer('https://youtubeanalytics.googleapis.com/v2/reports?' + q, h)).rows; } catch (e) { r.retencion_error = e.message; }
  return r;
}

function cifrar(obj, publica) {
  const k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const datos = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  const clave = crypto.publicEncrypt({ key: publica, oaepHash: 'sha256' }, k);
  return { clave: clave.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), datos: datos.toString('base64') };
}

async function main() {
  const c = JSON.parse(process.env.META_CUENTAS || '{}')[MARCA];
  const r = { fecha: new Date().toISOString() };
  const sinCuenta = async () => { throw new Error('Cuenta de Meta no configurada'); };
  await Promise.all(Object.entries({
    instagram: c ? () => instagram(c) : sinCuenta, facebook: c ? () => facebook(c) : sinCuenta,
    permisos: c ? () => permisos(c) : sinCuenta, youtube
  }).map(async ([n, f]) => { try { r[n] = await f(); } catch (e) { r[n] = { error: e.message }; } }));
  for (const n of ['instagram', 'facebook', 'youtube']) console.log(`${n}: ${r[n].videos ? r[n].videos.length + ' vídeos' : 'sin datos'}`);
  return r;
}

module.exports = { main, cifrar };

if (require.main === module) {
  main().then(r => fs.writeFileSync(process.argv[2] || 'estadisticas.json', JSON.stringify(cifrar(r, fs.readFileSync('estadisticas.pem', 'utf8')), null, 1) + '\n'))
    .catch(e => { console.error('::error::No se han podido leer las estadísticas: ' + e.name); process.exitCode = 1; });
}
