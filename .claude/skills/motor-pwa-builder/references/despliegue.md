# Metodología de desarrollo, despliegue y actualización por aire

Cómo se trabaja en MOTOR de principio a fin: del cambio en el código al
teléfono del trabajador. Complementa `CLAUDE.md` (la fuente de verdad sobre la
arquitectura); aquí está el **orden de las cosas** y lo que ya costó aprenderlo.

---

## 1. Los cuatro destinos y qué los actualiza

La misma app llega a la gente por cuatro sitios. Saber cuál toca un cambio es
lo primero.

| Destino | Qué es | Cómo se actualiza | Automático |
|---|---|---|---|
| **Servidor Apps Script** | `00_Config/Code.gs` en el proyecto de Apps Script (Sheets + Drive) | Pegar `Code.gs` y **publicar versión nueva** en la implementación existente | No: a mano |
| **App en Apps Script** | `PROD_INDEX.html` pegado como `Index.html`, servido en la URL `/exec` | Pegar `PROD_INDEX.html` y publicar versión nueva | No: a mano |
| **App web (Vercel)** | `dist/` | `git push` (si el proyecto está enlazado) o la skill `deploy-to-vercel` | Sí, con el push |
| **App instalada (APK)** | `dist/` dentro del APK + bundles por aire | `npm run deploy` (OTA). APK nuevo solo para cambios nativos | Sí, por OTA |

El **servidor es uno solo** para todos: el APK y la web hablan con `Code.gs`
por `doPost`. `PROD_INDEX.html` solo importa a quien abre la URL `/exec` en un
navegador; si nadie entra por ahí, puede quedarse atrás sin romper nada.

| Qué cambias | Code.gs | PROD_INDEX | Vercel / OTA | APK nuevo |
|---|---|---|---|---|
| Vista, campo, gancho, PDF, filtro, texto | Si cambia `Variables` o roles | Sí | **Sí** | No |
| Módulo nuevo | **Sí, primero** | Sí | **Sí, después** | No |
| Lógica del servidor (`Code.gs`) | Sí | No | No | No |
| RLS / SQL (Supabase) | — | — | No (es servidor) | No |
| Plugin nativo, permiso Android, icono, nombre | No | No | No | **Sí** |
| `OTA_Updater` (el propio actualizador) | No | No | Sí, pero ver §6 | **A veces** |

---

## 2. Ciclo de un cambio

1. **Entender antes de tocar.** Leer `CLAUDE.md` y la skill que toque
   (builder, runtime, design). Buscar si ya existe la función: casi todo está
   en `PWA_SKILLS`, `MOTOR_RENDER`, `DataService`, `PERMISOS`.
2. **Cambiar lo mínimo.** Un módulo es su subconfig; lo compartido va en
   `00_Config/`. Nunca editar a mano `dist/`, `PROD_INDEX.html` ni
   `LOCAL_PREVIEW.html`.
3. **Regenerar lo derivado** si cambió un subconfig:
   `node tools/gen_appscript.js && node tools/gen_supabase.js`.
   Si usaste un icono nuevo: `npm run vendor -- -f`.
4. **Compilar:** `node generate_preview.js` (PROD_INDEX + LOCAL_PREVIEW) y
   `npm run build` (dist/).
5. **Probar** (§3). Una prueba nueva para cada fallo corregido, y comprobar
   que **falla con el código anterior** antes de darla por buena.
6. **Documentar** en `CLAUDE.md` y en la skill afectada lo que no sea obvio
   (por qué, no solo qué).
7. **Publicar** (§4), en el orden correcto.
8. **Verificar en el destino real** (§5): el teléfono, la URL. Una prueba en
   verde no es lo mismo que funcionar en el dispositivo (§6).

**Archivos con CRLF.** Varios archivos del repo usan saltos `\r\n`. Una
sustitución por script que busque `\n` falla sin cambiar nada: normalizar a
`\n`, editar y restaurar `\r\n` al escribir. La herramienta Edit no tiene este
problema.

---

## 3. Pruebas

Instalar una vez las dependencias de las suites (las tres en el **mismo**
comando, o la segunda borra la primera):

```bash
npm i --no-save @electric-sql/pglite@0.2.17 jsdom@24.1.3 fake-indexeddb@6.0.0
```

| Suite | Cuándo ejecutarla |
|---|---|
| `npm run modulo:check` | Siempre. Primer paso de `npm test` |
| `npm run test:render` | Cambios en vistas, `MOTOR_RENDER`, subconfigs |
| `npm run test:sync` | Cola sin conexión, `Offline_Engine`, `DataProvider` |
| `npm run test:informes` | PDF: visor, archivo, borrado, envío |
| `npm run test:ota` | `OTA_Updater`, build, CSP, iconos empaquetados |
| `npm run test:version` | Versión en el perfil, botón de sincronizar y OTA sobre el bundle real |
| `npm run test:appscript` | `Code.gs` (sobre un Sheets simulado) |
| `npm run test:roles` | Matrices de rol, alcance y aislamiento por contrata, en **todos** los módulos. Tras tocar una matriz, `Responsables`, `puedeLeer_`/`puedeEscribir_` o añadir un módulo |
| `npm run test:permisos` / `test:consentimiento` / `test:rostro` | Lo suyo |
| `npm run test:rls` | Matrices de rol, `gen_supabase.js`, SQL |
| `npm test` | Todo. `test:seed` y `test:empresas` fallan sin `Seed_Demo.gs` (no está en el repo): no es el código |

**Pruebas que simulan el mundo real** (más lentas, antes de una entrega):

- `tools/carga/` — Artillery + Playwright: 240 usuarios contra el servidor y
  30 navegadores reales guardando a la vez; `verificar.js` busca perdidos y
  duplicados. `sin_conexion.js` recorre una jornada sin señal en un navegador
  real. Ver su `README.md`.
- Corren contra el **emulador** `tools/appscript_local.js` (Code.gs real sobre
  Sheets en memoria). **Nunca contra la hoja de un cliente**: se niegan sin
  `CARGA_REAL=1`.

**Una simulación vale lo que se parece al dispositivo.** `test:version` monta
el bundle real en jsdom con un plugin `CapacitorUpdater` falso que responde
como el de verdad (`{ id: 'builtin', version: '1.0.0' }`) y hace que `fetch` a
GitHub falle como en el WebView. Las primeras versiones de la prueba no lo
hacían y pasaban en verde mientras el teléfono fallaba (§6).

---

## 4. Publicar

### 4.1 Orden obligatorio

1. **Servidor primero** (si cambió `Code.gs`): pegar y publicar versión. La
   primera petición con sesión crea pestañas, columnas y carpetas que falten
   (`migrarSiHaceFalta_`).
2. **Después la app** (OTA / Vercel / PROD_INDEX). Al revés, la app pide un
   módulo que el servidor no conoce: «Módulo desconocido en el backend» y lo
   guardado se queda en la cola hasta que llegue el servidor.

### 4.2 Git

```bash
git add -A                      # revisar antes qué entra: nada de .env, usuarios.csv, resultados/, *.log
git commit -F mensaje.txt       # mensaje en un archivo: en PowerShell las comillas del -m se rompen
git push origin master
```

El repositorio es **público** (lo exige la OTA, §7): nada de secretos.
`.gitignore` ya excluye `node_modules/`, `tools/carga/usuarios.csv`,
`tools/carga/resultados/` y `tools/carga/*.log`.

### 4.3 Apps Script (servidor y, si se usa, la app en `/exec`)

1. Abrir el proyecto de Apps Script.
2. `Code.gs` ← copiar entero `00_Config/Code.gs`.
3. `Index.html` (se llama exactamente `Index`: `doGet` hace
   `createTemplateFromFile('Index')`) ← copiar entero `PROD_INDEX.html`.
4. Guardar.
5. **Implementar → Gestionar implementaciones → lápiz → Versión: Nueva versión
   → Implementar.** Editar la implementación existente conserva la URL
   `/exec`; «Nueva implementación» crea otra URL y las apps instaladas
   seguirían apuntando a la vieja.

Guardar sin publicar versión no cambia nada para los usuarios.

### 4.4 Vercel

`git push` si el proyecto está enlazado; si no, la skill `deploy-to-vercel`
(vista previa por defecto, producción solo si se pide). `npm test` en verde
antes.

### 4.5 Actualización por aire (app instalada)

```bash
npm run ota:dry       # empaqueta y calcula el hash, no sube nada
npm run deploy        # build + ota:publish (sube bundle-<versión>.zip y mueve latest.json)
```

`ota_publish.js` vuelve a descargar lo publicado y compara el SHA-256: si dice
«✅ Publicado», el paquete está íntegro en la URL pública. Opciones:
`--min-nativa=1.6.0` (el bundle exige un APK mínimo: los anteriores avisan de
reinstalar en vez de quedarse en blanco), `--notas="…"`, `--supabase`.

La versión es `<version de package.json>-<buildId>` y es **determinista**: el
mismo código da la misma versión. Si `deploy` publica la misma versión que ya
está, no cambió nada que llegue al teléfono.

### 4.6 APK

```bash
npm run apk                 # APK de depuración → .apk/MOTOR-SSOMA-<versión>-debug.apk
npm run apk -- --release    # firmado para entregar (android/keystore.properties)
```

Comprobar que el APK lleva lo esperado antes de repartirlo:

```bash
unzip -p .apk/<archivo>.apk assets/public/index.html | grep -o '"OTA_VERSION":"[^"]*"'
```

Instalar: `adb install -r <apk>` por USB, o enviar el `.apk` (WhatsApp/Drive)
y abrirlo en el teléfono (pide permitir orígenes desconocidos). Se instala
encima y conserva datos y sesión **si la firma coincide**: un APK de depuración
no se instala sobre uno firmado con tu clave, ni al revés.

---

## 5. Verificar en el dispositivo

Tras una OTA, en el teléfono:

1. **«Ver mi perfil» → «Versión de la app».** Muestra la versión en uso y su
   origen: «Incluida en el APK instalado» o «✓ Recibida por actualización por
   aire».
2. **Buscar actualización** (o el botón de sincronizar del encabezado, que
   además ofrece «Actualizar ahora»). Respuestas posibles: al día · descargada,
   se aplica al reabrir · exige reinstalar · no se pudo comprobar (señal).
3. Cerrar la app del todo y reabrir: la versión debe ser la publicada y el
   origen «por aire».

Si un cambio no se ve: comparar la versión del perfil con la de `latest.json`
(`https://github.com/<usuario>/<repo>/releases/download/ota/latest.json`).

Depurar el WebView del teléfono: USB + depuración activada →
`chrome://inspect` en el PC → consola de la app (los mensajes `[OTA] …`).

---

## 6. Lecciones (fallos reales que ya pasaron)

Cada uno tuvo su prueba después. No repetirlos.

1. **`const` no está en `window`.** `AppState` y `PWA_SKILLS` se declaran con
   `const`: `window.AppState` es `undefined`. `OTA_Updater` leía
   `window.AppState.OTA.URL`, el build va sin `OTA_URL`, y **ningún APK hasta
   `1.5.0-deeb7f0294` buscó actualizaciones nunca**. Usar
   `typeof AppState !== 'undefined'`. (Queda un caso igual en
   `Offline_Engine.js.html`: el refresco cada 2 min con
   `window.AppState?.activeModule` nunca se ejecuta.)
2. **`fetch` a GitHub desde el WebView no funciona.** La CSP no permite
   `github.com` en `connect-src` y `release-assets.githubusercontent.com` no
   manda CORS: «Failed to fetch». `latest.json` se lee con `CapacitorHttp`
   (nativo, viene en el núcleo de Capacitor 8 y se registra siempre). No
   «arreglarlo» añadiendo GitHub a la CSP: el CORS seguiría bloqueando.
3. **El bundle del APK se describe con el versionName de Android.** El plugin
   devuelve `{ id: 'builtin', version: '1.0.0' }`; la versión real del código
   es `OTA_VERSION` del build (`versionEnUso`).
4. **Un actualizador roto no se arregla por aire.** Si el fallo está en el
   camino que descarga las actualizaciones, la corrección no puede llegar por
   ese camino: hace falta instalar un APK nuevo **una vez**. Antes de publicar
   un cambio en `OTA_Updater`, probarlo en un teléfono con el APK.
5. **Nunca recargar en caliente sin que la persona lo pida.** OTA se activa con
   `next()` (al reabrir). `set()` solo desde «Actualizar ahora», y nunca con
   una Edición abierta: borraría lo escrito, quizá sin señal.
6. **El emulador y jsdom no son el teléfono.** Antes de dar por cerrada una
   función de la app instalada, verla funcionar en un dispositivo (§5).
7. **`navigator.onLine` miente dentro del APK** (siempre `true`). Fallo de red
   = transitorio, no rechazo. Ver «Cola sin conexión» en `CLAUDE.md`.

---

## 7. Configurar la OTA desde cero (otro proyecto o repositorio)

1. **Repositorio público en GitHub** (el teléfono descarga sin sesión) con
   remoto `origin`, o `OTA_GITHUB_REPO=usuario/repo` en el entorno.
2. **`gh auth login`** en la máquina que publica (o `GH_TOKEN` en CI). Quien
   puede publicar ejecuta código en los teléfonos de la empresa: solo quien
   tenga escritura en el repo.
3. **`AppState.OTA.URL`** en `Global_Config.js.html` =
   `https://github.com/<usuario>/<repo>/releases/download/ota`. Debe coincidir
   con el repo donde publica `ota_publish.js`; `npm run test:ota` lo comprueba.
4. **`capacitor.config.json`** → `plugins.CapacitorUpdater`: `autoUpdate:
   false`, `updateUrl`, `statsUrl` y `channelUrl` vacíos (sin nube de Capgo ni
   telemetría), `appReadyTimeout` (si la app no llama a `notifyAppReady()` en
   ese tiempo, el plugin vuelve al bundle anterior).
5. **Primer APK** con `npm run apk` e instalarlo a mano. Desde ahí, todo por
   `npm run deploy`. El primer `ota:publish` crea la publicación fija `ota`.
6. **Probar el circuito completo** con un cambio pequeño y visible (como el
   origen en la tarjeta de versión) antes de confiar en él.

Alternativa sin GitHub: `npm run ota:publish -- --supabase` con el bucket de
`tools/supabase_09_ota.sql`.

---

## 8. Lista de comprobación antes de entregar

- [ ] `npm run modulo:check` y las suites del área tocada en verde.
- [ ] Prueba nueva para el fallo corregido, vista fallar con el código anterior.
- [ ] `node generate_preview.js` y `npm run build` ejecutados.
- [ ] `CLAUDE.md` / skill actualizados si hay algo no obvio.
- [ ] Commit sin secretos ni artefactos; push.
- [ ] `Code.gs` publicado en Apps Script **antes** que la app, si cambió.
- [ ] `npm run deploy` con «✅ Publicado»; `PROD_INDEX.html` pegado si se usa `/exec`.
- [ ] APK nuevo solo si hubo cambio nativo o en el actualizador; contenido verificado.
- [ ] Versión y origen comprobados en un teléfono real.
- [ ] Usuario demo (`USUARIO_DEMO` en `Code.gs`) en `activo: false` antes de entregar a un cliente: su contraseña está en el repositorio público.
