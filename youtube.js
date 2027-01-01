// Sube a YouTube los vídeos del calendario (youtube.json, rama "almacen").
// Cada vídeo se sube con antelación en privado y con su hora de publicación: YouTube lo publica solo.
// Los de "youtube-ahora.json" se publican al momento.
// Lo publicado se apunta en ESTADO_YT/publicados.json para no repetir nunca un vídeo.
'use strict';
const fs = require('fs');
const path = require('path');
const T = require('./tokens');

const MARCA = 'grupoelec';
const H = 3600e3;
const ANTELACION = 48 * H;  // se suben los que salen en las próximas 48 horas
const RETRASO = 12 * H;     // si algo falló, se publica hasta 12 horas tarde; después ya no
const F = path.join(process.env.ESTADO_YT || 'estado-yt', 'publicados.json');
const API = 'https://www.googleapis.com/youtube/v3/';

const log = m => console.log(m);
const limpio = s => String(s || '').replace(/[<>]/g, '').trim();
const clave = s => limpio(s).toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

function leerEstado() {
  try { return { publicados: {}, errores: [], ...JSON.parse(fs.readFileSync(F, 'utf8')) }; }
  catch { return { publicados: {}, errores: [] }; }
}
function guardarEstado(e) {
  fs.mkdirSync(path.dirname(F), { recursive: true });
  e.errores = e.errores.slice(-20);
  fs.writeFileSync(F, JSON.stringify(e, null, 1) + '\n');
}

// Qué toca subir: primero los de "ahora", después los del calendario dentro del plazo
function elegir(calendario, ahora, publicados, t) {
  const orden = [...ahora.map(v => ({ ...v, dueAt: null })), ...calendario.filter(v => {
    const d = Date.parse(v.dueAt);
    return d <= t + (v.antelacion ? v.antelacion * H : ANTELACION) && d >= t - RETRASO; // "antelacion": horas, opcional por vídeo
  }).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))];
  const vistos = new Set();
  return orden.filter(v => {
    if (publicados[v.n] || vistos.has(v.n)) return false;
    vistos.add(v.n);
    return true;
  });
}

async function pedir(url, token, opciones = {}) {
  const r = await fetch(url, { ...opciones, headers: { Authorization: 'Bearer ' + token, ...(opciones.headers || {}) } });
  if (!r.ok) throw new Error(`YouTube ${new URL(url).pathname}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r;
}

// Últimos vídeos del canal, también los privados y programados
async function delCanal(token) {
  const c = await (await pedir(API + 'channels?part=contentDetails&mine=true', token)).json();
  const lista = c.items && c.items[0] && c.items[0].contentDetails.relatedPlaylists.uploads;
  if (!lista) throw new Error('La cuenta conectada no tiene canal de YouTube');
  const p = await (await pedir(API + 'playlistItems?part=snippet&maxResults=50&playlistId=' + lista, token)).json();
  const m = new Map();
  for (const i of p.items || []) m.set(clave(i.snippet.title), i.snippet.resourceId.videoId);
  return m;
}

async function subir(v, token, t) {
  const r = await fetch(v.video);
  if (!r.ok) throw new Error(`No se pudo bajar el vídeo: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const programado = v.dueAt && Date.parse(v.dueAt) > t + 10 * 60e3;
  const meta = {
    snippet: { title: limpio(v.titulo).slice(0, 100), description: limpio(v.texto).slice(0, 4900), categoryId: '27', defaultLanguage: v.idioma || 'es', defaultAudioLanguage: v.idioma || 'es' },
    status: {
      privacyStatus: programado ? 'private' : 'public',
      ...(programado ? { publishAt: new Date(v.dueAt).toISOString() } : {}),
      selfDeclaredMadeForKids: false, containsSyntheticMedia: true
    }
  };
  const ini = await pedir('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status' + (v.avisar === false ? '&notifySubscribers=false' : ''), token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(buf.length), 'X-Upload-Content-Type': 'video/mp4' },
    body: JSON.stringify(meta)
  });
  const j = await (await pedir(ini.headers.get('location'), token, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: buf })).json();
  return { id: j.id, estado: j.status && j.status.privacyStatus, sale: programado ? meta.status.publishAt : new Date(t).toISOString() };
}

async function main(calendario, ahora, t = Date.now()) {
  if (!process.env.YT_CLIENT_ID || !T.leerToken('youtube/' + MARCA)) { log('YouTube todavía no está conectado. Nada que hacer.'); return 0; }
  const e = leerEstado();
  const toca = elegir(calendario, ahora, e.publicados, t);
  if (!toca.length) { log('Nada pendiente en las próximas 48 horas.'); return 0; }
  let fallos = 0;
  try {
    const token = await T.tokenYouTube(MARCA);
    const canal = await delCanal(token);
    for (const v of toca) {
      try {
        const ya = canal.get(clave(limpio(v.titulo).slice(0, 100)));
        if (ya) { e.publicados[v.n] = { id: ya, nota: 'ya estaba en el canal' }; log(`${v.n}: ya estaba en el canal (${ya})`); }
        else { e.publicados[v.n] = await subir(v, token, t); log(`${v.n}: subido ${JSON.stringify(e.publicados[v.n])}`); }
      } catch (err) {
        fallos++; e.errores.push({ n: v.n, fecha: new Date().toISOString(), error: err.message });
        console.error(`::error::${v.n}: ${err.message}`);
      }
      guardarEstado(e);
    }
  } catch (err) {
    fallos++; e.errores.push({ fecha: new Date().toISOString(), error: err.message });
    guardarEstado(e);
    console.error('::error::' + err.message);
  }
  return fallos ? 1 : 0;
}

module.exports = { elegir, main };

if (require.main === module) {
  const leer = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  main(leer(process.env.CALENDARIO || 'youtube.json'), leer('youtube-ahora.json')).then(c => { process.exitCode = c; })
    .catch(e => { console.error('::error::' + e.message); process.exitCode = 1; });
}
