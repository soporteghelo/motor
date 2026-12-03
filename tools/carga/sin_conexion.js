/**
 * tools/carga/sin_conexion.js — la app sin internet, en un navegador real
 *   node sin_conexion.js          (antes: npm run build en la raíz)
 *
 * Levanta solo el emulador de Code.gs y el servidor de dist/ (puertos 4611 y
 * 4612, para no chocar con las pruebas de carga) y recorre la jornada de un
 * trabajador sin señal:
 *
 *   1. Entra con red y abre su módulo (la app se instala: service worker).
 *   2. Se queda sin red: guarda dos registros con detalle. Se ven al momento
 *      («Por subir»), el contador de pendientes los cuenta, el servidor no
 *      tiene nada todavía.
 *   3. Cierra y vuelve a abrir la app sin red: abre, sigue con su sesión y con
 *      su cola.
 *   4. Le caduca la sesión sin red: tiene que poder volver a entrar (es la
 *      última cuenta que usó el equipo) y no perder la cola.
 *   5. Modo APK: navigator.onLine dice «hay red» pero no la hay. Pulsa
 *      sincronizar más veces que SYNC_MAX_RECHAZOS: nada se bloquea.
 *   6. Vuelve la red: la cola sube SOLA, sin pulsar nada. En el servidor cada
 *      registro está una vez y con todas sus filas.
 *   7. Un Supervisor edita sin red un registro ya subido y añade una fila: al
 *      volver la red el servidor tiene el cambio y el detalle completo.
 * Durante todo el recorrido, ningún error de JavaScript.
 */
process.env.CARGA_URL = 'http://127.0.0.1:4611/exec';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const C = require('./comun');

const APP = 'http://127.0.0.1:4612';
const MODULO = '10_Charlas';
const VISTA_ED = '#module-' + MODULO.toLowerCase() + '-edicion';
const VISTA_RES = '#module-' + MODULO.toLowerCase() + '-resumen';
const T = { dni: '79100001', pass: 'Campo2026' };   // Trabajador
const S = { dni: '79100002', pass: 'Campo2026' };   // Supervisor

let ok = 0, mal = 0;
const fallos = [];
function check(cond, msg, detalle) {
  if (cond) { ok++; console.log('  ✔ ' + msg); }
  else { mal++; fallos.push(msg); console.log('  ✘ ' + msg + (detalle !== undefined ? '  → ' + JSON.stringify(detalle) : '')); }
}
const titulo = t => console.log('\n' + t);
const dormir = ms => new Promise(r => setTimeout(r, ms));

function arrancar(script, args, listo) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [script, ...args], { cwd: __dirname });
    let out = '';
    const fin = setTimeout(() => reject(new Error(script + ' no arrancó: ' + out)), 20000);
    p.stdout.on('data', d => { out += d; if (listo.test(out)) { clearTimeout(fin); resolve(p); } });
    p.stderr.on('data', d => { out += d; });
    p.on('exit', c => reject(new Error(script + ' terminó (' + c + '): ' + out)));
  });
}

// ── Red simulada ────────────────────────────────────────────────────────────
// 'ok'    → las llamadas de la app a Apps Script van al emulador
// 'caida' → fallan como sin señal
const red = { modo: 'ok' };
async function sinRed(ctx, { apk = false } = {}) {
  red.modo = 'caida';
  if (!apk) await ctx.setOffline(true);      // navegador: navigator.onLine = false, evento 'offline'
}
async function conRed(ctx) { red.modo = 'ok'; await ctx.setOffline(false); }

async function prepararContexto(browser, errores) {
  const ctx = await browser.newContext({ baseURL: APP, viewport: { width: 1280, height: 900 } });
  await ctx.route(/script\.google(usercontent)?\.com/, async route => {
    if (red.modo === 'caida') return route.abort('internetdisconnected').catch(() => {});
    try {
      const r = await fetch(C.URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                                     body: route.request().postData() || '{}' });
      await route.fulfill({ status: r.status, contentType: 'application/json', body: await r.text() }).catch(() => {});
    } catch (e) { route.abort('connectionfailed').catch(() => {}); }
  });
  // Primer ingreso ya firmado (el asistente de consentimiento no es el tema aquí)
  await ctx.addInitScript(dnis => {
    if (location.protocol !== 'http:') return;            // about:blank no tiene localStorage
    dnis.forEach(d => { if (!localStorage.getItem('pwa_consent_' + d)) localStorage.setItem('pwa_consent_' + d, '2026-01-01'); });
  }, [T.dni, S.dni]);
  // La app registra el service worker solo en https (Vercel). Aquí se sirve por
  // http en 127.0.0.1, que el navegador también trata como seguro: se registra
  // a mano el MISMO dist/sw.js, para probar lo que vería un teléfono en https.
  await ctx.addInitScript(() => {
    if (location.protocol === 'http:' && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
    }
  });
  ctx.on('page', p => vigilar(p, errores));
  return ctx;
}
function vigilar(page, errores) {
  page.on('pageerror', e => errores.push(String(e.message || e).split('\n')[0]));
  page.on('dialog', d => { errores.push('diálogo inesperado: ' + d.message()); d.dismiss().catch(() => {}); });
}

// ── Acciones de la persona ──────────────────────────────────────────────────
async function entrar(page, u) {
  await page.fill('#login-dni', u.dni);
  await page.fill('#login-pass', u.pass);
  await page.press('#login-pass', 'Enter');
}
async function enMenu(page, ms = 20000) {
  return page.locator('.mnu-card[data-modulo="' + MODULO + '"]').waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false);
}
async function abrirModulo(page) {
  await page.locator('.mnu-card[data-modulo="' + MODULO + '"]').click();
  await page.locator(VISTA_RES).waitFor({ state: 'visible', timeout: 15000 });
}
async function avisos(page) {
  await page.evaluate(() => {
    if (window.__avisos) return;
    const orig = PWA_SKILLS.toast; window.__avisos = [];
    PWA_SKILLS.toast = function (m, t) { window.__avisos.push((t || 'info') + ': ' + m); return orig.apply(this, arguments); };
  });
}
const ultimosAvisos = page => page.evaluate(() => (window.__avisos || []).slice(-4));

async function llenarYGuardar(page, sello, filasNuevas) {
  const slug = await page.evaluate(m => MOTOR_RENDER.slug(m), MODULO);
  for (let i = 0; i < filasNuevas; i++) {
    await page.locator(VISTA_ED + ' button[onclick*="agregarFilas"][onclick*=", 1)"]').click();
  }
  await page.evaluate(({ m, s, sello }) => {
    const sc = Object.values(window).find(v => v && v.Config_Modular && v.Config_Modular.NombreInterno === m);
    const hoy = new Date().toISOString().slice(0, 10);
    const poner = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const llenar = (el, nombre) => {
      if (!el || el.disabled || el.readOnly || el.type === 'hidden' || el.type === 'file' || el.value) return;
      if (el.tagName === 'SELECT') { const o = [...el.options].find(o => o.value); if (o) poner(el, o.value); }
      else if (el.type === 'date') poner(el, hoy);
      else if (el.type === 'time') poner(el, '08:00');
      else if (el.type === 'number') poner(el, '1');
      else if (/dni/i.test(nombre || el.id || el.name || '')) poner(el, '7' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0'));
      else poner(el, sello);
    };
    Object.entries(sc.Variables).forEach(([k, v]) => { if (v.required) llenar(document.getElementById(MOTOR_RENDER.idCampo(m, k)), k); });
    document.querySelectorAll('#' + s + '-hijos input, #' + s + '-hijos select').forEach(el => llenar(el));
  }, { m: MODULO, s: slug, sello });
  await page.waitForFunction(s => (document.getElementById(s + '-uuid') || {}).value, slug, { timeout: 15000 });
  const uuid = await page.evaluate(s => document.getElementById(s + '-uuid').value, slug);
  const filas = await page.evaluate(m => MOTOR_RENDER.recolectar(m).hijos.length, MODULO);
  await page.locator(VISTA_ED + ' button[onclick^="MOTOR_RENDER.guardar("]').click();
  const volvio = await page.locator(VISTA_RES).waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
  return { uuid, filas, volvio };
}
async function nuevo(page, sello, filas) {
  await page.locator('[data-permiso="crear"][onclick*="' + MODULO + '"]').first().click();
  await page.locator(VISTA_ED).waitFor({ state: 'visible', timeout: 15000 });
  return llenarYGuardar(page, sello, filas);
}

const cola = page => page.evaluate(async () => {
  if (!localDB) await initOfflineDB();
  return (await readAllPendings()).map(it => ({ uuid: it.payload && it.payload.UUID, rechazos: it.rechazos || 0,
    bloqueado: !!it.bloqueado, hijos: (it.childPayload || []).length, error: it.ultimoError || '' }));
});
const contador = page => page.evaluate(() => { const b = document.getElementById('ui-sync-badge'); return b && !b.hidden ? b.textContent : '0'; });
const pastilla = page => page.evaluate(() => (document.getElementById('ui-sync-text') || {}).textContent || '');
const filaVisible = (page, sello) => page.locator(VISTA_RES + ' :is(tr, .rounded-2xl, [data-uuid]):has-text("' + sello + '")').first();

async function enServidor(uuid) {
  const tok = await C.login(C.ADMIN.dni, C.ADMIN.pass);
  const r = await C.api({ action: 'READ_DB', moduleName: MODULO }, tok);
  const filas = (r.payload || []).filter(f => f.UUID === uuid);
  const h = await C.api({ action: 'READ_CHILDREN', moduleName: MODULO, uuid }, tok);
  return { veces: filas.length, fila: filas[0] || null, hijos: (h.payload || []).length };
}

// ── Recorrido ───────────────────────────────────────────────────────────────
(async () => {
  if (!fs.existsSync(path.join(C.MOTOR, 'dist', 'index.html'))) throw new Error('Falta dist/: npm run build en la raíz.');
  const emu = await arrancar('../appscript_local.js', ['4611'], /Apps Script simulado/);
  const web = await arrancar('servir.js', ['4612'], /dist\//);
  const browser = await chromium.launch({ headless: true });
  const errores = [];
  try {
    const admin = await C.login(C.ADMIN.dni, C.ADMIN.pass);
    for (const [u, rol] of [[T, 'Trabajador'], [S, 'Supervisor']]) {
      const r = await C.api({ action: 'CREATE_USER', password: u.pass,
        datos: { DNI: u.dni, Nombre_Completo: rol + ' de campo', Rol: rol, Empresa: 'Contratista A' } }, admin);
      if (r.status !== 'OK') throw new Error('CREATE_USER: ' + r.msg);
    }

    const ctx = await prepararContexto(browser, errores);
    let page = await ctx.newPage();

    titulo('1 · Con red: entra y la app queda instalada');
    await page.goto('/');
    await entrar(page, T);
    check(await enMenu(page), 'Entra con red');
    const sw = await page.evaluate(() => navigator.serviceWorker
      ? Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(r => setTimeout(() => r(false), 10000))]) : false);
    check(sw, 'Service worker activo (la app abre sin red)');
    await page.reload();                              // ahora la controla el service worker
    check(await enMenu(page), 'Recarga con sesión abierta');
    await avisos(page);
    await abrirModulo(page);

    titulo('2 · Sin red: guarda dos registros con detalle');
    await sinRed(ctx);
    await page.waitForTimeout(600);
    check(/sin conexi/i.test(await pastilla(page)), 'La cabecera dice «Sin conexión»', await pastilla(page));
    const selloA = 'SinRed A ' + Date.now(), selloB = 'SinRed B ' + Date.now();
    const a = await nuevo(page, selloA, 2);
    const b = await nuevo(page, selloB, 3);
    check(a.volvio && b.volvio, 'Guardar sin red vuelve al listado', { a: a.volvio, b: b.volvio });
    check((await ultimosAvisos(page)).some(x => /^success: Registro guardado/.test(x)), 'Avisa «Registro guardado»', await ultimosAvisos(page));
    let q = await cola(page);
    check(q.length === 2 && q.some(x => x.uuid === a.uuid) && q.some(x => x.uuid === b.uuid), 'Los dos están en la cola local', q);
    check(q.find(x => x.uuid === b.uuid)?.hijos === 3, 'La cola guarda las 3 filas del detalle', q);
    await page.waitForTimeout(800);
    check(await contador(page) === '2', 'El contador de pendientes marca 2', await contador(page));
    check(await filaVisible(page, selloA).isVisible().catch(() => false) &&
          await filaVisible(page, selloB).isVisible().catch(() => false), 'Se ven en el Resumen sin red');
    check(await page.locator(VISTA_RES + ' :text("Por subir")').count() >= 2, 'Llevan el distintivo «Por subir»');
    check((await enServidor(a.uuid)).veces === 0, 'El servidor todavía no los tiene (de verdad sin red)');

    titulo('3 · Cierra la app y la vuelve a abrir sin red');
    await page.close();
    page = await ctx.newPage();
    const abre = await page.goto('/').then(r => true, e => e.message);
    check(abre === true, 'La app abre sin red (desde el service worker)', abre);
    check(await enMenu(page), 'Sigue con la sesión abierta, sin pedir contraseña');
    await avisos(page);
    q = await cola(page);
    check(q.length === 2, 'La cola sigue con 2 registros', q.length);
    await abrirModulo(page);
    await page.waitForTimeout(800);
    check(await filaVisible(page, selloA).isVisible().catch(() => false), 'El Resumen sigue mostrando lo guardado sin red');

    titulo('4 · Le caduca la sesión sin red');
    await page.evaluate(() => localStorage.setItem('pwa_session_expiry', String(Date.now() - 1000)));
    await page.reload().catch(() => {});
    const enLogin = await page.locator('#login-dni').waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
    check(enLogin, 'Pide iniciar sesión de nuevo');
    check(await page.inputValue('#login-dni').catch(() => '') === T.dni, 'Su DNI ya está escrito');
    const credencial = await page.evaluate(() => !!localStorage.getItem('pwa_offline_cred'));
    check(credencial, 'Conserva la credencial para entrar sin red', credencial);
    q = await cola(page).catch(() => []);
    check(q.length === 2, 'La cola sobrevive a la sesión caducada', q.length);
    // Bloqueada de verdad: ni el menú lateral abre un módulo...
    await page.evaluate(m => showView(m), MODULO);
    check(await page.locator('#login-dni').isVisible() && !(await page.locator(VISTA_RES).isVisible()),
          'Con la sesión caducada ningún enlace abre un módulo');
    // ...ni sube nada aunque vuelva la señal, hasta escribir la contraseña
    await conRed(ctx); await ctx.setOffline(true); await ctx.setOffline(false);
    await page.waitForTimeout(3000);
    q = await cola(page);
    check(q.length === 2 && (await enServidor(a.uuid)).veces === 0, 'Con la sesión caducada no sincroniza', q.length);
    await sinRed(ctx);
    await page.fill('#login-pass', 'Equivocada1'); await page.press('#login-pass', 'Enter');
    check(!(await enMenu(page, 4000)), 'Sin red, una contraseña equivocada NO entra');
    await entrar(page, T);
    check(await enMenu(page, 10000), 'Sin red, la última cuenta del equipo vuelve a entrar con su contraseña');
    await avisos(page);
    q = await cola(page);
    check(q.length === 2, 'Tras volver a entrar sin red, la cola sigue intacta', q.length);
    await abrirModulo(page);

    titulo('5 · Modo APK: navigator.onLine miente («hay red» sin red)');
    await conRed(ctx); await sinRed(ctx, { apk: true });
    let c = await nuevo(page, 'APK ' + Date.now(), 1);
    q = await cola(page);
    check(await page.evaluate(() => navigator.onLine), 'navigator.onLine = true (como en el WebView)');
    for (let i = 0; i < 7; i++) {
      await page.locator('#ui-global-sync-btn').click();
      await page.waitForTimeout(900);
    }
    q = await cola(page);
    check(q.length >= 1, 'Tras 7 intentos fallidos los registros siguen en la cola', q.length);
    check(q.every(x => !x.bloqueado), 'Ninguno queda bloqueado (fallo de red ≠ rechazo)', q);
    check(q.every(x => x.rechazos === 0), 'No suman rechazos', q.map(x => x.rechazos));

    titulo('6 · Vuelve la red: sube sola');
    const pendientes = (await cola(page)).map(x => x.uuid);
    await conRed(ctx);
    await ctx.setOffline(true); await ctx.setOffline(false);   // el teléfono recupera señal: evento 'online'
    let vacia = false;
    for (let i = 0; i < 40 && !vacia; i++) { await dormir(500); vacia = (await cola(page)).length === 0; }
    check(vacia, 'La cola se vacía sin pulsar nada', (await cola(page)).length);
    await page.waitForTimeout(800);
    check(await contador(page) === '0', 'El contador de pendientes desaparece', await contador(page));
    for (const [u, filas, nombre] of [[a.uuid, 2, 'A'], [b.uuid, 3, 'B'], [c.uuid, 1, 'APK']]) {
      const s = await enServidor(u);
      check(s.veces === 1 && s.hijos === filas, 'Registro ' + nombre + ' en el servidor una vez, con sus ' + filas + ' filas', s);
    }
    check(pendientes.every(Boolean), 'Todo lo pendiente tenía UUID');
    await page.waitForTimeout(1500);
    check(await page.locator(VISTA_RES + ' :text("Por subir")').count() === 0, 'Ya no queda ningún «Por subir»');

    titulo('7 · Supervisor: edita sin red un registro ya subido');
    await page.evaluate(() => localStorage.setItem('pwa_session_expiry', String(Date.now() - 1000)));
    await page.reload();
    await page.locator('#login-dni').waitFor({ state: 'visible', timeout: 15000 });
    await entrar(page, S);
    check(await enMenu(page), 'El Supervisor entra con red');
    await avisos(page);
    await abrirModulo(page);
    const d = await nuevo(page, 'Sup ' + Date.now(), 1);
    let sub = false;
    for (let i = 0; i < 20 && !sub; i++) { await dormir(500); sub = (await enServidor(d.uuid)).veces === 1; }
    check(sub, 'Su registro sube con red');
    const slug = await page.evaluate(m => MOTOR_RENDER.slug(m), MODULO);
    const abrirEdicion = async () => {
      if (!(await page.locator(VISTA_RES).isVisible())) await abrirModulo(page);
      await page.locator('[data-uuid="' + d.uuid + '"][onclick*="Detalle"]').first().click();
      await page.locator('#module-' + MODULO.toLowerCase() + '-detalle').waitFor({ state: 'visible', timeout: 15000 });
      await page.waitForTimeout(1200);
      await page.locator('#' + slug + '-det-editar').click();
      await page.locator(VISTA_ED).waitFor({ state: 'visible', timeout: 15000 });
      await page.waitForTimeout(1500);
    };
    await sinRed(ctx);
    await abrirEdicion();
    check(await page.locator('#' + slug + '-sin-detalle').isVisible().catch(() => false),
          'Sin red avisa que el detalle no se pudo cargar');
    check(await page.locator(VISTA_ED + ' button[onclick^="MOTOR_RENDER.guardar("]').isDisabled(),
          'Y no deja guardar (guardar así borraría sus filas)');
    await page.evaluate(m => MOTOR_RENDER.guardar(m), MODULO);   // por si se llega por otra vía
    check((await ultimosAvisos(page)).some(x => /solo se puede guardar con conexi/.test(x)), 'Si se intenta igual, lo explica', await ultimosAvisos(page));
    check((await cola(page)).length === 0, 'No encola nada');
    let s7 = await enServidor(d.uuid);
    check(s7.hijos === 1, 'El servidor conserva su fila', s7.hijos);

    titulo('7b · Con red, la misma edición conserva el detalle');
    await conRed(ctx);
    await page.locator(VISTA_ED + ' button[aria-label="Volver al listado"]').click();
    await abrirEdicion();
    const filasConRed = await page.evaluate(m => MOTOR_RENDER.recolectar(m).hijos.length, MODULO);
    check(filasConRed === 1, 'El formulario trae la fila que ya tenía', filasConRed);
    const temaNuevo = 'Editado ' + Date.now();
    await page.evaluate(({ m, v }) => { const el = document.getElementById(MOTOR_RENDER.idCampo(m, 'Tema')); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, { m: MODULO, v: temaNuevo });
    const e = await llenarYGuardar(page, temaNuevo, 1);
    check(e.volvio && e.uuid === d.uuid, 'Guarda sobre el mismo registro');
    for (let i = 0; i < 30; i++) { await dormir(500); s7 = await enServidor(d.uuid); if (s7.fila && s7.fila.Tema === temaNuevo) break; }
    check(s7.fila && s7.fila.Tema === temaNuevo && s7.veces === 1, 'El servidor tiene el cambio, un solo registro', s7 && s7.fila && s7.fila.Tema);
    check(s7.hijos === 2, 'El detalle queda con sus 2 filas (la que tenía + la nueva)', s7.hijos);

    titulo('8 · Edita sin red lo que guardó sin red (aún en la cola)');
    await sinRed(ctx);
    if (!(await page.locator(VISTA_RES).isVisible())) await abrirModulo(page);
    const selloF = 'Cola ' + Date.now();
    const f = await nuevo(page, selloF, 2);
    check((await cola(page)).some(x => x.uuid === f.uuid && x.hijos === 2), 'Queda en la cola con sus 2 filas');
    await page.waitForTimeout(800);
    await page.locator('[data-uuid="' + f.uuid + '"][onclick*="Detalle"]').first().click();
    await page.locator('#module-' + MODULO.toLowerCase() + '-detalle').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1200);
    const filasDet = await page.locator('#' + slug + '-det-hijos tbody tr').count();
    check(filasDet === 2, 'El Detalle sin red muestra sus 2 filas (las de la cola)', filasDet);
    await page.locator('#' + slug + '-det-editar').click();
    await page.locator(VISTA_ED).waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1500);
    const filasCola = await page.evaluate(m => MOTOR_RENDER.recolectar(m).hijos.length, MODULO);
    check(filasCola === 2, 'La edición trae sus 2 filas desde la cola', filasCola);
    const g = await llenarYGuardar(page, selloF, 1);
    check(g.volvio && g.uuid === f.uuid, 'Guarda la edición sin red sobre el mismo registro');
    await conRed(ctx); await ctx.setOffline(true); await ctx.setOffline(false);
    let s8 = null;
    for (let i = 0; i < 30; i++) { await dormir(500); s8 = await enServidor(f.uuid); if ((await cola(page)).length === 0 && s8.veces) break; }
    check(s8.veces === 1 && s8.hijos === 3, 'Al volver la red: un registro con sus 3 filas', s8);

    titulo('Errores de JavaScript durante todo el recorrido');
    check(errores.length === 0, 'Ninguno', errores.slice(0, 5));
  } finally {
    await browser.close().catch(() => {});
    emu.kill(); web.kill();
  }
  console.log('\nRESULTADO: ' + ok + ' correctas, ' + mal + ' fallidas');
  if (mal) { console.log('Fallidas:'); fallos.forEach(f => console.log('  · ' + f)); }
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error('❌ ' + (e.stack || e.message)); process.exit(1); });
