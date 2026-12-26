// app.js
// Pantalla principal: estado del presupuesto, eventos y pintado.
// Un presupuesto se divide en muebles (apartados); cada mueble tiene sus
// materiales con piezas y sus extras.

const App = (() => {
  const SIN = Catalogo.SIN_ACABADO;
  const CONCEPTOS_PROYECTO = ['Material', 'Corte', 'Mecanización', 'Canteado', 'Montaje', 'Lijado', 'Lacado', 'Barnizado'];
  // index_piezas.html guarda su borrador aparte
  const CLAVE_BORRADOR = 'presupuesto-borrador-v4' + (window.SIN_PRECIOS ? '-piezas' : '');

  let catActual = null;      // catálogo leído ahora del Excel
  let pres = null;           // presupuesto en pantalla (lleva sus propios precios en pres.precios)
  let res = null;            // último cálculo
  let fechaArchivo = null;   // fecha del presupuesto.json cuando se abrió o guardó
  let cambios = false;
  let modoCarpeta = false;   // true = trabajando con la carpeta del NAS
  // Archivos de los planos (id del plano → File). En el .json solo va el nombre del archivo;
  // la copia del plano se guarda en la carpeta del presupuesto.
  const archivosPlanos = new Map();

  const $ = sel => document.querySelector(sel);
  const cat = () => pres.precios;
  // Los datos de la empresa (logo, nombre, cuenta, pie) no son precios: salen siempre del catálogo actual
  const DATOS_EMPRESA = ['logo', 'empresa', 'iban', 'textoPie'];
  const catImprimir = () => {
    if (!catActual) return cat();
    const parametros = { ...cat().parametros };
    DATOS_EMPRESA.forEach(k => { parametros[k] = catActual.parametros[k]; });
    return { ...cat(), parametros };
  };
  const hoy = () => new Date().toISOString().slice(0, 10);
  const euros = n => (n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const dec = (n, d = 2) => (n || 0).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const opt = (valor, texto, sel) => `<option value="${esc(valor)}"${sel ? ' selected' : ''}>${esc(texto)}</option>`;
  const copia = o => JSON.parse(JSON.stringify(o));
  const nombreMueble = (mu, m) => mu.nombre || `Mueble ${m + 1}`;
  // index_piezas.html: solo para introducir piezas, sin precios ni totales (lo que lleva la clase
  // «precio» se oculta con CSS; aquí solo se quitan los precios de los textos de los desplegables)
  const SIN_PRECIOS = !!window.SIN_PRECIOS;
  const AVISO_SIN_CARPETA = 'Este navegador no puede guardar en la carpeta: el archivo se ha descargado en «Descargas». Abre la app con Chrome o Edge.';
  const conPrecio = (texto, precio) => SIN_PRECIOS ? texto : `${texto} (${dec(precio)} €)`;
  const listaConceptos = valor => (Array.isArray(valor) ? valor : String(valor || '').split(/\r?\n/))
    .map(t => String(t).trim()).filter(Boolean);
  const claveConcepto = texto => Catalogo.normalizar(texto);

  function prepararListasProyecto(p) {
    p.conceptosProyecto = listaConceptos(p.conceptosProyecto);
    p.valorado = listaConceptos(p.valorado).join('\n');
    p.noValorado = listaConceptos(p.noValorado).join('\n');
    [...listaConceptos(p.valorado), ...listaConceptos(p.noValorado)].forEach(concepto => {
      if (!CONCEPTOS_PROYECTO.some(x => claveConcepto(x) === claveConcepto(concepto))
        && !p.conceptosProyecto.some(x => claveConcepto(x) === claveConcepto(concepto))) p.conceptosProyecto.push(concepto);
    });
  }

  function pintarListasProyecto() {
    if (!pres) return;
    const conceptos = [...CONCEPTOS_PROYECTO, ...pres.conceptosProyecto];
    const extras = [...listaConceptos(pres.valorado), ...listaConceptos(pres.noValorado)];
    extras.forEach(concepto => {
      if (!conceptos.some(x => claveConcepto(x) === claveConcepto(concepto))) conceptos.push(concepto);
    });
    const unicos = conceptos.filter((concepto, i) => conceptos.findIndex(x => claveConcepto(x) === claveConcepto(concepto)) === i);
    [['valorado', '#lista-valorado'], ['noValorado', '#lista-no-valorado']].forEach(([lista, selector]) => {
      const el = $(selector);
      if (!el) return;
      const elegidos = listaConceptos(pres[lista]);
      el.innerHTML = unicos.map(concepto => `<label class="concepto-checkbox">
        <input type="checkbox" data-proyecto-lista="${lista}" data-concepto="${esc(concepto)}"${elegidos.some(x => claveConcepto(x) === claveConcepto(concepto)) ? ' checked' : ''}>
        <span>${esc(concepto)}</span>
      </label>`).join('');
    });
  }

  function cambiarConceptoProyecto(lista, concepto, marcado) {
    const otraLista = lista === 'valorado' ? 'noValorado' : 'valorado';
    const clave = claveConcepto(concepto);
    const conceptos = listaConceptos(pres[lista]).filter(x => claveConcepto(x) !== clave);
    if (marcado) conceptos.push(concepto);
    pres[lista] = conceptos.join('\n');
    if (marcado) pres[otraLista] = listaConceptos(pres[otraLista]).filter(x => claveConcepto(x) !== clave).join('\n');
  }

  // ------------------------------------------------------------------ modelo
  function acabadoPorDefecto(codigoFamilia) {
    const fam = Catalogo.familia(cat(), codigoFamilia);
    if (!fam?.acabadoSuperficial) return SIN;
    return Catalogo.acabadosDe(cat(), codigoFamilia)[0]?.nombre || SIN;
  }

  function piezaNueva(codigoFamilia, datos = {}) {
    return {
      nombre: '', largo: '', ancho: '', cantidad: 1,
      cantos: [false, false, false, false],
      acabado: acabadoPorDefecto(codigoFamilia), dosCaras: false,
      ...datos
    };
  }

  function seccionNueva(codigoFamilia, acabado, grosor) {
    const c = cat();
    const fam = Catalogo.familia(c, codigoFamilia) || c.familias[0];
    const tabs = Catalogo.tablerosDe(c, fam.codigo);
    const t = tabs.find(x => x.acabado === acabado && x.grosor === grosor) || tabs[0];
    return {
      familia: fam.codigo, acabado: t?.acabado || '', grosor: t?.grosor || 0,
      medida: fam.medida || c.medidas[0] || '', modo: 'TABLERO_ENTERO',
      piezas: [], excluir: {}
    };
  }

  function muebleNuevo(nombre = '', familia) {
    const s = seccionNueva(familia || cat().familias[0]?.codigo);
    s.piezas.push(piezaNueva(s.familia));
    return { nombre, activo: true, secciones: [s], herrajes: [], extras: [] };
  }

  function presupuestoVacio() {
    pres = {
      version: 6, numero: '', fecha: hoy(),
      cliente: { codigo: '', nombre: '', contacto: '' }, referencia: '', descripcion: '',
      valorado: '', noValorado: '', conceptosProyecto: [], planos: [],
      descuento: { activo: false, porcentaje: catActual.parametros.descuentoCarpinteroPct },
      recargoActivo: true,
      muebles: [], precios: catActual
    };
    pres.muebles.push(muebleNuevo());
    return pres;
  }

  // Completa campos que pueden faltar en presupuestos guardados
  function prepararCargado(p) {
    p.cliente = p.cliente || { nombre: '', contacto: '' };
    p.cliente.codigo = p.cliente.codigo || '';
    prepararListasProyecto(p);
    p.descuento = p.descuento || { activo: false, porcentaje: catActual.parametros.descuentoCarpinteroPct };
    p.precios = p.precios || catActual;
    if (p.recargoActivo === undefined) p.recargoActivo = true;
    p.planos = p.planos || [];
    // Antes de la versión 6 el pulido se cobraba por todo el perímetro: se marcan los 4 lados
    // para que el presupuesto guardado no cambie de precio
    const pulidoAntiguo = (p.version || 0) < 6;
    p.version = 6;
    if (!p.muebles) {
      // Guardado antes de existir los apartados: todo va a un único mueble
      p.muebles = [{ nombre: '', secciones: p.secciones || [], extras: p.extras || [] }];
      delete p.secciones; delete p.extras;
    }
    p.muebles.forEach(mu => {
      mu.extras = mu.extras || [];
      mu.herrajes = mu.herrajes || [];
      if (mu.activo === undefined) mu.activo = true;
      mu.secciones.forEach(s => {
        s.excluir = s.excluir || {};
        const pulido = pulidoAntiguo && Catalogo.familia(p.precios, s.familia)?.canto === 'PULIDO';
        s.piezas.forEach(pz => { pz.cantos = pulido ? [true, true, true, true] : pz.cantos || [false, false, false, false]; });
      });
    });
    return p;
  }

  // --------------------------------------------------------------- pintado
  function pintarTodo() {
    document.querySelectorAll('.app [data-bind]').forEach(el => {
      if (el.closest('#muebles, #desglose, #generador')) return;
      const v = el.dataset.bind.split('.').reduce((o, k) => o?.[k], pres);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
    });
    pintarListasProyecto();
    Mueble.rellenarMateriales(cat());
    pintarNombresPieza();
    pintarPlanos();
    pintarMuebles();
    avisoPrecios();
    recalcular();
  }

  function htmlSeccion(sec, m, i) {
    const c = cat();
    const fam = Catalogo.familia(c, sec.familia);
    // En los materiales pulidos (MDF) los lados marcados son los que se pulen
    const conCanto = ['CANTO', 'PULIDO', 'CANTEADO'].includes(fam?.canto);
    const textoCanto = fam?.canto === 'PULIDO' ? 'Pulido' : fam?.canto === 'CANTEADO' ? 'Canteado' : 'Canto';
    const conAcabado = fam?.acabadoSuperficial;
    const tabs = Catalogo.tablerosDe(c, sec.familia);
    // Primero se elige el acabado (con búsqueda) y después el grueso que haya de ese acabado
    const acabadosTab = [...new Map(tabs.map(t => [t.acabado, t])).values()];
    const grosores = tabs.filter(t => t.acabado === sec.acabado);
    const tabActual = grosores.some(t => t.grosor === sec.grosor);
    const acabados = conAcabado ? [SIN, ...Catalogo.acabadosDe(c, sec.familia).map(a => a.nombre)] : [];

    const filas = sec.piezas.map((pz, j) => `
      <tr data-p="${j}">
        <td><input type="text" data-bind="pz.nombre" value="${esc(pz.nombre)}" placeholder="Pieza ${j + 1}" list="nombres-pieza"></td>
        <td><input type="number" class="num" data-bind="pz.largo" value="${esc(pz.largo)}" min="0" placeholder="mm"></td>
        <td><input type="number" class="num" data-bind="pz.ancho" value="${esc(pz.ancho)}" min="0" placeholder="mm"></td>
        <td><input type="number" class="num corto" data-bind="pz.cantidad" value="${esc(pz.cantidad)}" min="1"></td>
        ${conCanto ? `<td class="cantos">${['L1', 'L2', 'A1', 'A2'].map((t, k) =>
          `<label title="${textoCanto} en ${k < 2 ? 'largo' : 'ancho'} ${k % 2 + 1}"><input type="checkbox" data-bind="pz.canto" data-k="${k}"${pz.cantos[k] ? ' checked' : ''}>${t}</label>`).join('')}
          <button class="mini" data-accion="cantos-todos" title="Marcar / desmarcar los 4 lados">4</button></td>` : ''}
        ${conAcabado ? `<td class="acabado-celda"><select data-bind="pz.acabado">${acabados.map(a => opt(a, a, a === pz.acabado)).join('')}</select>
          <label title="Acabado por las dos caras"><input type="checkbox" data-bind="pz.dosCaras"${pz.dosCaras ? ' checked' : ''}>2 caras</label></td>` : ''}
        <td class="num salida" data-out="m2"></td>
        <td class="num salida precio" data-out="coste"></td>
        <td class="acciones">
          <button class="mini" data-accion="duplicar-pieza" title="Duplicar fila">⧉</button>
          <button class="mini peligro" data-accion="borrar-pieza" title="Borrar fila">✕</button>
        </td>
      </tr>`).join('');

    return `
    <div class="seccion" data-s="${i}">
      <div class="seccion-cabecera">
        <h3>Material ${i + 1}</h3>
        <label>Material <select data-bind="sec.familia">${c.familias.map(f => opt(f.codigo, f.nombre, f.codigo === sec.familia)).join('')}</select></label>
        <label class="crece">Acabado tablero <input type="text" data-bind="sec.acabado" value="${esc(sec.acabado)}"
          list="acabados-${m}-${i}" placeholder="Escribe para buscar…" autocomplete="off" title="Escribe parte del nombre o del código y elige de la lista"></label>
        <datalist id="acabados-${m}-${i}">${acabadosTab.map(t => `<option value="${esc(t.acabado)}">${esc(t.codigo)}</option>`).join('')}</datalist>
        <label>Grueso <select data-bind="sec.grosor">
          ${tabActual ? '' : opt('', `⚠ ${sec.grosor} mm (ya no está en el catálogo)`, true)}
          ${grosores.map(t => opt(t.grosor, Catalogo.textoGrosor(t), t.grosor === sec.grosor)).join('')}
        </select></label>
        <label>Medida tablero <select data-bind="sec.medida">${c.medidas.map(x => opt(x, x.replace('x', ' × ') + ' cm', x === sec.medida)).join('')}</select></label>
        <label>Coste tablero <select data-bind="sec.modo">
          ${opt('TABLERO_ENTERO', 'Tableros enteros', sec.modo !== 'M2_MERMA')}
          ${opt('M2_MERMA', 'm² de pieza + merma', sec.modo === 'M2_MERMA')}
        </select></label>
        <div class="seccion-botones">
          <button class="mini" data-accion="duplicar-seccion" title="Duplicar este material con sus piezas">⧉</button>
          <button class="mini peligro" data-accion="borrar-seccion" title="Eliminar este material">✕</button>
        </div>
      </div>
      <table class="tabla tabla-piezas">
        <thead><tr>
          <th>Pieza</th><th class="num">Largo</th><th class="num">Ancho</th><th class="num">Cant.</th>
          ${conCanto ? `<th>${textoCanto === 'Canto' ? 'Cantos' : textoCanto}</th>` : ''}${conAcabado ? '<th>Acabado</th>' : ''}
          <th class="num">m²</th><th class="num precio">€</th><th></th>
        </tr></thead>
        <tbody>${filas}</tbody>
      </table>
      <div class="seccion-pie">
        <button class="anadir" data-accion="anadir-pieza">➕ Añadir pieza <small>(o Intro en la última fila)</small></button>
        <span class="seccion-totales precio" data-out="seccion"></span>
      </div>
    </div>`;
  }

  function htmlExtras(mu) {
    const c = cat();
    return mu.extras.map((ex, e) => `
      <tr data-e="${e}">
        <td><select data-bind="ex.producto">
          ${opt('', 'Otro (escribir)', !ex.producto)}
          ${c.extras.map(x => opt(x.nombre, conPrecio(x.nombre, x.precio), x.nombre === ex.producto)).join('')}
        </select></td>
        <td><input type="text" data-bind="ex.nombre" value="${esc(ex.nombre)}" placeholder="Descripción"></td>
        <td class="precio"><input type="number" class="num" data-bind="ex.precio" value="${esc(ex.precio)}" step="0.01" min="0"></td>
        <td><input type="number" class="num corto" data-bind="ex.cantidad" value="${esc(ex.cantidad)}" min="0"></td>
        <td class="num salida precio" data-out="extra"></td>
        <td class="acciones"><button class="mini peligro" data-accion="borrar-extra" title="Borrar">✕</button></td>
      </tr>`).join('');
  }

  // Herrajes: primero el tipo (bisagras, cajones…) y después el modelo de ese tipo
  function htmlHerrajes(mu) {
    const c = cat();
    const categorias = Catalogo.categoriasHerraje(c);
    return mu.herrajes.map((hj, e) => {
      const cats = !hj.categoria || categorias.includes(hj.categoria) ? categorias : [...categorias, hj.categoria];
      const modelos = Catalogo.herrajes(c).filter(x => x.categoria === hj.categoria);
      return `
      <tr data-h="${e}">
        <td><select data-bind="hj.categoria">${cats.map(k => opt(k, k, k === hj.categoria)).join('')}${opt('', 'Otro', !hj.categoria)}</select></td>
        <td><select data-bind="hj.producto">
          ${modelos.map(x => opt(x.nombre, conPrecio(x.nombre, x.precio), x.nombre === hj.producto)).join('')}
          ${opt('', 'Otro (escribir)', !hj.producto)}
        </select></td>
        <td><input type="text" data-bind="hj.nombre" value="${esc(hj.nombre)}" placeholder="Descripción"></td>
        <td class="precio"><input type="number" class="num" data-bind="hj.precio" value="${esc(hj.precio)}" step="0.01" min="0"></td>
        <td><input type="number" class="num corto" data-bind="hj.cantidad" value="${esc(hj.cantidad)}" min="0"></td>
        <td class="num salida precio" data-out="herraje"></td>
        <td class="acciones"><button class="mini peligro" data-accion="borrar-herraje" title="Borrar">✕</button></td>
      </tr>`;
    }).join('');
  }

  // Desplegable del nombre de pieza: los habituales del catálogo y los ya usados en este presupuesto.
  // Los nombres de pieza no son precios: salen siempre del catálogo actual.
  function pintarNombresPieza() {
    const nombres = Catalogo.piezas(catActual).map(p => p.nombre);
    pres.muebles.forEach(mu => mu.secciones.forEach(s => s.piezas.forEach(pz => {
      const n = String(pz.nombre || '').trim();
      if (n && !nombres.some(x => Catalogo.normalizar(x) === Catalogo.normalizar(n))) nombres.push(n);
    })));
    $('#nombres-pieza').innerHTML = nombres.map(n => `<option value="${esc(n)}"></option>`).join('');
  }

  // Cantos habituales de una pieza por su nombre, si su material los lleva
  function cantosHabituales(familia, nombre) {
    const fam = Catalogo.familia(cat(), familia);
    if (!fam || fam.canto === 'NO') return null;
    return Catalogo.cantosPieza(catActual, nombre);
  }

  function pintarPlanos() {
    $('#planos-lista').innerHTML = pres.planos.map((pl, k) => `
      <div class="plano" data-pl="${k}">
        <span class="plano-nombre">${pl.tipo === 'application/pdf' ? '📄' : '🖼️'} ${esc(pl.nombre)}</span>
        <button class="mini" data-accion="ver-plano" title="Abrir el plano">Ver</button>
        <button class="mini peligro" data-accion="quitar-plano" title="Quitar el plano del presupuesto">✕</button>
      </div>`).join('');
  }

  function pintarMuebles() {
    const n = pres.muebles.length;
    $('#muebles').innerHTML = pres.muebles.map((mu, m) => `
      <section class="mueble${mu.activo === false ? ' inactivo' : ''}" data-m="${m}">
        <div class="mueble-cabecera">
          <label class="interruptor" title="Si lo desactivas, este mueble no sale en el presupuesto ni suma en el total">
            <input type="checkbox" data-bind="mu.activo"${mu.activo === false ? '' : ' checked'}><span>Incluir</span></label>
          <input type="text" class="mueble-nombre" data-bind="mu.nombre" value="${esc(mu.nombre)}"
            placeholder="Mueble ${m + 1} (ej: Armario dormitorio) — sale en el PDF del cliente">
          <span class="mueble-precio precio" data-out="mueble"></span>
          <div class="seccion-botones">
            <button class="mini" data-accion="subir-mueble" title="Subir"${m === 0 ? ' disabled' : ''}>↑</button>
            <button class="mini" data-accion="bajar-mueble" title="Bajar"${m === n - 1 ? ' disabled' : ''}>↓</button>
            <button class="mini" data-accion="duplicar-mueble" title="Duplicar este mueble">⧉</button>
            <button class="mini peligro" data-accion="borrar-mueble" title="Eliminar este mueble">✕</button>
          </div>
        </div>
        ${mu.secciones.map((sec, i) => htmlSeccion(sec, m, i)).join('')}
        <button class="anadir" data-accion="anadir-seccion">➕ Añadir material a este mueble</button>
        <div class="mueble-extras">
          <h3>Herrajes <small>(bisagras, cajones…)</small></h3>
          ${mu.herrajes.length ? `<table class="tabla tabla-extras tabla-herrajes">
            <thead><tr><th>Tipo</th><th>Modelo</th><th>Descripción</th><th class="num precio">Precio €</th><th class="num">Cant.</th><th class="num precio">Total</th><th></th></tr></thead>
            <tbody>${htmlHerrajes(mu)}</tbody></table>` : ''}
          <button class="anadir" data-accion="anadir-herraje">➕ Añadir herraje</button>
        </div>
        <div class="mueble-extras">
          <h3>Extras</h3>
          ${mu.extras.length ? `<table class="tabla tabla-extras">
            <thead><tr><th>Producto</th><th>Descripción</th><th class="num precio">Precio €</th><th class="num">Cant.</th><th class="num precio">Total</th><th></th></tr></thead>
            <tbody>${htmlExtras(mu)}</tbody></table>` : ''}
          <button class="anadir" data-accion="anadir-extra">➕ Añadir extra</button>
        </div>
      </section>`).join('');
    Mueble.rellenarDestinos(pres.muebles.map(nombreMueble));
  }

  function pintarDesglose() {
    const c = cat();
    const celda = (clave, importe, excluido) =>
      `<td class="num"><label class="${excluido ? 'excluido' : ''}">${euros(importe)}
        <input type="checkbox" data-excl="${clave}"${excluido ? '' : ' checked'}></label></td>`;
    let html = `<table class="tabla tabla-desglose"><thead><tr><th>Material / extra</th>
      ${Calculo.CONCEPTOS.map(([, t]) => `<th class="num">${t}</th>`).join('')}<th class="num">Subtotal</th></tr></thead><tbody>`;
    pres.muebles.forEach((mu, m) => {
      const rm = res.muebles[m];
      if (pres.muebles.length > 1) {
        html += `<tr class="fila-mueble"><td colspan="${Calculo.CONCEPTOS.length + 2}">${esc(nombreMueble(mu, m))}${mu.activo === false ? ' — no incluido' : ''}</td></tr>`;
      }
      mu.secciones.forEach((sec, i) => {
        const r = rm.secciones[i];
        const fam = Catalogo.familia(c, sec.familia);
        html += `<tr><td>${i + 1}. ${esc(fam?.nombre || sec.familia)} – ${esc(sec.acabado)} ${sec.grosor} mm</td>
          ${Calculo.CONCEPTOS.map(([k]) => celda(`s|${m}|${i}|${k}`, r.costes[k], sec.excluir[k])).join('')}
          <td class="num"><strong>${euros(r.subtotal)}</strong></td></tr>`;
      });
      mu.herrajes.forEach((hj, e) => {
        html += `<tr><td>Herraje: ${esc(hj.nombre || hj.producto || hj.categoria || 'Herraje')}</td>
          <td colspan="${Calculo.CONCEPTOS.length - 1}"></td>${celda(`h|${m}|${e}`, rm.herrajes[e], hj.excluir)}
          <td class="num"><strong>${euros(hj.excluir ? 0 : rm.herrajes[e])}</strong></td></tr>`;
      });
      mu.extras.forEach((ex, e) => {
        html += `<tr><td>Extra:${esc(ex.nombre || ex.producto || 'Extra')}</td>
          <td colspan="${Calculo.CONCEPTOS.length - 1}"></td>${celda(`e|${m}|${e}`, rm.extras[e], ex.excluir)}
          <td class="num"><strong>${euros(ex.excluir ? 0 : rm.extras[e])}</strong></td></tr>`;
      });
    });
    html += '</tbody></table>';
    $('#desglose').innerHTML = html;
  }

  function pintarResumen() {
    const p = cat().parametros;
    const fila = (t, v, cls = '') => `<div class="fila ${cls}"><span>${t}</span><span>${v}</span></div>`;
    let html = '';
    if (pres.muebles.length > 1) {
      html += '<div class="resumen-muebles">' + pres.muebles.map((mu, m) => mu.activo === false
        ? fila(`<s>${esc(nombreMueble(mu, m))}</s>`, 'no incluido', 'apagado')
        : fila(esc(nombreMueble(mu, m)), euros(res.muebles[m].precio))).join('') + '</div>';
    }
    // El recargo por escala va después del acabado: se aplica sobre materiales + acabado
    html += fila('Materiales, mecanizado y extras', euros(res.base));
    if (res.acabado > 0) html += fila('+ Acabado superficial y lijado (opcional)', euros(res.acabado));
    if (pres.recargoActivo !== false) html += fila(`+ Recargo por escala (${dec(res.recargoPct, 0)} %${res.acabado > 0 ? ' s/ materiales y acabado' : ''})`, euros(res.recargo));
    if (pres.descuento.activo) html += fila(`− Descuento carpintero (${dec(res.descuentoPct, 1)} % s/ tablero y canto)`, '−' + euros(res.descuento), 'verde');
    html += fila('Base imponible', euros(res.total), 'negrita separador');
    if (res.acabadoTotal > 0) html += fila('Sin el acabado opcional', euros(res.subtotal), 'pequeno');
    html += fila(`IVA (${dec(p.ivaPct, 0)} %)`, euros(res.iva));
    html += fila('TOTAL (IVA incluido)', euros(res.totalConIva), 'total');
    html += fila(`Pago inicial (${dec(res.pagoInicialPct, 0)} %)`, euros(res.pagoInicial), 'pequeno');
    const avisos = [];
    res.muebles.forEach((rm, m) => rm.secciones.forEach((r, i) => {
      if (r.aviso) avisos.push(`${nombreMueble(pres.muebles[m], m)}, material ${i + 1}: ${r.aviso}`);
    }));
    if (avisos.length) html += `<p class="error">⚠ ${avisos.map(esc).join('<br>⚠ ')}</p>`;
    html += `<div class="botones resumen-botones">
      <button class="principal" data-accion="guardar">💾 Guardar</button>
      <button class="principal" data-accion="pdf-cliente">🖨️ PDF cliente</button></div>`;
    $('#resumen').innerHTML = html;
  }

  function recalcular() {
    res = Calculo.calcular(pres, cat());
    const p = cat().parametros;
    document.querySelectorAll('#muebles section[data-m]').forEach(mEl => {
      const rm = res.muebles[+mEl.dataset.m];
      mEl.querySelector('[data-out=mueble]').innerHTML = euros(rm.precio) +
        (rm.acabadoTotal > 0 ? ` <small>+ ${euros(rm.acabadoTotal)} acabado opcional</small>` : '');
      mEl.querySelectorAll('.seccion[data-s]').forEach(sEl => {
        const r = rm.secciones[+sEl.dataset.s];
        sEl.querySelectorAll('tr[data-p]').forEach(tr => {
          const rp = r.piezas[+tr.dataset.p];
          tr.querySelector('[data-out=m2]').textContent = rp.m2 ? dec(rp.m2) : '';
          tr.querySelector('[data-out=coste]').textContent = rp.coste ? dec(rp.coste) : '';
        });
        sEl.querySelector('[data-out=seccion]').innerHTML = r.aviso ? `<span class="error">⚠ ${r.aviso}</span>` :
          `${dec(r.m2Piezas)} m² piezas · ${dec(r.m2Neto)} m² con merma ${dec(p.mermaPct, 0)} % · ` +
          `${dec(r.tableros, 1)} tablero(s) · ${dec(r.mlCorte)} ml corte · ${dec(r.mlCanteado)} ml canteado` +
          (r.rollos ? ` (${r.rollos} rollo${r.rollos > 1 ? 's' : ''})` : '') +
          ` · <strong>${euros(r.subtotal)}</strong>`;
      });
      mEl.querySelectorAll('tr[data-e]').forEach(tr => {
        tr.querySelector('[data-out=extra]').textContent = euros(rm.extras[+tr.dataset.e]);
      });
      mEl.querySelectorAll('tr[data-h]').forEach(tr => {
        tr.querySelector('[data-out=herraje]').textContent = euros(rm.herrajes[+tr.dataset.h]);
      });
    });
    pintarDesglose();
    pintarResumen();
    pintarCabecera();
  }

  function pintarCabecera() {
    const nombre = pres.cliente.nombre ? ` · ${pres.cliente.nombre}` : '';
    $('#titulo-presupuesto').textContent = (pres.numero ? `Presupuesto ${pres.numero}` : 'Presupuesto nuevo') + nombre;
    $('#estado-guardado').textContent = cambios ? '● Cambios sin guardar' : (pres.numero ? '✓ Guardado' : '');
    $('#estado-guardado').className = 'estado ' + (cambios ? 'pendiente' : 'ok');
  }

  function avisoPrecios() {
    const el = $('#aviso-precios');
    if (Catalogo.mismosPrecios(pres.precios, catActual)) { el.hidden = true; return; }
    const fecha = new Date(pres.precios.fecha).toLocaleDateString('es-ES');
    el.innerHTML = `Este presupuesto usa los precios del catálogo del ${fecha}, distintos de los actuales.
      <button data-accion="actualizar-precios">Actualizar a precios actuales</button>`;
    el.hidden = false;
  }

  // --------------------------------------------------------------- cambios
  function marcarCambios() {
    cambios = true;
    clearTimeout(marcarCambios.t);
    marcarCambios.t = setTimeout(guardarBorrador, 800);
  }

  // Copia de seguridad en el navegador por si se cierra sin guardar
  function guardarBorrador() {
    if (!cambios || !pres) return;
    try { localStorage.setItem(CLAVE_BORRADOR, JSON.stringify({ pres, fechaArchivo })); } catch (e) { /* sin almacenamiento */ }
  }

  function borrarBorrador() {
    clearTimeout(marcarCambios.t);
    try { localStorage.removeItem(CLAVE_BORRADOR); } catch (e) { /* nada */ }
  }

  const indice = (el, d) => {
    const c = el.closest(`[data-${d}]`);
    return c ? +c.dataset[d] : null;
  };

  // Mueble, sección, pieza, extra y herraje a los que pertenece un elemento de la pantalla
  function lugar(el) {
    const m = indice(el, 'm'), s = indice(el, 's'), p = indice(el, 'p'), e = indice(el, 'e'), h = indice(el, 'h');
    const mu = pres.muebles[m];
    const sec = mu?.secciones[s];
    return { m, s, p, e, h, mu, sec, pz: sec?.piezas[p], ex: mu?.extras[e], hj: mu?.herrajes[h] };
  }

  function repintar() { pintarNombresPieza(); pintarMuebles(); recalcular(); }

  function alCambiarCampo(el) {
    const b = el.dataset.bind;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    const { mu, sec, pz, ex, hj } = lugar(el);
    let estructura = false;

    if (b === 'pz.canto') pz.cantos[+el.dataset.k] = v;
    else if (b === 'pz.nombre') {
      pz.nombre = v;
      // Nombre habitual elegido del desplegable: se ponen sus cantos
      const cantos = cantosHabituales(sec.familia, v);
      if (cantos) {
        pz.cantos = cantos;
        el.closest('tr').querySelectorAll('[data-bind="pz.canto"]').forEach(ch => { ch.checked = cantos[+ch.dataset.k]; });
      }
    }
    else if (b.startsWith('pz.')) pz[b.slice(3)] = v;
    else if (b === 'sec.familia') { cambiarFamilia(sec, v); estructura = true; }
    else if (b === 'sec.acabado') {
      // Solo vale un acabado del catálogo; se mantiene el grueso si existe en el nuevo acabado
      const tabs = Catalogo.tablerosDe(cat(), sec.familia)
        .filter(t => Catalogo.normalizar(t.acabado) === Catalogo.normalizar(v));
      if (!tabs.length) return;
      const t = tabs.find(t => t.grosor === sec.grosor) || tabs[0];
      Object.assign(sec, { acabado: t.acabado, grosor: t.grosor });
      estructura = true;
    }
    else if (b === 'sec.grosor') {
      if (!v) return;
      sec.grosor = Number(v);
      estructura = true;
    }
    else if (b.startsWith('sec.')) sec[b.slice(4)] = v;
    else if (b === 'ex.producto') {
      const x = cat().extras.find(x => x.nombre === v);
      Object.assign(ex, { producto: v, nombre: x ? x.nombre : '', precio: x ? x.precio : '' });
      estructura = true;
    }
    else if (b.startsWith('ex.')) ex[b.slice(3)] = v;
    else if (b === 'hj.categoria' || b === 'hj.producto') {
      // Al cambiar el tipo se propone su primer modelo
      const categoria = b === 'hj.categoria' ? v : hj.categoria;
      const x = Catalogo.herrajes(cat()).find(x => x.categoria === categoria && (b === 'hj.categoria' || x.nombre === v));
      Object.assign(hj, { categoria, producto: x ? x.nombre : '', nombre: x ? x.nombre : '', precio: x ? x.precio : '' });
      estructura = true;
    }
    else if (b.startsWith('hj.')) hj[b.slice(3)] = v;
    else if (b === 'mu.nombre') { mu.nombre = v; Mueble.rellenarDestinos(pres.muebles.map(nombreMueble)); }
    else if (b === 'mu.activo') { mu.activo = v; el.closest('.mueble').classList.toggle('inactivo', !v); }
    else {
      const ruta = b.split('.');
      const ultimo = ruta.pop();
      ruta.reduce((o, k) => o[k], pres)[ultimo] = v;
    }
    marcarCambios();
    if (estructura) pintarMuebles();
    recalcular();
  }

  function cambiarFamilia(sec, codigo) {
    const nueva = seccionNueva(codigo);
    const fam = Catalogo.familia(cat(), codigo);
    const validos = [SIN, ...Catalogo.acabadosDe(cat(), codigo).map(a => a.nombre)];
    Object.assign(sec, { familia: nueva.familia, acabado: nueva.acabado, grosor: nueva.grosor, medida: nueva.medida });
    sec.piezas.forEach(pz => {
      if (fam.canto === 'NO') pz.cantos = [false, false, false, false];
      if (!fam.acabadoSuperficial) { pz.acabado = SIN; pz.dosCaras = false; }
      else if (!validos.includes(pz.acabado)) pz.acabado = acabadoPorDefecto(codigo);
    });
  }

  // --------------------------------------------------------------- acciones
  const acciones = {
    'anadir-mueble'() {
      pres.muebles.push(muebleNuevo());
      marcarCambios(); repintar();
      const ultimo = document.querySelector(`#muebles section[data-m="${pres.muebles.length - 1}"]`);
      ultimo?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      ultimo?.querySelector('.mueble-nombre')?.focus({ preventScroll: true });
    },
    'borrar-mueble'(el) {
      const { m, mu } = lugar(el);
      const conPiezas = mu.secciones.some(s => s.piezas.some(p => p.largo || p.ancho)) || mu.extras.length || mu.herrajes.length;
      if (conPiezas && !confirm(`¿Eliminar «${nombreMueble(mu, m)}» con todas sus piezas, herrajes y extras?`)) return;
      pres.muebles.splice(m, 1);
      if (!pres.muebles.length) pres.muebles.push(muebleNuevo());
      marcarCambios(); repintar();
    },
    'duplicar-mueble'(el) {
      const { m, mu } = lugar(el);
      const nuevo = copia(mu);
      nuevo.nombre = mu.nombre ? `${mu.nombre} (copia)` : '';
      pres.muebles.splice(m + 1, 0, nuevo);
      marcarCambios(); repintar();
    },
    'subir-mueble'(el) { moverMueble(lugar(el).m, -1); },
    'bajar-mueble'(el) { moverMueble(lugar(el).m, 1); },
    'anadir-seccion'(el) {
      const { m, mu } = lugar(el);
      const ultima = mu.secciones[mu.secciones.length - 1];
      const s = seccionNueva(ultima?.familia || cat().familias[0].codigo);
      s.piezas.push(piezaNueva(s.familia));
      mu.secciones.push(s);
      marcarCambios(); repintar();
      enfocar(m, mu.secciones.length - 1, 0);
    },
    'borrar-seccion'(el) {
      const { s, mu } = lugar(el);
      const n = mu.secciones[s].piezas.filter(p => p.largo || p.ancho).length;
      if (n > 1 && !confirm(`¿Eliminar el material ${s + 1} con sus ${n} piezas?`)) return;
      mu.secciones.splice(s, 1);
      marcarCambios(); repintar();
    },
    'duplicar-seccion'(el) {
      const { s, mu } = lugar(el);
      mu.secciones.splice(s + 1, 0, copia(mu.secciones[s]));
      marcarCambios(); repintar();
    },
    'anadir-pieza'(el) { const { m, s } = lugar(el); anadirPieza(m, s); },
    'duplicar-pieza'(el) {
      const { m, s, p, sec } = lugar(el);
      sec.piezas.splice(p + 1, 0, copia(sec.piezas[p]));
      marcarCambios(); repintar();
      enfocar(m, s, p + 1);
    },
    'borrar-pieza'(el) {
      const { p, sec } = lugar(el);
      sec.piezas.splice(p, 1);
      marcarCambios(); repintar();
    },
    'cantos-todos'(el) {
      const { pz } = lugar(el);
      const marcar = !pz.cantos.every(Boolean);
      pz.cantos = [marcar, marcar, marcar, marcar];
      marcarCambios(); repintar();
    },
    'anadir-extra'(el) {
      const { m, mu } = lugar(el);
      const x = cat().extras[0];
      mu.extras.push({ producto: x?.nombre || '', nombre: x?.nombre || '', precio: x?.precio ?? '', cantidad: 1 });
      marcarCambios(); repintar();
      document.querySelector(`#muebles section[data-m="${m}"] tr[data-e="${mu.extras.length - 1}"] select`)?.focus();
    },
    'borrar-extra'(el) {
      const { e, mu } = lugar(el);
      mu.extras.splice(e, 1);
      marcarCambios(); repintar();
    },
    'anadir-herraje'(el) {
      const { m, mu } = lugar(el);
      // Se propone el mismo tipo que el último herraje, o el primero del catálogo
      const ultimo = mu.herrajes[mu.herrajes.length - 1];
      const x = Catalogo.herrajes(cat()).find(x => !ultimo || x.categoria === ultimo.categoria) || Catalogo.herrajes(cat())[0];
      mu.herrajes.push({ categoria: x?.categoria || '', producto: x?.nombre || '', nombre: x?.nombre || '', precio: x?.precio ?? '', cantidad: 1 });
      marcarCambios(); repintar();
      document.querySelector(`#muebles section[data-m="${m}"] tr[data-h="${mu.herrajes.length - 1}"] select`)?.focus();
    },
    'borrar-herraje'(el) {
      const { h, mu } = lugar(el);
      mu.herrajes.splice(h, 1);
      marcarCambios(); repintar();
    },
    'adjuntar-plano'() { $('#archivo-plano').click(); },
    'anadir-concepto-proyecto'(el) {
      const lista = el.dataset.lista;
      if (lista !== 'valorado' && lista !== 'noValorado') return;
      const input = el.closest('.anadir-concepto').querySelector('input');
      const concepto = input.value.trim();
      if (!concepto) return;
      if (![...CONCEPTOS_PROYECTO, ...pres.conceptosProyecto].some(x => claveConcepto(x) === claveConcepto(concepto))) {
        pres.conceptosProyecto.push(concepto);
      }
      cambiarConceptoProyecto(lista, concepto, true);
      input.value = '';
      marcarCambios();
      pintarListasProyecto();
    },
    async 'ver-plano'(el) {
      const pl = pres.planos[indice(el, 'pl')];
      const f = await archivoPlano(pl);
      if (!f) return alert(`No se encuentra el archivo del plano «${pl.nombre}».`);
      window.open(URL.createObjectURL(new Blob([f], { type: pl.tipo })), '_blank');
    },
    'quitar-plano'(el) {
      const k = indice(el, 'pl');
      if (!confirm(`¿Quitar el plano «${pres.planos[k].nombre}» del presupuesto?`)) return;
      pres.planos.splice(k, 1);
      marcarCambios(); pintarPlanos(); pintarCabecera();
    },
    'actualizar-precios'() {
      if (!confirm('Se recalculará el presupuesto con los precios actuales del catálogo. ¿Continuar?')) return;
      pres.precios = catActual;
      pres.muebles.forEach(mu => {
        // Los extras que ahora están en la pestaña Herrajes del catálogo pasan a herrajes
        mu.extras = mu.extras.filter(ex => {
          const h = ex.producto && Catalogo.herraje(catActual, ex.producto);
          if (h) mu.herrajes.push({ categoria: h.categoria, producto: h.nombre, nombre: ex.nombre || h.nombre, precio: ex.precio, cantidad: ex.cantidad, excluir: ex.excluir });
          return !h;
        });
        mu.extras.forEach(ex => {
          const x = catActual.extras.find(x => x.nombre === ex.producto);
          if (x) ex.precio = x.precio;
        });
        mu.herrajes.forEach(hj => {
          const x = Catalogo.herrajes(catActual).find(x => x.nombre === hj.producto);
          if (x) hj.precio = x.precio;
        });
      });
      marcarCambios(); pintarTodo();
      notificar('Precios actualizados. Recuerda guardar.');
    },
    nuevo() {
      if (cambios && !confirm('Hay cambios sin guardar. ¿Empezar un presupuesto nuevo igualmente?')) return;
      presupuestoVacio(); fechaArchivo = null; cambios = false; borrarBorrador();
      pintarTodo();
    },
    async duplicar() {
      // Los planos se leen antes de copiar, para que la copia los guarde en su carpeta
      await Promise.all(pres.planos.map(archivoPlano));
      pres = copia(pres);
      pres.planos.forEach(pl => { pl.archivo = ''; });
      Object.assign(pres, { numero: '', fecha: hoy(), precios: catActual });
      delete pres.resumen; delete pres.ubicacion;
      fechaArchivo = null;
      marcarCambios(); pintarTodo();
      notificar('Copia creada con los precios actuales. Al guardar tendrá un número nuevo.');
    },
    guardar: () => guardar(),
    abrir,
    'pdf-cliente': pdfCliente,
    async 'pdf-completo'() { if (await guardarAntesDeImprimir()) Imprimir.completo(pres, res, catImprimir()); },
    async 'recargar-catalogo'() {
      cerrarMenu();
      try {
        await cargarCatalogo();
        if (!pres.numero && !hayPiezas()) pres.precios = catActual;
        pintarTodo();
        notificar('Catálogo recargado.');
      } catch (e) { alert('No se ha podido leer el catálogo: ' + e.message); }
    },
    'descargar-plantilla'() {
      cerrarMenu();
      XLSX.writeFile(Plantilla.crear(cat()), 'plantilla_presupuesto.xlsx');
    },
    'importar-plantilla'() { cerrarMenu(); $('#archivo-plantilla').click(); },
    'importar-csv'() { cerrarMenu(); $('#archivo-csv').click(); },
    'importar-json'() {
      cerrarMenu();
      if (cambios && !confirm('Hay cambios sin guardar. ¿Importar igualmente?')) return;
      $('#archivo-json').click();
    },
    async 'conectar-erp'() {
      cerrarMenu();
      if (!modoCarpeta) return alert('Para conectar con el ERP, abre la app con la carpeta del NAS.');
      try { const t = await Erp.conectar(); if (t) notificar(t); }
      catch (e) { alert('No se ha podido conectar con el ERP: ' + e.message); }
    },
    async 'cambiar-carpeta'() {
      cerrarMenu();
      if (!Almacen.soportado) return alert('Este navegador no permite elegir carpetas. Usa Chrome o Edge.');
      try { await Almacen.elegirCarpeta(); await cargarCatalogo(); notificar('Carpeta: ' + Almacen.nombreCarpeta()); }
      catch (e) { if (e.name !== 'AbortError') alert(e.message); }
    }
  };

  const cerrarMenu = () => { $('.menu').open = false; };
  const hayPiezas = () => pres.muebles.some(mu => mu.extras.length || mu.herrajes.length || mu.secciones.some(s => s.piezas.some(p => p.largo || p.ancho)));

  // Archivo de un plano: el adjuntado en esta sesión o la copia guardada junto al presupuesto
  async function archivoPlano(pl) {
    if (!archivosPlanos.has(pl.id) && modoCarpeta) {
      const f = await Almacen.leerPlano(pres, pl);
      if (f) archivosPlanos.set(pl.id, f);
    }
    return archivosPlanos.get(pl.id) || null;
  }

  function adjuntarPlanos(archivos) {
    const malos = [];
    archivos.forEach(f => {
      const tipo = f.type || (/\.pdf$/i.test(f.name) ? 'application/pdf' : '');
      if (tipo !== 'application/pdf' && !tipo.startsWith('image/')) { malos.push(f.name); return; }
      const pl = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nombre: f.name, tipo, archivo: '' };
      archivosPlanos.set(pl.id, f);
      pres.planos.push(pl);
    });
    if (malos.length) alert(`Solo se pueden adjuntar PDF o imágenes. No se han añadido:\n${malos.join('\n')}`);
    marcarCambios(); pintarPlanos(); pintarCabecera();
  }

  function moverMueble(m, d) {
    const destino = m + d;
    if (destino < 0 || destino >= pres.muebles.length) return;
    const [mu] = pres.muebles.splice(m, 1);
    pres.muebles.splice(destino, 0, mu);
    marcarCambios(); repintar();
  }

  function anadirPieza(m, s) {
    const sec = pres.muebles[m].secciones[s];
    sec.piezas.push(piezaNueva(sec.familia));
    marcarCambios(); repintar();
    enfocar(m, s, sec.piezas.length - 1);
  }

  function enfocar(m, s, p, campo = 'pz.largo') {
    const tr = document.querySelector(`#muebles section[data-m="${m}"] .seccion[data-s="${s}"] tr[data-p="${p}"]`);
    tr?.querySelector(`[data-bind="${campo}"]`)?.focus();
  }

  // Añade las piezas del generador a un mueble, agrupadas por material
  function anadirPiezasMueble(lista, destino, nombre) {
    let m = destino;
    if (m === 'nuevo' || pres.muebles[m] === undefined) {
      // Si el único mueble está vacío se reaprovecha
      const vacio = pres.muebles.length === 1 && !hayPiezas() && !pres.muebles[0].nombre;
      if (vacio) pres.muebles[0].nombre = nombre;
      else pres.muebles.push({ nombre, secciones: [], herrajes: [], extras: [] });
      m = vacio ? 0 : pres.muebles.length - 1;
    }
    const mu = pres.muebles[m];
    lista.forEach(pz => {
      let sec = mu.secciones.find(x => x.familia === pz.familia && x.acabado === pz.acabado && x.grosor === pz.grosor);
      if (!sec) {
        // Quita el material inicial si está vacío
        mu.secciones = mu.secciones.filter(x => x.piezas.some(p => p.largo || p.ancho));
        sec = seccionNueva(pz.familia, pz.acabado, pz.grosor);
        mu.secciones.push(sec);
      }
      sec.piezas = sec.piezas.filter(p => p.largo || p.ancho);
      sec.piezas.push(piezaNueva(sec.familia, {
        nombre: pz.nombre, largo: Math.round(pz.largo), ancho: Math.round(pz.ancho), cantidad: pz.cantidad,
        cantos: cantosHabituales(sec.familia, pz.nombre) || [false, false, false, false]
      }));
    });
    marcarCambios(); repintar();
    notificar(`${lista.reduce((n, p) => n + p.cantidad, 0)} piezas añadidas a «${nombreMueble(mu, m)}».`);
    document.querySelector(`#muebles section[data-m="${m}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ------------------------------------------------------- guardar / abrir
  // `nuevaVersion`: se guarda como …_V2, …_V3 dejando intactos el .json y el .pdf anteriores
  async function guardar(nuevaVersion = false) {
    pres.resumen = { total: Math.round(res.total * 100) / 100 };
    if (!modoCarpeta) {
      const base = Almacen.nombreBase(pres) + (SIN_PRECIOS ? Almacen.SUFIJO_TEMP : '');
      descargar(base + '.json', JSON.stringify(pres, null, 2), 'application/json');
      pres.planos.forEach((pl, i) => {
        const f = archivosPlanos.get(pl.id);
        if (f) descargar(Almacen.nombrePlano(base, pl, i), f, pl.tipo);
      });
      cambios = false; borrarBorrador(); pintarCabecera();
      alert(AVISO_SIN_CARPETA);
      return true;
    }
    try {
      // Hace falta el archivo de cada plano para guardar su copia junto al presupuesto
      const archivos = await Promise.all(pres.planos.map(archivoPlano));
      const perdidos = pres.planos.filter((pl, i) => !archivos[i]);
      if (perdidos.length) {
        alert(`No se encuentra el archivo de: ${perdidos.map(pl => pl.nombre).join(', ')}.\n\nSe quita del presupuesto; vuelve a adjuntarlo si hace falta.`);
        pres.planos = pres.planos.filter((pl, i) => archivos[i]);
        pintarPlanos();
      }
      const planos = archivos.filter(Boolean);
      let r = await Almacen.guardar(pres, fechaArchivo, false, planos, nuevaVersion, SIN_PRECIOS);
      if (r.conflicto) {
        if (!confirm('Otro ordenador ha modificado este presupuesto desde que lo abriste.\n\n¿Sobrescribirlo con tu versión?')) return false;
        r = await Almacen.guardar(pres, fechaArchivo, true, planos, nuevaVersion, SIN_PRECIOS);
      }
      fechaArchivo = r.fecha;
      cambios = false; borrarBorrador(); pintarCabecera();
      notificar(`${nuevaVersion ? 'Versión nueva guardada' : 'Guardado'} en ${r.ruta}.json`);
      return true;
    } catch (e) {
      alert('No se ha podido guardar: ' + e.message + '\n\n¿Está conectado el NAS?');
      return false;
    }
  }

  // Genera el PDF del cliente y lo guarda junto al .json, con el mismo nombre. Si ese presupuesto
  // ya tenía PDF, se guarda antes como versión nueva (…_V2.json) y el PDF sale con ese nombre.
  async function pdfCliente() {
    const nuevaVersion = modoCarpeta && await Almacen.tienePdf(pres);
    if (!(await (nuevaVersion ? guardar(true) : guardarAntesDeImprimir()))) return;
    const c = catImprimir();
    let blob;
    try {
      notificar('Generando PDF…');
      if (modoCarpeta && c.parametros.logo) {
        c.parametros = { ...c.parametros, logo: await Almacen.leerComoDataUrl(c.parametros.logo) };
      }
      blob = await Imprimir.pdfCliente(pres, res, c);
    } catch (e) {
      alert('No se ha podido generar el PDF: ' + e.message + '\n\nSe abrirá el diálogo de impresión.');
      return Imprimir.cliente(pres, res, catImprimir());
    }
    // Los planos van al final del PDF
    if (pres.planos.length) {
      try {
        const planos = await Promise.all(pres.planos.map(async pl => ({ nombre: pl.nombre, tipo: pl.tipo, archivo: await archivoPlano(pl) })));
        const r = await Imprimir.anadirPlanos(blob, planos.filter(p => p.archivo));
        blob = r.blob;
        const fallos = [...planos.filter(p => !p.archivo).map(p => p.nombre), ...r.fallos];
        if (fallos.length) alert(`No se han podido añadir al PDF estos planos:\n${fallos.join('\n')}`);
      } catch (e) {
        alert('No se han podido añadir los planos al PDF: ' + e.message);
      }
    }
    const url = URL.createObjectURL(blob);
    const datosErp = Erp.datosDe(pres, res, c, Imprimir.lineasCliente(pres, res, c));
    if (!modoCarpeta) {
      const a = document.createElement('a');
      a.href = url; a.download = Imprimir.nombreArchivo(pres) + '.pdf'; a.click();
      alert(AVISO_SIN_CARPETA);
      return;
    }
    try {
      const ruta = await Almacen.guardarPdf(pres, blob);
      const aviso = `PDF guardado en ${ruta}${nuevaVersion ? ' (versión nueva, con su .json)' : ''}`;
      const enlace = { texto: 'Abrir PDF', url };
      notificar(`${aviso}. Enviando al ERP…`, enlace);
      notificar(`${aviso}. ${await Erp.enviar(datosErp, blob)}`, enlace);
    } catch (e) {
      alert('No se ha podido guardar el PDF: ' + e.message + '\n\n¿Está conectado el NAS?');
    }
  }

  // Antes de sacar el PDF se guarda el presupuesto si hace falta, así el .json y el .pdf
  // tienen el mismo nombre
  async function guardarAntesDeImprimir() {
    if (cambios || (modoCarpeta && !pres.numero)) return guardar();
    return true;
  }

  async function abrir() {
    if (cambios && !confirm('Hay cambios sin guardar. ¿Abrir otro presupuesto igualmente?')) return;
    if (!modoCarpeta) { $('#archivo-json').click(); return; }
    const dialogo = $('#dialogo-abrir');
    const lista = $('#lista-presupuestos');
    lista.innerHTML = '<p>Buscando presupuestos…</p>';
    $('#buscar').value = '';
    dialogo.showModal();
    try {
      // index_piezas.html solo abre sus «_temp», para no renombrar un presupuesto ya terminado
      const items = (await Almacen.listar()).filter(it => !SIN_PRECIOS || it.temp);
      const pintar = filtro => {
        const f = Catalogo.normalizar(filtro);
        const vis = items.filter(it => !f || Catalogo.normalizar(`${it.numero} ${it.codigo} ${it.cliente} ${it.referencia} ${it.ruta.join(' ')}`).includes(f));
        lista.innerHTML = vis.length ? `<table class="tabla"><thead><tr><th>Número</th><th>Código</th><th>Cliente</th><th>Referencia</th><th>Fecha</th><th class="num precio">Total</th></tr></thead><tbody>
          ${vis.map(it => `<tr class="clicable" data-k="${items.indexOf(it)}">
            <td>${esc(it.numero)}${it.temp && !SIN_PRECIOS ? ' <span class="etiqueta-temp" title="Guardado sin precios: al guardarlo aquí pierde el _temp">temp</span>' : ''}</td><td>${esc(it.codigo || it.ruta[0] || '')}</td><td>${esc(it.cliente)}</td><td>${esc(it.referencia)}</td>
            <td>${it.fecha ? new Date(it.fecha).toLocaleDateString('es-ES') : ''}</td>
            <td class="num precio">${it.total != null ? euros(it.total) : ''}</td></tr>`).join('')}</tbody></table>`
          : '<p>No hay presupuestos guardados' + (f ? ' que coincidan' : ' todavía') + '.</p>';
      };
      pintar('');
      $('#buscar').oninput = e => pintar(e.target.value);
      $('#buscar').focus();
      lista.onclick = async e => {
        const tr = e.target.closest('tr[data-k]');
        if (!tr) return;
        const it = items[+tr.dataset.k];
        try {
          const r = await Almacen.abrir(it);
          pres = prepararCargado(r.pres); fechaArchivo = r.fecha; cambios = false; borrarBorrador();
          dialogo.close(); pintarTodo();
        } catch (err) { alert('No se ha podido abrir: ' + err.message); }
      };
    } catch (e) {
      lista.innerHTML = `<p class="error">No se ha podido leer la carpeta: ${esc(e.message)}</p>`;
    }
  }

  function descargar(nombre, contenido, tipo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    a.download = nombre;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Plantilla Excel rellenada a mano: crea un presupuesto nuevo
  function importarPlantilla(buffer) {
    const r = Plantilla.leer(buffer, cat());
    if (!r.muebles.length) throw new Error('La plantilla no tiene piezas ni extras.' + (r.errores.length ? '\n\n' + r.errores.join('\n') : ''));
    presupuestoVacio();
    Object.assign(pres.cliente, r.cliente);
    if (r.referencia) pres.referencia = r.referencia;
    if (r.descripcion) pres.descripcion = r.descripcion;
    pres.valorado = r.valorado;
    pres.noValorado = r.noValorado;
    prepararListasProyecto(pres);
    if (r.descuento !== null) pres.descuento.activo = r.descuento;
    pres.muebles = r.muebles.map(mu => ({
      nombre: mu.nombre,
      herrajes: mu.herrajes,
      extras: mu.extras,
      secciones: mu.secciones.map(s => {
        const sec = seccionNueva(s.familia, s.acabado, s.grosor);
        sec.piezas = s.piezas.map(pz => piezaNueva(sec.familia, {
          ...pz, acabado: pz.acabado === null ? acabadoPorDefecto(sec.familia) : pz.acabado
        }));
        return sec;
      })
    }));
    pres.muebles.forEach(mu => { if (!mu.secciones.length) mu.secciones.push(muebleNuevo().secciones[0]); });
    fechaArchivo = null;
    marcarCambios(); pintarTodo();
    const piezas = r.muebles.reduce((n, mu) => n + mu.secciones.reduce((k, s) => k + s.piezas.length, 0), 0);
    let msg = `Importados ${r.muebles.length} mueble(s) con ${piezas} filas de piezas.`;
    if (r.errores.length) msg += `\n\nFilas que no se han podido importar:\n${r.errores.join('\n')}`;
    alert(msg);
  }

  // CSV exportado por la versión anterior (v3)
  function importarCsv(texto) {
    const lineas = texto.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    if (lineas.length < 2) throw new Error('El CSV está vacío');
    const cab = lineas[0].split(';').map(h => Catalogo.normalizar(h));
    const filas = lineas.slice(1).map(l => {
      const c = l.split(';');
      return Object.fromEntries(cab.map((h, i) => [h, (c[i] || '').trim()]));
    });
    presupuestoVacio();
    const mu = pres.muebles[0];
    mu.secciones = [];
    let actual = null, numSec = null;
    filas.forEach(f => {
      const tipo = (f.tipo || '').toUpperCase();
      if (tipo === 'PIEZA') {
        const sn = f.seccion || '1';
        if (!actual || numSec !== sn) {
          const [ac, gr] = (f.acabado_grosor || '').split('|');
          actual = seccionNueva(f.material || 'MEL');
          const t = cat().tableros.find(t => t.familia === actual.familia &&
            Catalogo.normalizar(t.acabado) === Catalogo.normalizar(ac) && t.grosor === Number(gr));
          if (t) Object.assign(actual, { acabado: t.acabado, grosor: t.grosor });
          if (f.medida_bruto && cat().medidas.includes(f.medida_bruto)) actual.medida = f.medida_bruto;
          if (f.modo_calculo) actual.modo = f.modo_calculo;
          mu.secciones.push(actual);
          numSec = sn;
        }
        if (!f.largo_mm || !f.ancho_mm) return;
        actual.piezas.push(piezaNueva(actual.familia, {
          largo: f.largo_mm, ancho: f.ancho_mm, cantidad: f.cantidad || 1,
          cantos: [f.cantos_l1, f.cantos_l2, f.cantos_a1, f.cantos_a2].map(x => x === '1'),
          acabado: f.acabado_superficial || SIN, dosCaras: f.dos_caras === '1'
        }));
      } else if (tipo === 'EXTRA') {
        const h = Catalogo.herraje(cat(), f.nombre_extra);
        if (h) return mu.herrajes.push({ categoria: h.categoria, producto: h.nombre, nombre: h.nombre, precio: f.precio_unitario || h.precio, cantidad: f.cantidad_extra || 1 });
        const x = cat().extras.find(x => x.nombre === f.nombre_extra);
        mu.extras.push({ producto: x ? x.nombre : '', nombre: f.nombre_extra || 'Extra', precio: f.precio_unitario || 0, cantidad: f.cantidad_extra || 1 });
      }
    });
    if (!mu.secciones.length) mu.secciones = muebleNuevo().secciones;
    fechaArchivo = null;
    marcarCambios(); pintarTodo();
    notificar('CSV importado. Completa los datos del cliente y guarda.');
  }

  // --------------------------------------------------------------- eventos
  function conectarEventos() {
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-accion]');
      if (b && acciones[b.dataset.accion]) {
        e.preventDefault();
        Promise.resolve().then(() => acciones[b.dataset.accion](b)).catch(mostrarError);
      }
    });
    document.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset?.bind === 'sec.acabado') {
        // Mientras se escribe solo se filtra la lista; se aplica al elegir de ella o al salir del campo
        if (e.inputType && e.inputType !== 'insertReplacementText') return;
        const { m, s } = lugar(el);
        alCambiarCampo(el);
        document.querySelector(`#muebles section[data-m="${m}"] .seccion[data-s="${s}"] [data-bind="sec.grosor"]`)?.focus();
        return;
      }
      if (!el.dataset?.bind || el.tagName === 'SELECT' || el.type === 'checkbox') return;
      alCambiarCampo(el);
    });
    document.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset?.proyectoLista) {
        cambiarConceptoProyecto(el.dataset.proyectoLista, el.dataset.concepto, el.checked);
        marcarCambios();
        pintarListasProyecto();
        return;
      }
      if (el.dataset?.excl) {
        const [tipo, m, a, k] = el.dataset.excl.split('|');
        const mu = pres.muebles[+m];
        if (tipo === 's') mu.secciones[+a].excluir[k] = !el.checked;
        else if (tipo === 'h') mu.herrajes[+a].excluir = !el.checked;
        else mu.extras[+a].excluir = !el.checked;
        marcarCambios(); recalcular();
        return;
      }
      if (el.dataset?.bind === 'sec.acabado') {
        // Texto escrito a mano: si no es un acabado del catálogo se vuelve al que había
        const { sec } = lugar(el);
        alCambiarCampo(el);
        if (el.isConnected) el.value = sec.acabado;
        return;
      }
      if (el.dataset?.bind && (el.tagName === 'SELECT' || el.type === 'checkbox')) alCambiarCampo(el);
    });
    // Intro en la tabla de piezas: baja a la fila siguiente o crea una nueva
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); guardar(); return; }
      if (e.key === 'Enter' && e.target.matches('[data-proyecto-nuevo]')) {
        e.preventDefault();
        e.target.closest('.anadir-concepto').querySelector('[data-accion="anadir-concepto-proyecto"]').click();
        return;
      }
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
      const tr = e.target.closest('#muebles tr[data-p]');
      if (!tr) return;
      e.preventDefault();
      const { m, s, p, sec } = lugar(e.target);
      if (p < sec.piezas.length - 1) enfocar(m, s, p + 1, e.target.dataset.bind);
      else anadirPieza(m, s);
    });
    window.addEventListener('beforeunload', e => { if (cambios) { guardarBorrador(); e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('pagehide', guardarBorrador);

    const alElegir = (id, fn) => $(id).addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      try { await fn(f); } catch (err) { alert('No se ha podido importar: ' + err.message); }
    });
    alElegir('#archivo-csv', async f => {
      if (cambios && !confirm('Hay cambios sin guardar. ¿Importar igualmente?')) return;
      importarCsv(await f.text());
    });
    alElegir('#archivo-plantilla', async f => {
      if (cambios && !confirm('Hay cambios sin guardar. ¿Importar igualmente?')) return;
      importarPlantilla(await f.arrayBuffer());
    });
    $('#archivo-plano').addEventListener('change', e => {
      const archivos = [...e.target.files]; e.target.value = '';
      if (archivos.length) adjuntarPlanos(archivos);
    });
    // Presupuesto .json traído de fuera (por ejemplo, hecho con index_piezas.html sin el NAS).
    // Con la carpeta del NAS se trata como nuevo: al guardarlo va a la carpeta de su cliente.
    alElegir('#archivo-json', async f => {
      const d = JSON.parse(await f.text());
      if (!d.muebles && !d.secciones) throw new Error('Ese archivo no es un presupuesto.');
      pres = prepararCargado(d); fechaArchivo = null;
      if (modoCarpeta) { delete pres.ubicacion; cambios = true; } else cambios = false;
      pintarTodo();
      if (modoCarpeta) notificar('Presupuesto importado. Revisa los precios y guárdalo.');
    });
  }

  function notificar(texto, enlace) {
    const n = $('#notificacion');
    n.textContent = texto; n.hidden = false;
    if (enlace) {
      const a = document.createElement('a');
      a.href = enlace.url; a.target = '_blank'; a.textContent = enlace.texto;
      n.append(' ', a);
    }
    clearTimeout(notificar.t);
    notificar.t = setTimeout(() => { n.hidden = true; }, enlace ? 10000 : 3500);
  }

  // ------------------------------------------------------------- arranque
  async function cargarCatalogo(buffer, fecha) {
    if (!buffer) ({ buffer, fecha } = await Almacen.leerCatalogo());
    catActual = Catalogo.desdeArchivo(buffer, fecha);
    if (!catActual.familias.length || !catActual.tableros.length) throw new Error('El catálogo no tiene familias o tableros');
    if (catActual.avisos.length) console.warn('Avisos del catálogo:', catActual.avisos);
  }

  function arrancarApp() {
    $('#inicio').hidden = true;
    $('#app').hidden = false;
    if (!modoCarpeta) {
      $('#aviso-precios').insertAdjacentHTML('beforebegin',
        `<div class="aviso aviso-error">⚠ ${AVISO_SIN_CARPETA.replace('el archivo se ha descargado', 'lo que guardes se descarga')}</div>`);
    }
    let borrador = null;
    try { borrador = JSON.parse(localStorage.getItem(CLAVE_BORRADOR) || 'null'); } catch (e) { /* nada */ }
    if (borrador?.pres && confirm(`Hay un presupuesto sin guardar de la última vez${borrador.pres.cliente?.nombre ? ` (${borrador.pres.cliente.nombre})` : ''}.\n\n¿Recuperarlo?`)) {
      pres = prepararCargado(borrador.pres); fechaArchivo = borrador.fechaArchivo; cambios = true;
    } else {
      borrarBorrador();
      presupuestoVacio();
    }
    pintarTodo();
    if (catActual.avisos.length) notificar('El catálogo tiene filas que no se han podido leer (ver consola).');
  }

  function pantallaInicio(texto, botones, error = '') {
    $('#inicio-texto').innerHTML = texto;
    $('#inicio-error').textContent = error;
    const cont = $('#inicio-botones');
    cont.innerHTML = '';
    botones.forEach(([t, fn, principal]) => {
      const b = document.createElement('button');
      b.textContent = t;
      if (principal) b.className = 'principal';
      b.onclick = async () => {
        try { await fn(); } catch (e) {
          if (e.name === 'AbortError') return;
          $('#inicio-error').textContent = e.name === 'NotFoundError'
            ? `No encuentro ${Almacen.PROGRAMA}/${Almacen.ARCHIVO_CATALOGO} en esa carpeta. Elige la carpeta que contiene ${Almacen.PROGRAMA} y ${Almacen.PRESUPUESTOS}.`
            : e.message;
        }
      };
      cont.appendChild(b);
    });
  }

  async function conCarpeta() {
    await cargarCatalogo();
    modoCarpeta = true;
    arrancarApp();
    Erp.reintentar().then(t => { if (t) notificar(t); });
  }

  function sinCarpeta() {
    pantallaInicio(
      'Este navegador no permite guardar directamente en carpetas. Usa <strong>Chrome</strong> o <strong>Edge</strong> para trabajar con normalidad.<br><br>' +
      'Mientras tanto puedes cargar el catálogo a mano; los presupuestos se descargarán como archivo.',
      [['Cargar catalogo.xlsx', () => $('#archivo-catalogo').click(), true]]);
    $('#archivo-catalogo').onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      try { await cargarCatalogo(await f.arrayBuffer(), f.lastModified); modoCarpeta = false; arrancarApp(); }
      catch (err) { $('#inicio-error').textContent = err.message; }
    };
  }

  // Cualquier fallo inesperado se enseña en pantalla en vez de quedarse en silencio
  function mostrarError(e) {
    const msg = e?.message || e?.reason?.message || String(e?.reason || e);
    console.error(e);
    alert('Ha ocurrido un error:\n\n' + msg + '\n\nHaz una captura de este mensaje para revisarlo.');
  }
  window.addEventListener('unhandledrejection', e => mostrarError(e.reason));
  window.addEventListener('error', e => mostrarError(e.error || e.message));

  // Si la carpeta guardada ya no existe o el NAS no responde, el navegador puede quedarse
  // esperando sin dar error: pasado un tiempo se deja reintentar o elegir otra carpeta
  const conTiempo = (promesa, ms) => Promise.race([promesa,
    new Promise((ok, mal) => setTimeout(() => mal(Object.assign(new Error('sin respuesta'), { name: 'SinRespuesta' })), ms))]);

  function carpetaSinRespuesta() {
    const nombre = Almacen.nombreCarpeta();
    pantallaInicio(`La carpeta${nombre ? ` <strong>${esc(nombre)}</strong>` : ''} no responde. ` +
      '¿Está conectado el NAS? ¿Se ha movido o renombrado la carpeta?', [
      ['Reintentar', async () => location.reload(), true],
      ['Elegir carpeta', async () => { await Almacen.elegirCarpeta(); await conCarpeta(); }]
    ]);
  }

  async function iniciar() {
    conectarEventos();
    Mueble.iniciar(() => cat(), anadirPiezasMueble);
    let estado;
    try { estado = await conTiempo(Almacen.recuperarCarpeta(), 8000); }
    catch (e) { return carpetaSinRespuesta(); }
    if (estado === 'no-soportado') return sinCarpeta();
    if (estado === 'ok') {
      try { return await conTiempo(conCarpeta(), 30000); }
      catch (e) { if (e.name === 'SinRespuesta') return carpetaSinRespuesta(); /* si no, se pide de nuevo abajo */ }
    }
    if (estado === 'pedir-permiso') {
      return pantallaInicio(`Pulsa para conectar con la carpeta <strong>${esc(Almacen.nombreCarpeta())}</strong>.`, [
        ['Conectar', async () => { if (await Almacen.pedirPermiso()) await conCarpeta(); }, true],
        ['Elegir otra carpeta', async () => { await Almacen.elegirCarpeta(); await conCarpeta(); }]
      ]);
    }
    pantallaInicio(
      `Elige la carpeta compartida del NAS que contiene <strong>${Almacen.PROGRAMA}</strong> y <strong>${Almacen.PRESUPUESTOS}</strong>.<br>` +
      'Solo hay que hacerlo una vez en cada ordenador.',
      [['Elegir carpeta', async () => { await Almacen.elegirCarpeta(); await conCarpeta(); }, true]]);
  }

  return { iniciar };
})();

App.iniciar();
