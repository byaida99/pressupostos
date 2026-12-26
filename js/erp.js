// erp.js
// Envía al ERP cada presupuesto cuando se genera su PDF del cliente. Lo usan la app de muebles y la de cocinas.
// La clave se crea en el ERP (Presupuestos → «Recibir los presupuestos directamente del programa») y se guarda en
// 00_PROGRAMA/erp_clave.txt, así solo hay que pegarla una vez para todos los ordenadores.
// Si no hay conexión, el envío queda pendiente en este navegador y se reintenta al abrir la app o en el siguiente PDF.

const Erp = (() => {
  const URL_ERP = 'https://rvwdzuloqdwkbofdzvdd.supabase.co/functions/v1/presupuestos-programa';
  const redondear = n => Math.round((n || 0) * 100) / 100;
  const texto = t => String(t ?? '').trim();

  // --- Envíos pendientes (IndexedDB), uno por número de presupuesto: el último sustituye al anterior ---
  function idb(modo, accion) {
    return new Promise((resolver, rechazar) => {
      const peticion = indexedDB.open('app-presupuestos-erp', 1);
      peticion.onupgradeneeded = () => peticion.result.createObjectStore('pendientes');
      peticion.onerror = () => rechazar(peticion.error);
      peticion.onsuccess = () => {
        const db = peticion.result;
        const tx = db.transaction('pendientes', modo);
        const r = accion(tx.objectStore('pendientes'));
        tx.oncomplete = () => { db.close(); resolver(r && r.result); };
        tx.onerror = () => { db.close(); rechazar(tx.error); };
      };
    });
  }

  async function llamar(cuerpo, cabeceras) {
    let r, datos;
    try {
      r = await fetch(URL_ERP, { method: 'POST', headers: cabeceras, body: cuerpo, signal: AbortSignal.timeout(60000) });
      datos = await r.json();
    } catch (e) {
      throw Object.assign(new Error('sin conexión con el ERP'), { reintentar: true });
    }
    // Con la clave caducada o un fallo del servidor se guarda para reintentarlo; un dato no válido no se arregla solo
    if (!r.ok) throw Object.assign(new Error(datos.error || 'error del ERP'), { reintentar: r.status === 401 || r.status >= 500 });
    return datos;
  }

  function mandar(clave, envio) {
    const form = new FormData();
    form.append('clave', clave);
    form.append('datos', JSON.stringify(envio.datos));
    form.append('pdf', envio.pdf, 'presupuesto.pdf');
    return llamar(form);
  }

  // Datos comunes a muebles y cocinas; `lineas` son las filas del PDF del cliente
  function datosDe(pres, res, cat, lineas) {
    const p = cat.parametros;
    const vence = p.validezDias && pres.fecha ? new Date(new Date(pres.fecha).getTime() + p.validezDias * 864e5) : null;
    return {
      numero: pres.numero, fecha: pres.fecha, valido_hasta: vence ? vence.toISOString().slice(0, 10) : null,
      cliente_codigo: texto(pres.cliente?.codigo) || '1000', cliente_nombre: texto(pres.cliente?.nombre), cliente_contacto: texto(pres.cliente?.contacto),
      proyecto: texto(pres.referencia), descripcion: texto(pres.descripcion),
      base_imponible: redondear(res.total), iva_pct: p.ivaPct || 0, pct_inicio: res.pagoInicialPct ?? 50,
      lineas: lineas.map(l => ({ ...l, importe: redondear(l.importe) }))
    };
  }

  // Los envíos van de uno en uno para que una versión antigua no llegue después de la nueva
  let turno = Promise.resolve();
  const enTurno = fn => (turno = turno.then(fn, fn));

  // Envía y devuelve el texto para el aviso en pantalla. Nunca lanza error: el PDF ya está guardado.
  const enviar = (datos, pdf) => enTurno(async () => {
    const clave = await Almacen.leerClaveErp();
    if (!clave) return 'No se ha enviado al ERP: conéctalo en ⋯ → Conectar con el ERP';
    const envio = { datos, pdf };
    try {
      const r = await mandar(clave, envio);
      await idb('readwrite', s => s.delete(datos.numero)).catch(() => {});
      return [r.actualizado ? 'Actualizado en el ERP' : 'Añadido al ERP', ...(r.avisos || [])].join('. ');
    } catch (e) {
      if (!e.reintentar) {
        alert('El PDF está guardado, pero no se ha añadido al ERP:\n\n' + e.message);
        return 'No añadido al ERP';
      }
      try {
        await idb('readwrite', s => s.put(envio, datos.numero));
        return `Pendiente de enviar al ERP (${e.message}): se reintentará solo`;
      } catch (e2) {
        return `No se ha enviado al ERP (${e.message}). Vuelve a sacar el PDF más tarde`;
      }
    }
  });

  // Reintenta lo pendiente. Devuelve el texto del aviso, o '' si no había nada
  const reintentar = () => enTurno(async () => {
    try {
      const claves = await idb('readonly', s => s.getAllKeys());
      const clave = claves.length && await Almacen.leerClaveErp();
      if (!clave) return '';
      let hechos = 0;
      const fallos = [];
      for (const numero of claves) {
        try {
          await mandar(clave, await idb('readonly', s => s.get(numero)));
          hechos++;
        } catch (e) {
          if (e.reintentar) { fallos.push(e.message); break; }
          fallos.push(`${numero}: ${e.message}`);
        }
        await idb('readwrite', s => s.delete(numero));
      }
      return [hechos && `${hechos} ${hechos === 1 ? 'presupuesto pendiente enviado' : 'presupuestos pendientes enviados'} al ERP`,
        fallos.length && `Presupuestos sin enviar al ERP: ${fallos.join('; ')}`].filter(Boolean).join('. ');
    } catch (e) {
      console.warn('ERP:', e);
      return '';
    }
  });

  // Pide la clave, la comprueba y la guarda en 00_PROGRAMA. Devuelve el texto del aviso, o '' si se cancela
  async function conectar() {
    const clave = texto(prompt('Pega la clave de conexión.\n\nSe crea en el ERP, en Presupuestos → «Recibir los presupuestos directamente del programa».'));
    if (!clave) return '';
    await llamar(JSON.stringify({ accion: 'comprobar', clave }), { 'Content-Type': 'application/json' });
    await Almacen.guardarClaveErp(clave);
    return ['Conectado con el ERP', await reintentar()].filter(Boolean).join('. ');
  }

  return { datosDe, enviar, reintentar, conectar };
})();
