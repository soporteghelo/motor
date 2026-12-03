/**
 * tools/carga/flujos.js — recorridos de navegador.yml (Artillery + Playwright)
 *
 * Cada usuario virtual es un navegador real con la app de dist/: inicia
 * sesión, abre un módulo desde su tarjeta, pulsa «Nuevo», llena los campos
 * obligatorios y una fila del detalle, pulsa «Guardar» y espera a que la cola
 * lo suba. Así se ejercita el camino completo: MOTOR_RENDER → validación →
 * Offline_Engine (IndexedDB) → sincronización → Code.gs.
 *
 * Las llamadas de la app a script.google.com NO salen a internet: se desvían
 * a CARGA_URL (el emulador, salvo que se indique otra cosa). Cada registro que
 * sube se apunta en resultados/registros.jsonl para verificar.js.
 *
 * Cuenta además: motor.js_error (excepciones de la página), motor.guardado
 * (ok / sin_subir) y tiempos motor.ms.login / motor.ms.formulario / motor.ms.subida.
 */
const fs = require('fs');
const path = require('path');
const C = require('./comun');

const MODULO = process.env.CARGA_MODULO || '10_Charlas';

async function desviarApi(page, ctx, events) {
  ctx.subidas = [];
  await page.route(/script\.google(usercontent)?\.com/, async route => {
    const req = route.request();
    let cuerpo = {};
    try { cuerpo = JSON.parse(req.postData() || '{}'); } catch (e) {}
    // La llamada la hace Node, no la página: si el navegador se cierra con una
    // subida a medias, la respuesta se lee y se anota igual (el servidor ya
    // pudo haber guardado el registro).
    let resp, texto;
    try {
      resp = await fetch(C.URL, { method: 'POST', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: req.postData() || '{}' });
      texto = await resp.text();
    } catch (e) { return route.abort('connectionfailed').catch(() => {}); }
    if (cuerpo.action === 'SYNC_OFFLINE_QUEUE') {
      let r = {};
      try { r = JSON.parse(texto); } catch (e) {}
      const ok = new Set((r.okIds || []).map(String));
      (cuerpo.items || []).forEach(it => {
        const u = String((it.payload || {}).UUID || it.id);
        const estado = ok.has(String(it.id)) || (r.status === 'OK') ? 'ok'
          : ((r.fallos || []).some(f => f.transitorio) || r.transitorio ? 'transitorio' : 'rechazado');
        const hijos = Array.isArray(it.childPayload) ? it.childPayload.length : 0;
        C.apuntar({ tipo: 'sync', origen: 'navegador', estado, modulo: cuerpo.moduleName, uuid: u, hijos, dni: ctx.vars.dni,
                    msg: estado === 'ok' ? undefined : (r.msg || r.status) });
        ctx.subidas.push({ modulo: cuerpo.moduleName, estado });
      });
    }
    await route.fulfill({ status: resp.status, contentType: 'application/json; charset=utf-8',
                          headers: { 'Access-Control-Allow-Origin': '*' }, body: texto })
      .catch(() => {});   // la página ya se cerró
  });
}

function vigilarErrores(page, ctx, events) {
  // Un confirm()/alert() inesperado frena el flujo: se anota y se responde como
  // lo haría alguien con prisa (Cancelar), que es lo que hace Playwright solo.
  page.on('dialog', d => {
    events.emit('counter', 'motor.dialogo', 1);
    C.apuntar({ tipo: 'dialogo', dni: String(ctx.vars.dni), msg: d.message().slice(0, 200) });
    d.dismiss().catch(() => {});
  });
  page.on('console', m => {
    if (m.type() === 'error') C.apuntar({ tipo: 'consola', dni: String(ctx.vars.dni), msg: m.text().slice(0, 300) });
  });
  page.on('pageerror', e => {
    events.emit('counter', 'motor.js_error', 1);
    C.apuntar({ tipo: 'js_error', dni: ctx.vars.dni, msg: String(e && e.message || e).slice(0, 300) });
  });
}

async function captura(page, ctx, nombre) {
  const dir = path.join(C.DIR, 'resultados', 'capturas');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, nombre + '-' + ctx.vars.dni + '-' + Date.now() + '.png');
  await page.screenshot({ path: f, fullPage: true }).catch(() => {});
  return f;
}

async function registrar(page, ctx, events, test) {
  try { await recorrido(page, ctx, events); }
  catch (e) {
    const f = await captura(page, ctx, 'fallo');
    C.apuntar({ tipo: 'recorrido_fallido', dni: String(ctx.vars.dni), modulo: MODULO,
                msg: String(e.message).split('\n')[0], captura: f });
    throw e;
  }
}

async function recorrido(page, ctx, events) {
  const dni = String(ctx.vars.dni);
  ctx.vars.dni = dni;
  vigilarErrores(page, ctx, events);
  await desviarApi(page, ctx, events);
  // Primer ingreso ya firmado: el asistente de consentimiento no se prueba aquí
  await page.addInitScript(d => { localStorage.setItem('pwa_consent_' + d, '2026-01-01'); }, dni);

  let t = Date.now();
  await page.goto('/');
  await page.fill('#login-dni', dni);
  await page.fill('#login-pass', String(ctx.vars.password));
  // Con Enter, como en el teclado del móvil («Ir»): también prueba que funcione
  await page.press('#login-pass', 'Enter');
  const tarjeta = page.locator('.mnu-card[data-modulo="' + MODULO + '"]');
  await tarjeta.waitFor({ state: 'visible', timeout: 30000 });
  events.emit('histogram', 'motor.ms.login', Date.now() - t);
  // Todo aviso queda anotado: duran ~3 s y una captura posterior ya no los ve
  await page.evaluate(() => {
    const orig = PWA_SKILLS.toast;
    window.__avisos = [];
    PWA_SKILLS.toast = function (msg, tipo) { window.__avisos.push((tipo || 'info') + ': ' + msg); return orig.apply(this, arguments); };
  });

  t = Date.now();
  await tarjeta.click();
  const slug = await page.evaluate(m => MOTOR_RENDER.slug(m), MODULO);
  const vista = '#module-' + MODULO.toLowerCase() + '-edicion';
  await page.locator('[data-permiso="crear"][onclick*="' + MODULO + '"]').first().click();
  await page.locator(vista).waitFor({ state: 'visible', timeout: 15000 });
  // Sin esperar a nada más: una persona rápida toca el formulario en cuanto
  // aparece. Antes el router lo limpiaba 50 ms después y se perdía la fila.

  // Detalle: una fila con el botón real
  const agregar = page.locator(vista + ' button[onclick*="agregarFilas"][onclick*=", 1)"]');
  if (await agregar.count()) await agregar.first().click();

  const sello = dni + '-' + Date.now();
  await page.evaluate(({ m, s, sello }) => {
    const sc = Object.values(window).find(v => v && v.Config_Modular && v.Config_Modular.NombreInterno === m);
    const hoy = new Date().toISOString().slice(0, 10);
    const poner = (el, valor) => { if (!el) return; el.value = valor; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    const llenar = (el, nombre) => {
      if (!el || el.disabled || el.readOnly || el.type === 'hidden' || el.type === 'file') return;
      if (el.tagName === 'SELECT') { const o = [...el.options].find(o => o.value); if (o) poner(el, o.value); }
      else if (el.type === 'date') poner(el, hoy);
      else if (el.type === 'time') poner(el, '08:00');
      else if (el.type === 'number') poner(el, el.min && +el.min > 1 ? el.min : '1');
      else if (el.type === 'email') poner(el, 'carga@ejemplo.com');
      else if (/dni/i.test(nombre || el.id || el.name || '')) poner(el, '7' + String(Date.now()).slice(-7));
      else poner(el, 'Carga ' + sello);
    };
    Object.entries(sc.Variables).forEach(([k, v]) => {
      if (!v.required) return;
      llenar(document.getElementById(MOTOR_RENDER.idCampo(m, k)), k);
    });
    document.querySelectorAll('#' + s + '-hijos input, #' + s + '-hijos select, #' + s + '-hijos textarea')
      .forEach(el => { if (!el.value) llenar(el); });
  }, { m: MODULO, s: slug, sello });
  events.emit('histogram', 'motor.ms.formulario', Date.now() - t);

  t = Date.now();
  const antes = ctx.subidas.length;
  ctx.filasDetalle = await page.evaluate(m => MOTOR_RENDER.recolectar(m).hijos.length, MODULO);
  await page.locator(vista + ' button[onclick^="MOTOR_RENDER.guardar("]').click();
  // Guardado = la cola lo subió y el servidor lo confirmó
  const limite = Date.now() + 45000;
  while (Date.now() < limite && !ctx.subidas.slice(antes).some(x => x.modulo === MODULO)) await page.waitForTimeout(250);
  const subida = ctx.subidas.slice(antes).find(x => x.modulo === MODULO);
  if (subida && subida.estado === 'ok') {
    events.emit('histogram', 'motor.ms.subida', Date.now() - t);
    events.emit('counter', 'motor.guardado.ok', 1);
  } else {
    events.emit('counter', 'motor.guardado.' + (subida ? subida.estado : 'sin_subir'), 1);
    const f = await captura(page, ctx, 'sin-subir');
    // Por qué: casillas que el navegador da por no válidas, avisos en pantalla y la cola local
    const diag = await page.evaluate(v => ({
      invalidos: [...document.querySelectorAll(v + ' :invalid')].filter(e => e.id || e.name)
        .map(e => (e.id || e.name) + ' = "' + e.value + '" (' + e.validationMessage + ')'),
      avisos: [...document.querySelectorAll('[role="alert"], [role="status"], .toast, [class*="toast"]')]
        .map(e => e.textContent.trim()).filter(Boolean).slice(-3),
      pendientes: (document.getElementById('ui-sync-badge') || {}).textContent || '',
      historial: (window.__avisos || []).slice(-5),
      filasDetalle: null,
      vistaVisible: [...document.querySelectorAll('.module-view')].filter(e => e.offsetParent).map(e => e.id)
    }), vista).catch(e => ({ error: e.message }));
    diag.filasDetalle = ctx.filasDetalle;
    C.apuntar({ tipo: 'guardado_fallido', dni, modulo: MODULO, estado: subida ? subida.estado : 'sin_subir', captura: f, diag });
  }
}

module.exports = { registrar };
