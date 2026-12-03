/**
 * tools/test_version_app.mjs — ¿qué versión tengo? ¿hay una nueva?
 * =========================================================================
 * Carga el bundle real (dist/index.html) en jsdom y comprueba:
 *
 *   1. PERFIL: cada usuario (Trabajador, Supervisor, Admin) ve en «Ver mi
 *      perfil» la versión que corre en su equipo y, en la app instalada, el
 *      botón «Buscar actualización» con su respuesta. En el perfil de OTRA
 *      persona la tarjeta no aparece. En el navegador, versión sin botón.
 *
 *   2. BOTÓN DE SINCRONIZAR (encabezado): además de subir la cola y recargar
 *      datos, busca una versión nueva de la app y ofrece aplicarla:
 *        · «Actualizar ahora» → set() del plugin (app instalada) o recarga
 *          (navegador);
 *        · «Más tarde» → no recarga; queda con next() para el próximo arranque;
 *        · con un formulario abierto NO ofrece recargar (borraría lo escrito);
 *        · si exige un APK más nuevo, avisa y no descarga.
 *
 * La app instalada se simula con un plugin CapacitorUpdater de mentira que
 * registra lo que se le pide; el servidor de actualizaciones, con fetch.
 *
 *   npm i --no-save jsdom@24.1.3     (una sola vez)
 *   npm run test:version
 * =========================================================================
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = await import('jsdom')); }
catch (e) {
  console.error('Falta jsdom. Instálalo sin tocar package.json:\n  npm i --no-save jsdom@24.1.3');
  process.exit(2);
}

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, fallos = 0;
const log = (b, m, extra) => { b ? ok++ : fallos++; console.log((b ? '  ✔ ' : '  ✘ ') + m + (!b && extra ? ' — ' + extra : '')); };
const seccion = t => console.log('\n── ' + t);

const html = fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
const VERSION_BUILD = (html.match(/"OTA_VERSION"\s*:\s*"([^"]+)"/) || [])[1] || '';

const USUARIOS = [
  { UUID: 'u-t', DNI: '71000001', Nombre_Completo: 'Tito Trabajador', Rol: 'Trabajador', Status: 'Activo', Empresa: 'Minera Demo' },
  { UUID: 'u-s', DNI: '71000002', Nombre_Completo: 'Sara Supervisora', Rol: 'Supervisor', Status: 'Activo', Empresa: 'Minera Demo' },
  { UUID: 'u-a', DNI: '71000003', Nombre_Completo: 'Ana Admin', Rol: 'Admin', Status: 'Activo', Empresa: 'Minera Demo' }
];

/** Plugin CapacitorUpdater de mentira. */
function pluginFalso({ bundle = '1.5.0-actual', nativa = '1.5.0' } = {}) {
  const log = [];
  // 'builtin' = el código que trae el APK. El plugin real lo describe con el
  // versionName de Android, no con la versión web: { id:'builtin', version:'1.0.0' }.
  const desc = bundle === 'builtin' ? { id: 'builtin', version: '1.0.0' } : { id: 'b-' + bundle, version: bundle };
  return {
    log,
    api: {
      notifyAppReady: () => { log.push('notifyAppReady'); return Promise.resolve({ bundle: desc }); },
      current: () => Promise.resolve({ bundle: desc, native: nativa }),
      download: (o) => { log.push('download:' + o.version); return Promise.resolve({ id: 'b-' + o.version, version: o.version }); },
      next: (o) => { log.push('next:' + o.id); return Promise.resolve(); },
      set: (o) => { log.push('set:' + o.id); return Promise.resolve(); }
    }
  };
}

/**
 * Monta la app. apk = plugin falso (o null = navegador).
 * latest = lo que responde latest.json (app instalada).
 * versionServidor = lo que responde /ota-version.json (navegador).
 */
async function montar({ apk = null, latest = null, versionServidor = null, usuario = USUARIOS[0] } = {}) {
  const fetches = [];
  const errores = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errores.push(String(e && e.message || e)));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://ejemplo.test/',
    virtualConsole: vc,
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.alert = () => {}; w.confirm = () => true;
      w.indexedDB = { open: () => { const r = {}; setTimeout(() => r.onerror && r.onerror({ target: { error: 'sin indexedDB' } }), 0); return r; },
                      deleteDatabase: () => ({}) };
      w.tailwind = { config: {} };
      Object.defineProperty(w.HTMLElement.prototype, 'innerText', {
        get() { return this.textContent; }, set(v) { this.textContent = v; }, configurable: true
      });
      w.fetch = (u) => {
        u = String(u); fetches.push(u);
        const json = (obj) => Promise.resolve({ ok: !!obj, status: obj ? 200 : 404, json: () => Promise.resolve(obj) });
        if (u.includes('latest.json')) return Promise.reject(new TypeError('Failed to fetch'));
        if (u.includes('/ota-version.json')) return json(versionServidor ? { version: versionServidor } : null);
        return json(null);
      };
      // Como en el teléfono: latest.json se pide en nativo (CapacitorHttp).
      // fetch hacia github.com falla en el WebView (CSP + CORS), así que aquí
      // también falla: si el código volviera a usarlo, la prueba lo detecta.
      const nativoHttp = {
        get: (o) => {
          fetches.push('NATIVO ' + o.url);
          if (!String(o.url).includes('latest.json')) return Promise.resolve({ status: 404, data: '' });
          return Promise.resolve({ status: latest ? 200 : 404, data: latest ? JSON.stringify(latest) : '' });
        }
      };
      if (apk) w.Capacitor = { isNativePlatform: () => true, Plugins: { CapacitorUpdater: apk.api, CapacitorHttp: nativoHttp } };
    }
  });
  const w = dom.window, d = w.document;
  await new Promise(r => { if (d.readyState === 'complete') r(); else w.addEventListener('load', r); });

  // initApp arranca sin sesión y pinta el Login: se le deja terminar antes
  // de iniciar sesión, o vaciaría después la vista que abre la prueba.
  await new Promise(r => w.setTimeout(r, 300));

  w.__usuarios = USUARIOS;
  w.__u = usuario;
  w.__avisos = [];
  w.eval(`
    DataService.read = () => Promise.resolve({ status: 'OK', payload: window.__usuarios });
    DataService.query = () => Promise.resolve({ status: 'OK', payload: [], total: 0 });
    PWA_SKILLS.toast = (msg, tipo) => { window.__avisos.push(tipo + ': ' + msg); };
    window.triggerSyncToCloud = () => Promise.resolve({ subidos: 0, pendientes: 0, bloqueados: 0 });
    window.recargarResumenActivo = () => {};
    window.loadDashboardData = () => {};
    AppState.User = { DNI: window.__u.DNI, Nombre: window.__u.Nombre_Completo, Rol: window.__u.Rol,
                      Token: 't', Status: 'Activo', EmpresaId: 'e1', EmpresaNombre: 'Minera Demo' };
  `);
  const esperar = (ms = 40) => new Promise(r => w.setTimeout(r, ms));
  return { w, d, fetches, errores, esperar };
}

async function abrirPerfil(app, dni) {
  const { w, esperar } = app;
  if (dni) { w.showView('01_Usuarios'); await esperar(20); w.changeInternalView('01_Usuarios', 'Detalle', dni); }
  else w.openActiveUserProfile();
  await esperar(250);
}
const texto = (d, id) => ((d.getElementById(id) || {}).textContent || '').trim();
const visible = (d, id) => { const el = d.getElementById(id); return !!el && el.style.display !== 'none'; };

// =========================================================================
seccion('Perfil · cada rol ve su versión en la app instalada');
for (const u of USUARIOS) {
  const p = pluginFalso({ bundle: '1.5.0-d09e4e3b9d' });
  const app = await montar({ apk: p, usuario: u, latest: { version: '1.5.0-d09e4e3b9d', url: 'https://x/b.zip', sha256: 'a'.repeat(64) } });
  await abrirPerfil(app);
  const { d } = app;
  log(visible(d, 'usr-det-version'), u.Rol + ': la tarjeta «Versión de la app» aparece en su perfil');
  log(texto(d, 'usr-det-version-v') === '1.5.0-d09e4e3b9d', u.Rol + ': muestra la versión OTA en uso', texto(d, 'usr-det-version-v'));
  log(/por aire/i.test(texto(d, 'usr-det-version-origen')), u.Rol + ': indica que la recibió por actualización por aire', texto(d, 'usr-det-version-origen'));
  log(visible(d, 'usr-det-version-btn'), u.Rol + ': tiene el botón «Buscar actualización»');
}

seccion('Perfil · «Buscar actualización»');
{
  const p = pluginFalso({ bundle: '1.5.0-actual' });
  const app = await montar({ apk: p, latest: { version: '1.5.0-actual', url: 'https://x/b.zip', sha256: 'a'.repeat(64) } });
  await abrirPerfil(app);
  app.d.getElementById('usr-det-version-btn').click();
  await app.esperar(80);
  // El build va sin OTA_URL: la URL sale de AppState.OTA.URL. AppState es
  // const (no está en window); leerla como window.AppState dejaba la app
  // instalada sin dirección y no se actualizaba nunca.
  const pedido = app.fetches.find(u => u.includes('latest.json')) || '';
  log(pedido.includes('/releases/download/ota/latest.json'), 'La app instalada pide latest.json a la URL de Global_Config', pedido || '(no pidió nada)');
  log(/última versión/i.test(texto(app.d, 'usr-det-version-estado')), 'Al día: dice «Ya tienes la última versión»', texto(app.d, 'usr-det-version-estado'));
  log(!p.log.some(l => l.startsWith('download:')), 'Al día: no descarga nada');
  log(!app.d.getElementById('usr-det-version-btn').disabled, 'El botón vuelve a quedar disponible');
}
{
  const p = pluginFalso({ bundle: '1.5.0-actual' });
  const app = await montar({ apk: p, latest: { version: '1.5.0-nueva', url: 'https://x/b.zip', sha256: 'b'.repeat(64) } });
  await abrirPerfil(app);
  app.d.getElementById('usr-det-version-btn').click();
  await app.esperar(80);
  const est = texto(app.d, 'usr-det-version-estado');
  log(/1\.5\.0-nueva/.test(est) && /reabr|vuelve a abrir/i.test(est), 'Versión nueva: dice cuál y que se aplica al reabrir', est);
  log(p.log.includes('download:1.5.0-nueva') && p.log.some(l => l.startsWith('next:')), 'La descarga y la deja con next()', p.log.join(' | '));
  log(!p.log.some(l => l.startsWith('set:')), 'Desde el perfil no recarga en caliente');
}
{
  const p = pluginFalso({ bundle: '1.5.0-actual', nativa: '1.0.0' });
  const app = await montar({ apk: p, latest: { version: '2.0.0-x', url: 'https://x/b.zip', sha256: 'c'.repeat(64), minNativa: '1.6.0' } });
  await abrirPerfil(app);
  app.d.getElementById('usr-det-version-btn').click();
  await app.esperar(80);
  log(/reinstalar/i.test(texto(app.d, 'usr-det-version-estado')), 'Exige APK nuevo: avisa de reinstalar', texto(app.d, 'usr-det-version-estado'));
}

seccion('Perfil · APK recién instalado (sin ninguna OTA aplicada)');
{
  const p = pluginFalso({ bundle: 'builtin' });
  const app = await montar({ apk: p, latest: { version: VERSION_BUILD, url: 'https://x/b.zip', sha256: 'a'.repeat(64) } });
  await abrirPerfil(app);
  const v = texto(app.d, 'usr-det-version-v');
  log(v === VERSION_BUILD, 'Muestra la versión del código que trae el APK, no el versionName «1.0.0»', v);
  log(/incluida en el apk/i.test(texto(app.d, 'usr-det-version-origen')), 'Indica que el código viene del APK', texto(app.d, 'usr-det-version-origen'));
  app.d.getElementById('usr-det-version-btn').click();
  await app.esperar(80);
  log(/última versión/i.test(texto(app.d, 'usr-det-version-estado')), 'Si es la publicada, dice que está al día', texto(app.d, 'usr-det-version-estado'));
  log(!p.log.some(l => l.startsWith('download:')), 'No vuelve a descargar la versión que ya trae', p.log.join(' | '));
  log(app.fetches.some(u => u.startsWith('NATIVO ') && u.includes('latest.json')), 'latest.json se pide en nativo (CapacitorHttp)');
  log(!app.fetches.some(u => !u.startsWith('NATIVO ') && u.includes('latest.json')), 'y nunca con fetch, que el WebView bloquea (CSP + CORS)');
  log(app.w.__avisos.length === 0, 'Desde el perfil no saca avisos emergentes (la respuesta va en la tarjeta)', app.w.__avisos.join(' | '));
}
{
  const p = pluginFalso({ bundle: 'builtin' });
  const app = await montar({ apk: p, latest: null });
  await abrirPerfil(app);
  app.d.getElementById('usr-det-version-btn').click();
  await app.esperar(80);
  const est = texto(app.d, 'usr-det-version-estado');
  log(/no se pudo comprobar/i.test(est) && /señal/i.test(est), 'Sin servidor: lo explica en lenguaje claro', est);
}

seccion('Perfil · ajeno y navegador');
{
  const app = await montar({ apk: pluginFalso(), usuario: USUARIOS[2] });
  await abrirPerfil(app, USUARIOS[0].DNI);
  log(texto(app.d, 'usr-det-name') === USUARIOS[0].Nombre_Completo, 'El Admin abre el perfil de otra persona');
  log(!visible(app.d, 'usr-det-version'), 'En el perfil ajeno la tarjeta de versión NO aparece');
}
{
  const app = await montar({ usuario: USUARIOS[0] });
  await abrirPerfil(app);
  log(visible(app.d, 'usr-det-version'), 'Navegador: la tarjeta aparece');
  log(!!VERSION_BUILD && texto(app.d, 'usr-det-version-v') === VERSION_BUILD, 'Navegador: muestra la versión del despliegue', texto(app.d, 'usr-det-version-v') + ' vs ' + VERSION_BUILD);
  log(!visible(app.d, 'usr-det-version-btn'), 'Navegador: sin botón (ahí no hay OTA)');
  log(!visible(app.d, 'usr-det-version-origen'), 'Navegador: no muestra origen (no hay APK ni OTA)');
}

// =========================================================================
seccion('Botón de sincronizar · app instalada');
const sincronizar = async (app) => { await app.w.eval('PWA_SKILLS.triggerGlobalSync()'); await app.esperar(60); };
{
  const p = pluginFalso({ bundle: '1.5.0-actual' });
  const app = await montar({ apk: p, latest: { version: '1.5.0-nueva', url: 'https://x/b.zip', sha256: 'd'.repeat(64) } });
  app.w.showView('Menu'); await app.esperar(30);
  await sincronizar(app);
  log(app.w.__avisos.some(a => /sincronizado/i.test(a)), 'Sigue sincronizando los datos («Todo sincronizado»)');
  log(p.log.includes('download:1.5.0-nueva'), 'Detecta y descarga la versión nueva', p.log.join(' | '));
  const modal = app.d.getElementById('ota-modal');
  log(!!modal && modal.getAttribute('role') === 'dialog', 'Ofrece aplicarla en un diálogo');
  log(!!modal && modal.textContent.includes('1.5.0-nueva'), 'El diálogo nombra la versión');
  log(!p.log.some(l => l.startsWith('set:')), 'No recarga hasta que la persona acepta');
  app.d.getElementById('ota-modal-aplicar').click();
  await app.esperar(30);
  log(p.log.includes('set:b-1.5.0-nueva'), '«Actualizar ahora» aplica el bundle descargado (set)', p.log.join(' | '));
}
{
  const p = pluginFalso({ bundle: '1.5.0-actual' });
  const app = await montar({ apk: p, latest: { version: '1.5.0-nueva', url: 'https://x/b.zip', sha256: 'd'.repeat(64) } });
  app.w.showView('Menu'); await app.esperar(30);
  await sincronizar(app);
  app.d.querySelector('#ota-modal [data-cerrar].h-11').click();
  await app.esperar(20);
  log(!app.d.getElementById('ota-modal'), '«Más tarde» cierra el diálogo');
  log(!p.log.some(l => l.startsWith('set:')) && p.log.some(l => l.startsWith('next:')), '…sin recargar: queda para el próximo arranque (next)');
  log(app.w.__avisos.some(a => /próxima vez/i.test(a)), '…y lo explica');
}
{
  const p = pluginFalso({ bundle: '1.5.0-actual' });
  const app = await montar({ apk: p, usuario: USUARIOS[2], latest: { version: '1.5.0-nueva', url: 'https://x/b.zip', sha256: 'd'.repeat(64) } });
  app.w.showView('03_Inspecciones'); await app.esperar(30);
  app.w.changeInternalView('03_Inspecciones', 'Edicion'); await app.esperar(60);
  log(app.w.eval('PWA_SKILLS.formularioAbierto()'), 'Con una Edición abierta se detecta el formulario');
  await sincronizar(app);
  log(!app.d.getElementById('ota-modal'), 'Con un formulario abierto NO ofrece recargar');
  log(app.w.__avisos.some(a => /formulario/i.test(a) && /1\.5\.0-nueva/.test(a)), 'Avisa de la versión nueva y de guardar antes');
  log(!p.log.some(l => l.startsWith('set:')), 'No recarga encima del formulario');
}
{
  const p = pluginFalso({ bundle: '1.5.0-actual' });
  const app = await montar({ apk: p, latest: { version: '1.5.0-actual', url: 'https://x/b.zip', sha256: 'a'.repeat(64) } });
  app.w.showView('Menu'); await app.esperar(30);
  await sincronizar(app);
  log(!app.d.getElementById('ota-modal'), 'Al día: no aparece ningún diálogo');
  log(!app.w.__avisos.some(a => /última versión/i.test(a)), 'Al día: no tapa el «Todo sincronizado» con otro aviso');
}
{
  const p = pluginFalso({ bundle: '1.5.0-actual', nativa: '1.0.0' });
  const app = await montar({ apk: p, latest: { version: '2.0.0-x', url: 'https://x/b.zip', sha256: 'c'.repeat(64), minNativa: '1.6.0' } });
  app.w.showView('Menu'); await app.esperar(30);
  await sincronizar(app);
  log(!p.log.some(l => l.startsWith('download:')), 'Exige APK nuevo: no descarga');
  log(app.w.__avisos.some(a => /reinstalar/i.test(a)), 'Exige APK nuevo: avisa de reinstalar');
  log(!app.d.getElementById('ota-modal'), 'Exige APK nuevo: no ofrece aplicar');
}

seccion('Botón de sincronizar · navegador');
{
  const app = await montar({ versionServidor: '1.5.0-desplegada-despues' });
  app.w.showView('Menu'); await app.esperar(30);
  await sincronizar(app);
  log(app.fetches.some(u => u.includes('/ota-version.json')), 'Pregunta al servidor qué versión está desplegada');
  log(!!app.d.getElementById('ota-modal'), 'Si es otra, ofrece actualizar');
  app.d.getElementById('ota-modal-aplicar').click();
  await app.esperar(30);
  log(app.errores.some(e => /navigation/i.test(e)), '«Actualizar ahora» recarga la página', app.errores.join(' | ') || '(no recargó)');
}
{
  const app = await montar({ versionServidor: VERSION_BUILD });
  app.w.showView('Menu'); await app.esperar(30);
  await sincronizar(app);
  log(!app.d.getElementById('ota-modal'), 'Misma versión desplegada: no ofrece nada');
}

console.log(`\nRESULTADO: ${ok} correctas, ${fallos} fallidas`);
process.exit(fallos ? 1 : 0);
