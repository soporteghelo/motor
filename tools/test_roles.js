/**
 * tools/test_roles.js — AUDITORÍA de quién ve qué
 * =========================================================================
 * Recorre TODOS los módulos con los cuatro roles y DOS empresas contratistas
 * y comprueba, contra el Code.gs real (sobre un Sheets simulado), que el
 * servidor hace exactamente lo que declara la matriz de cada subconfig.
 *
 * Lo que se audita, por módulo:
 *   · Leer / crear / editar / eliminar según canRead/canCreate/canUpdate/
 *     canDelete y el alcance (todos · responsable · propios).
 *   · Aislamiento por empresa: nadie ve, edita ni borra lo de otra contrata.
 *   · Que el alcance se aplique también a QUERY_DB (la página del Resumen),
 *     COUNT_DB y AGG_DB (los KPIs): un conteo que incluya registros ajenos
 *     filtra información aunque no muestre las filas.
 *   · Detalle (READ_CHILDREN) y archivos (GET_FILES) con las mismas reglas.
 *   · Personal (01_Usuarios): cada quien ve a quien debe.
 *
 * No prueba el navegador: el filtro del frontend es comodidad. La seguridad
 * real es esta (Apps Script) y el RLS de Postgres (npm run test:rls).
 *
 *   npm run test:roles
 * =========================================================================
 */
const path = require('path');
const { cargarCodeGs } = require('./gas_fake');

let ok = 0, fallos = 0;
const malos = [];
const log = (cond, msg) => {
  cond ? ok++ : (fallos++, malos.push(msg));
  console.log((cond ? '  ✔ ' : '  ✘ ') + msg);
};
const seccion = t => console.log('\n── ' + t);

const env = cargarCodeGs(path.join(__dirname, '..', '00_Config', 'Code.gs'));
const G = env.sandbox;
const api = req => JSON.parse(G.serverRouter(JSON.stringify(req)));
const como = (token, req) => api(Object.assign({ userToken: token }, req));
const uuid = () => require('crypto').randomUUID();
const ESQ = env.ejecutar('ESQUEMA');
const MODULOS = Object.keys(ESQ.modulos);

// ── Proyecto limpio ───────────────────────────────────────────────────────
const raiz = env.nuevaCarpeta('SSOMA Auditoría');
env.ejecutar(`CONFIG.ROOT_FOLDER_ID = '${raiz.getId()}'; CONFIG.SPREADSHEET_ID = '';`);
G._CrearProyecto();

const login = (dni, pass) => api({ action: 'LOGIN_AUTH', userDNI: dni, password: pass });
const PASS = 'Segura2026';
const tokRaiz = login('00000000', 'Cambiar2026').userData.SessionToken;   // Admin sin empresa (proveedor de hecho)

// SuperAdmin: no lo puede crear un Admin (solo el proveedor asigna ese rol),
// así que se inserta su ficha como la tendría una instalación real.
env.ejecutar(`
  var t = leerTabla_("01_Usuarios");
  agregarFilas_(t, [objetoAFila_(t, { UUID: 'U-SA', DNI: '90000000', Nombre_Completo: 'Proveedor',
    Rol: 'SuperAdmin', Status: 'Activo', Empresa: '',
    Password_Hash: hashPassword_(hashCliente_('${PASS}')) })]);
  _MEMO.tablas = {};
`);

// Dos contratistas, cada una con Admin, Supervisor y Trabajador.
const EMPRESAS = ['AESA', 'ZICSA'];
const PERSONAS = [
  { clave: 'admin',      rol: 'Admin' },
  { clave: 'supervisor', rol: 'Supervisor' },
  { clave: 'trabajador', rol: 'Trabajador' }
];
const T = { superadmin: login('90000000', PASS).userData.SessionToken };
const DNI = {};
let n = 61000000;
EMPRESAS.forEach(emp => {
  PERSONAS.forEach(p => {
    const dni = String(++n);
    const r = como(tokRaiz, { action: 'CREATE_USER', password: PASS,
      datos: { DNI: dni, Nombre_Completo: p.rol + ' ' + emp, Rol: p.rol, Empresa: emp } });
    if (r.status !== 'OK') throw new Error('No se pudo crear ' + p.rol + ' de ' + emp + ': ' + r.msg);
    DNI[emp + '.' + p.clave] = dni;
    T[emp + '.' + p.clave] = login(dni, PASS).userData.SessionToken;
  });
});
console.log('Auditoría sobre ' + MODULOS.length + ' módulos · 2 empresas · 4 roles\n' +
            'Cuentas: ' + Object.keys(DNI).map(k => k + '=' + DNI[k]).join('  '));

// ── Ayudas ────────────────────────────────────────────────────────────────
const sync = (tok, mod, payload, hijos) =>
  como(tok, { action: 'SYNC_OFFLINE_QUEUE', moduleName: mod, items: [{ id: 1, payload, childPayload: hijos }] });
const uuidsQueVe = (tok, mod) =>
  (como(tok, { action: 'READ_DB', moduleName: mod }).payload || []).map(r => r.UUID);
const matriz = (mod, rol) => (ESQ.modulos[mod].roles || {})[rol] || { crear: false, leer: false, editar: false, eliminar: false, alcance: 'propios' };

/** Un valor plausible para un campo, según su clase en el ESQUEMA. */
function valorDe(mod, campo) {
  const m = ESQ.modulos[mod];
  const clase = (m.clases || {})[campo];
  if (clase === 'date') return '2026-03-04';
  if (clase === 'enum') return '';          // se deja vacío: el enum lo valida el navegador
  if (/^Hora/.test(campo)) return '08:00';
  if (m.archivos.indexOf(campo) !== -1) return '';
  return 'Auditoría ' + campo;
}

/** Registro mínimo para un módulo: UUID + un par de campos de texto. */
function registro(mod, extra) {
  const m = ESQ.modulos[mod];
  const datos = { UUID: uuid() };
  m.campos.filter(c => c !== 'UUID' && !(m.clases || {})[c] && m.archivos.indexOf(c) === -1 &&
                       ['Creado_Por_DNI', 'Creado_En', 'Actualizado_En'].indexOf(c) === -1)
          .slice(0, 2)
          .forEach(c => { datos[c] = valorDe(mod, c); });
  return Object.assign(datos, extra || {});
}

// =========================================================================
seccion('Matriz de cada módulo: leer, crear, editar y eliminar por rol');

const resumen = [];   // para el cuadro final
MODULOS.forEach(mod => {
  const m = ESQ.modulos[mod];
  const fila = { mod, notas: [] };

  // El Admin de cada empresa crea un registro suyo.
  const propios = {};
  EMPRESAS.forEach(emp => {
    const d = registro(mod);
    const r = sync(T[emp + '.admin'], mod, d);
    if (r.status !== 'OK') { fila.notas.push('el Admin de ' + emp + ' no pudo crear: ' + r.msg); return; }
    propios[emp] = d.UUID;
  });
  if (!propios.AESA || !propios.ZICSA) {
    log(false, mod + ': el Admin de cada empresa puede crear un registro — ' + fila.notas.join('; '));
    return;
  }

  // ── Lectura: lo propio sí, lo de la otra contrata nunca ────────────────
  let bienLectura = true, detalle = [];
  EMPRESAS.forEach(emp => {
    const otra = emp === 'AESA' ? 'ZICSA' : 'AESA';
    PERSONAS.forEach(p => {
      const tok = T[emp + '.' + p.clave];
      const reglas = matriz(mod, p.clave);
      const ve = uuidsQueVe(tok, mod);
      // El registro lo creó el Admin de su empresa: solo lo ve quien lee con
      // alcance "todos" (o el propio Admin, que siempre ve su empresa).
      const deberiaVerElSuyo = reglas.leer && (p.clave === 'admin' || reglas.alcance === 'todos');
      if (ve.indexOf(propios[emp]) !== -1 !== deberiaVerElSuyo) {
        bienLectura = false;
        detalle.push(p.clave + ' de ' + emp + (deberiaVerElSuyo ? ' NO ve' : ' SÍ ve') + ' el registro de su empresa');
      }
      if (ve.indexOf(propios[otra]) !== -1) {
        bienLectura = false;
        detalle.push('⚠ ' + p.clave + ' de ' + emp + ' VE el registro de ' + otra);
      }
    });
  });
  log(bienLectura, mod + ': lectura según la matriz y sin cruce entre contratas' +
      (detalle.length ? ' — ' + detalle.join(' · ') : ''));

  // ── Crear: canCreate ───────────────────────────────────────────────────
  let bienCrear = true, dCrear = [];
  PERSONAS.forEach(p => {
    const esperado = !!matriz(mod, p.clave).crear;
    const d = registro(mod);
    const r = sync(T['AESA.' + p.clave], mod, d);
    const pudo = r.status === 'OK';
    if (pudo !== esperado) { bienCrear = false; dCrear.push(p.clave + (pudo ? ' crea y no debería' : ' NO crea y debería')); }
    if (pudo) fila['creo_' + p.clave] = d.UUID;
  });
  log(bienCrear, mod + ': crear según canCreate' + (dCrear.length ? ' — ' + dCrear.join(' · ') : ''));

  // ── Editar y eliminar lo del Admin de su empresa ───────────────────────
  let bienEditar = true, dEditar = [];
  PERSONAS.forEach(p => {
    const reglas = matriz(mod, p.clave);
    // Registro ajeno (lo creó el Admin): hace falta editar + alcance "todos".
    const esperado = !!reglas.editar && (p.clave === 'admin' || reglas.alcance === 'todos');
    const r = sync(T['AESA.' + p.clave], mod, { UUID: propios.AESA, Actualizado_Por_Auditoria: 'x' });
    const pudo = r.status === 'OK';
    if (pudo !== esperado) { bienEditar = false; dEditar.push(p.clave + (pudo ? ' edita y no debería' : ' NO edita y debería')); }
  });
  log(bienEditar, mod + ': editar un registro ajeno de su empresa' + (dEditar.length ? ' — ' + dEditar.join(' · ') : ''));

  // ── Lo PROPIO: quien crea y tiene canUpdate puede editar lo suyo ───────
  PERSONAS.forEach(p => {
    const reglas = matriz(mod, p.clave);
    const suyo = fila['creo_' + p.clave];
    if (!suyo || !reglas.editar) return;
    const r = sync(T['AESA.' + p.clave], mod, { UUID: suyo, Actualizado_Por_Auditoria: 'y' });
    log(r.status === 'OK', mod + ': el ' + p.clave + ' edita lo que él mismo creó');
  });

  // ── Eliminar ───────────────────────────────────────────────────────────
  let bienBorrar = true, dBorrar = [];
  PERSONAS.forEach(p => {
    const reglas = matriz(mod, p.clave);
    const esperado = !!reglas.eliminar && (p.clave === 'admin' || reglas.alcance === 'todos');
    const suyo = fila['creo_' + p.clave];
    const blanco = (!esperado && suyo) ? suyo : propios.AESA;   // no gastar el registro común
    const r = como(T['AESA.' + p.clave], { action: 'DELETE_ROWS', moduleName: mod, uuids: [blanco] });
    const pudo = r.status === 'OK';
    if (blanco === propios.AESA && pudo !== esperado) {
      bienBorrar = false; dBorrar.push(p.clave + (pudo ? ' borra y no debería' : ' NO borra y debería'));
    }
    if (blanco !== propios.AESA && pudo) { bienBorrar = false; dBorrar.push(p.clave + ' borra sin canDelete'); }
  });
  log(bienBorrar, mod + ': eliminar según canDelete' + (dBorrar.length ? ' — ' + dBorrar.join(' · ') : ''));

  // ── Escritura cruzada entre contratas ──────────────────────────────────
  // Un registro FRESCO de AESA: el de arriba ya lo borró su propio Admin, y
  // escribir sobre un UUID inexistente crea uno nuevo (comportamiento normal
  // de la cola), lo que no diría nada sobre el aislamiento.
  const vivo = registro(mod);
  sync(T['AESA.admin'], mod, vivo);
  const textoDe = m.campos.find(c => !(m.clases || {})[c] && m.archivos.indexOf(c) === -1 &&
                   ['UUID', 'Creado_Por_DNI', 'Creado_En', 'Actualizado_En'].indexOf(c) === -1);
  const edicionCruzada = sync(T['ZICSA.admin'], mod, { UUID: vivo.UUID, [textoDe]: 'secuestro' });
  const borradoCruzado = como(T['ZICSA.admin'], { action: 'DELETE_ROWS', moduleName: mod, uuids: [vivo.UUID] });
  const intacto = (como(T['AESA.admin'], { action: 'READ_DB', moduleName: mod }).payload || [])
    .find(x => x.UUID === vivo.UUID);
  log(edicionCruzada.status !== 'OK' && borradoCruzado.status !== 'OK' && !!intacto &&
      intacto[textoDe] !== 'secuestro',
      mod + ': el Admin de ZICSA no edita ni borra un registro vivo de AESA, y queda intacto');

  resumen.push(fila);
});

// =========================================================================
seccion('Alcance "responsable": quien figura en el registro sí lo ve');

MODULOS.filter(m => (ESQ.modulos[m].responsables || []).length).forEach(mod => {
  const m = ESQ.modulos[mod];
  const campo = m.responsables[0];
  const d = registro(mod, { [campo]: DNI['AESA.supervisor'] });
  const r = sync(T['AESA.admin'], mod, d);
  if (r.status !== 'OK') { log(false, mod + ': no se pudo crear el registro con responsable (' + r.msg + ')'); return; }
  const reglas = matriz(mod, 'supervisor');
  const ve = uuidsQueVe(T['AESA.supervisor'], mod).indexOf(d.UUID) !== -1;
  const deberia = reglas.leer && (reglas.alcance === 'todos' || reglas.alcance === 'responsable');
  log(ve === deberia, mod + ': el Supervisor nombrado en ' + campo + (deberia ? ' ve' : ' no ve') + ' el registro');
  // …y el de la otra contrata, aunque lo nombren, no lo ve (empresa manda).
  const d2 = registro(mod, { [campo]: DNI['ZICSA.supervisor'] });
  sync(T['AESA.admin'], mod, d2);
  log(uuidsQueVe(T['ZICSA.supervisor'], mod).indexOf(d2.UUID) === -1,
      mod + ': nombrar a alguien de ZICSA en un registro de AESA NO se lo muestra');
});

// =========================================================================
seccion('Los KPIs y la paginación cuentan solo lo visible');
// Un Resumen trae una página (QUERY_DB) y sus tarjetas preguntan al servidor
// (COUNT_DB / AGG_DB / AGG_BATCH). Si esos números incluyeran registros de
// otra contrata, el dato se filtra aunque la fila no se muestre.

MODULOS.forEach(mod => {
  const porRol = {};
  ['admin', 'supervisor', 'trabajador'].forEach(rol => {
    const tok = T['AESA.' + rol];
    porRol[rol] = {
      lee:   uuidsQueVe(tok, mod).length,
      pagina: (como(tok, { action: 'QUERY_DB', moduleName: mod, pageSize: 500 }).total),
      cuenta: como(tok, { action: 'COUNT_DB', moduleName: mod }).total,
      agg:    Number(como(tok, { action: 'AGG_DB', moduleName: mod, metrica: 'count' }).valor),
      lote:   Number(como(tok, { action: 'AGG_BATCH', moduleName: mod, consultas: [{ metrica: 'count' }] }).valores[0]),
      multi:  Number((como(tok, { action: 'AGG_MULTI', modulos: { [mod]: [{ metrica: 'count' }] } }).porModulo[mod] || {}).valores[0])
    };
  });
  const coherente = Object.keys(porRol).every(rol => {
    const v = porRol[rol];
    return v.pagina === v.lee && v.cuenta === v.lee && v.agg === v.lee && v.lote === v.lee && v.multi === v.lee;
  });
  log(coherente, mod + ': QUERY_DB, COUNT_DB, AGG_DB, AGG_BATCH y AGG_MULTI dan el mismo total que READ_DB para cada rol' +
      (coherente ? '' : ' — ' + JSON.stringify(porRol)));
});

{
  // El total del Admin de AESA no puede incluir lo de ZICSA.
  const mod = MODULOS[0];
  const a = como(T['AESA.admin'], { action: 'COUNT_DB', moduleName: mod }).total;
  const z = como(T['ZICSA.admin'], { action: 'COUNT_DB', moduleName: mod }).total;
  const sa = como(T.superadmin, { action: 'COUNT_DB', moduleName: mod }).total;
  log(sa >= a + z && a > 0 && z > 0,
      'El SuperAdmin cuenta todas las empresas (' + sa + ') y cada Admin solo la suya (AESA ' + a + ', ZICSA ' + z + ')');
}

// =========================================================================
seccion('Detalle y archivos heredan el permiso del registro');

const conHijos = MODULOS.filter(m => ESQ.modulos[m].hojaHija && (ESQ.modulos[m].camposHijo || []).length);
{
  const mod = conHijos[0];
  const campoHijo = ESQ.modulos[mod].camposHijo[0];
  const d = registro(mod);
  sync(T['AESA.admin'], mod, d, [{ [campoHijo]: 'fila reservada' }]);
  log(como(T['AESA.admin'], { action: 'READ_CHILDREN', moduleName: mod, parentUuid: d.UUID }).payload.length === 1,
      mod + ': el Admin de AESA lee el detalle de su registro');
  log(como(T['ZICSA.admin'], { action: 'READ_CHILDREN', moduleName: mod, parentUuid: d.UUID }).payload.length === 0,
      mod + ': el Admin de ZICSA NO lee el detalle de un registro de AESA');
  log(como(T['AESA.trabajador'], { action: 'READ_CHILDREN', moduleName: mod, parentUuid: d.UUID }).payload.length === 0,
      mod + ': un Trabajador que no ve el registro tampoco ve su detalle');
}
{
  // Un archivo solo lo descarga quien puede ver su registro.
  const modFoto = MODULOS.find(m => (ESQ.modulos[m].archivos || []).length);
  const campo = ESQ.modulos[modFoto].archivos[0];
  const PNG = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const d = registro(modFoto, { [campo]: PNG });
  const r = sync(T['AESA.admin'], modFoto, d);
  const guardado = (como(T['AESA.admin'], { action: 'READ_DB', moduleName: modFoto }).payload || []).find(x => x.UUID === d.UUID);
  const ref = guardado && guardado[campo];
  log(r.status === 'OK' && !!ref, modFoto + ': se guarda un archivo de prueba en el registro de AESA');
  if (ref) {
    log(/^data:image/.test(como(T['AESA.admin'], { action: 'GET_FILES', refs: [ref] }).archivos[ref]),
        modFoto + ': el Admin de AESA descarga el archivo de su registro');
    log(como(T['ZICSA.admin'], { action: 'GET_FILES', refs: [ref] }).archivos[ref] === '',
        modFoto + ': el Admin de ZICSA NO descarga el archivo de AESA aunque tenga su referencia');
    log(como(T['AESA.trabajador'], { action: 'GET_FILES', refs: [ref] }).archivos[ref] === '',
        modFoto + ': un Trabajador sin acceso al registro tampoco descarga su archivo');
  }
}

// =========================================================================
seccion('Personal (01_Usuarios): quién ve a quién');

const personalQueVe = tok => (como(tok, { action: 'READ_DB', moduleName: '01_Usuarios' }).payload || []).map(u => String(u.DNI));
{
  const verA = personalQueVe(T['AESA.admin']);
  const verS = personalQueVe(T['AESA.supervisor']);
  const verT = personalQueVe(T['AESA.trabajador']);
  const verSA = personalQueVe(T.superadmin);
  log(verA.indexOf(DNI['AESA.trabajador']) !== -1 && verA.indexOf(DNI['ZICSA.trabajador']) === -1,
      'El Admin de AESA ve a su personal y no al de ZICSA');
  log(verS.indexOf(DNI['AESA.trabajador']) !== -1 && verS.indexOf(DNI['ZICSA.admin']) === -1,
      'El Supervisor de AESA ve a su personal y no al de ZICSA');
  log(verT.length === 1 && verT[0] === DNI['AESA.trabajador'], 'El Trabajador solo se ve a sí mismo (' + verT.length + ' ficha)');
  log(verSA.indexOf(DNI['AESA.trabajador']) !== -1 && verSA.indexOf(DNI['ZICSA.trabajador']) !== -1,
      'El SuperAdmin ve al personal de las dos contratas');
  log(personalQueVe(T['AESA.admin']).every(d => !como(T['AESA.admin'], { action: 'READ_DB', moduleName: '01_Usuarios' })
        .payload.some(u => u.Password_Hash !== undefined)),
      'El listado de personal nunca incluye el hash de la contraseña');
}
{
  const r = como(T['AESA.supervisor'], { action: 'CREATE_USER', password: PASS,
    datos: { DNI: '69999999', Nombre_Completo: 'Colado', Rol: 'Trabajador' } });
  log(r.status === 'ERROR', 'Un Supervisor no crea cuentas');
  const r2 = como(T['AESA.trabajador'], { action: 'CHANGE_PASSWORD', uuid: DNI['AESA.supervisor'], password: 'Robada2026' });
  log(r2.status === 'ERROR', 'Un Trabajador no cambia la contraseña de otro');
  const r3 = como(T['AESA.admin'], { action: 'CREATE_USER', password: PASS,
    datos: { DNI: '69999998', Nombre_Completo: 'Falso proveedor', Rol: 'SuperAdmin' } });
  log(r3.status === 'ERROR' && /SuperAdmin/.test(r3.msg), 'Un Admin no puede crear un SuperAdmin');
}

// =========================================================================
seccion('Módulo fuera del plan o escondido por el Admin');
{
  const mod = MODULOS[1];
  env.ejecutar(`escribirConfig_('modulos', JSON.stringify({ '${MODULOS[0]}': true })); _MEMO.empresa = null; _MEMO.tablas = {};`);
  log(como(T['AESA.admin'], { action: 'READ_DB', moduleName: mod }).payload.length === 0,
      mod + ': fuera del plan, no se lee ni con rol Admin');
  log(sync(T['AESA.admin'], mod, registro(mod)).status !== 'OK', mod + ': fuera del plan, tampoco se escribe');
  log(como(T.superadmin, { action: 'READ_DB', moduleName: mod }).status === 'OK', mod + ': el SuperAdmin no se ve limitado por el plan');
  env.ejecutar(`escribirConfig_('modulos', ''); _MEMO.empresa = null; _MEMO.tablas = {};`);

  env.ejecutar(`escribirConfig_('config', JSON.stringify({ Modulos_Visibles: { '${mod}': { trabajador: false } } })); _MEMO.empresa = null; _MEMO.tablas = {};`);
  log(como(T['AESA.trabajador'], { action: 'READ_DB', moduleName: mod }).payload.length === 0,
      mod + ': oculto por el Admin para el Trabajador, el servidor también lo niega');
  log(como(T['AESA.admin'], { action: 'READ_DB', moduleName: mod }).status === 'OK',
      mod + ': …y sigue abierto para el Admin');
  env.ejecutar(`escribirConfig_('config', '{}'); _MEMO.empresa = null; _MEMO.tablas = {};`);
}

// =========================================================================
seccion('Cese y sesión');
{
  const tok = T['AESA.trabajador'];
  log(como(tok, { action: 'READ_DB', moduleName: MODULOS[0] }).status === 'OK', 'El Trabajador consulta con normalidad');
  sync(tokRaiz, '01_Usuarios', { DNI: DNI['AESA.trabajador'], Status: 'Cesado' });
  env.ejecutar(`CacheService.getScriptCache().remove('usr_' + '${DNI['AESA.trabajador']}'); _MEMO.tablas = {};`);
  const r = como(tok, { action: 'READ_DB', moduleName: MODULOS[0] });
  log(r.status === 'FORCE_LOGOUT', 'Al cesarlo, su sesión abierta deja de servir (' + r.status + ')');
  log(login(DNI['AESA.trabajador'], PASS).status === 'CESADO', 'Y tampoco puede volver a entrar');
  log(api({ action: 'READ_DB', moduleName: MODULOS[0], userToken: 'x'.repeat(64) }).status === 'INVALID_TOKEN',
      'Un token inventado no lee nada');
  log(api({ action: 'READ_DB', moduleName: MODULOS[0] }).status === 'INVALID_TOKEN', 'Sin token tampoco');
}

// =========================================================================
console.log('\n── Matriz declarada en los subconfigs (lo que el servidor hace cumplir)');
console.log('   módulo'.padEnd(26) + ['admin', 'supervisor', 'trabajador'].map(r => r.padEnd(22)).join(''));
MODULOS.forEach(mod => {
  const celda = rol => {
    const r = matriz(mod, rol);
    const letras = (r.crear ? 'C' : '-') + (r.leer ? 'L' : '-') + (r.editar ? 'E' : '-') + (r.eliminar ? 'B' : '-');
    return (letras + ' ' + (r.alcance || '')).padEnd(22);
  };
  console.log('   ' + mod.padEnd(23) + ['admin', 'supervisor', 'trabajador'].map(celda).join(''));
});
console.log('   C=crear L=leer E=editar B=borrar · alcance: todos | responsable (lo suyo + donde figura) | propios');

console.log('\nRESULTADO: ' + ok + ' correctas, ' + fallos + ' fallidas');
if (fallos) { console.log('\nFallos:'); malos.forEach(m => console.log('  · ' + m)); }
process.exit(fallos ? 1 : 0);
