// Publica un vídeo en Instagram (Reels) y en la página de Facebook (Reels).
// Uso: node publicar.js <carpeta>   (la carpeta contiene video.* e info.json)
// Escribe estado.txt con: hecho | reintentar | error
'use strict';
const fs = require('fs');
const path = require('path');

const V = process.env.GRAPH_VERSION || 'v23.0';
const G = `https://graph.facebook.com/${V}`;
const DIR = process.argv[2] || 'video';
const MAX_INTENTOS = 3;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function graph(method, endpoint, params) {
  let url = G + endpoint;
  const opts = { method };
  if (method === 'GET') url += '?' + new URLSearchParams(params);
  else opts.body = new URLSearchParams(params);
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    throw new Error(`${endpoint}: ${e.message || 'HTTP ' + r.status}${e.error_user_msg ? ' — ' + e.error_user_msg : ''}`);
  }
  return j;
}

async function subirBinario(url, token, buf) {
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${token}`,
      offset: '0',
      file_size: String(buf.length),
      'Content-Type': 'application/octet-stream'
    },
    body: buf
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`Subida del vídeo (HTTP ${r.status}): ${t.slice(0, 300)}`);
  return t;
}

async function subirPorUrl(url, token, fileUrl) {
  const r = await fetch(url, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_url: fileUrl } });
  const t = await r.text();
  if (!r.ok) throw new Error(`Subida por URL (HTTP ${r.status}): ${t.slice(0, 300)}`);
  return t;
}

// Tres formas de entregar el vídeo a Instagram; si una falla se prueba la siguiente con un contenedor nuevo.
async function instagram(c, info, buf, nombre) {
  const urlPublica = process.env.GITHUB_REPOSITORY && process.env.RAMA
    ? `https://raw.githubusercontent.com/${process.env.GITHUB_REPOSITORY}/refs/heads/${process.env.RAMA}/${nombre}`
    : null;
  const formas = [
    ['binario', id => subirBinario(`https://rupload.facebook.com/ig-api-upload/${V}/${id}`, c.page_token, buf)],
    ['binario-sin-version', id => subirBinario(`https://rupload.facebook.com/ig-api-upload/${id}`, c.page_token, buf)]
  ];
  if (urlPublica) formas.push(['enlace', id => subirPorUrl(`https://rupload.facebook.com/ig-api-upload/${V}/${id}`, c.page_token, urlPublica)]);

  let cont, ultimo;
  for (const [nombreForma, subir] of formas) {
    cont = await graph('POST', `/${c.ig_id}/media`, {
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: info.texto || '',
      share_to_feed: 'true',
      access_token: c.page_token
    });
    try { await subir(cont.id); log(`  Instagram: vídeo entregado (${nombreForma})`); ultimo = null; break; }
    catch (e) { ultimo = e; log(`  Instagram: falló la forma ${nombreForma}: ${e.message}`); }
  }
  if (ultimo) {
    if (!urlPublica) throw ultimo;
    // Último recurso: Instagram descarga el vídeo desde el enlace público
    log('  Instagram: probando con video_url');
    cont = await graph('POST', `/${c.ig_id}/media`, {
      media_type: 'REELS',
      video_url: urlPublica,
      caption: info.texto || '',
      share_to_feed: 'true',
      access_token: c.page_token
    });
  }
  for (let i = 0; ; i++) {
    await sleep(10000);
    const s = await graph('GET', `/${cont.id}`, { fields: 'status_code,status', access_token: c.page_token });
    log(`  Instagram procesando: ${s.status_code}`);
    if (s.status_code === 'FINISHED') break;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED')
      throw new Error('Instagram no pudo procesar el vídeo: ' + (s.status || s.status_code));
    if (i >= 60) throw new Error('Instagram tardó más de 10 minutos en procesar el vídeo');
  }
  const p = await graph('POST', `/${c.ig_id}/media_publish`, { creation_id: cont.id, access_token: c.page_token });
  return p.id;
}

async function facebook(c, info, buf) {
  const ini = await graph('POST', `/${c.page_id}/video_reels`, { upload_phase: 'start', access_token: c.page_token });
  await subirBinario(ini.upload_url || `https://rupload.facebook.com/video-upload/${V}/${ini.video_id}`, c.page_token, buf);
  await graph('POST', `/${c.page_id}/video_reels`, {
    upload_phase: 'finish',
    video_id: ini.video_id,
    video_state: 'PUBLISHED',
    description: info.texto || '',
    access_token: c.page_token
  });
  return ini.video_id;
}

const T = require('./tokens');
const mime = n => /\.mov$/i.test(n) ? 'video/quicktime' : /\.webm$/i.test(n) ? 'video/webm' : 'video/mp4';

// TikTok Direct Post (subida del archivo por partes)
async function tiktok(_c, info, buf, nombre) {
  const token = await T.tokenTikTok(info.marca);
  const ci = await T.infoCreador(info.marca, token); // información del creador antes de cada publicación
  const o = info.tiktok || {};
  if (!o.privacy_level) throw new Error('Falta elegir la privacidad de TikTok');
  if (!(ci.privacy_level_options || []).includes(o.privacy_level))
    throw new Error(`La privacidad ${o.privacy_level} no está disponible ahora para esta cuenta`);
  if (o.brand_content_toggle && o.privacy_level === 'SELF_ONLY')
    throw new Error('El contenido de marca no puede ser privado');

  const size = buf.length, MB = 1024 * 1024;
  let chunk, count;
  if (size <= 64 * MB) { chunk = size; count = 1; }
  else { chunk = 10 * MB; count = Math.floor(size / chunk); } // la última parte se lleva el resto

  const init = await T.ttPost('/v2/post/publish/video/init/', {
    post_info: {
      title: (info.texto || '').slice(0, 2200),
      privacy_level: o.privacy_level,
      disable_comment: !o.allow_comment || !!ci.comment_disabled,
      disable_duet: !o.allow_duet || !!ci.duet_disabled,
      disable_stitch: !o.allow_stitch || !!ci.stitch_disabled,
      brand_content_toggle: !!o.brand_content_toggle,
      brand_organic_toggle: !!o.brand_organic_toggle
    },
    source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: count }
  }, token);

  for (let i = 0; i < count; i++) {
    const ini = i * chunk, fin = i === count - 1 ? size - 1 : ini + chunk - 1;
    const r = await fetch(init.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': mime(nombre), 'Content-Length': String(fin - ini + 1), 'Content-Range': `bytes ${ini}-${fin}/${size}` },
      body: buf.subarray(ini, fin + 1)
    });
    if (!r.ok) throw new Error(`TikTok subida parte ${i + 1}/${count}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  }

  for (let i = 0; ; i++) {
    await sleep(10000);
    const s = await T.ttPost('/v2/post/publish/status/fetch/', { publish_id: init.publish_id }, token);
    log(`  TikTok: ${s.status}`);
    if (s.status === 'PUBLISH_COMPLETE') return (s.publicaly_available_post_id && s.publicaly_available_post_id[0]) || init.publish_id;
    if (s.status === 'FAILED') throw new Error('TikTok rechazó el vídeo: ' + (s.fail_reason || 'sin motivo'));
    if (i >= 60) throw new Error('TikTok tardó más de 10 minutos');
  }
}

// YouTube (subida reanudable)
async function youtube(_c, info, buf, nombre) {
  const token = await T.tokenYouTube(info.marca);
  const y = info.youtube || {};
  const limpio = s => String(s || '').replace(/[<>]/g, '').trim();
  const titulo = limpio(y.titulo) || limpio((info.texto || '').split('\n')[0]) || 'Vídeo';
  const meta = {
    snippet: { title: titulo.slice(0, 100), description: limpio(info.texto).slice(0, 5000), categoryId: '22' },
    status: { privacyStatus: y.privacidad || 'public', selfDeclaredMadeForKids: false }
  };
  const r = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(buf.length), 'X-Upload-Content-Type': mime(nombre) },
    body: JSON.stringify(meta)
  });
  if (!r.ok) throw new Error(`YouTube inicio: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
  const u = await fetch(r.headers.get('location'), { method: 'PUT', headers: { 'Content-Type': mime(nombre), 'Content-Length': String(buf.length) }, body: buf });
  const j = await u.json().catch(() => ({}));
  if (!u.ok) throw new Error(`YouTube subida: HTTP ${u.status} ${JSON.stringify(j.error || j).slice(0, 300)}`);
  return j.id;
}

(async () => {
  const fInfo = path.join(DIR, 'info.json');
  const info = JSON.parse(fs.readFileSync(fInfo, 'utf8'));
  info.hecho = info.hecho || {};
  info.errores = info.errores || [];

  let cuentas = {};
  try { cuentas = JSON.parse(process.env.META_CUENTAS || '{}'); }
  catch { throw new Error('El secreto META_CUENTAS no es un JSON válido'); }
  const c = cuentas[info.marca];

  const redes = info.redes && info.redes.length ? info.redes : ['instagram', 'facebook'];
  const PUBLICAR = { instagram, facebook, tiktok, youtube };
  let fallo = false;

  const nombre = fs.readdirSync(DIR).find(f => /^video\./i.test(f));
  if (!nombre) throw new Error('No hay vídeo en la carpeta');
  const buf = fs.readFileSync(path.join(DIR, nombre));
  log(`Marca ${info.marca} · ${nombre} · ${(buf.length / 1048576).toFixed(1)} MB`);
  for (const red of redes) {
    if (info.hecho[red]) { log(`${red}: ya publicado antes (${info.hecho[red]})`); continue; }
    try {
      if (!PUBLICAR[red]) throw new Error('Red desconocida');
      if ((red === 'instagram' || red === 'facebook') && !c) throw new Error(`No hay cuenta "${info.marca}" en META_CUENTAS`);
      log(`Publicando en ${red}…`);
      info.hecho[red] = await PUBLICAR[red](c, info, buf, nombre);
      log(`OK ${red}: ${info.hecho[red]}`);
    } catch (e) {
      fallo = true;
      info.errores.push({ red, fecha: new Date().toISOString(), error: e.message });
      console.error(`ERROR ${red}: ${e.message}`);
    }
  }

  if (fallo) info.intentos = (info.intentos || 0) + 1;
  fs.writeFileSync(fInfo, JSON.stringify(info, null, 2));
  const estado = !fallo ? 'hecho' : info.intentos >= MAX_INTENTOS ? 'error' : 'reintentar';
  fs.writeFileSync('estado.txt', estado);
  log(`Estado: ${estado}`);
})().catch(e => {
  console.error('Fallo general:', e.message);
  fs.writeFileSync('estado.txt', 'reintentar');
});
