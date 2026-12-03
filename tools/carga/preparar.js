/**
 * tools/carga/preparar.js — crea las cuentas de prueba y deja usuarios.csv
 *   node preparar.js [cantidad=20]
 *
 * DNI 79000001…, contraseña CARGA_PASSWORD (Carga2026). Reparto: 3 de cada 4
 * son Trabajador y 1 Supervisor, en dos empresas (Contratista A / B) para
 * poder comprobar que nadie ve lo de otra. Si la cuenta ya existe, se reutiliza.
 * Borra el registro de la corrida anterior (resultados/registros.jsonl).
 */
const fs = require('fs');
const C = require('./comun');

(async () => {
  C.comprobarDestino();
  const n = Math.max(1, parseInt(process.argv[2], 10) || 20);
  const token = await C.login(C.ADMIN.dni, C.ADMIN.pass);
  const filas = ['dni,password,rol,empresa'];
  let creadas = 0, existentes = 0;
  for (let i = 1; i <= n; i++) {
    const dni = String(79000000 + i);
    const rol = i % 4 === 0 ? 'Supervisor' : 'Trabajador';
    const empresa = i % 2 ? 'Contratista A' : 'Contratista B';
    const r = await C.api({ action: 'CREATE_USER', password: C.PASSWORD,
      datos: { DNI: dni, Nombre_Completo: 'Usuario Carga ' + i, Rol: rol, Empresa: empresa, Area: 'Pruebas' } }, token);
    if (r.status === 'OK') creadas++;
    else if (/Ya existe/.test(r.msg || '')) existentes++;
    else throw new Error('CREATE_USER ' + dni + ': ' + r.msg);
    filas.push([dni, C.PASSWORD, rol, empresa].join(','));
  }
  fs.writeFileSync(C.ARCH_USUARIOS, filas.join('\n') + '\n');
  fs.rmSync(C.ARCH_REGISTROS, { force: true });
  console.log('✅ ' + n + ' cuentas listas (' + creadas + ' nuevas, ' + existentes + ' ya existían) en ' + C.URL);
})().catch(e => { console.error('❌ ' + e.message); process.exit(1); });
