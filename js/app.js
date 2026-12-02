import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.getElementById("app");

const GRUPOS = ["A", "B", "C", "D"];
const ESTADOS_PERSONAL = {
  servicio: "En servicio", consigna: "De consigna", lic_medica: "Licencia médica",
  lic_anual: "Licencia anual", curso: "Curso o capacitación", pae: "PAE", pep: "PEP", otro: "Otro",
};
const SITUACIONES = {
  alojado: "Alojado", hospitalizado: "Hospitalizado", consigna: "En consigna", traslado: "Traslado",
  comparendo: "Comparendo", visita: "Visita", extramuro: "Salida extramuro", soltura: "Soltura",
};
const SITUACIONES_ALERTA = ["traslado", "comparendo", "hospitalizado", "soltura"];
const ROLES = { admin: "Administrador", usuario: "Usuario", visual: "Solo lectura" };
const PUEDE_ESCRIBIR = ["admin", "usuario"];

let perfil = null;
let canales = [];
let efectivos = [];
let presHoy = new Map();
let detenidos = [];

// ---------- utilidades ----------------------------------------------------

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hoy = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Buenos_Aires" });
const ahora = () => new Date().toISOString();
const opciones = (mapa, seleccionado = "") =>
  Object.entries(mapa).map(([k, v]) =>
    `<option value="${k}"${k === seleccionado ? " selected" : ""}>${v}</option>`).join("");
const etiquetaGuardia = (v) => (v ? '<span aria-hidden="true">✔</span> De guardia' : "No");

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 4000);
}

function tituloFocus() {
  document.getElementById("titulo-vista")?.focus();
}

function suscribir(tabla, callback) {
  const canal = sb.channel(`${tabla}-${crypto.randomUUID()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: tabla }, callback)
    .subscribe();
  canales.push(canal);
}

function limpiarCanales() {
  canales.forEach((c) => sb.removeChannel(c));
  canales = [];
}

async function cargarPerfil() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (error || !data || !data.activo) return null;
  return data;
}

// ---------- router --------------------------------------------------------

const RUTAS = { dashboard: vistaDashboard, personal: vistaPersonal, detenidos: vistaDetenidos, parte: vistaParte };

async function ruta() {
  limpiarCanales();
  perfil = await cargarPerfil();
  const nav = document.getElementById("nav-principal");
  const bloque = document.getElementById("usuario-bloque");

  if (!perfil) {
    nav.hidden = true;
    bloque.hidden = true;
    return vistaLogin();
  }

  nav.hidden = false;
  bloque.hidden = false;
  document.getElementById("usuario").textContent = `${perfil.nombre} · ${ROLES[perfil.rol]}`;

  const pedida = location.hash.replace(/^#\//, "") || "dashboard";
  const vista = RUTAS[pedida] ? pedida : "dashboard";
  nav.querySelectorAll("a").forEach((a) => {
    if (a.getAttribute("href") === `#/${vista}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });

  try {
    await RUTAS[vista]();
  } catch (err) {
    console.error(err);
    app.innerHTML = `<section class="card">
      <h1 id="titulo-vista" tabindex="-1">No se pudo cargar la vista</h1>
      <p role="alert">Revisá la conexión y volvé a intentar.</p></section>`;
  }
  tituloFocus();
}

// ---------- login ---------------------------------------------------------

function vistaLogin() {
  app.innerHTML = `
  <section class="card tarjeta-login">
    <h1 id="titulo-vista" tabindex="-1">Ingreso</h1>
    <p class="suave">Usá tu correo institucional y tu contraseña.</p>
    <form id="form-login" novalidate>
      <div class="campo">
        <label for="login-email">Correo electrónico</label>
        <input id="login-email" name="email" type="email" autocomplete="username" required>
      </div>
      <div class="campo">
        <label for="login-clave">Contraseña</label>
        <input id="login-clave" name="clave" type="password" autocomplete="current-password" required>
      </div>
      <p id="login-error" class="error" role="alert" hidden></p>
      <button class="btn primario ancho" type="submit">Ingresar</button>
    </form>
  </section>`;

  document.getElementById("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("login-email").value.trim();
    const clave = document.getElementById("login-clave").value;
    const err = document.getElementById("login-error");
    const { error } = await sb.auth.signInWithPassword({ email, password: clave });
    if (error) {
      err.textContent = "Correo o contraseña incorrectos.";
      err.hidden = false;
      document.getElementById("login-clave").value = "";
      document.getElementById("login-clave").focus();
      return;
    }
    location.hash = "#/dashboard";
    ruta();
  });
}

// ---------- resumen -------------------------------------------------------

async function vistaDashboard() {
  const fecha = hoy();
  const [pres, det, alertas, recs] = await Promise.all([
    sb.from("presentismo").select("de_guardia").eq("fecha", fecha),
    sb.from("detenidos").select("situacion").eq("activo", true),
    sb.from("alertas").select("id,mensaje,created_at").eq("leida", false)
      .order("created_at", { ascending: false }).limit(100),
    sb.from("recordatorios").select("id,texto").eq("fecha", fecha).order("created_at"),
  ]);
  const error = [pres, det, alertas, recs].find((r) => r.error);
  if (error) throw error.error;

  const deGuardia = pres.data.filter((p) => p.de_guardia).length;
  const conteo = Object.fromEntries(Object.keys(SITUACIONES).map((k) => [k, 0]));
  det.data.forEach((d) => (conteo[d.situacion] += 1));
  const escribe = PUEDE_ESCRIBIR.includes(perfil.rol);

  app.innerHTML = `
  <h1 id="titulo-vista" tabindex="-1">Resumen del día · ${fecha}</h1>
  <section class="stats" aria-label="Indicadores">
    <article class="stat"><p class="stat-num">${deGuardia}</p><p class="stat-texto">Efectivos de guardia</p></article>
    <article class="stat"><p class="stat-num">${det.data.length}</p><p class="stat-texto">Detenidos activos</p></article>
    <article class="stat"><p class="stat-num" id="n-alertas">${alertas.data.length}</p><p class="stat-texto">Alertas sin leer</p></article>
  </section>
  <div class="dos-columnas">
    <section class="card" aria-labelledby="t-alertas">
      <h2 id="t-alertas">Alertas</h2>
      <div id="lista-alertas" aria-live="polite"></div>
    </section>
    <section class="card" aria-labelledby="t-situacion">
      <h2 id="t-situacion">Situación de detenidos</h2>
      <ul class="lista-situacion">
        ${Object.entries(SITUACIONES).map(([k, v]) =>
          `<li><span class="etiqueta sit-${k}">${v}</span><strong>${conteo[k]}</strong></li>`).join("")}
      </ul>
    </section>
  </div>
  <section class="card" aria-labelledby="t-recordatorios">
    <h2 id="t-recordatorios">Recordatorios de hoy</h2>
    <ul id="lista-recordatorios" class="lista-simple">
      ${recs.data.length
        ? recs.data.map((r) => `<li><span>${esc(r.texto)}</span>${escribe
            ? ` <button class="btn sec chico" type="button" data-borrar-rec="${r.id}">Quitar<span class="sr-only">: ${esc(r.texto)}</span></button>`
            : ""}</li>`).join("")
        : "<li>Sin recordatorios para hoy.</li>"}
    </ul>
    ${escribe ? `
    <form id="form-recordatorio" class="fila-form">
      <div class="campo grow">
        <label for="rec-texto">Nuevo recordatorio</label>
        <input id="rec-texto" maxlength="200" required placeholder="Ej.: Hoy hay inspección">
      </div>
      <button class="btn primario" type="submit">Agregar</button>
    </form>` : ""}
  </section>`;

  pintarAlertas(alertas.data);
  suscribir("alertas", (p) => {
    if (p.eventType === "INSERT") toast(`Nueva alerta: ${p.new.mensaje}`);
    refrescarAlertas();
  });

  if (escribe) {
    document.getElementById("form-recordatorio").addEventListener("submit", async (e) => {
      e.preventDefault();
      const texto = document.getElementById("rec-texto").value.trim();
      if (!texto) return;
      const { error: errInsert } = await sb.from("recordatorios")
        .insert({ fecha, texto, created_by: perfil.id });
      if (errInsert) return toast("No se pudo guardar el recordatorio.");
      toast("Recordatorio agregado");
      await vistaDashboard();
      tituloFocus();
    });
  }

  document.getElementById("lista-recordatorios").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-borrar-rec]");
    if (!btn) return;
    const { error: errDel } = await sb.from("recordatorios").delete().eq("id", btn.dataset.borrarRec);
    if (errDel) return toast("No se pudo quitar el recordatorio.");
    await vistaDashboard();
    tituloFocus();
  });
}

async function refrescarAlertas() {
  const { data, error } = await sb.from("alertas").select("id,mensaje,created_at")
    .eq("leida", false).order("created_at", { ascending: false }).limit(100);
  if (error) return;
  const n = document.getElementById("n-alertas");
  if (n) n.textContent = data.length;
  pintarAlertas(data);
}

function pintarAlertas(lista) {
  const cont = document.getElementById("lista-alertas");
  if (!cont) return;
  if (!lista.length) {
    cont.innerHTML = "<p>No hay alertas pendientes.</p>";
    return;
  }
  const puedeMarcar = PUEDE_ESCRIBIR.includes(perfil.rol);
  cont.innerHTML = `<ul class="lista-simple">${lista.map((a) => `
    <li class="alerta">
      <span>${esc(a.mensaje)}</span>
      ${puedeMarcar ? `<button class="btn sec chico" type="button" data-leer="${a.id}">Marcar leída<span class="sr-only">: ${esc(a.mensaje)}</span></button>` : ""}
    </li>`).join("")}</ul>`;
  cont.querySelectorAll("[data-leer]").forEach((b) => b.addEventListener("click", async () => {
    const { error } = await sb.from("alertas").update({ leida: true }).eq("id", b.dataset.leer);
    if (error) return toast("No se pudo marcar la alerta.");
    refrescarAlertas();
  }));
}

// ---------- personal ------------------------------------------------------

async function cargarPersonal() {
  const [e, p] = await Promise.all([
    sb.from("efectivos").select("*").eq("activo", true).order("apellido"),
    sb.from("presentismo").select("*").eq("fecha", hoy()),
  ]);
  if (e.error || p.error) throw e.error || p.error;
  efectivos = e.data;
  presHoy = new Map(p.data.map((x) => [x.efectivo_id, x]));
}

function dialogoEfectivo() {
  return `
  <dialog id="dlg-efectivo" aria-labelledby="t-dlg">
    <form id="form-efectivo">
      <h2 id="t-dlg">Nuevo efectivo</h2>
      <div class="grid-form">
        <div class="campo"><label for="e-lp">Número de LP</label><input id="e-lp" name="lp" required inputmode="numeric"></div>
        <div class="campo"><label for="e-grado">Grado</label><input id="e-grado" name="grado" required></div>
        <div class="campo"><label for="e-apellido">Apellido</label><input id="e-apellido" name="apellido" required></div>
        <div class="campo"><label for="e-nombres">Nombres</label><input id="e-nombres" name="nombres" required></div>
        <div class="campo"><label for="e-grupo">Grupo</label>
          <select id="e-grupo" name="grupo"><option value="">Sin grupo</option>${GRUPOS.map((g) => `<option value="${g}">Grupo ${g}</option>`).join("")}</select></div>
        <div class="campo"><label for="e-tel">Teléfono</label><input id="e-tel" name="telefono" type="tel" autocomplete="tel"></div>
        <div class="campo"><label for="e-dom">Domicilio</label><input id="e-dom" name="domicilio" autocomplete="street-address"></div>
        <div class="campo"><label for="e-em-nombre">Contacto de emergencia</label><input id="e-em-nombre" name="emergencia_nombre"></div>
        <div class="campo"><label for="e-em-tel">Teléfono de emergencia</label><input id="e-em-tel" name="emergencia_telefono" type="tel"></div>
      </div>
      <div class="acciones">
        <button class="btn sec" type="button" data-cerrar>Cancelar</button>
        <button class="btn primario" type="submit">Guardar</button>
      </div>
    </form>
  </dialog>`;
}

async function vistaPersonal() {
  await cargarPersonal();
  const escribe = PUEDE_ESCRIBIR.includes(perfil.rol);

  app.innerHTML = `
  <h1 id="titulo-vista" tabindex="-1">Personal de la sección</h1>
  <section class="card" aria-label="Filtros">
    <div class="fila-form">
      <div class="campo grow"><label for="f-buscar">Buscar por apellido o LP</label><input id="f-buscar" type="search" autocomplete="off"></div>
      <div class="campo"><label for="f-grupo">Grupo</label>
        <select id="f-grupo"><option value="">Todos</option>${GRUPOS.map((g) => `<option value="${g}">Grupo ${g}</option>`).join("")}</select></div>
      <div class="campo"><label class="check"><input id="f-guardia" type="checkbox"> <span>Solo de guardia</span></label></div>
    </div>
    ${escribe ? `
    <div class="acciones">
      <button class="btn primario" id="btn-nuevo" type="button">Nuevo efectivo</button>
      <button class="btn sec" id="btn-grupo" type="button">Marcar grupo filtrado como de guardia</button>
    </div>` : ""}
  </section>
  <p id="resumen-personal" class="suave" role="status"></p>
  <div class="tabla-wrap">
    <table>
      <caption>Efectivos con su estado de hoy</caption>
      <thead><tr>
        <th scope="col">Efectivo</th><th scope="col">Grupo</th><th scope="col">Guardia</th>
        <th scope="col">Estado</th><th scope="col">Dependencia o consigna</th>
      </tr></thead>
      <tbody id="tbody-personal"></tbody>
    </table>
  </div>
  ${escribe ? dialogoEfectivo() : ""}`;

  pintarPersonal();

  ["f-buscar", "f-grupo", "f-guardia"].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener("input", pintarPersonal);
    el.addEventListener("change", pintarPersonal);
  });

  if (!escribe) return;

  const dlg = document.getElementById("dlg-efectivo");
  document.getElementById("btn-nuevo").addEventListener("click", () => dlg.showModal());
  dlg.querySelector("[data-cerrar]").addEventListener("click", () => dlg.close());

  document.getElementById("form-efectivo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const datos = Object.fromEntries(new FormData(form).entries());
    for (const k of Object.keys(datos)) datos[k] = datos[k].trim() || null;
    const { error } = await sb.from("efectivos").insert(datos);
    if (error) {
      toast(error.code === "23505" ? "Ya existe un efectivo con ese LP." : "No se pudo guardar el efectivo.");
      return;
    }
    dlg.close();
    form.reset();
    await vistaPersonal();
    toast("Efectivo cargado");
    tituloFocus();
  });

  document.getElementById("btn-grupo").addEventListener("click", async () => {
    const g = document.getElementById("f-grupo").value;
    if (!g) return toast("Elegí un grupo en el filtro primero.");
    const miembros = efectivos.filter((x) => x.grupo === g);
    if (!miembros.length) return toast(`No hay efectivos en el grupo ${g}.`);
    const ok = await guardarPresentismo(miembros.map((x) => {
      const p = presHoy.get(x.id);
      return { efectivo_id: x.id, de_guardia: true, estado: p?.estado ?? "servicio", dependencia: p?.dependencia ?? null };
    }));
    if (ok) {
      pintarPersonal();
      toast(`Grupo ${g} marcado de guardia`);
    }
  });

  const tb = document.getElementById("tbody-personal");
  tb.addEventListener("change", async (e) => {
    if (!e.target.dataset.campo) return;
    const tr = e.target.closest("tr");
    const datos = {
      de_guardia: tr.querySelector('[data-campo="de_guardia"]').checked,
      estado: tr.querySelector('[data-campo="estado"]').value,
      dependencia: tr.querySelector('[data-campo="dependencia"]').value.trim() || null,
    };
    const ok = await guardarPresentismo([{ efectivo_id: tr.dataset.id, ...datos }]);
    if (ok) {
      tr.querySelector(".texto-guardia").innerHTML = etiquetaGuardia(datos.de_guardia);
      actualizarResumen(tb.querySelectorAll("tr[data-id]").length);
    }
  });
}

async function guardarPresentismo(filas) {
  const payload = filas.map((f) => ({ fecha: hoy(), updated_by: perfil.id, updated_at: ahora(), ...f }));
  const { data, error } = await sb.from("presentismo")
    .upsert(payload, { onConflict: "fecha,efectivo_id" }).select();
  if (error) {
    toast("No se pudo guardar. Revisá la conexión.");
    return false;
  }
  data.forEach((x) => presHoy.set(x.efectivo_id, x));
  toast("Guardado");
  return true;
}

function actualizarResumen(mostrados) {
  const deGuardia = efectivos.filter((x) => presHoy.get(x.id)?.de_guardia).length;
  document.getElementById("resumen-personal").textContent =
    `${mostrados} efectivos mostrados · ${deGuardia} de guardia hoy`;
}

function pintarPersonal() {
  const escribe = PUEDE_ESCRIBIR.includes(perfil.rol);
  const q = document.getElementById("f-buscar").value.trim().toLowerCase();
  const g = document.getElementById("f-grupo").value;
  const soloGuardia = document.getElementById("f-guardia").checked;

  const lista = efectivos.filter((x) => {
    const p = presHoy.get(x.id);
    return (!g || x.grupo === g)
      && (!q || x.apellido.toLowerCase().includes(q) || x.lp.toLowerCase().includes(q))
      && (!soloGuardia || p?.de_guardia);
  });

  const tb = document.getElementById("tbody-personal");
  tb.innerHTML = lista.length ? lista.map((x) => {
    const p = presHoy.get(x.id) ?? { de_guardia: false, estado: "servicio", dependencia: "" };
    const dis = escribe ? "" : " disabled";
    return `
    <tr data-id="${x.id}">
      <th scope="row">${esc(x.grado)} ${esc(x.apellido)}, ${esc(x.nombres)}<br><span class="suave">LP ${esc(x.lp)}</span></th>
      <td>${x.grupo ? `Grupo ${esc(x.grupo)}` : "—"}</td>
      <td><label class="check"><input type="checkbox" data-campo="de_guardia"${p.de_guardia ? " checked" : ""}${dis}>
        <span class="texto-guardia">${etiquetaGuardia(p.de_guardia)}</span></label></td>
      <td><select data-campo="estado" aria-label="Estado de ${esc(x.apellido)}"${dis}>${opciones(ESTADOS_PERSONAL, p.estado)}</select></td>
      <td><input data-campo="dependencia" aria-label="Dependencia de ${esc(x.apellido)}" value="${esc(p.dependencia)}" maxlength="120"${dis}></td>
    </tr>`;
  }).join("") : `<tr><td colspan="5">No hay efectivos con esos filtros.</td></tr>`;

  actualizarResumen(lista.length);
}

// ---------- detenidos -----------------------------------------------------

async function cargarDetenidos() {
  const { data, error } = await sb.from("detenidos").select("*").eq("activo", true).order("apellido");
  if (error) throw error;
  detenidos = data;
}

async function vistaDetenidos() {
  await cargarDetenidos();
  const escribe = PUEDE_ESCRIBIR.includes(perfil.rol);

  app.innerHTML = `
  <h1 id="titulo-vista" tabindex="-1">Detenidos</h1>
  ${escribe ? `
  <section class="card" aria-labelledby="t-nuevo-det">
    <h2 id="t-nuevo-det">Cargar detenido</h2>
    <form id="form-detenido" class="grid-form">
      <div class="campo"><label for="d-apellido">Apellido</label><input id="d-apellido" name="apellido" required autocomplete="off"></div>
      <div class="campo"><label for="d-nombres">Nombres</label><input id="d-nombres" name="nombres" required autocomplete="off"></div>
      <div class="campo"><label for="d-dni">DNI (sin puntos)</label><input id="d-dni" name="dni" inputmode="numeric" pattern="[0-9]{7,8}" required></div>
      <div class="campo"><label for="d-causa">Número de causa</label><input id="d-causa" name="causa"></div>
      <div class="campo"><label for="d-juzgado">Juzgado interventor</label><input id="d-juzgado" name="juzgado"></div>
      <div class="campo"><label for="d-situacion">Situación</label><select id="d-situacion" name="situacion">${opciones(SITUACIONES)}</select></div>
      <div class="acciones"><button class="btn primario" type="submit">Guardar detenido</button></div>
    </form>
  </section>` : ""}
  <section class="card" aria-labelledby="t-listado">
    <h2 id="t-listado">Listado</h2>
    <div class="fila-form">
      <div class="campo grow"><label for="f-det-buscar">Buscar por apellido o DNI</label><input id="f-det-buscar" type="search" autocomplete="off"></div>
      <div class="campo"><label for="f-det-sit">Situación</label>
        <select id="f-det-sit"><option value="">Todas</option>${opciones(SITUACIONES)}</select></div>
    </div>
    <p id="total-det" class="suave" role="status"></p>
    <div class="tabla-wrap">
      <table>
        <caption>Detenidos activos</caption>
        <thead><tr>
          <th scope="col">Apellido y nombres</th><th scope="col">DNI</th><th scope="col">Causa</th>
          <th scope="col">Juzgado interventor</th><th scope="col">Situación</th>
        </tr></thead>
        <tbody id="tbody-det"></tbody>
      </table>
    </div>
  </section>`;

  pintarDetenidos();
  ["f-det-buscar", "f-det-sit"].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener("input", pintarDetenidos);
    el.addEventListener("change", pintarDetenidos);
  });

  suscribir("detenidos", (p) => {
    if (p.new?.updated_by === perfil.id) return; // evita redibujar mis propios cambios
    cargarDetenidos().then(pintarDetenidos).catch(() => {});
  });

  if (!escribe) return;

  document.getElementById("tbody-det").addEventListener("change", async (e) => {
    if (!e.target.matches("[data-sit]")) return;
    const id = e.target.closest("tr").dataset.id;
    const nueva = e.target.value;
    const { error } = await sb.from("detenidos")
      .update({ situacion: nueva, updated_by: perfil.id, updated_at: ahora() }).eq("id", id);
    if (error) return toast("No se pudo actualizar la situación.");
    const d = detenidos.find((x) => x.id === id);
    if (d) d.situacion = nueva;
    toast(`Situación actualizada: ${SITUACIONES[nueva]}`);
  });

  document.getElementById("form-detenido").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const datos = Object.fromEntries(new FormData(form).entries());
    for (const k of Object.keys(datos)) datos[k] = datos[k].trim() || null;
    if (!/^\d{7,8}$/.test(datos.dni ?? "")) return toast("El DNI debe tener 7 u 8 números.");
    datos.updated_by = perfil.id;
    const { error } = await sb.from("detenidos").insert(datos);
    if (error) {
      toast(error.code === "23505" ? "Ya hay un detenido cargado con ese DNI." : "No se pudo guardar.");
      return;
    }
    toast("Detenido cargado");
    await vistaDetenidos();
    document.getElementById("d-apellido")?.focus();
  });
}

function pintarDetenidos() {
  const escribe = PUEDE_ESCRIBIR.includes(perfil.rol);
  const q = document.getElementById("f-det-buscar").value.trim().toLowerCase();
  const sit = document.getElementById("f-det-sit").value;
  const lista = detenidos.filter((d) =>
    (!sit || d.situacion === sit) && (!q || d.apellido.toLowerCase().includes(q) || d.dni.includes(q)));

  document.getElementById("tbody-det").innerHTML = lista.length ? lista.map((d) => `
    <tr data-id="${d.id}"${SITUACIONES_ALERTA.includes(d.situacion) ? ' class="fila-destacada"' : ""}>
      <th scope="row">${esc(d.apellido)}, ${esc(d.nombres)}</th>
      <td>${esc(d.dni)}</td>
      <td>${esc(d.causa || "—")}</td>
      <td>${esc(d.juzgado || "—")}</td>
      <td>${escribe
        ? `<select data-sit aria-label="Situación de ${esc(d.apellido)}, ${esc(d.nombres)}">${opciones(SITUACIONES, d.situacion)}</select>`
        : `<span class="etiqueta sit-${d.situacion}">${SITUACIONES[d.situacion]}</span>`}</td>
    </tr>`).join("") : `<tr><td colspan="5">No hay detenidos con esos filtros.</td></tr>`;

  document.getElementById("total-det").textContent = `${lista.length} de ${detenidos.length} detenidos`;
}

// ---------- parte de relevo ---------------------------------------------

async function vistaParte() {
  const fecha = hoy();
  const [partes, personas] = await Promise.all([
    sb.from("partes").select("*").eq("fecha", fecha).order("created_at"),
    sb.from("efectivos").select("id,grado,apellido,nombres").eq("activo", true).order("apellido"),
  ]);
  if (partes.error) throw partes.error;
  if (personas.error) throw personas.error;
  const escribe = PUEDE_ESCRIBIR.includes(perfil.rol);
  const campoNumero = (id, label) =>
    `<div class="campo"><label for="${id}">${label}</label>
     <input id="${id}" name="${id.replace("p-", "")}" type="number" min="0" inputmode="numeric" value="0"></div>`;

  app.innerHTML = `
  <h1 id="titulo-vista" tabindex="-1">Parte de relevo · ${fecha}</h1>
  <section class="card" aria-labelledby="t-partes-hoy">
    <h2 id="t-partes-hoy">Partes de hoy</h2>
    ${partes.data.length ? `<ul class="lista-partes">${partes.data.map((p) => `
      <li>
        <strong>Grupo ${esc(p.grupo)}</strong>
        <span>Detenidos: ${p.detenidos_total} · Presentes: ${p.presentes} · Ausentes: ${p.ausentes} · Externados: ${p.externados}</span>
        ${p.novedades ? `<p class="suave">${esc(p.novedades)}</p>` : ""}
      </li>`).join("")}</ul>` : "<p>Todavía no hay partes cargados hoy.</p>"}
  </section>
  ${escribe ? `
  <section class="card" aria-labelledby="t-nuevo-parte">
    <h2 id="t-nuevo-parte">Nuevo parte</h2>
    <form id="form-parte">
      <div class="grid-form">
        <div class="campo"><label for="p-grupo">Grupo</label>
          <select id="p-grupo" name="grupo" required><option value="">Elegir</option>${GRUPOS.map((g) => `<option value="${g}">Grupo ${g}</option>`).join("")}</select></div>
        <div class="campo"><label for="p-jefe">Jefe de servicio</label>
          <select id="p-jefe" name="jefe_servicio_id"><option value="">Sin asignar</option>${personas.data.map((j) =>
            `<option value="${j.id}">${esc(j.grado)} ${esc(j.apellido)}, ${esc(j.nombres)}</option>`).join("")}</select></div>
        ${campoNumero("p-total", "Detenidos totales").replace('name="total"', 'name="detenidos_total"')}
        ${campoNumero("p-presentes", "Presentes")}
        ${campoNumero("p-ausentes", "Ausentes")}
        ${campoNumero("p-externados", "Externados")}
      </div>
      <div class="campo campo-ancho">
        <label for="p-novedades">Novedades</label>
        <textarea id="p-novedades" name="novedades" rows="4" maxlength="1000" aria-describedby="ayuda-novedades"></textarea>
        <p id="ayuda-novedades" class="suave">Registrá solo novedades operativas. No cargues diagnósticos ni motivos médicos.</p>
      </div>
      <div class="acciones"><button class="btn primario" type="submit">Guardar parte</button></div>
    </form>
  </section>` : ""}`;

  if (!escribe) return;

  document.getElementById("form-parte").addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget).entries());
    if (!d.grupo) return toast("Elegí un grupo.");
    const { error } = await sb.from("partes").insert({
      fecha,
      grupo: d.grupo,
      jefe_servicio_id: d.jefe_servicio_id || null,
      detenidos_total: Number(d.detenidos_total) || 0,
      presentes: Number(d.presentes) || 0,
      ausentes: Number(d.ausentes) || 0,
      externados: Number(d.externados) || 0,
      novedades: d.novedades.trim() || null,
      created_by: perfil.id,
    });
    if (error) return toast("No se pudo guardar el parte.");
    toast("Parte guardado");
    await vistaParte();
    tituloFocus();
  });
}

// ---------- arranque ------------------------------------------------------

document.getElementById("btn-salir").addEventListener("click", async () => {
  await sb.auth.signOut();
  limpiarCanales();
  location.hash = "#/login";
  ruta();
});

window.addEventListener("hashchange", ruta);
ruta();
