/**
 * tools/nuevo_modulo.js — crea un módulo nuevo listo para usar
 * =========================================================================
 *   npm run modulo:nuevo -- 12_Auditorias "Auditorías"
 *
 * 1. Crea 12_Auditorias/subconfig_12_Auditorias.js.html desde una plantilla
 *    con TODAS las claves (Menu, Busqueda, Flujo, Responsables, roles,
 *    Variables, Vistas) ya rellenas con un ejemplo que funciona.
 * 2. Añade su línea include en 00_Config/Index.html (#module-registry).
 * 3. Regenera el backend: ESQUEMA de Code.gs y el SQL de Supabase.
 * 4. Si el subconfig usa un icono que no está en la fuente empaquetada,
 *    la rehace (npm run vendor -- -f).
 * 5. Pasa el validador (npm run modulo:check) y genera PROD_INDEX.html.
 *
 * Después solo queda editar Variables/Vistas a gusto, volver a ejecutar
 * `npm run modulo:check` y pegar Code.gs y PROD_INDEX.html en Apps Script.
 * =========================================================================
 */
const fs   = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT, leerSubconfigs } = require('./subconfigs');

const [id, tituloArg] = process.argv.slice(2);
const salir = msg => { console.error('✘ ' + msg); process.exit(1); };

if (!id || !/^\d{2}_[A-Z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$/.test(id)) {
  salir('Uso: npm run modulo:nuevo -- NN_Nombre "Título visible"\n' +
        '  NN = dos dígitos libres; Nombre en PascalCase con _ entre palabras (12_Auditorias, 13_Mapa_Riesgos).');
}
const carpeta = path.join(ROOT, id);
if (fs.existsSync(carpeta)) salir('Ya existe la carpeta ' + id + '/.');

const existentes = leerSubconfigs({ todos: true }).mods;
const prefijo = id.slice(0, 2);
const choque = existentes.filter(m => m.modulo.slice(0, 2) === prefijo).map(m => m.modulo);
if (choque.length) salir('El prefijo ' + prefijo + ' ya lo usa ' + choque.join(', ') + '. Elige un número libre.');

const titulo = (tituloArg || id.replace(/^\d+_/, '').replace(/_/g, ' ')).trim();
const variable = 'SUBCONFIG_' + id.toUpperCase().replace(/[^A-Z0-9_]/g, '');
const ordenes = existentes.map(m => m.cm && m.cm.Menu && m.cm.Menu.orden).filter(n => typeof n === 'number');
const orden = (ordenes.length ? Math.max.apply(null, ordenes) : 0) + 10;
const js = s => JSON.stringify(s);

const plantilla = `<script>
/**
 * =========================================================================
 * SUBCONFIG — ${id}
 * =========================================================================
 * Creado con \`npm run modulo:nuevo\`. Las vistas (Resumen, Edición, Detalle),
 * el PDF, los filtros y la cola sin conexión salen de aquí: no hay HTML
 * propio. Al cambiar Variables: node tools/gen_appscript.js y
 * node tools/gen_supabase.js, luego npm run modulo:check.
 */

var ${variable} = {

  Config_Modular: {
    NombreInterno: ${js(id)},
    Titulo: ${js(titulo)},
    Card_Image: "Evidencia",               // imagen del cuadrado de la tarjeta móvil ("" = solo icono)
    Card_Icon:  "description",
    DRIVE_FOLDER_NAME: ${js(id + '_DB')},
    GOOGLE_DOC_TEMPLATE_ID: "",
    EMAIL_TEMPLATE_ID: "",
    PARENT_TABLE: "MAIN",
    CHILD_TABLE: "",                       // p. ej. "ITEMS" + Relational_Fields para un detalle
    RELATIONAL_KEY: "UUID",
    Relational_Fields: [],

    // Panel, menú lateral y Resumen de trabajo leen esto (PERMISOS.modulos()).
    // Menu: grupo (campo | riesgos | gestion | otros), orden de uso diario,
    //   subtítulo y acento de la tarjeta. Flujo: qué estados siguen abiertos y
    //   qué fecha marca el plazo (pendientes y vencidos del menú lateral).
    // Responsables: campos con el DNI de quien también ve el registro; los usa
    //   el servidor (Code.gs, RLS) y el navegador, así que es la misma regla.
    Menu: { grupo: "otros", titulo: ${js(titulo)}, sub: "Describe aquí para qué sirve", icono: "description", acento: "slate", orden: ${orden} },
    Busqueda: ${js('Buscar en ' + titulo + '...')},
    Flujo: { estado: "Estado", abiertos: ["Abierto", "En proceso"], plazo: "Fecha_Limite" },
    Responsables: ["Responsable_DNI"],

    // Matriz de permisos por rol. El SuperAdmin no figura: PERMISOS se lo concede todo.
    // alcance: todos | responsable | propios  →  qué registros ve el rol
    AdminRole:      { canCreate: true, canRead: true, canUpdate: true,  canDelete: true,  alcance: "todos" },
    SupervisorRole: { canCreate: true, canRead: true, canUpdate: true,  canDelete: false, alcance: "responsable" },
    TrabajadorRole: { canCreate: true, canRead: true, canUpdate: false, canDelete: false, alcance: "propios" }
  },

  Variables: {
    "UUID":            { type: "Hidden_UUID", required: true, isFilter: false },
    "Fecha":           { type: "Date", required: true, isFilter: true, label: "Fecha" },
    "Titulo":          { type: "Text", required: true, isFilter: true, maxLength: 120, label: "Título" },
    "Descripcion":     { type: "Text", required: false, isFilter: false, maxLength: 1000, label: "Descripción" },
    "Responsable_DNI": { type: "REF", required: false, isFilter: false, label: "Responsable",
                         relationalDataOrigin: "01_Usuarios", columnLabel: "Nombre_Completo", columnValue: "DNI" },
    "Responsable":     { type: "Text", required: false, isFilter: true, label: "Nombre del responsable" },
    "Estado":          { type: "Enum", required: true, isFilter: true,
                         acceptedValues: ["Abierto", "En proceso", "Cerrado"], allowOtherValues: false },
    "Fecha_Limite":    { type: "Date", required: false, isFilter: true, label: "Fecha límite" },
    "Evidencia":       { type: "Image_Collection", required: false, isFilter: false, label: "Evidencia fotográfica" },
    "Evidencia_ID":    { type: "Hidden", required: false },
    "Evidencia_Path":  { type: "Hidden", required: false },
    "Registrado_Por":  { type: "Hidden", required: false },
    "Fecha_Registro":  { type: "Hidden", required: false }
  },

  Vistas: {
    Subtitulo: "Describe aquí qué se registra en este módulo",
    Resumen: {
      etiquetaCrear: "Registrar",
      columnas: [
        { campo: "Titulo", sub: "Responsable" },
        "Fecha",
        "Fecha_Limite",
        { campo: "Estado", tipo: "badge" }
      ]
    },
    Edicion: {
      secciones: [
        { titulo: "Datos del registro", icono: "edit_note",
          campos: ["Fecha", "Estado", "Titulo", "Descripcion", "Responsable_DNI", "Fecha_Limite"] },
        { titulo: "Evidencia", icono: "photo_camera", campos: ["Evidencia"] }
      ]
    },
    Badges: {
      Estado: { "Abierto":    { tono: "warn", icono: "schedule" },
                "En proceso": { tono: "info", icono: "pending_actions" },
                "Cerrado":    { tono: "ok",   icono: "task_alt" } }
    }
  }
};

console.log("✅ Subconfig ${id} cargada.");
</script>
`;

// ── 1. El archivo ────────────────────────────────────────────────────────
fs.mkdirSync(carpeta);
const archivo = 'subconfig_' + id + '.js.html';
fs.writeFileSync(path.join(carpeta, archivo), plantilla.replace(/\n/g, '\r\n'));
console.log('✔ ' + id + '/' + archivo);

// ── 2. El registro en Index.html ─────────────────────────────────────────
const indexPath = path.join(ROOT, '00_Config', 'Index.html');
let index = fs.readFileSync(indexPath, 'utf8');
const N = /\r\n/.test(index) ? '\r\n' : '\n';
const ini = index.indexOf('<div id="module-registry"');
const fin = ini === -1 ? -1 : index.indexOf(N + '  </div>', ini);
if (fin === -1) salir('No encontré <div id="module-registry"> en 00_Config/Index.html: añade el include a mano.');
const linea = N + N + '    <!-- Módulo ' + id + ' (npm run modulo:nuevo) -->' + N +
              "    <?!= include('" + id + '/subconfig_' + id + ".js'); ?>";
index = index.slice(0, fin) + linea + index.slice(fin);
fs.writeFileSync(indexPath, index);
console.log('✔ include añadido a 00_Config/Index.html');

// ── 3-5. Backend, iconos, validador y build ──────────────────────────────
const correr = (script, args) => {
  console.log('\n→ node ' + script + (args.length ? ' ' + args.join(' ') : ''));
  execFileSync(process.execPath, [path.join(ROOT, script)].concat(args), { cwd: ROOT, stdio: 'inherit' });
};
correr('tools/gen_appscript.js', []);
correr('tools/gen_supabase.js', []);

const iconos = new Set(fs.readFileSync(path.join(ROOT, 'web/vendor/iconos.txt'), 'utf8').split(/\r?\n/));
const usados = [...plantilla.matchAll(/icono?:\s*"([a-z_]+)"|Card_Icon:\s*"([a-z_]+)"/g)].map(m => m[1] || m[2]);
const faltan = usados.filter(i => !iconos.has(i));
if (faltan.length) {
  try { correr('tools/vendor_cdn.js', ['-f']); }
  catch (e) { console.warn('⚠ No se pudo rehacer la fuente de iconos (' + faltan.join(', ') + '). Ejecuta npm run vendor -- -f con internet.'); }
}

try { correr('tools/check_modulos.js', []); }
catch (e) { salir('El validador encontró errores (arriba). El módulo quedó creado: corrígelos y ejecuta npm run modulo:check.'); }
correr('generate_preview.js', []);

console.log('\n✅ Módulo ' + id + ' creado.\n' +
  '   Siguiente:\n' +
  '   1. Ajusta Variables, Vistas, Menu y Flujo en ' + id + '/' + archivo + '\n' +
  '   2. Tras cambiar Variables: node tools/gen_appscript.js && node tools/gen_supabase.js\n' +
  '   3. npm run modulo:check\n' +
  '   4. Pega 00_Config/Code.gs y PROD_INDEX.html en Apps Script y publica una versión nueva.\n' +
  '      La pestaña del módulo se crea sola en la primera petición (o ejecuta _CrearProyecto).\n' +
  '   5. Si la empresa tiene un plan con módulos contratados, actívalo en 00_Admin.');
