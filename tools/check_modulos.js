/**
 * tools/check_modulos.js — validador estático de los subconfigs
 * =========================================================================
 *   npm run modulo:check
 *
 * Revisa cada subconfig contra el resto del proyecto, sin navegador ni red.
 * Atrapa lo que se renderiza "bien" pero está mal: un campo de sección que no
 * existe, un estado de Flujo mal escrito (el menú contaría cero pendientes
 * para siempre), un responsable que no es campo (el supervisor no vería sus
 * registros), un módulo que no está en Code.gs o en el SQL, un icono fuera
 * del subconjunto de la fuente (se vería como texto)...
 *
 *   ✘ error  → algo no funcionará. Sale con código 1 (falla `npm test`).
 *   ⚠ aviso  → convención incumplida o probable descuido. No falla.
 * =========================================================================
 */
const fs   = require('fs');
const path = require('path');
const { ROOT, leerSubconfigs } = require('./subconfigs');

const leer = rel => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (e) { return ''; } };

let ok = 0;
const errores = [], avisos = [];
const error = (mod, msg) => errores.push(mod + ': ' + msg);
const aviso = (mod, msg) => avisos.push(mod + ': ' + msg);

// ── Lo que el resto del proyecto espera ──────────────────────────────────
const INDEX   = leer('00_Config/Index.html');
const ROUTING = leer('00_Config/App_Routing.js.html');
const CODE_GS = leer('00_Config/Code.gs');
const SQL_01  = leer('tools/supabase_01_schema.sql');
const ICONOS  = new Set(leer('web/vendor/iconos.txt').split(/\r?\n/).map(s => s.trim()).filter(Boolean));

const ACENTOS = new Set([...ROUTING.matchAll(/--acc-([a-z]+)-fg/g)].map(m => m[1]));
const bloqueGrupos = (ROUTING.match(/const MENU_GRUPOS = \[([\s\S]*?)\r?\n\];/) || [])[1] || '';
const GRUPOS = new Set([...bloqueGrupos.matchAll(/id:\s*'([a-z]+)'/g)].map(m => m[1]));

let ESQUEMA = null;
try { ESQUEMA = JSON.parse((CODE_GS.match(/const ESQUEMA = (\{[\s\S]*?\n\});/) || [])[1]); } catch (e) { ESQUEMA = null; }

const SISTEMA = ['UUID', 'Creado_En', 'Actualizado_En', 'Creado_Por_DNI', 'creado_en', 'creado_por_dni', 'empresa_registro'];
const OCULTOS = ['Hidden', 'Hidden_UUID'];
const AUTOMATICOS = ['Registrado_Por', 'Fecha_Registro', 'Creado_Por', 'Creado_En', 'Actualizado_En'];
const ARCHIVO = ['Image', 'Image_Collection', 'Signature', 'File', 'Face_Photo'];

let mods;
try {
  mods = leerSubconfigs({ todos: true }).mods;
} catch (e) {
  console.error('  ✘ ' + e.message);
  console.log('\nRESULTADO: 0 correctas, 1 fallidas');
  process.exit(1);
}

// ── Identidad: nombre, variable, carpeta, registro ───────────────────────
const vistos = {}, prefijos = {}, ordenes = {};
mods.forEach(m => {
  const id = m.modulo;
  if (vistos[id]) error(id, 'NombreInterno repetido en ' + vistos[id] + ' y ' + m.archivo + '.');
  vistos[id] = m.archivo;

  const pref = (id.match(/^(\d+)_/) || [])[1];
  if (!pref) error(id, 'NombreInterno debe empezar por un número: "NN_Nombre".');
  else (prefijos[pref] = prefijos[pref] || []).push(id);

  const esperada = 'SUBCONFIG_' + id.toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (m.variable !== esperada) {
    error(id, 'la variable se llama ' + m.variable + ' y debe llamarse ' + esperada +
              ' (PERMISOS y MOTOR_RENDER la buscan por ese nombre).');
  }

  const carpeta = path.dirname(m.archivo).split(path.sep).pop();
  if (/^\d\d_/.test(carpeta) && carpeta !== id) aviso(id, 'la carpeta se llama "' + carpeta + '" y el NombreInterno "' + id + '".');

  const inc = path.basename(m.archivo).replace(/\.html$/, '');
  if (!new RegExp("include\\('[^']*" + inc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'\\)").test(INDEX)) {
    error(id, 'falta la línea <?!= include(\'' + carpeta + '/' + inc + '\'); ?> en 00_Config/Index.html (#module-registry).');
  }
  ok++;
});
Object.keys(prefijos).forEach(p => {
  if (prefijos[p].length > 1) avisos.push('Prefijo ' + p + ' compartido por ' + prefijos[p].join(' y ') + ': usa un número libre para el próximo módulo.');
});

// ── Contenido de cada módulo ─────────────────────────────────────────────
mods.forEach(m => {
  const id = m.modulo, V = m.variables, cm = m.cm, vistas = m.vistas || {};
  const existe = c => Object.prototype.hasOwnProperty.call(V, c) || SISTEMA.indexOf(c) !== -1;
  const nombrarTodos = (lista, donde) => (lista || []).forEach(c => {
    if (typeof c === 'string' && !existe(c)) error(id, donde + ' nombra "' + c + '", que no está en Variables.');
  });

  if (cm.Card_Icon && !ICONOS.has(cm.Card_Icon)) {
    error(id, 'el icono "' + cm.Card_Icon + '" (Card_Icon) no está en la fuente empaquetada: npm run vendor -- -f');
  }

  // Campos de archivo: su _ID y su _Path (regla 11)
  Object.keys(V).forEach(c => {
    if (ARCHIVO.indexOf(V[c].type) === -1) return;
    ['_ID', '_Path'].forEach(suf => {
      if (!V[c + suf]) error(id, 'el campo de archivo "' + c + '" necesita "' + c + suf + '" (type: "Hidden").');
    });
  });

  // Vistas: todo lo que nombra debe existir
  const ganchoCols = (m.ganchos && m.ganchos.columnas) || {};
  ((vistas.Resumen && vistas.Resumen.columnas) || []).forEach(col => {
    const c = typeof col === 'string' ? { campo: col } : (col || {});
    if (c.render) {
      if (typeof ganchoCols[c.render] !== 'function') error(id, 'la columna usa render: "' + c.render + '" y MOTOR_HOOKS["' + id + '"].columnas no lo define.');
    } else if (c.campo && !existe(c.campo)) {
      error(id, 'Vistas.Resumen.columnas nombra "' + c.campo + '", que no está en Variables.');
    }
    if (c.sub && !existe(c.sub)) error(id, 'Vistas.Resumen.columnas usa sub: "' + c.sub + '", que no está en Variables.');
  });
  if (vistas.Resumen && vistas.Resumen.ordenPor && !existe(vistas.Resumen.ordenPor)) {
    error(id, 'Vistas.Resumen.ordenPor "' + vistas.Resumen.ordenPor + '" no está en Variables.');
  }
  const secEd = vistas.Edicion && vistas.Edicion.secciones;
  (secEd || []).forEach((s, i) => nombrarTodos(s.campos, 'Vistas.Edicion.secciones[' + i + ']'));
  ((vistas.Detalle && vistas.Detalle.secciones) || []).forEach((s, i) => nombrarTodos(s.campos, 'Vistas.Detalle.secciones[' + i + ']'));
  nombrarTodos(vistas.Detalle && vistas.Detalle.galeria, 'Vistas.Detalle.galeria');
  nombrarTodos(vistas.Detalle && [].concat(vistas.Detalle.titulo || [], vistas.Detalle.subtitulo || []), 'Vistas.Detalle');

  // Con secciones declaradas, un campo que no figura en ninguna no se puede
  // llenar. Salvo que lo calcule un gancho (Total_*, Riesgo_Maximo…): se
  // reconoce porque el código del gancho lo nombra.
  const fuenteGanchos = (function texto(o, prof) {
    if (!o || prof > 3) return '';
    if (typeof o === 'function') return o.toString();
    if (typeof o !== 'object') return '';
    return Object.keys(o).map(k => texto(o[k], prof + 1)).join('\n');
  })(m.ganchos, 0);
  const loCalculaUnGancho = c => new RegExp('[-."\']' + c + '\\b').test(fuenteGanchos) ||
    // Gemelo de un REF: MOTOR_RENDER.guardar() copia el nombre elegido en X_DNI a X
    (V[c + '_DNI'] && V[c + '_DNI'].type === 'REF');
  if (Array.isArray(secEd)) {
    const enSeccion = new Set([].concat(...secEd.map(s => s.campos || [])));
    Object.keys(V).forEach(c => {
      const def = V[c];
      if (OCULTOS.indexOf(def.type) !== -1 || AUTOMATICOS.indexOf(c) !== -1 || enSeccion.has(c)) return;
      if (loCalculaUnGancho(c)) return;
      if (def.required) error(id, '"' + c + '" es obligatorio y no figura en ninguna sección de Vistas.Edicion: nadie podrá llenarlo.');
      else aviso(id, '"' + c + '" no figura en ninguna sección de Vistas.Edicion: no se puede editar.');
    });
  }

  Object.keys(vistas.Badges || {}).forEach(c => {
    if (!existe(c)) { error(id, 'Vistas.Badges nombra "' + c + '", que no está en Variables.'); return; }
    const acept = V[c] && V[c].acceptedValues;
    if (!Array.isArray(acept)) return;
    Object.keys(vistas.Badges[c]).forEach(v => {
      if (acept.indexOf(v) === -1) aviso(id, 'Vistas.Badges.' + c + ' trae "' + v + '", que no está en sus acceptedValues.');
    });
  });

  if (m.transversal || m.esUsuarios) return;

  // ── Claves de módulo de trabajo ──────────────────────────────────────
  if (Array.isArray(cm.Responsables)) {
    cm.Responsables.forEach(c => {
      if (!V[c]) error(id, 'Responsables nombra "' + c + '", que no está en Variables: ese supervisor no verá sus registros.');
    });
  } else {
    aviso(id, 'no declara Config_Modular.Responsables: el alcance se deduce por nombre de campo (' +
              (m.responsables.join(', ') || 'ninguno') + ').');
  }

  const flujo = cm.Flujo;
  if (flujo) {
    const est = V[flujo.estado];
    if (!est) error(id, 'Flujo.estado "' + flujo.estado + '" no está en Variables.');
    else if (!Array.isArray(est.acceptedValues)) error(id, 'Flujo.estado "' + flujo.estado + '" debe ser un Enum con acceptedValues.');
    else (flujo.abiertos || []).forEach(v => {
      if (est.acceptedValues.indexOf(v) === -1) error(id, 'Flujo.abiertos trae "' + v + '", que no es un valor de ' + flujo.estado + ': el menú nunca lo contaría.');
    });
    if (!Array.isArray(flujo.abiertos) || !flujo.abiertos.length) error(id, 'Flujo.abiertos debe listar al menos un estado.');
    if (flujo.plazo && !V[flujo.plazo]) error(id, 'Flujo.plazo "' + flujo.plazo + '" no está en Variables.');
    else if (flujo.plazo && V[flujo.plazo].type !== 'Date') aviso(id, 'Flujo.plazo "' + flujo.plazo + '" no es un campo Date.');
    const camposCond = cond => Object.keys(cond || {}).reduce((acc, k) =>
      k === '$o' ? acc.concat(...[].concat(cond[k]).map(camposCond)) : acc.concat(k), []);
    camposCond(flujo.vencido).forEach(c => {
      if (!V[c]) error(id, 'Flujo.vencido usa "' + c + '", que no está en Variables.');
    });
  } else {
    const conEstado = Object.keys(V).some(k => /(^|_)(estado|status|situacion)(_|$)/i.test(k) && Array.isArray(V[k].acceptedValues));
    if (conEstado) aviso(id, 'tiene un campo de estado y no declara Config_Modular.Flujo: el menú lateral adivina qué estados siguen abiertos.');
  }

  const menu = cm.Menu;
  if (menu) {
    if (menu.grupo && !GRUPOS.has(menu.grupo)) error(id, 'Menu.grupo "' + menu.grupo + '" no existe. Grupos: ' + [...GRUPOS].join(', ') + '.');
    if (menu.acento && !ACENTOS.has(menu.acento)) error(id, 'Menu.acento "' + menu.acento + '" no existe. Acentos: ' + [...ACENTOS].join(', ') + '.');
    if (menu.icono && !ICONOS.has(menu.icono)) error(id, 'el icono "' + menu.icono + '" (Menu.icono) no está en la fuente empaquetada: npm run vendor -- -f');
    if (menu.orden != null && typeof menu.orden !== 'number') error(id, 'Menu.orden debe ser un número.');
    if (typeof menu.orden === 'number') (ordenes[menu.orden] = ordenes[menu.orden] || []).push(id);
  } else {
    aviso(id, 'no declara Config_Modular.Menu: su tarjeta irá a «Más módulos» con aspecto genérico.');
  }

  if (!cm.DRIVE_FOLDER_NAME) aviso(id, 'falta DRIVE_FOLDER_NAME (regla 4).');
  if (cm.CHILD_TABLE && !m.hijos.length) aviso(id, 'declara CHILD_TABLE "' + cm.CHILD_TABLE + '" sin Relational_Fields.');

  // ── Backend generado al día ──────────────────────────────────────────
  const esq = ESQUEMA && ESQUEMA.modulos && ESQUEMA.modulos[id];
  if (!esq) {
    error(id, 'no está en el ESQUEMA de 00_Config/Code.gs: node tools/gen_appscript.js (y pegar Code.gs en Apps Script).');
  } else {
    const faltan = m.campos.map(c => c.nombre).filter(c => esq.campos.indexOf(c) === -1);
    if (faltan.length) error(id, 'Code.gs no tiene las columnas ' + faltan.join(', ') + ': node tools/gen_appscript.js');
    const hFaltan = m.hijos.map(h => h.nombre).filter(c => c !== 'PARENT_UUID' && (esq.camposHijo || []).indexOf(c) === -1);
    if (hFaltan.length) error(id, 'Code.gs no tiene las columnas de detalle ' + hFaltan.join(', ') + ': node tools/gen_appscript.js');
    if (JSON.stringify(esq.responsables || []) !== JSON.stringify(m.responsables)) {
      error(id, 'los responsables de Code.gs (' + (esq.responsables || []).join(', ') + ') no son los del subconfig: node tools/gen_appscript.js');
    }
  }
  if (SQL_01 && !new RegExp('create table if not exists ' + m.tabla + ' \\(').test(SQL_01)) {
    error(id, 'no está en tools/supabase_01_schema.sql: node tools/gen_supabase.js');
  }
  ok++;
});
Object.keys(ordenes).forEach(o => {
  if (ordenes[o].length > 1) avisos.push('Menu.orden ' + o + ' repetido en ' + ordenes[o].join(' y ') + ': el orden entre ellos lo decide el id.');
});

// ── Usuarios: también al día en Code.gs ──────────────────────────────────
const usr = mods.find(m => m.esUsuarios);
if (usr && ESQUEMA && ESQUEMA.usuarios) {
  const faltan = usr.campos.map(c => c.nombre).filter(c => ESQUEMA.usuarios.campos.indexOf(c) === -1);
  if (faltan.length) error(usr.modulo, 'Code.gs no tiene las columnas ' + faltan.join(', ') + ': node tools/gen_appscript.js');
}

// ── Informe ──────────────────────────────────────────────────────────────
console.log('Subconfigs revisados: ' + mods.length + ' (' + mods.map(m => m.modulo).join(', ') + ')');
if (avisos.length) {
  console.log('\nAvisos (no fallan):');
  avisos.forEach(a => console.log('  ⚠ ' + a));
}
if (errores.length) {
  console.log('\nErrores:');
  errores.forEach(e => console.log('  ✘ ' + e));
}
console.log(`\nRESULTADO: ${ok} correctas, ${errores.length} fallidas`);
process.exit(errores.length ? 1 : 0);
