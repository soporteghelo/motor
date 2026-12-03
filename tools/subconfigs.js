/**
 * tools/subconfigs.js — lectura de los subconfigs (fuente única del esquema)
 * =========================================================================
 * Lo usan los dos generadores de backend:
 *   tools/gen_supabase.js   → SQL de Supabase (tablas, RLS, Storage)
 *   tools/gen_appscript.js  → bloque ESQUEMA de 00_Config/Code.gs
 * Así un módulo nuevo (o un campo nuevo) llega igual a las dos bases.
 * =========================================================================
 */
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const ROOT = path.join(__dirname, '..');

const snake = s => String(s)
  .normalize('NFD').replace(/[̀-ͯ]/g, '')     // quita tildes
  .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();

/** Nombre de tabla desde el módulo: '03_Inspecciones' → 'inspecciones' */
const tabla = mod => snake(String(mod).replace(/^\d+_/, ''));

/**
 * Respaldo para un módulo que NO declara `Config_Modular.Responsables`:
 * campos que, por su nombre, hacen "responsable" a alguien. Un nombre nuevo
 * (Coordinador_DNI…) no entra aquí: por eso cada módulo declara su lista.
 */
const CAMPOS_RESP = ['responsable_dni','supervisor_dni','aprobado_por','moderado_por',
                     'revisado_por','elaborado_por','ejecutante_dni','expositor_dni',
                     'auditor_dni','entregado_por','trabajador_dni','reportado_por'];

const ROLES = ['admin', 'supervisor', 'trabajador'];
const TIPOS_ARCHIVO = ['image', 'image_collection', 'signature', 'file', 'face_photo'];
const ALCANCE_DEFECTO = { admin: 'todos', supervisor: 'responsable', trabajador: 'propios' };

/** Carpetas que pueden tener un subconfig: NN_Nombre/ y la de Configuraciones. */
function carpetasDeModulo() {
  const dirs = fs.readdirSync(ROOT).filter(d => /^\d\d_/.test(d) &&
    fs.statSync(path.join(ROOT, d)).isDirectory());
  dirs.push(path.join('00_Config', '001_Configuraciones'));
  return dirs;
}

/**
 * Ejecuta un subconfig igual que el navegador (un <script> que declara
 * `var SUBCONFIG_X = {...}`) y devuelve el objeto real.
 *
 * Antes se leía con expresiones regulares que dependían de la sangría exacta
 * (`\n\s{2}\}` para cerrar Variables) y del orden de las claves (`type` antes
 * de un objeto anidado): un subconfig escrito con otro formato perdía campos
 * en Sheets y en Postgres sin ningún aviso. Evaluarlo no tiene esas trampas.
 *
 * Un subconfig no debe ejecutar código del navegador al cargarse (solo dentro
 * de sus ganchos, que aquí no se llaman). Si lo hace, se falla con el motivo:
 * saltarse el módulo en silencio dejaría el backend sin su tabla.
 */
function evaluarSubconfig(archivoAbs) {
  const src = fs.readFileSync(archivoAbs, 'utf8')
    .replace(/^﻿/, '')
    .replace(/<\/?script[^>]*>/gi, '');
  const nada = () => {};
  const ctx = {
    console: { log: nada, info: nada, warn: nada, error: nada },
    MOTOR_HOOKS: {}
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  try {
    vm.runInContext(src, ctx, { filename: archivoAbs, timeout: 2000 });
  } catch (e) {
    const err = new Error('No se pudo evaluar ' + path.relative(ROOT, archivoAbs) + ': ' + e.message +
      '\n  Un subconfig solo declara datos; el código del navegador va dentro de sus ganchos.');
    err.subconfig = true;
    throw err;
  }
  const claves = Object.keys(ctx).filter(k => /^SUBCONFIG_/.test(k));
  if (!claves.length) {
    const err = new Error(path.relative(ROOT, archivoAbs) + ' no declara ninguna variable SUBCONFIG_* (debe ser `var`, no const/let).');
    err.subconfig = true;
    throw err;
  }
  return { variable: claves[0], sc: ctx[claves[0]] || {}, ganchos: ctx.MOTOR_HOOKS };
}

/**
 * Responsables de un módulo, con su nombre original. Si el subconfig los
 * declara, esos (solo los que existen como campo); si no, el respaldo por
 * nombre. Es la lista que usan Code.gs (ESQUEMA.responsables), el RLS de
 * Postgres y PERMISOS en el navegador.
 */
function responsablesDe(cm, campos) {
  const nombres = campos.map(c => c.nombre);
  if (Array.isArray(cm.Responsables)) return cm.Responsables.filter(n => nombres.indexOf(n) !== -1);
  return nombres.filter(n => CAMPOS_RESP.indexOf(snake(n)) !== -1);
}

/**
 * @param {{incluirUsuarios?: boolean, todos?: boolean}} [opts]
 *   todos: incluye también 00_Admin y 04_Configuraciones (los usa el validador)
 * @returns {{mods: object[], avisos: string[], omitidos: string[]}}
 *   cada mod: { modulo, tabla, campos[{nombre,tipo,filtro}], child, hijos[{nombre,tipo}],
 *               archivos[{nombre,tipo}], roles{admin|supervisor|trabajador:
 *               {crear,leer,editar,eliminar,alcance}}, responsables[], emailTemplateId,
 *               esUsuarios, archivo, variable, cm, variables, vistas }
 */
function leerSubconfigs(opts) {
  opts = opts || {};
  const mods = [], avisos = [], omitidos = [];

  carpetasDeModulo().forEach(dir => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return;
    const archivo = fs.readdirSync(abs).find(f => /^subconfig_.*\.js\.html$/.test(f));
    if (!archivo) return;

    const { variable, sc, ganchos } = evaluarSubconfig(path.join(abs, archivo));
    const cm = sc.Config_Modular || {};
    const nombre = cm.NombreInterno || path.basename(dir);
    const transversal = /admin|configuraciones/i.test(nombre);   // no son tablas de datos
    if (transversal && !opts.todos) return;
    const esUsuarios = /usuarios/i.test(nombre);
    // En Supabase 01_Usuarios NO genera tabla propia: la tabla de plataforma
    // `usuarios` ya cumple ese papel y además enlaza con Supabase Auth.
    if (esUsuarios && !opts.incluirUsuarios && !opts.todos) {
      omitidos.push(nombre + ' (usa la tabla de plataforma `usuarios`)');
      return;
    }

    // Variables del módulo, en el orden en que se declaran. isFilter marca
    // los campos con su propio control en el panel de filtros: los que se
    // consultan una y otra vez, y por eso los que merecen índice en Postgres
    // (tools/gen_supabase.js, 08_rendimiento).
    const variables = (sc.Variables && typeof sc.Variables === 'object') ? sc.Variables : {};
    const campos = Object.keys(variables)
      .filter(k => variables[k] && typeof variables[k].type === 'string')
      .map(k => ({ nombre: k, tipo: variables[k].type, filtro: variables[k].isFilter === true }));

    // Tabla hija y sus campos
    const child = typeof cm.CHILD_TABLE === 'string' ? cm.CHILD_TABLE : '';
    const hijos = (Array.isArray(cm.Relational_Fields) ? cm.Relational_Fields : [])
      .filter(f => f && typeof f.name === 'string' && typeof f.type === 'string')
      .map(f => ({ nombre: f.name, tipo: f.type }));

    // Campos de archivo: cada uno necesita su ruta en Storage / Drive
    const archivos = campos.filter(c => TIPOS_ARCHIVO.indexOf(c.tipo.toLowerCase()) !== -1);

    if (child && /^child$/i.test(child) && hijos.length) {
      avisos.push(nombre + ': CHILD_TABLE se llama "CHILD" (heredado). La tabla saldrá como ' +
                  tabla(nombre) + '_child; conviene renombrarla en el subconfig.');
    }

    // Matriz de permisos por rol (AdminRole / SupervisorRole / TrabajadorRole).
    // Es la misma fuente que usa PERMISOS en el navegador: el backend la hace
    // cumplir también contra quien llame a la API directamente.
    const roles = {};
    const fuenteRol = { admin: cm.AdminRole, supervisor: cm.SupervisorRole,
                        trabajador: cm.TrabajadorRole || cm.WorkerRole };
    ROLES.forEach(r => {
      const m = fuenteRol[r];
      if (!m || typeof m !== 'object') {
        if (!transversal) avisos.push(nombre + ': sin matriz para el rol ' + r + ' — se asume sin permisos.');
        roles[r] = { crear: false, leer: false, editar: false, eliminar: false, alcance: ALCANCE_DEFECTO[r] };
        return;
      }
      roles[r] = {
        crear: m.canCreate === true, leer: m.canRead === true,
        editar: m.canUpdate === true, eliminar: m.canDelete === true,
        alcance: (typeof m.alcance === 'string' && m.alcance) || ALCANCE_DEFECTO[r]
      };
    });

    mods.push({
      modulo: nombre, tabla: tabla(nombre), campos, child, hijos, archivos, roles,
      responsables: responsablesDe(cm, campos),
      emailTemplateId: typeof cm.EMAIL_TEMPLATE_ID === 'string' ? cm.EMAIL_TEMPLATE_ID : '',
      esUsuarios, transversal,
      archivo: path.join(dir, archivo), variable, cm, variables,
      vistas: (sc.Vistas && typeof sc.Vistas === 'object') ? sc.Vistas : {},
      ganchos: (ganchos && ganchos[nombre]) || {}
    });
  });
  return { mods, avisos, omitidos };
}

/**
 * Responsables en nombre de columna de Postgres, en un orden estable: primero
 * los del respaldo CAMPOS_RESP en su orden (así el SQL de los módulos que ya
 * existían no cambia), después los declarados que no estén en él.
 */
function responsablesSql(m) {
  const cols = m.responsables.map(snake);
  return CAMPOS_RESP.filter(c => cols.indexOf(c) !== -1)
    .concat(cols.filter(c => CAMPOS_RESP.indexOf(c) === -1));
}

module.exports = { ROOT, snake, tabla, CAMPOS_RESP, ROLES, TIPOS_ARCHIVO,
                   carpetasDeModulo, evaluarSubconfig, leerSubconfigs, responsablesSql };
