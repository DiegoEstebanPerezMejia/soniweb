// Carga ventas ficticias en la base local de `npm run demo`.
// Detén el servidor demo antes de ejecutar este archivo y vuelve a iniciarlo al terminar.
// node cargar-historial-ventas-demo.js [usuario-del-proveedor | id_proveedor]
// Un argumento compuesto solo por números se interpreta como id_proveedor.
// node cargar-historial-ventas-demo.js --listar
// node cargar-historial-ventas-demo.js proveedor.demo --variantes

const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { parseArgs } = require('node:util');

const proveedorPredeterminado = 'proveedor.demo';

// Usa referencias distintas para cada venta. Para registrar una venta en una fecha fija:
// { referencia: '04', fecha: '2026-11-30T10:30:00-06:00', articulos: [
//   { idVariante: '1', cantidad: 2, precioUnitario: '149.50' }
// ] }
// Consulta el idVariante del proveedor con --variantes. El precio unitario es opcional.
// Repetir un folio conserva la venta ya cargada. Los folios demo relativos incluyen su fecha.
const historial = [
  { referencia: '01', diasAtras: 0, articulos: [{ cantidad: 2 }] },
  { referencia: '02', diasAtras: 0, articulos: [{ cantidad: 1 }] },
  { referencia: '03', diasAtras: 1, articulos: [{ cantidad: 3 }] }
];

// Usa exactamente la misma base integrada que iniciar-demo.js.
process.env.DB_MODE = 'demo';
process.env.SONICLOTHES_DEMO = '1';
process.env.DEMO_DATA_DIR = path.join(__dirname, '.demo-data');
const db = require('./base');

function fechaDeVenta(entrada, ahora) {
  if (entrada.fecha !== undefined) {
    const fecha = new Date(entrada.fecha);
    const dia = typeof entrada.fecha === 'string' ? entrada.fecha.slice(0, 10) : '';
    const calendario = new Date(`${dia}T00:00:00Z`);
    if (
      typeof entrada.fecha !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(entrada.fecha) ||
      Number.isNaN(fecha.getTime()) ||
      Number.isNaN(calendario.getTime()) ||
      calendario.toISOString().slice(0, 10) !== dia ||
      dia.startsWith('0000') ||
      fecha > ahora
    ) {
      throw new Error(`Usa una fecha ISO con zona horaria y sin fechas futuras en ${entrada.referencia}.`);
    }
    return fecha;
  }

  const dias = entrada.diasAtras ?? 0;
  if (!Number.isInteger(dias) || dias < 0) {
    throw new Error(`diasAtras debe ser un entero mayor o igual a cero en ${entrada.referencia}.`);
  }
  const fecha = new Date(ahora);
  fecha.setDate(fecha.getDate() - dias);
  if (Number.isNaN(fecha.getTime()) || fecha.getFullYear() < 1) {
    throw new Error(`La fecha calculada está fuera de rango en ${entrada.referencia}.`);
  }
  return fecha;
}

function centavos(precio) {
  const partes = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(precio));
  if (!partes) throw new Error(`Precio unitario inválido: ${precio}. Usa un valor como '149.50'.`);
  return BigInt(partes[1]) * 100n + BigInt((partes[2] ?? '').padEnd(2, '0'));
}

function pesos(monto) {
  return `${monto / 100n}.${String(monto % 100n).padStart(2, '0')}`;
}

function prepararVentas(proveedor, variantes) {
  const ahora = new Date();
  const porId = new Map(variantes.map((v) => [v.id_variante, v]));
  const sugeridas = variantes.filter((v, i) => i === 0 || v.id_producto !== variantes[i - 1].id_producto);
  const folios = new Set();

  return historial.map((entrada, indice) => {
    if (
      typeof entrada?.referencia !== 'string' ||
      !/^[a-z\d-]{1,18}$/i.test(entrada.referencia) ||
      !Array.isArray(entrada.articulos) ||
      !entrada.articulos.length
    ) {
      throw new Error('Cada venta necesita una referencia de hasta 18 caracteres y al menos un artículo.');
    }
    const fecha = fechaDeVenta(entrada, ahora);
    const dia = [fecha.getFullYear(), fecha.getMonth() + 1, fecha.getDate()]
      .map((n) => String(n).padStart(2, '0'))
      .join('');
    const referencia = entrada.referencia.toUpperCase();
    const folio = `HIST-DEMO-${proveedor.id_proveedor}-${entrada.fecha ? referencia : `${dia}-${referencia}`}`;
    if (folios.has(folio)) throw new Error(`Referencia repetida: ${folio}.`);
    folios.add(folio);

    const ids = new Set();
    let importe = 0n;
    let unidades = 0;
    const articulos = entrada.articulos.map((articulo, posicion) => {
      const variante = articulo.idVariante === undefined
        ? sugeridas[(indice + posicion) % sugeridas.length]
        : porId.get(String(articulo.idVariante));
      if (!variante) throw new Error(`La variante ${articulo.idVariante} no pertenece al proveedor elegido.`);
      if (ids.has(variante.id_variante)) throw new Error(`Variante repetida dentro de ${folio}.`);
      ids.add(variante.id_variante);
      if (!Number.isSafeInteger(articulo.cantidad) || articulo.cantidad < 1) {
        throw new Error(`La cantidad debe ser un entero positivo en ${folio}.`);
      }
      const precio = centavos(articulo.precioUnitario ?? variante.precio_venta);
      importe += precio * BigInt(articulo.cantidad);
      unidades += articulo.cantidad;
      return { ...variante, cantidad: articulo.cantidad, precio_venta: pesos(precio) };
    });
    if (unidades > 2147483647 || importe < 1n || importe > 99999999999999n) {
      throw new Error(`El total de unidades o el importe de ${folio} está fuera del rango admitido.`);
    }
    return { folio, fecha: fecha.toISOString(), articulos, total: pesos(importe) };
  });
}

async function guardarVentas(proveedor, ventas) {
  const { rows: [comprador] } = await db.query(
    `SELECT u.id_usuario, u.id_cliente, m.id_metodo_pago
       FROM usuario u CROSS JOIN metodo_pago m
      WHERE u.nombre_usuario = 'cliente.demo' AND u.rol = 'cliente' AND u.activo
        AND m.nombre = 'Tarjeta simulada'`
  );
  if (!comprador) throw new Error('La base demo necesita la cuenta cliente.demo y el medio Tarjeta simulada.');

  const nuevas = [];
  await db.query('BEGIN');
  try {
    for (const { folio, fecha, articulos, total } of ventas) {
      const existente = await db.query('SELECT 1 FROM factura WHERE folio = $1', [folio]);
      if (existente.rows.length) continue;

      const { rows: [venta] } = await db.query(
        `INSERT INTO venta (id_cliente, id_usuario, fecha)
         VALUES ($1, $2, $3) RETURNING id_venta`,
        [comprador.id_cliente, comprador.id_usuario, fecha]
      );
      for (const articulo of articulos) {
        await db.query(
          `INSERT INTO detalle_venta
             (id_venta, id_variante, cantidad, precio_unitario, proveedor_atribuido)
           VALUES ($1, $2, $3, $4, $5)`,
          [venta.id_venta, articulo.id_variante, articulo.cantidad, articulo.precio_venta, proveedor.id_proveedor]
        );
      }
      await db.query(
        'INSERT INTO factura (id_venta, folio, fecha_emision) VALUES ($1, $2, $3)',
        [venta.id_venta, folio, fecha]
      );
      await db.query(
        'INSERT INTO pago (id_venta, id_metodo_pago, fecha, monto) VALUES ($1, $2, $3, $4)',
        [venta.id_venta, comprador.id_metodo_pago, fecha, total]
      );
      const solicitud = randomUUID();
      await db.query(
        `INSERT INTO solicitud_pago
           (id_solicitud, id_usuario, id_cliente, items, total, estado, fecha, revisada_en, id_venta)
         VALUES ($1, $2, $3, $4::jsonb, $5, 'aprobada', $6, $6, $7)`,
        [solicitud, comprador.id_usuario, comprador.id_cliente, JSON.stringify(articulos), total, fecha, venta.id_venta]
      );
      await db.query(
        'INSERT INTO venta_simulada (id_venta, id_usuario, id_solicitud, fecha) VALUES ($1, $2, $3, $4)',
        [venta.id_venta, comprador.id_usuario, solicitud, fecha]
      );
      nuevas.push({ folio, fecha, total });
    }
    await db.query('COMMIT');
    return nuevas;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { listar: { type: 'boolean' }, variantes: { type: 'boolean' } }
  });
  if (positionals.length > 1 || (values.listar && (values.variantes || positionals.length))) {
    throw new Error('Indica un proveedor opcional con --variantes, o usa --listar por separado.');
  }

  await db.iniciar();
  await require('./demo').preparar(db);
  const { rows: proveedores } = await db.query(
    `SELECT p.id_proveedor::text, p.nombre, u.nombre_usuario
       FROM proveedor p JOIN usuario u USING (id_proveedor)
      WHERE u.rol = 'proveedor' AND u.activo
      ORDER BY p.nombre, p.id_proveedor`
  );
  if (values.listar) return console.table(proveedores);

  const elegido = positionals[0] ?? proveedorPredeterminado;
  const campo = /^\d+$/.test(elegido) ? 'id_proveedor' : 'nombre_usuario';
  const proveedor = proveedores.find((p) => p[campo] === elegido);
  if (!proveedor) throw new Error(`No encontré un proveedor activo con el identificador ${elegido}. Usa --listar.`);

  const { rows: variantes } = await db.query(
    `SELECT v.id_variante::text, p.id_producto::text, p.nombre AS producto,
            v.talla, v.color, p.precio_venta
       FROM proveedor_producto pp JOIN producto p USING (id_producto)
       JOIN variante_producto v USING (id_producto)
      WHERE pp.id_proveedor = $1
      ORDER BY p.id_producto, v.id_variante`,
    [proveedor.id_proveedor]
  );
  if (values.variantes) return console.table(variantes);
  if (!variantes.length) throw new Error(`${proveedor.nombre} necesita una variante de producto asociada.`);

  if (!historial.length) throw new Error('Agrega al menos una venta en el arreglo historial.');
  const ventas = prepararVentas(proveedor, variantes);
  const nuevas = await guardarVentas(proveedor, ventas);
  console.log(`${proveedor.nombre}: ${nuevas.length} ventas de prueba cargadas y ${ventas.length - nuevas.length} ya existentes.`);
  if (nuevas.length) console.table(nuevas);
}

main()
  .finally(() => db.cerrar())
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
