// Publica en la página de Facebook las notas de facebook-notas.json y fija la que lleve "fijar": true.
// Si el enlace ya está en la página, no lo repite.
'use strict';
const fs = require('fs');
const G = `https://graph.facebook.com/${process.env.GRAPH_VERSION || 'v23.0'}`;

async function graph(metodo, ruta, params) {
  const q = new URLSearchParams(params);
  const r = await fetch(G + ruta + (metodo === 'GET' ? '?' + q : ''), metodo === 'GET' ? {} : { method: metodo, body: q });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`${ruta}: ${(j.error && j.error.message) || 'HTTP ' + r.status}`);
  return j;
}

(async () => {
  const { marca, notas } = JSON.parse(fs.readFileSync('facebook-notas.json', 'utf8'));
  const c = JSON.parse(process.env.META_CUENTAS || '{}')[marca];
  if (!c) throw new Error(`No hay cuenta "${marca}" en META_CUENTAS`);
  const t = { access_token: c.page_token };
  const ya = (await graph('GET', `/${c.page_id}/feed`, { fields: 'id,message', limit: '100', ...t })).data || [];
  let fallo = false;
  for (const n of notas) {
    try {
      const previa = ya.find(p => p.message === n.texto);
      const id = previa ? previa.id : (await graph('POST', `/${c.page_id}/feed`, { message: n.texto, link: n.enlace, ...t })).id;
      console.log(`${n.id}: ${previa ? 'ya estaba' : 'publicada'}`);
      const p = await graph('GET', `/${id}`, { fields: 'permalink_url', ...t });
      console.log(`  ${p.permalink_url}`);
      if (n.fijar) { await graph('POST', `/${id}`, { is_pinned: 'true', ...t }); console.log('  fijada'); }
    } catch (e) { fallo = true; console.error(`::error::${n.id}: ${e.message}`); }
  }
  if (fallo) process.exit(1);
})().catch(e => { console.error('::error::' + e.message); process.exit(1); });
