/**
 * tools/carga/procesador.js — ganchos de servidor.yml (Artillery, motor HTTP)
 *
 * Cada usuario virtual inicia sesión con su cuenta de usuarios.csv y repite lo
 * que hace la app al trabajar: pedir una página del Resumen (QUERY_DB), los
 * indicadores (AGG_BATCH) y subir un registro de la cola (SYNC_OFFLINE_QUEUE).
 *
 * Además de los tiempos, cuenta lo que importa para detectar errores:
 *   motor.sync.ok / rechazado / transitorio   — qué pasó con cada registro
 *   motor.fuga_alcance                         — un Trabajador vio algo ajeno
 *   motor.error.<ACCIÓN>                       — respuestas que no son OK
 * Cada registro enviado se apunta en resultados/registros.jsonl para que
 * verificar.js compruebe después que llegó exactamente una vez.
 */
const C = require('./comun');

function cuerpo(req, ctx, obj) {
  req.url = C.URL;                       // URL completa: vale para el emulador y para /macros/s/…/exec
  req.headers = Object.assign({}, req.headers, { 'Content-Type': 'text/plain;charset=utf-8' });
  req.body = JSON.stringify(Object.assign({ userToken: ctx.vars.token || null }, obj));
}

function leer(res) { try { return JSON.parse(res.body); } catch (e) { return { status: 'NO_JSON' }; } }

function contarError(ee, accion, r) {
  if (r.status !== 'OK') ee.emit('counter', 'motor.error.' + accion + (r.transitorio ? '.transitorio' : ''), 1);
}

module.exports = {
  // ── Sesión ────────────────────────────────────────────────────────────────
  reqLogin(req, ctx, ee, next) {
    cuerpo(req, ctx, { action: 'LOGIN_AUTH', userDNI: ctx.vars.dni, password: ctx.vars.password });
    next();
  },
  resLogin(req, res, ctx, ee, next) {
    const r = leer(res);
    contarError(ee, 'LOGIN_AUTH', r);
    if (r.status === 'OK') ctx.vars.token = r.userData.SessionToken;
    const rol = String(ctx.vars.rol || 'Trabajador').toLowerCase();
    const mods = C.modulosQueCrea(rol);
    ctx.vars.modulos = mods.map(m => m.modulo);
    next();
  },
  sinSesion(ctx, next) { return next(!!ctx.vars.token); },

  elegirModulo(ctx, ee, next) {
    const lista = ctx.vars.modulos || [];
    ctx.vars.modulo = lista[Math.floor(Math.random() * lista.length)];
    next();
  },

  // ── Resumen: página + indicadores ─────────────────────────────────────────
  reqQuery(req, ctx, ee, next) {
    cuerpo(req, ctx, { action: 'QUERY_DB', moduleName: ctx.vars.modulo, pageSize: 50, desde: 0 });
    next();
  },
  resQuery(req, res, ctx, ee, next) {
    const r = leer(res);
    contarError(ee, 'QUERY_DB', r);
    // Alcance "propios": un Trabajador solo puede recibir lo que él creó
    if (r.status === 'OK' && /trabajador/i.test(ctx.vars.rol) && Array.isArray(r.payload)) {
      const ajenas = r.payload.filter(f => f.Creado_Por_DNI && String(f.Creado_Por_DNI) !== String(ctx.vars.dni));
      if (ajenas.length) {
        ee.emit('counter', 'motor.fuga_alcance', ajenas.length);
        C.apuntar({ tipo: 'fuga', modulo: ctx.vars.modulo, dni: ctx.vars.dni, ajenos: ajenas.slice(0, 3).map(f => f.UUID) });
      }
    }
    next();
  },
  reqAgg(req, ctx, ee, next) {
    cuerpo(req, ctx, { action: 'AGG_BATCH', moduleName: ctx.vars.modulo,
      consultas: [{ metrica: 'count', cond: {} }, { metrica: 'count', cond: { Creado_Por_DNI: { eq: ctx.vars.dni } } }] });
    next();
  },
  resAgg(req, res, ctx, ee, next) { contarError(ee, 'AGG_BATCH', leer(res)); next(); },

  // ── Subida de la cola ─────────────────────────────────────────────────────
  reqSync(req, ctx, ee, next) {
    const m = C.modulos().find(x => x.modulo === ctx.vars.modulo);
    const { payload, hijos } = C.registroDe(m, ctx.vars.dni, ctx.vars.dni + '-' + Date.now());
    ctx.vars.ultimo = { modulo: m.modulo, uuid: payload.UUID, hijos: hijos ? hijos.length : 0 };
    cuerpo(req, ctx, { action: 'SYNC_OFFLINE_QUEUE', moduleName: m.modulo,
      items: [{ id: payload.UUID, payload, childPayload: hijos || undefined }] });
    next();
  },
  resSync(req, res, ctx, ee, next) {
    const r = leer(res);
    contarError(ee, 'SYNC_OFFLINE_QUEUE', r);
    const u = ctx.vars.ultimo;
    let estado;
    if (r.status === 'OK') estado = 'ok';
    else if (r.transitorio || (r.fallos || []).some(f => f.transitorio)) estado = 'transitorio';
    else estado = 'rechazado';
    ee.emit('counter', 'motor.sync.' + estado, 1);
    C.apuntar({ tipo: 'sync', estado, modulo: u.modulo, uuid: u.uuid, hijos: u.hijos, dni: ctx.vars.dni,
                msg: estado === 'ok' ? undefined : (r.msg || r.status) });
    next();
  }
};
