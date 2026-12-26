// imprimir.js
// PDF del cliente y PDF completo (interno). Ambos usan el resultado de Calculo.

const Imprimir = (() => {
  const euros = n => (n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  const dec = (n, d = 2) => (n || 0).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const empresaHtml = t => esc(t).replace(/\r?\n/g, '<br>');
  const pieEmpresa = p => p.empresa ? `<div class="pdf-empresa-pie">${empresaHtml(p.empresa)}</div>` : '';
  const lineasPieEmpresa = p => String(p.empresa || '').split(/\r?\n/).map(t => t.trim()).filter(Boolean);
  const fecha = f => f ? new Date(f).toLocaleDateString('es-ES') : '';

  function lineasPieCliente(pres, p) {
    const validez = p.validezDias && pres.fecha
      ? `Presupuesto válido durante ${dec(p.validezDias, 0)} días desde la fecha de emisión.`
      : '';
    return [validez, p.textoPie, ...lineasPieEmpresa(p)].map(t => String(t || '').trim()).filter(Boolean);
  }

  function listaProyecto(titulo, contenido) {
    const elementos = String(contenido || '').split(/\r?\n/).map(t => t.trim()).filter(Boolean);
    if (!elementos.length) return '';
    return `<section class="cli-lista-proyecto"><h3>${titulo}</h3><ul>${elementos.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>`;
  }

  function listasProyecto(pres, clase) {
    if (![pres.valorado, pres.noValorado].some(t => String(t || '').trim())) return '';
    return `<div class="${clase}">
      ${listaProyecto('Valorado', pres.valorado)}
      ${listaProyecto('No Valorado', pres.noValorado)}
    </div>`;
  }

  function imprimir(html, titulo) {
    const cont = document.getElementById('impresion');
    const tituloAnterior = document.title;
    cont.innerHTML = html;
    document.title = titulo; // Chrome lo propone como nombre del PDF
    document.body.classList.add('imprimiendo');
    const limpiar = () => {
      document.body.classList.remove('imprimiendo');
      cont.innerHTML = '';
      document.title = tituloAnterior;
      window.removeEventListener('afterprint', limpiar);
    };
    window.addEventListener('afterprint', limpiar);
    // Espera a que cargue el logo antes de abrir el diálogo
    const img = cont.querySelector('img');
    const lanzar = () => setTimeout(() => window.print(), 50);
    if (img && !img.complete) { img.onload = lanzar; img.onerror = () => { img.remove(); lanzar(); }; }
    else lanzar();
  }

  function cabecera(pres, cat, titulo) {
    const p = cat.parametros;
    return `
      <div class="pdf-cabecera">
        ${p.logo ? `<img src="${esc(p.logo)}" alt="" class="pdf-logo">` : ''}
      </div>
      <h1 class="pdf-titulo">${titulo}</h1>
      <table class="pdf-datos">
        <tr><th>Presupuesto nº</th><td>${esc(pres.numero || '(sin guardar)')}</td><th>Fecha</th><td>${fecha(pres.fecha)}</td></tr>
        <tr><th>Cliente</th><td>${esc(pres.cliente.nombre || '—')}</td><th>Contacto</th><td>${esc(pres.cliente.contacto || '—')}</td></tr>
        <tr><th>Referencia</th><td colspan="3">${esc(pres.referencia || '—')}</td></tr>
      </table>
      ${pres.descripcion ? `<div class="pdf-descripcion"><strong>Descripción</strong><br>${esc(pres.descripcion).replace(/\n/g, '<br>')}</div>` : ''}
      ${listasProyecto(pres, 'pdf-listas-proyecto')}`;
  }

  // Mismo nombre que el .json guardado (códigocliente_Referencia_fecha, con _V2… si lo tiene)
  function nombreArchivo(pres, sufijo) {
    return [pres.ubicacion?.base || Almacen.nombreBase(pres), sufijo].filter(Boolean).join('_');
  }

  const nombreMueble = (mu, m) => mu.nombre || (m === 0 ? 'Mobiliario a medida' : `Mueble ${m + 1}`);

  // Materiales de un mueble en una línea, para el PDF del cliente
  function materialesDe(mu, cat) {
    const textos = [];
    mu.secciones.forEach(sec => {
      if (!sec.piezas.some(p => p.largo && p.ancho)) return;
      const fam = Catalogo.familia(cat, sec.familia);
      const t = `${fam?.nombre || sec.familia} ${sec.acabado} ${sec.grosor} mm`;
      if (!textos.includes(t)) textos.push(t);
    });
    return textos.join(' · ');
  }

  // Herrajes cobrados de un mueble en una línea: «8 × Bisagra amortiguada · 3 × Cajón Blum»
  function herrajesDe(mu) {
    return (mu.herrajes || []).filter(h => !h.excluir && Catalogo.numero(h.cantidad) > 0)
      .map(h => `${dec(Catalogo.numero(h.cantidad), 0)} × ${h.nombre || h.producto}`).join(' · ');
  }

  // Filas del PDF del cliente como datos, para el ERP
  function lineasCliente(pres, res, cat) {
    const lineas = [];
    pres.muebles.forEach((mu, m) => {
      const rm = res.muebles[m];
      if (mu.activo === false || (!rm.precio && !rm.acabadoTotal)) return;
      const nombre = nombreMueble(mu, m), herr = herrajesDe(mu);
      lineas.push({ descripcion: nombre, materiales: [materialesDe(mu, cat), herr && `Herrajes: ${herr}`].filter(Boolean).join(' · '), importe: rm.precio });
      if (rm.acabadoTotal > 0) lineas.push({ descripcion: 'Acabado superficial (lacado / barnizado), opcional', materiales: nombre, importe: rm.acabadoTotal });
    });
    return lineas;
  }

  function htmlCliente(pres, res, cat) {
    const p = cat.parametros;
    const vence = p.validezDias && pres.fecha
      ? new Date(new Date(pres.fecha).getTime() + p.validezDias * 864e5).toLocaleDateString('es-ES') : '';

    let filas = '';
    let n = 0;
    pres.muebles.forEach((mu, m) => {
      const rm = res.muebles[m];
      if (mu.activo === false || (!rm.precio && !rm.acabadoTotal)) return;
      n++;
      const par = n % 2 === 0 ? ' par' : '';
      const mats = materialesDe(mu, cat);
      const herr = herrajesDe(mu);
      filas += `<tr class="cli-mueble${par}">
          <td class="cli-n">${n}</td>
          <td><div class="cli-nombre">${esc(nombreMueble(mu, m))}</div>${mats ? `<div class="cli-mats">${esc(mats)}</div>` : ''}
            ${herr ? `<div class="cli-mats">Herrajes: ${esc(herr)}</div>` : ''}</td>
          <td class="num cli-importe">${euros(rm.precio)}</td></tr>`;
      if (rm.acabadoTotal > 0) {
        filas += `<tr class="cli-opcional${par}"><td></td>
          <td>Acabado superficial (lacado / barnizado) <span class="cli-etiqueta">opcional</span></td>
          <td class="num">+ ${euros(rm.acabadoTotal)}</td></tr>`;
      }
    });

    const pagoIni = res.pagoInicial, pagoFin = res.totalConIva - res.pagoInicial;
    const pctIni = dec(res.pagoInicialPct, 0), pctFin = dec(100 - res.pagoInicialPct, 0);
    const codigoCliente = String(pres.cliente.codigo || '').trim() || '1000';
    const referenciaIngreso = [codigoCliente, String(pres.referencia || '').trim()].filter(Boolean).join('_');

    const html = `<div class="pdf cli">
      <header class="cli-cabecera">
        <div class="cli-marca">
          ${p.logo ? `<img src="${esc(p.logo)}" alt="" class="cli-logo">` : ''}
        </div>
        <div class="cli-doc">
          <div class="cli-titulo">PRESUPUESTO</div>
          <table class="cli-meta">
            <tr><td>Nº</td><td><strong>${esc(pres.numero || 'borrador')}</strong></td></tr>
            <tr><td>Fecha</td><td>${fecha(pres.fecha)}</td></tr>
            ${vence ? `<tr><td>Válido hasta</td><td>${vence}</td></tr>` : ''}
          </table>
        </div>
      </header>

      <section class="cli-cliente">
        <div>
          <div class="cli-rotulo">Cliente${pres.cliente.codigo && pres.cliente.codigo !== '1000' ? ` · nº ${esc(pres.cliente.codigo)}` : ''}</div>
          <div class="cli-valor">${esc(pres.cliente.nombre || '—')}</div>
          ${pres.cliente.contacto ? `<div class="cli-contacto">${esc(pres.cliente.contacto)}</div>` : ''}
        </div>
        ${pres.referencia ? `<div><div class="cli-rotulo">Proyecto</div><div class="cli-valor">${esc(pres.referencia)}</div></div>` : ''}
      </section>
      ${pres.descripcion ? `<p class="cli-descripcion">${esc(pres.descripcion).replace(/\n/g, '<br>')}</p>` : ''}
      ${listasProyecto(pres, 'cli-listas-proyecto')}

      <table class="cli-tabla">
        <thead><tr><th class="cli-n">#</th><th>Descripción</th><th class="num">Importe</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>

      <div class="cli-final">
        <section class="cli-totales">
          ${res.acabadoTotal > 0 ? `<div class="cli-linea"><span>Total sin acabado</span><span>${euros(res.subtotal)}</span></div>
          <div class="cli-linea"><span>+ Acabado superficial (opcional)</span><span>+ ${euros(res.acabadoTotal)}</span></div>` : ''}
          <div class="cli-linea"><span>Base imponible</span><span>${euros(res.total)}</span></div>
          <div class="cli-linea"><span>IVA (${dec(p.ivaPct, 0)} %)</span><span>${euros(res.iva)}</span></div>
          <div class="cli-total"><span>TOTAL<small>IVA incluido</small></span><span>${euros(res.totalConIva)}</span></div>
          ${res.acabadoTotal > 0 ? `<p class="cli-nota">El total incluye el acabado superficial opcional. Sin él: ${euros(res.subtotal * (1 + (p.ivaPct || 0) / 100))} IVA incluido.</p>` : ''}
        </section>
      </div>
      <section class="cli-condiciones">
        <h3>Condiciones de aceptación</h3>
        <div class="cli-paso"><span class="cli-paso-n">1</span>
          <div><strong>Inicio del proyecto · ${pctIni} %</strong><br>Para empezar el trabajo se abona el ${pctIni} % del total, IVA incluido:
            <span class="cli-resalte">${euros(pagoIni)}</span></div></div>
        <div class="cli-paso"><span class="cli-paso-n">2</span>
          <div><strong>Entrega · ${pctFin} %</strong><br>El ${pctFin} % restante, <strong>${euros(pagoFin)}</strong> IVA incluido, se liquida a la entrega del material.</div></div>
        <div class="cli-ingreso">
          ${p.iban ? `<div class="cli-iban"><span>Número de cuenta para el ingreso</span><code>${esc(p.iban)}</code></div>` : ''}
          <div class="cli-iban"><span>Referencia para el ingreso</span><code>${esc(referenciaIngreso)}</code></div>
        </div>
      </section>

        <footer class="cli-pie">
          ${lineasPieCliente(pres, p).map(esc).join('<br>')}
        </footer>
    </div>`;
    return html;
  }

  const cliente = (pres, res, cat) => imprimir(htmlCliente(pres, res, cat), nombreArchivo(pres));

  // Trozos de texto de la página con su posición en px desde la esquina del contenedor,
  // uno por línea visual. Sirven para poner el texto invisible encima de la imagen del PDF.
  function textosConPosicion(cont) {
    const caja = cont.getBoundingClientRect();
    const rango = document.createRange();
    const trozos = [];
    const recorrido = document.createTreeWalker(cont, NodeFilter.SHOW_TEXT);
    for (let nodo; (nodo = recorrido.nextNode());) {
      const mayusculas = getComputedStyle(nodo.parentElement).textTransform === 'uppercase';
      const palabras = /\S+/g;
      let actual = null, m;
      while ((m = palabras.exec(nodo.textContent))) {
        rango.setStart(nodo, m.index);
        rango.setEnd(nodo, m.index + m[0].length);
        const r = rango.getBoundingClientRect();
        if (!r.width) continue;
        const palabra = mayusculas ? m[0].toUpperCase() : m[0];
        if (actual && Math.abs(r.top - actual.top) < 2) { actual.texto += ' ' + palabra; actual.right = r.right; }
        else {
          if (actual) trozos.push(actual);
          actual = { texto: palabra, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        }
      }
      if (actual) trozos.push(actual);
    }
    return trozos.map(t => ({ texto: t.texto, x: t.left - caja.left, y: t.top - caja.top, w: t.right - t.left, h: t.bottom - t.top }));
  }

  // PDF del cliente como archivo (para guardarlo junto al presupuesto).
  // Se dibuja la página con html2canvas y se pasa a A4 con jsPDF, cortando
  // las páginas entre filas para no partir ninguna.
  async function pdfCliente(pres, res, cat) {
    const MARGEN = 15, ANCHO_MM = 210 - 2 * MARGEN, ALTO_MM = 297 - 2 * MARGEN;
    const ANCHO_PX = 680, ESCALA = 2;
    const cont = document.createElement('div');
    cont.style.cssText = `position:fixed;left:-10000px;top:0;width:${ANCHO_PX}px;background:#fff`;
    cont.innerHTML = htmlCliente(pres, res, cat);
    document.body.appendChild(cont);
    try {
      await Promise.all([...cont.querySelectorAll('img')].map(img => img.complete ? null
        : new Promise(ok => { img.onload = ok; img.onerror = () => { img.remove(); ok(); }; })));
      cont.querySelector('.cli-pie')?.remove();
      const arriba = cont.getBoundingClientRect().top;
      const cortes = [...cont.querySelectorAll('.cli > *, .cli-tabla thead, .cli-tabla tbody tr')]
        .map(el => el.getBoundingClientRect().bottom - arriba).sort((a, b) => a - b);
      const textos = textosConPosicion(cont);
      const lienzo = await html2canvas(cont, { scale: ESCALA, backgroundColor: '#ffffff', logging: false });
      const mmPx = ANCHO_MM / ANCHO_PX;
      const doc = new jspdf.jsPDF({ unit: 'mm', format: 'a4' });
      doc.setProperties({ title: nombreArchivo(pres) });
      doc.setFontSize(7);
      doc.setTextColor(150);
      const lineasPie = lineasPieCliente(pres, cat.parametros)
        .flatMap(linea => doc.splitTextToSize(linea, ANCHO_MM));
      const reservaPieMm = Math.max(20, 5 + lineasPie.length * 3);
      const altoPagina = (ALTO_MM - reservaPieMm) * ANCHO_PX / ANCHO_MM;
      const total = lienzo.height / ESCALA;
      const pieY = 297 - MARGEN - Math.max(0, lineasPie.length - 1) * 3;
      for (let inicio = 0, pagina = 0; inicio < total - 1; pagina++) {
        let fin = Math.min(total, inicio + altoPagina);
        if (fin < total) {
          const corte = cortes.filter(c => c > inicio + 20 && c <= fin).pop();
          if (corte) fin = corte;
        }
        const trozo = document.createElement('canvas');
        trozo.width = lienzo.width;
        trozo.height = Math.ceil((fin - inicio) * ESCALA);
        trozo.getContext('2d').drawImage(lienzo, 0, -Math.floor(inicio * ESCALA));
        if (pagina) doc.addPage();
        doc.addImage(trozo.toDataURL('image/jpeg', 0.92), 'JPEG', MARGEN, MARGEN, ANCHO_MM, (fin - inicio) * ANCHO_MM / ANCHO_PX);
        // Texto invisible encima de la imagen, para poder seleccionarlo, copiarlo y buscarlo
        textos.filter(t => t.y + t.h / 2 >= inicio && t.y + t.h / 2 < fin).forEach(t => {
          doc.setFontSize(Math.max(1, t.h * mmPx * 0.8 / 0.3528));
          const natural = doc.getTextWidth(t.texto);
          doc.text(t.texto, MARGEN + t.x * mmPx, MARGEN + (t.y - inicio + t.h * 0.78) * mmPx,
            { renderingMode: 'invisible', horizontalScale: natural ? t.w * mmPx / natural : 1 });
        });
        doc.setFontSize(7);
        if (lineasPie.length) {
          doc.setDrawColor(225);
          const separadorY = 297 - MARGEN - lineasPie.length * 3 - 1;
          doc.line(MARGEN, separadorY, 210 - MARGEN, separadorY);
          doc.text(lineasPie, MARGEN, pieY, { lineHeightFactor: 1.2 });
        }
        inicio = fin;
      }
      return doc.output('blob');
    } finally {
      cont.remove();
    }
  }

  // Añade los planos al final del PDF del cliente. Los PDF se copian tal cual (sin perder
  // calidad) y cada imagen va en una página A4, apaisada si la imagen lo es.
  // Devuelve el PDF nuevo y los nombres de los planos que no se han podido añadir.
  async function anadirPlanos(blob, planos) {
    if (!planos.length) return { blob, fallos: [] };
    const { PDFDocument } = PDFLib;
    const doc = await PDFDocument.load(await blob.arrayBuffer());
    const fallos = [];
    for (const { nombre, tipo, archivo } of planos) {
      try {
        if (tipo === 'application/pdf') {
          const origen = await PDFDocument.load(await archivo.arrayBuffer(), { ignoreEncryption: true });
          (await doc.copyPages(origen, origen.getPageIndices())).forEach(p => doc.addPage(p));
          continue;
        }
        const { bytes, png } = await imagenParaPdf(archivo, tipo);
        const img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        const [ancho, alto] = img.width > img.height ? [841.89, 595.28] : [595.28, 841.89];
        const margen = 28.35; // 10 mm
        const k = Math.min((ancho - 2 * margen) / img.width, (alto - 2 * margen) / img.height);
        const w = img.width * k, h = img.height * k;
        doc.addPage([ancho, alto]).drawImage(img, { x: (ancho - w) / 2, y: (alto - h) / 2, width: w, height: h });
      } catch (e) {
        console.warn('Plano no añadido', nombre, e);
        fallos.push(nombre);
      }
    }
    return { blob: new Blob([await doc.save()], { type: 'application/pdf' }), fallos };
  }

  // JPG y PNG van directos; el resto de formatos (webp, gif, bmp…) se pasan a PNG
  async function imagenParaPdf(archivo, tipo) {
    if (tipo === 'image/jpeg') return { bytes: await archivo.arrayBuffer(), png: false };
    if (tipo === 'image/png') return { bytes: await archivo.arrayBuffer(), png: true };
    const bmp = await createImageBitmap(archivo);
    const lienzo = document.createElement('canvas');
    lienzo.width = bmp.width; lienzo.height = bmp.height;
    lienzo.getContext('2d').drawImage(bmp, 0, 0);
    const png = await new Promise(ok => lienzo.toBlob(ok, 'image/png'));
    return { bytes: await png.arrayBuffer(), png: true };
  }

  function completo(pres, res, cat) {
    const p = cat.parametros;
    const nombresConcepto = Object.fromEntries(Calculo.CONCEPTOS);
    let html = `<div class="pdf pdf-completo">${cabecera(pres, cat, 'Presupuesto – detalle interno')}`;

    pres.muebles.forEach((mu, m) => {
      const rm = res.muebles[m];
      if (mu.activo === false) return;
      html += `<h2 class="pdf-mueble">${esc(nombreMueble(mu, m))} — ${euros(rm.precio)}${rm.acabadoTotal > 0 ? ` + ${euros(rm.acabadoTotal)} acabado opcional` : ''}</h2>`;
      mu.secciones.forEach((sec, i) => {
        const r = rm.secciones[i];
        const fam = Catalogo.familia(cat, sec.familia);
        const tab = Catalogo.tablero(cat, sec.familia, sec.acabado, sec.grosor);
        const conCanto = ['CANTO', 'PULIDO', 'CANTEADO'].includes(fam?.canto), conAcabado = fam?.acabadoSuperficial;
        html += `<h3>${i + 1}. ${esc(fam?.nombre || sec.familia)} – ${esc(tab ? Catalogo.textoTablero(tab) : `${sec.acabado} ${sec.grosor} mm`)}</h3>
          <p class="pdf-meta">Tablero ${esc(sec.medida.replace('x', ' × '))} cm · ${sec.modo === 'M2_MERMA' ? 'm² de pieza + merma' : 'tableros enteros'}</p>
          <table class="pdf-tabla compacta"><thead><tr><th>Pieza</th><th class="num">Largo</th><th class="num">Ancho</th><th class="num">Cant.</th>
            ${conCanto ? `<th>${{ PULIDO: 'Pulido', CANTEADO: 'Canteado' }[fam.canto] || 'Cantos'}</th>` : ''}${conAcabado ? '<th>Acabado</th>' : ''}<th class="num">m²</th><th class="num">€</th></tr></thead><tbody>
          ${sec.piezas.map((pz, j) => {
            const rp = r.piezas[j];
            if (!rp.m2) return '';
            const cantos = ['L1', 'L2', 'A1', 'A2'].filter((_, k) => pz.cantos[k]).join(' ') || '—';
            return `<tr><td>${esc(pz.nombre || `Pieza ${j + 1}`)}</td><td class="num">${esc(pz.largo)}</td><td class="num">${esc(pz.ancho)}</td><td class="num">${esc(pz.cantidad)}</td>
              ${conCanto ? `<td>${cantos}</td>` : ''}${conAcabado ? `<td>${esc(pz.acabado)}${pz.dosCaras ? ' (2 caras)' : ''}</td>` : ''}
              <td class="num">${dec(rp.m2)}</td><td class="num">${dec(rp.coste)}</td></tr>`;
          }).join('')}</tbody></table>
          <p class="pdf-meta">${dec(r.m2Piezas)} m² piezas · ${dec(r.m2Neto)} m² con merma ${dec(p.mermaPct, 0)} % · ${dec(r.tableros, 1)} tablero(s) ·
            ${dec(r.mlCorte)} ml corte · ${dec(r.mlCanteado)} ml canteado${r.rollos ? ` (${r.rollos} rollo${r.rollos > 1 ? "s" : ""})` : ''}</p>
          <table class="pdf-tabla compacta conceptos"><tr>
            ${Calculo.CONCEPTOS.map(([k]) => `<th class="${sec.excluir[k] ? 'tachado' : ''}">${nombresConcepto[k]}</th>`).join('')}<th>Subtotal</th></tr><tr>
            ${Calculo.CONCEPTOS.map(([k]) => `<td class="num ${sec.excluir[k] ? 'tachado' : ''}">${euros(r.costes[k])}</td>`).join('')}<td class="num"><strong>${euros(r.subtotal)}</strong></td></tr>
          </table>`;
      });

      if (mu.herrajes?.length) {
        html += `<h3>Herrajes</h3><table class="pdf-tabla compacta"><thead><tr><th>Tipo</th><th>Herraje</th><th class="num">Precio</th><th class="num">Cant.</th><th class="num">Total</th></tr></thead><tbody>
          ${mu.herrajes.map((h, e) => `<tr class="${h.excluir ? 'tachado' : ''}"><td>${esc(h.categoria)}</td><td>${esc(h.nombre || h.producto)}</td><td class="num">${euros(Catalogo.numero(h.precio))}</td>
            <td class="num">${esc(h.cantidad)}</td><td class="num">${euros(rm.herrajes[e])}</td></tr>`).join('')}</tbody></table>`;
      }

      if (mu.extras.length) {
        html += `<h3>Extras</h3><table class="pdf-tabla compacta"><thead><tr><th>Producto</th><th class="num">Precio</th><th class="num">Cant.</th><th class="num">Total</th></tr></thead><tbody>
          ${mu.extras.map((ex, e) => `<tr class="${ex.excluir ? 'tachado' : ''}"><td>${esc(ex.nombre || ex.producto)}</td><td class="num">${euros(Catalogo.numero(ex.precio))}</td>
            <td class="num">${esc(ex.cantidad)}</td><td class="num">${euros(rm.extras[e])}</td></tr>`).join('')}</tbody></table>`;
      }
    });

    html += `<h2 class="pdf-mueble">Resumen</h2><table class="pdf-tabla resumen-pdf">
      ${pres.muebles.length > 1 ? pres.muebles.filter(mu => mu.activo !== false).map(mu => [mu, pres.muebles.indexOf(mu)]).map(([mu, m]) => `<tr><td>${esc(nombreMueble(mu, m))}</td><td class="num">${euros(res.muebles[m].precio)}${res.muebles[m].acabadoTotal > 0 ? ` (+ ${euros(res.muebles[m].acabadoTotal)} acabado)` : ''}</td></tr>`).join('') : ''}
      <tr><td>Materiales, mecanizado y extras</td><td class="num">${euros(res.base)}</td></tr>
      ${res.acabado > 0 ? `<tr><td>+ Acabado superficial y lijado (opcional)</td><td class="num">${euros(res.acabado)}</td></tr>` : ''}
      <tr><td>+ Recargo por escala (${pres.recargoActivo === false ? 'desactivado' : dec(res.recargoPct, 0) + ' % s/ materiales y acabado'})</td><td class="num">${euros(res.recargo)}</td></tr>
      ${res.descuento > 0 ? `<tr class="verde"><td>− Descuento carpintero (${dec(res.descuentoPct, 1)} % s/ tablero y canto)</td><td class="num">−${euros(res.descuento)}</td></tr>` : ''}
      <tr><td><strong>Base imponible</strong></td><td class="num"><strong>${euros(res.total)}</strong></td></tr>
      ${res.acabadoTotal > 0 ? `<tr><td>Sin el acabado opcional</td><td class="num">${euros(res.subtotal)}</td></tr>` : ''}
      <tr><td>IVA (${dec(p.ivaPct, 0)} %)</td><td class="num">${euros(res.iva)}</td></tr>
      <tr class="pdf-total"><td>TOTAL (IVA incluido)</td><td class="num">${euros(res.totalConIva)}</td></tr>
      <tr><td>Pago inicial (${dec(res.pagoInicialPct, 0)} %)</td><td class="num">${euros(res.pagoInicial)}</td></tr>
    </table>
    <footer class="pdf-pie">Precios del catálogo del ${fecha(cat.fecha)}. Los conceptos tachados no se cobran.${pieEmpresa(p)}</footer></div>`;
    imprimir(html, nombreArchivo(pres, 'detalle'));
  }

  return { cliente, lineasCliente, pdfCliente, anadirPlanos, completo, nombreArchivo };
})();
