# Pruebas de carga: varios usuarios a la vez

[Artillery](https://github.com/artilleryio/artillery) con su motor de Playwright.
Sus dependencias viven aquí, aparte de las de la app (`npm install` dentro de
esta carpeta, una vez).

| Prueba | Qué hace | Qué detecta |
|---|---|---|
| `servidor.yml` | 240 usuarios virtuales en 90 s, sin navegador: página del Resumen, KPIs y subida de un registro (con su detalle), 4 veces cada uno | Tiempos bajo carga, rechazos, «Servidor ocupado», un Trabajador que ve registros ajenos |
| `navegador.yml` | 30 navegadores reales con la app de `dist/`: acceso → tarjeta del módulo → Nuevo → formulario + fila de detalle → Guardar → espera a que la cola lo suba | Errores de JavaScript, diálogos inesperados, guardados que no llegan (con captura y diagnóstico) |
| `sin_conexion.js` | Un navegador recorre la jornada sin señal: guardar, cerrar y reabrir, sesión caducada, modo APK (`navigator.onLine` miente), vuelta de la red y edición sin red. Arranca solo su emulador y su servidor (`npm run sin-conexion`, tras `npm run build`) | Cola que no sube sola, registros bloqueados por falta de señal, pérdidas al editar sin red, no poder reentrar sin red |
| `verificar.js` | Lee como Admin lo que hay en el servidor y lo compara con lo enviado | Registros perdidos, duplicados, detalle incompleto |

## Uso (contra el emulador, sin tocar Drive)

```bash
# terminal 1 — Code.gs real sobre un Sheets en memoria
node ../appscript_local.js
# terminal 2 — la app (antes: npm run build en la raíz)
node servir.js
# terminal 3
node preparar.js 20        # 20 cuentas 79000001… (Carga2026), dos empresas
npm run servidor
npm run navegador          # CARGA_MODULO=04_Actos_Condiciones para otro módulo
npm run verificar          # código 1 si algo falló
```

Resultados en `resultados/`: `registros.jsonl` (cada envío, error y diálogo),
`capturas/` (pantalla de cada fallo) y los `.json` de Artillery
(`npx artillery report resultados/servidor.json` da un HTML).

## Contra un Apps Script de verdad

```bash
CARGA_URL=https://script.google.com/macros/s/<ID>/exec CARGA_REAL=1 \
CARGA_ADMIN_DNI=... CARGA_ADMIN_PASS=... node preparar.js 20
```

Solo contra un proyecto **de pruebas**: crea cuentas y registros. Sin
`CARGA_REAL=1` se niega. Ahí sí aparecen los límites que el emulador no tiene
(Apps Script ejecuta en paralelo, con cuota de ejecuciones simultáneas; el
emulador atiende una petición cada vez): espera `transitorio` en los
resultados y tiempos de segundos, no de milisegundos. El navegador usa
igualmente `CARGA_URL`: desvía a ella las llamadas de la app.
