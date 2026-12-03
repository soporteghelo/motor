---
name: motor-pwa-builder
description: Construye, prueba y despliega MOTOR PWA. Un módulo es UN archivo subconfig que describe datos y vistas; MOTOR_RENDER dibuja Resumen, Edición y Detalle a partir de él. Úsala al crear un módulo, agregar o cambiar campos, columnas, secciones, distintivos de estado, tablas hijas, permisos o registro, y también para la metodología de desarrollo y despliegue — pruebas, commit, Apps Script (Code.gs, PROD_INDEX), Vercel, actualización por aire (OTA), APK — o al configurar la OTA en otro proyecto.
---

# Motor PWA: constructor de módulos

Lee `../../../CLAUDE.md` antes de empezar. La referencia de las tres vistas generadas está en `references/renderizador.md`.
**Cómo se desarrolla, se prueba y se publica** (Apps Script, Vercel, OTA, APK, configuración de la OTA y fallos ya vividos): `references/despliegue.md`. Léelo antes de publicar cualquier cosa.

## Regla número uno

**Un módulo es un solo archivo: su `subconfig`.** No se escribe HTML por módulo.
`00_Config/Motor_Render.js.html` (`MOTOR_RENDER`) construye Resumen, Edición y
Detalle leyendo `Variables` (qué datos hay) y `Vistas` (cómo se ven).

Antes, cada módulo repetía ~830 líneas de HTML que describían por segunda vez
los mismos campos. Agregar un campo obligaba a tocar cuatro archivos y era
fácil olvidar uno: así nacieron bugs como el detalle de la tabla hija, que
cuatro módulos leían de una propiedad que nadie llenaba y siempre salía vacío.

## Crear un módulo nuevo

1. **Un comando.** Elige un prefijo numérico libre (el 04 ya está repetido):
   ```bash
   npm run modulo:nuevo -- 12_MiModulo "Mi Módulo"
   ```
   Crea `12_MiModulo/subconfig_12_MiModulo.js.html` desde una plantilla con
   todas las claves, añade su `include` en `#module-registry` de
   `00_Config/Index.html`, regenera Code.gs (ESQUEMA) y el SQL, rehace la
   fuente de iconos si hace falta, pasa el validador y genera PROD_INDEX.html.
   No hace falta tocar el menú, el panel ni el router.
2. **Ajusta el subconfig** (`Variables`, `Vistas`, `Menu`, `Flujo`,
   `Responsables`, roles; ver plantilla abajo). Tras cambiar `Variables` o
   `Responsables`: `node tools/gen_appscript.js && node tools/gen_supabase.js`.
3. **Valida:** `npm run modulo:check`. Atrapa lo que se dibuja «bien» pero
   está mal: un estado de `Flujo` mal escrito, un responsable que no es campo,
   un campo obligatorio fuera de las secciones, un icono fuera de la fuente,
   Code.gs sin regenerar.
4. **Compilar y probar.** `node generate_preview.js` y `npm test` (las pruebas
   cuentan los módulos del disco: uno nuevo no rompe ninguna y su Resumen,
   Edición y Detalle se recorren solos).
5. **Desplegar, en este orden** (detalle en `references/despliegue.md`):
   1. Servidor: pegar `Code.gs` en Apps Script y publicar **versión nueva** en
      la implementación existente; la pestaña se crea sola en la primera
      petición. En Supabase, aplicar el SQL.
   2. App: commit + push (Vercel) y `npm run deploy` (OTA: llega a la app
      instalada sin reinstalar). `PROD_INDEX.html` como `Index.html` si se
      usa la URL `/exec`.
   3. Si la empresa tiene plan, activar el módulo en 00_Admin.
   Al revés (app antes que servidor) el módulo responde «Módulo desconocido
   en el backend» y lo guardado espera en la cola. Un módulo nuevo **no**
   necesita APK nuevo salvo que use algo nativo.

## Plantilla de subconfig

```javascript
var SUBCONFIG_11_MIMODULO = {
  Config_Modular: {
    NombreInterno:     "11_MiModulo",
    Titulo:            "Mi Módulo",        // nombre visible (menú, panel, cabeceras)
    Card_Icon:         "widgets",          // Material Symbols
    Card_Image:        "Foto",             // columna con miniatura en la tarjeta móvil
    DRIVE_FOLDER_NAME: "11_MiModulo_DB",
    PARENT_TABLE:      "MAIN",
    CHILD_TABLE:       "ITEMS",            // "" si no hay detalle
    RELATIONAL_KEY:    "PARENT_UUID",
    Relational_Fields: [                   // columnas de la tabla hija
      { name: "Item",   label: "Ítem",   type: "text",   colSpan: "md:col-span-5" },
      { name: "Cumple", label: "Cumple", type: "select", options: ["Sí", "No"] }
    ],

    // Panel y menú lateral: grupo (campo | riesgos | gestion | otros), orden de
    // uso diario (los 4 primeros van a la vista del menú lateral), subtítulo,
    // icono y acento (los --acc-* de renderMenu). Sin Menu: «Más módulos».
    Menu: { grupo: "campo", titulo: "Mi Módulo", sub: "Para qué sirve",
            icono: "widgets", acento: "blue", orden: 60 },
    Busqueda: "Buscar por área, responsable...",
    // Pendientes y vencidos del menú lateral. abiertos = los estados que
    // siguen vivos; plazo = la fecha que vence (o vencido: { ...cond }).
    // Sin Flujo se adivina por el nombre del estado, y se equivoca.
    Flujo: { estado: "Estado", abiertos: ["Abierto"], plazo: "Fecha" },
    // Campos con el DNI de quien también ve el registro (alcance
    // "responsable"). La misma lista para Code.gs, el RLS y el navegador.
    Responsables: ["Responsable_DNI"],

    AdminRole:      { canCreate: true,  canRead: true, canUpdate: true,  canDelete: true,  alcance: "todos" },
    SupervisorRole: { canCreate: true,  canRead: true, canUpdate: true,  canDelete: false, alcance: "responsable" },
    TrabajadorRole: { canCreate: true,  canRead: true, canUpdate: false, canDelete: false, alcance: "propios" }
  },

  Variables: {
    "UUID":        { type: "Hidden_UUID", required: true },
    "Fecha":       { type: "Date", required: true,  isFilter: true,  label: "Fecha" },
    "Area":        { type: "Enum", required: true,  isFilter: true,  label: "Área",
                     acceptedValues: ["Mina", "Planta"], allowOtherValues: true },
    "Responsable_DNI": { type: "REF", required: false, label: "Responsable",
                         relationalDataOrigin: "01_Usuarios" },
    "Descripcion": { type: "Text", required: true,  isFilter: false, label: "Descripción" },
    "Estado":      { type: "Enum", required: true,  isFilter: true,  label: "Estado",
                     acceptedValues: ["Abierto", "Cerrado"] },
    "Foto":        { type: "Image_Collection", required: false, label: "Evidencia" },
    "Foto_ID":     { type: "Hidden" },
    "Foto_Path":   { type: "Hidden" }
  },

  Vistas: {
    Subtitulo: "Para qué sirve este módulo",
    Resumen: {
      etiquetaCrear: "Registrar", ordenPor: "Fecha",
      columnas: [
        { campo: "Fecha" },
        { campo: "Area", sub: "Responsable_DNI", etiqueta: "Área / Responsable" },
        { campo: "Estado", tipo: "badge" }
      ],
      vacio: { icono: "widgets", titulo: "Sin registros",
               mensaje: "Por qué conviene registrar el primero.", accion: "Registrar" }
    },
    Edicion: {
      tituloNuevo: "Registrar", tituloEditar: "Editar",
      secciones: [
        { titulo: "Datos", icono: "event", campos: ["Fecha", "Area", "Responsable_DNI"] },
        { titulo: "Detalle", icono: "edit_note", campos: ["Descripcion", "Estado"] },
        { titulo: "Evidencia", icono: "photo_camera", campos: ["Foto"] }
      ]
    },
    Detalle: {
      titulo: "Area", subtitulo: ["Fecha"],
      secciones: [
        { titulo: "Datos", campos: ["Fecha", "Area", "Responsable_DNI", "Estado"] },
        { titulo: "Descripción", campos: ["Descripcion"] }
      ]
    },
    Hijos: { titulo: "Ítems", icono: "checklist",
             vacio: "Agrega los ítems.", vacioDetalle: "Sin ítems registrados." },
    Badges: {
      Estado: { "Abierto": { tono: "warn", icono: "schedule" },
                "Cerrado": { tono: "ok",   icono: "task_alt" } }
    }
  }
};
```

`Vistas` es **opcional**: sin él el motor deduce columnas (los campos con
`isFilter`), secciones y detalle a partir de `Variables`. Se escribe para
afinar el orden, los grupos y los colores de estado.

## Qué deduce el motor y qué no

| Decide el motor | Lo declaras tú |
|---|---|
| Control de cada campo según `type` y nombre (fecha, hora, número, párrafo, lista, firma, archivo) | `control:` en la variable si quieres otro |
| Asterisco de obligatorio y validación de guardado | `required: true` en la variable |
| Filtros, búsqueda, orden, tarjetas móviles, esqueleto y estado vacío | Textos del estado vacío en `Vistas.Resumen.vacio` |
| Alcance por rol antes de pintar, botones por permiso | La matriz de roles en `Config_Modular` |
| Tabla hija: alta, precarga al editar y lista en el Detalle | Columnas en `Relational_Fields`, textos en `Vistas.Hijos` |
| Subida de archivos, galerías y firmas | Nada |
| PDF del registro: visor dentro de la app, archivo automático en Drive/Storage con cada cambio, borrado al eliminar el registro y envío por WhatsApp | Nada |

Campos como `Registrado_Por` o `Fecha_Registro` los rellena el motor al
guardar y nunca se piden en el formulario.

## El informe PDF: ya está hecho

Cada módulo recibe, sin declarar nada, el informe PDF de sus registros: se ve
en un visor **dentro de la app** (el botón **PDF** del Detalle), se archiva
solo en `DATA/<modulo>/00_Informes/<uuid>.pdf` (Drive) o en
`informes/<empresa>/<modulo>/<uuid>/informe.pdf` (Storage) cuando el registro
llega al servidor —y **se vuelve a archivar en cada cambio**, siempre en el
mismo archivo—, se borra al eliminar el registro y se envía por WhatsApp
(adjunto, o su enlace si el dispositivo no sabe compartir archivos).

Qué implica al crear o cambiar un módulo:

- El documento sale de `Variables` y de `Relational_Fields`: un campo nuevo
  aparece en el informe sin tocar nada. Para un formato propio (como el Flash
  Report de `05_Incidentes`) el módulo declara el gancho
  `pdf(modulo, ajustes)` y devuelve su plantilla; el núcleo no nombra módulos.
- Un **módulo nuevo** entra en las políticas del bucket al ejecutar
  `node tools/gen_supabase.js` y aplicar `supabase_03_storage.sql`.
- No llames a `window.open()` ni a `window.print()` desde un módulo para
  mostrar un documento: usa `PDF_TEMPLATE.exportarRegistro(modulo, uuid, titulo)`.
  La ventana nueva fue justo el fallo que se corrigió — en el móvil tapaba la
  app sin forma de volver al registro.

Contrato completo y las trampas que no se ven:
`.claude/skills/motor-pwa-runtime/references/informes.md`.

## Lo propio del módulo: ganchos

Lo que el motor no puede deducir —indicadores, tableros, cálculos— va en
`MOTOR_HOOKS`, al final del mismo subconfig:

```javascript
// Los subconfigs se cargan ANTES que Motor_Render.js
window.MOTOR_HOOKS = window.MOTOR_HOOKS || {};

MOTOR_HOOKS["11_MiModulo"] = {
  // Columna calculada: se referencia con { campo: "X", render: "miColumna" }
  columnas: { miColumna: function (fila) { return '<span>…</span>'; } },

  resumen:  function (ctx) { MOTOR_RENDER.kpis("11_MiModulo", [ /* tarjetas */ ]); },
  edicion:  function (ctx) { /* ctx.root, ctx.nuevo, ctx.registro */ },
  detalle:  function (ctx) { /* ctx.registro, ctx.root */ },

  // Último filtro antes de encolar; devolver false cancela el guardado
  antesDeGuardar: function (ctx) { ctx.datos.Total = String(ctx.hijos.length); return true; },

  // Informe PDF con formato propio (opcional): devuelve la plantilla
  pdf: function (modulo, ajustes) { return PDF_TEMPLATE.plantillaFlashReport(modulo, ajustes); }
};
```

Ejemplos vivos: el tablero de cobertura de `10_Charlas`, la matriz de riesgo
de `07_IPERC`, la vigencia y la lista de controles de `08_PETAR`.

**Último recurso:** si una vista necesita una estructura que no cabe en
`Vistas` ni en un gancho, crear `Mod_XX_Nombre_Vista.html` con
`id="module-xx_nombre-vista"` y registrarlo en `Index.html`. El router la
prefiere sobre el motor. Hoy solo lo usan `01_Usuarios` (crea cuentas por
`/api/usuarios`, no por la cola) y `00_Admin`.

## Reglas que siguen vigentes

- Todo dato pintado como HTML pasa por `esc()`; nunca interpolar datos en
  `onclick` (usar `data-*` + `this.dataset`). Vale también dentro de los ganchos.
- Colores solo con los tokens `--st-*` y `--ds-*`: nunca hex crudos, y deben
  verse bien en claro y en oscuro.
- **Todo input de DNI acepta máximo 8 caracteres** (`maxlength="8"`,
  `inputmode="numeric"`), sea el login, un formulario o una fila hija. El motor
  lo aplica solo (`attrsDNI()` en `Global_Config.js.html`) a todo campo `Text`
  cuyo nombre contenga `DNI` como palabra (`DNI`, `Trabajador_DNI`) o cuya
  etiqueta mencione "DNI"; nombra así los campos para que lo reciban. En un
  `<input>` escrito a mano (vistas propias como `01_Usuarios`) hay que
  ponerlo explícitamente. El DNI sigue siendo tipo `Text`, nunca `Number`.
- **Cada casilla acepta solo lo suyo.** Un campo que guarda una cantidad se
  declara `control: "number"` con `min`/`max`/`step` (días, horas, personas,
  notas, importes); correo `email`, teléfono `tel`, y `maxLength` en los
  textos con tope. El motor también lo deduce del nombre, pero eso es una red
  de seguridad, no la regla: lo que no se declara acaba aceptando letras donde
  debía haber un número. Mismas claves en `Relational_Fields`. Al guardar se
  revisa el formulario con `checkValidity()` y no se encola nada mal puesto.
  Tabla completa en `references/renderizador.md`.
- **Las listas se escriben, no se recorren.** Todo campo `REF` lleva buscador
  **siempre** (hoy tiene ocho nombres; el año que viene, doscientos) y todo
  `Enum` lo recibe a partir de 9 opciones: se teclea y la lista se filtra, sin
  distinguir mayúsculas ni tildes. Vale también para los `select` de una fila
  hija y para los del panel de filtros. Se monta solo —no hay nada que invocar
  ni que duplicar por módulo—; `buscador: true` en una variable lo fuerza en un
  `Enum` corto y `data-sin-buscador` lo quita. Detalle en la skill
  `motor-pwa-design` («Listas largas: se escriben, no se recorren»).
- Nunca editar a mano `LOCAL_PREVIEW.html`, `PROD_INDEX.html` ni `dist/`.
- Cambiar la matriz de roles cambia la seguridad real: regenerar el SQL,
  volver a aplicar `supabase_02_rls.sql` y pasar `npm run test:roles`
  (comprueba contra Code.gs que lo declarado es lo que ocurre) y
  `npm run test:rls`. Un módulo nuevo entra solo en esa auditoría.

## Metodología de desarrollo y despliegue

Resumen; el detalle, los comandos y las lecciones están en
`references/despliegue.md`.

1. **Cambio mínimo** en el subconfig o en `00_Config/`; regenerar lo derivado
   (`gen_appscript.js`, `gen_supabase.js`, `npm run vendor -- -f` si hay icono
   nuevo) y compilar (`node generate_preview.js`, `npm run build`).
2. **Probar**: las suites del área, más una prueba nueva por cada fallo
   corregido que **falle con el código anterior**. Las simulaciones deben
   comportarse como el dispositivo real o no detectan nada.
3. **Documentar** lo no obvio en `CLAUDE.md` y en la skill.
4. **Publicar**: servidor (`Code.gs`) → commit/push → `npm run deploy` (OTA)
   → `PROD_INDEX.html` si se usa `/exec` → APK solo si hubo cambio nativo o
   en el propio actualizador.
5. **Verificar en el teléfono**: «Ver mi perfil» → «Versión de la app» muestra
   la versión y si vino «por aire».

Dos reglas que ya rompieron la OTA: `AppState`/`PWA_SKILLS` son `const` (usar
`typeof AppState`, nunca `window.AppState`), y `latest.json` se lee en nativo
con `CapacitorHttp` (con `fetch` el WebView lo bloquea por CSP y CORS).

## Antes de dar por terminado

```bash
npm run modulo:check        # subconfigs coherentes con Index.html, Code.gs, SQL e iconos
node generate_preview.js    # LOCAL_PREVIEW.html + PROD_INDEX.html
npm test                    # modulo:check + RLS + Apps Script + vistas generadas (jsdom)
npm run test:informes       # informe PDF: visor, archivo, borrado y envío
npm run test:version        # versión en el perfil y OTA desde el botón de sincronizar
npm run test:roles          # 4 roles × 2 contratas × todos los módulos (quién ve qué)
```

Y, antes de publicar, la lista de comprobación de `references/despliegue.md` §8.

`npm run test:render` carga el bundle real en un DOM y recorre las tres vistas
de cada módulo: comprueba que se dibujan, que el formulario carga y guarda,
que el detalle trae sus filas hijas y que nada se escapa sin escapar.
