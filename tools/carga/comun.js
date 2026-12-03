/**
 * tools/carga/comun.js — piezas compartidas de las pruebas de carga
 * =========================================================================
 * Destino: CARGA_URL (por defecto el Apps Script simulado de
 * tools/appscript_local.js, en http://127.0.0.1:4601/exec).
 *
 * Contra un Apps Script REAL hay que pedirlo a propósito: CARGA_REAL=1.
 * Estas pruebas CREAN cuentas y registros; nunca contra la hoja de un cliente.
 * =========================================================================
 */
const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const MOTOR = path.join(DIR, '..', '..');
const URL_LOCAL = 'http://127.0.0.1:4601/exec';
const URL = String(process.env.CARGA_URL || URL_LOCAL).trim();

function comprobarDestino() {
  const real = /script\.google(usercontent)?\.com/.test(URL);
  if (real && process.env.CARGA_REAL !== '1') {
    console.error('✋ CARGA_URL apunta a un Apps Script real (' + URL + ').\n' +
      '   Estas pruebas crean cuentas y registros. Usa un proyecto de PRUEBAS y\n' +
      '   repite con CARGA_REAL=1 si de verdad es lo que quieres.');
    process.exit(2);
  }
  return URL;
}

const ARCH_USUARIOS  = path.join(DIR, 'usuarios.csv');
const ARCH_REGISTROS = path.join(DIR, 'resultados', 'registros.jsonl');
const PASSWORD = process.env.CARGA_PASSWORD || 'Carga2026';

// Admin con el que se preparan cuentas y se verifica al final. En el
// emulador existe el administrador inicial de CONFIG.ADMIN_INICIAL.
const ADMIN = {
  dni:  process.env.CARGA_ADMIN_DNI  || '00000000',
  pass: process.env.CARGA_ADMIN_PASS || 'Cambiar2026'
};

/** Una llamada a la API, igual que AppsScriptProvider._call (text/plain, sin preflight). */
async function api(cuerpo, token) {
  const t0 = Date.now();
  const res = await fetch(URL, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ userToken: token || null }, cuerpo))
  });
  const txt = await res.text();
  let r;
  try { r = JSON.parse(txt); }
  catch (e) { r = { status: 'ERROR', msg: 'Respuesta no JSON (HTTP ' + res.status + '): ' + txt.slice(0, 120), transitorio: true }; }
  r._ms = Date.now() - t0;
  return r;
}

async function login(dni, pass) {
  const r = await api({ action: 'LOGIN_AUTH', userDNI: dni, password: pass });
  if (r.status !== 'OK') throw new Error('Login ' + dni + ': ' + (r.msg || r.status));
  return r.userData.SessionToken;
}

// ── Esquema: se lee de los subconfigs, igual que los generadores ────────────
let _mods = null;
function modulos() {
  if (!_mods) _mods = require(path.join(MOTOR, 'tools', 'subconfigs.js')).leerSubconfigs().mods;
  return _mods;
}

/** Módulos de trabajo donde el rol puede crear (sin 01_Usuarios). */
function modulosQueCrea(rol) {
  return modulos().filter(m => !m.esUsuarios && !m.transversal && m.roles[rol] && m.roles[rol].crear);
}

const uuid = () => crypto.randomUUID();
const hoy = () => new Date().toISOString().slice(0, 10);

/**
 * Un registro válido para el módulo, con un sello que permite reconocerlo
 * después. Los archivos (fotos, firmas) se dejan vacíos: lo que se mide
 * aquí es la concurrencia del servidor, no subir a Drive.
 */
function registroDe(m, dni, sello) {
  const p = { UUID: uuid() };
  const vars = m.variables || {};
  m.campos.forEach(c => {
    const v = vars[c.nombre] || {};
    const t = c.tipo.toLowerCase();
    if (t === 'hidden_uuid' || t === 'hidden' || t === 'password') return;
    if (/aprob/i.test(c.nombre)) return;   // nadie aprueba lo que él mismo solicita (PETAR)
    if (m.archivos.some(a => a.nombre === c.nombre)) return;
    if (t === 'date') p[c.nombre] = hoy();
    else if (t === 'enum') p[c.nombre] = (v.acceptedValues || ['Otro'])[0];
    else if (t === 'ref') p[c.nombre] = dni;
    else if (/dni/i.test(c.nombre)) p[c.nombre] = dni;
    else if (v.control === 'number' || t === 'number') p[c.nombre] = 1;
    else if (/hora/i.test(c.nombre)) p[c.nombre] = '08:00';
    else p[c.nombre] = 'carga ' + sello;
  });
  const hijos = (m.child && m.hijos.length) ? [1, 2, 3].map(n => {
    const h = {};
    m.hijos.forEach(f => { h[f.nombre] = f.tipo === 'number' ? n : (f.tipo === 'date' ? hoy() : 'fila ' + n + ' ' + sello); });
    return h;
  }) : null;
  return { payload: p, hijos };
}

function apuntar(obj) {
  fs.mkdirSync(path.dirname(ARCH_REGISTROS), { recursive: true });
  fs.appendFileSync(ARCH_REGISTROS, JSON.stringify(obj) + '\n');
}

module.exports = { URL, URL_LOCAL, DIR, MOTOR, comprobarDestino, api, login, modulos, modulosQueCrea,
                   registroDe, apuntar, ARCH_USUARIOS, ARCH_REGISTROS, PASSWORD, ADMIN, uuid };
