/**
 * tools/carga/verificar.js — ¿llegó todo, una sola vez, y nadie vio lo ajeno?
 *   node verificar.js
 *
 * Lee resultados/registros.jsonl (lo que los usuarios virtuales enviaron) y lo
 * compara con lo que de verdad hay en el servidor, leído como Admin:
 *   · todo registro confirmado (OK) existe exactamente una vez
 *   · su detalle (filas hijas) tiene las filas enviadas
 *   · registros que llegaron aunque el cliente creyó que fallaron
 *   · rechazos y fugas de alcance que se anotaron durante la corrida
 * Sale con código 1 si encuentra un fallo, para poder usarlo en CI.
 */
const fs = require('fs');
const C = require('./comun');

(async () => {
  C.comprobarDestino();
  if (!fs.existsSync(C.ARCH_REGISTROS)) throw new Error('No hay ' + C.ARCH_REGISTROS + ': ejecuta antes la carga.');
  const lineas = fs.readFileSync(C.ARCH_REGISTROS, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const enviados = lineas.filter(l => l.tipo === 'sync');
  const fugas = lineas.filter(l => l.tipo === 'fuga');
  const token = await C.login(C.ADMIN.dni, C.ADMIN.pass);

  const fallos = [];
  const porModulo = {};
  enviados.forEach(e => { (porModulo[e.modulo] = porModulo[e.modulo] || []).push(e); });

  let confirmados = 0, presentes = 0, llegaronSinAviso = 0;
  for (const modulo of Object.keys(porModulo)) {
    const r = await C.api({ action: 'READ_DB', moduleName: modulo }, token);
    if (r.status !== 'OK') { fallos.push(modulo + ': READ_DB falló — ' + r.msg); continue; }
    const cuenta = {};
    r.payload.forEach(f => { cuenta[f.UUID] = (cuenta[f.UUID] || 0) + 1; });
    for (const e of porModulo[modulo]) {
      const n = cuenta[e.uuid] || 0;
      if (e.estado === 'ok') {
        confirmados++;
        if (n === 0) fallos.push(modulo + ' ' + e.uuid + ': el servidor dijo OK y el registro NO está (dato perdido)');
        else if (n > 1) fallos.push(modulo + ' ' + e.uuid + ': aparece ' + n + ' veces (duplicado)');
        else presentes++;
        if (n && e.hijos) {
          const h = await C.api({ action: 'READ_CHILDREN', moduleName: modulo, uuid: e.uuid }, token);
          const filas = Array.isArray(h.payload) ? h.payload.length : -1;
          if (h.status === 'OK' && filas !== e.hijos) fallos.push(modulo + ' ' + e.uuid + ': detalle con ' + filas + ' filas, se enviaron ' + e.hijos);
        }
      } else if (n > 0) {
        llegaronSinAviso++;   // no es pérdida: la cola reintenta por UUID y no duplica
      }
    }
  }
  fugas.forEach(f => fallos.push('FUGA DE ALCANCE: ' + f.dni + ' vio registros ajenos en ' + f.modulo + ' (' + f.ajenos.join(', ') + ')'));

  const est = {};
  enviados.forEach(e => { est[e.estado] = (est[e.estado] || 0) + 1; });
  const motivos = {};
  enviados.filter(e => e.estado !== 'ok').forEach(e => { motivos[e.msg] = (motivos[e.msg] || 0) + 1; });

  console.log('\n── Verificación de integridad ──────────────────────────');
  console.log('Enviados:           ' + enviados.length + '  (' + Object.entries(est).map(([k, v]) => k + ' ' + v).join(' · ') + ')');
  console.log('Confirmados y en la hoja: ' + presentes + ' de ' + confirmados);
  if (llegaronSinAviso) console.log('Llegaron aunque el cliente vio error: ' + llegaronSinAviso + ' (la cola los reenviaría sin duplicar)');
  if (Object.keys(motivos).length) {
    console.log('Motivos de los no-OK:');
    Object.entries(motivos).sort((a, b) => b[1] - a[1]).forEach(([m, n]) => console.log('  ' + n + ' × ' + m));
  }
  if (fallos.length) {
    console.log('\n❌ ' + fallos.length + ' fallo(s):');
    fallos.slice(0, 40).forEach(f => console.log('  · ' + f));
    process.exit(1);
  }
  console.log('\n✅ Sin pérdidas, sin duplicados, sin fugas de alcance.');
})().catch(e => { console.error('❌ ' + e.message); process.exit(1); });
