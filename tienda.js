const { agruparPrendas } = require('./public/catalogo-prendas');
const { crearCatalogoWord } = require('./catalogo-word');

// Define la validación común para los identificadores que recibe la tienda.
const fail = (message, status = 400) => Object.assign(Error(message), { status });
const idValido = (id) =>
  (typeof id === 'string' || Number.isSafeInteger(id)) &&
  /^\d{1,19}$/.test(String(id)) &&
  BigInt(id) <= 9223372036854775807n;
async function tienePagoPendiente(db, user) {
  return (
    (
      await db.query("SELECT 1 FROM solicitud_pago WHERE id_usuario=$1 AND estado='pendiente'", [
        user
      ])
    ).rows.length > 0
  );
}

// Reconstruye el carrito con precios, disponibilidad y descuento calculados en la base.
async function cart(db, user) {
  const items = (
    await db.query(
      'SELECT c.id_variante,c.cantidad,p.id_producto,p.nombre,p.precio_venta,p.marca,v.talla,v.color,COALESCE(i.existencia,0) AS existencia FROM carrito_item c JOIN variante_producto v USING(id_variante) JOIN producto p USING(id_producto) LEFT JOIN inventario i USING(id_variante) WHERE c.id_usuario=$1 ORDER BY p.nombre,v.id_variante',
      [user]
    )
  ).rows;
  const subtotalCentavos = items.reduce(
    (s, p) => s + Math.round(Number(p.precio_venta) * 100) * p.cantidad,
    0
  );
  const selected =
    (
      await db.query(
        `SELECT c.id_cupon,cp.codigo,cp.titulo,cp.porcentaje,cp.compra_minima,cp.descuento_maximo,
  cc.redimido_en FROM carrito_cupon c JOIN cupon cp USING(id_cupon)
  JOIN usuario u ON u.id_usuario=c.id_usuario
  JOIN cupon_cliente cc ON cc.id_cliente=u.id_cliente AND cc.id_cupon=cp.id_cupon
  WHERE c.id_usuario=$1 AND cp.activo=TRUE AND CURRENT_DATE BETWEEN cp.vigente_desde AND cp.vigente_hasta`,
        [user]
      )
    ).rows[0] || null;
  let discountCents = 0,
    coupon = null;
  if (selected) {
    const eligible =
      !selected.redimido_en && subtotalCentavos >= Math.round(Number(selected.compra_minima) * 100);
    if (eligible) {
      discountCents = Math.round((subtotalCentavos * Number(selected.porcentaje)) / 100);
      if (selected.descuento_maximo != null)
        discountCents = Math.min(
          discountCents,
          Math.round(Number(selected.descuento_maximo) * 100)
        );
    }
    coupon = { ...selected, aplicable: eligible };
    delete coupon.redimido_en;
  }
  discountCents = Math.min(discountCents, subtotalCentavos);
  return {
    items,
    subtotal: subtotalCentavos / 100,
    descuento: discountCents / 100,
    total: (subtotalCentavos - discountCents) / 100,
    cupon: coupon,
    unidades: items.reduce((s, p) => s + p.cantidad, 0),
    pendiente: await tienePagoPendiente(db, user)
  };
}

// Persiste las cantidades y valida el formato de los cambios del carrito.
async function guardarCantidad(db, user, id, cantidad) {
  await db.query(
    'INSERT INTO carrito_item(id_usuario,id_variante,cantidad) VALUES($1,$2,$3) ON CONFLICT(id_usuario,id_variante) DO UPDATE SET cantidad=EXCLUDED.cantidad',
    [user, id, cantidad]
  );
}
function cambioCarrito(body) {
  const { id_variante, cantidad } = body || {};
  if (!idValido(id_variante) || !Number.isSafeInteger(cantidad) || cantidad < 0 || cantidad > 100)
    throw fail('Revisa la variante y la cantidad (de 0 a 100).');
  return { id_variante: String(BigInt(id_variante)), cantidad };
}

// Consulta las variantes del catálogo público con su stock y foto.
async function catalogo(db) {
  return (
    await db.query(`SELECT id_producto,id_variante,producto,marca,descripcion,precio_venta,categoria,talla,color,COALESCE(existencia,0) AS existencia,
 (SELECT string_agg(DISTINCT pr.nombre, ', ' ORDER BY pr.nombre) FROM proveedor_producto pp JOIN proveedor pr USING(id_proveedor) WHERE pp.id_producto=v.id_producto) AS proveedores,
 (SELECT '/fotos/'||f.id_proveedor||'/'||f.id_producto FROM foto_prenda f WHERE f.id_producto=v.id_producto ORDER BY f.id_proveedor LIMIT 1) AS foto
 FROM vista_catalogo_prendas v ORDER BY id_producto,id_variante`)
  ).rows;
}
function instalar(app, db, ruta) {
  ruta('get', '/api/portal/cliente/catalogo', async (req, res) => res.json(await catalogo(db)));

  // Agrupa las variantes filtradas y prepara un archivo Word con las fotos disponibles.
  app.get('/api/portal/cliente/catalogo/word', async (req, res, next) => {
    const { categoria = '', q = '' } = req.query;
    if (typeof categoria !== 'string' || typeof q !== 'string') {
      return res.status(400).json({ error: 'Revisa los filtros del catálogo.' });
    }
    try {
      const { prendas, fotos } = await db.exclusive(async () => {
        const prendas = agruparPrendas(await catalogo(db), { categoria, q });
        if (!prendas.length) return { prendas, fotos: [] };
        const ids = prendas.filter(([prenda]) => prenda.foto).map(([prenda]) => prenda.id_producto);
        const fotos = ids.length
          ? (
              await db.query(
                `SELECT DISTINCT ON (id_producto) id_producto, contenido, mime
      FROM foto_prenda WHERE id_producto=ANY($1::bigint[])
      ORDER BY id_producto, id_proveedor`,
                [ids]
              )
            ).rows
          : [];
        return { prendas, fotos };
      });
      if (!prendas.length)
        return res.status(404).json({ error: 'No hay prendas que coincidan con estos filtros.' });
      const archivo = await crearCatalogoWord(prendas, fotos);
      res.attachment('Catalogo-SoniClothes.docx').send(archivo);
    } catch (error) {
      next(error);
    }
  });
  ruta('get', '/api/portal/cliente/carrito', async (req, res) => {
    const user = req.usuario.id_usuario;
    res.json({ ...(await cart(db, user)), cuenta: String(user) });
  });

  // Lista los cupones vigentes y permite guardarlos en la cuenta del cliente.
  ruta('get', '/api/portal/cliente/cupones', async (req, res) => {
    res.json(
      (
        await db.query(
          `SELECT c.id_cupon,c.codigo,c.titulo,c.descripcion,c.porcentaje,c.compra_minima,c.descuento_maximo,
   cc.obtenido_en,cc.redimido_en,cc.id_cupon IS NOT NULL AS obtenido
   FROM cupon c LEFT JOIN cupon_cliente cc ON cc.id_cupon=c.id_cupon AND cc.id_cliente=$1
   WHERE c.activo=TRUE AND CURRENT_DATE BETWEEN c.vigente_desde AND c.vigente_hasta ORDER BY c.porcentaje DESC,c.compra_minima`,
          [req.usuario.id_cliente]
        )
      ).rows
    );
  });
  ruta('post', '/api/portal/cliente/cupones/:id/obtener', async (req, res) => {
    if (!idValido(req.params.id)) throw fail('Cupón inválido.');
    const coupon = (
      await db.query(
        'SELECT id_cupon FROM cupon WHERE id_cupon=$1 AND activo=TRUE AND CURRENT_DATE BETWEEN vigente_desde AND vigente_hasta',
        [req.params.id]
      )
    ).rows[0];
    if (!coupon) throw fail('Este cupón ya no está disponible.', 404);
    const result = await db.query(
      'INSERT INTO cupon_cliente(id_cliente,id_cupon) VALUES($1,$2) ON CONFLICT(id_cliente,id_cupon) DO NOTHING RETURNING id_cupon',
      [req.usuario.id_cliente, req.params.id]
    );
    res.status(result.rows.length ? 201 : 200).json({ ok: true, obtenido: true });
  });

  // Incorpora el carrito de invitado ajustando las cantidades según el stock.
  ruta('post', '/api/portal/cliente/carrito/transferir', async (req, res) => {
    const user = req.usuario.id_usuario;
    const { cuenta, items } = req.body || {};
    if (cuenta !== String(user))
      throw fail('Cambió la cuenta activa. Vuelve a entrar para continuar con tu selección.', 409);
    if (!Array.isArray(items) || !items.length || items.length > 100)
      throw fail('Revisa las prendas de tu selección.');
    const objetivos = new Map();
    for (const item of items) {
      const { id_variante, cantidad } = item || {};
      if (
        !idValido(id_variante) ||
        !Number.isSafeInteger(cantidad) ||
        cantidad < 1 ||
        cantidad > 200
      )
        throw fail('Revisa las cantidades de tu selección.');
      const id = String(BigInt(id_variante));
      if (objetivos.has(id)) throw fail('La selección contiene variantes repetidas.');
      objetivos.set(id, cantidad);
    }
    await db.query('BEGIN');
    try {
      await db.query('SELECT id_usuario FROM usuario WHERE id_usuario=$1 FOR UPDATE', [user]);
      const anterior = await cart(db, user);
      if (anterior.pendiente)
        throw fail(
          'Tu carrito está pendiente de revisión. Consulta Mis compras para poder agregar tu selección.',
          409
        );
      const cantidades = new Map(
        anterior.items.map((item) => [String(item.id_variante), item.cantidad])
      );
      const { rows } = await db.query(
        'SELECT id_variante,existencia FROM vista_catalogo_prendas WHERE id_variante=ANY($1::bigint[])',
        [[...objetivos.keys()]]
      );
      const existencias = new Map(
        rows.map((item) => [String(item.id_variante), Number(item.existencia)])
      );
      let ajustado = false;
      for (const [id, objetivo] of objetivos) {
        const actual = cantidades.get(id) || 0;
        const cantidad = Math.min(objetivo, 100, existencias.get(id) || 0);
        if (cantidad < objetivo) ajustado = true;
        if (cantidad > actual) await guardarCantidad(db, user, id, cantidad);
      }
      const result = await cart(db, user);
      await db.query('COMMIT');
      res.json({ ...result, ajustado });
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  });

  // Actualiza la cantidad de una variante y devuelve el resumen del carrito.
  ruta('post', '/api/portal/cliente/carrito', async (req, res) => {
    const { id_variante, cantidad } = cambioCarrito(req.body);
    await db.query('BEGIN');
    try {
      await db.query('SELECT id_usuario FROM usuario WHERE id_usuario=$1 FOR UPDATE', [
        req.usuario.id_usuario
      ]);
      if (await tienePagoPendiente(db, req.usuario.id_usuario))
        throw fail('Tu carrito está pendiente de revisión. Consulta Mis compras.', 409);
      if (cantidad === 0) {
        await db.query('DELETE FROM carrito_item WHERE id_usuario=$1 AND id_variante=$2', [
          req.usuario.id_usuario,
          id_variante
        ]);
      } else {
        const p = (
          await db.query('SELECT existencia FROM vista_catalogo_prendas WHERE id_variante=$1', [
            id_variante
          ])
        ).rows[0];
        if (!p) throw fail('Esta prenda ya no está disponible.', 404);
        if (Number(p.existencia) < cantidad)
          throw fail('No quedan suficientes unidades de esta talla y color.', 409);
        await guardarCantidad(db, req.usuario.id_usuario, id_variante, cantidad);
      }
      const result = await cart(db, req.usuario.id_usuario);
      await db.query('COMMIT');
      res.json(result);
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });

  // Aplica o retira el cupón elegido y recalcula el descuento.
  ruta('post', '/api/portal/cliente/carrito/cupon', async (req, res) => {
    const user = req.usuario.id_usuario,
      id = req.body?.id_cupon;
    if (await tienePagoPendiente(db, user))
      throw fail('Tu carrito está pendiente de revisión. Consulta Mis compras.', 409);
    if (id == null || id === '')
      await db.query('DELETE FROM carrito_cupon WHERE id_usuario=$1', [user]);
    else {
      if (!idValido(id)) throw fail('Cupón inválido.');
      const coupon = (
        await db.query(
          `SELECT c.id_cupon,c.compra_minima FROM cupon c JOIN cupon_cliente cc USING(id_cupon)
    WHERE c.id_cupon=$1 AND cc.id_cliente=$2 AND cc.redimido_en IS NULL AND c.activo=TRUE
    AND CURRENT_DATE BETWEEN c.vigente_desde AND c.vigente_hasta`,
          [id, req.usuario.id_cliente]
        )
      ).rows[0];
      if (!coupon) throw fail('Ese cupón no está disponible en tu cuenta.', 404);
      const subtotal = (
        await db.query(
          `SELECT COALESCE(SUM(ci.cantidad*p.precio_venta),0)::NUMERIC(14,2) AS subtotal
    FROM carrito_item ci JOIN variante_producto v USING(id_variante) JOIN producto p USING(id_producto)
    WHERE ci.id_usuario=$1`,
          [user]
        )
      ).rows[0].subtotal;
      if (Number(subtotal) < Number(coupon.compra_minima))
        throw fail(`Este cupón requiere una compra mínima de ${coupon.compra_minima} MXN.`);
      await db.query(
        'INSERT INTO carrito_cupon(id_usuario,id_cupon) VALUES($1,$2) ON CONFLICT(id_usuario) DO UPDATE SET id_cupon=EXCLUDED.id_cupon,seleccionado_en=CURRENT_TIMESTAMP',
        [user, id]
      );
    }
    res.json(await cart(db, user));
  });
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // Consulta el historial de solicitudes de pago del cliente.
  ruta('get', '/api/portal/cliente/pagos', async (req, res) => {
    const result = await db.query(
      'SELECT id_solicitud,estado,total,fecha FROM solicitud_pago WHERE id_usuario=$1 ORDER BY fecha DESC',
      [req.usuario.id_usuario]
    );
    res.json(result.rows);
  });

  // Crea una solicitud de pago simulado con el estado actual del carrito.
  ruta('post', '/api/portal/cliente/checkout', async (req, res) => {
    const b = req.body || {};
    if (
      typeof b.id_solicitud !== 'string' ||
      !uuid.test(b.id_solicitud) ||
      Object.keys(b).length !== 1
    )
      throw fail('Solicitud de pago inválida.');
    const user = req.usuario.id_usuario;
    await db.query('BEGIN');
    try {
      await db.query('SELECT id_usuario FROM usuario WHERE id_usuario=$1 FOR UPDATE', [user]);
      const anterior = (
        await db.query(
          'SELECT id_solicitud,estado,total FROM solicitud_pago WHERE id_usuario=$1 AND id_solicitud=$2',
          [user, b.id_solicitud]
        )
      ).rows[0];
      if (anterior) {
        await db.query('COMMIT');
        return res.json(anterior);
      }
      if (await tienePagoPendiente(db, user))
        throw fail('Ya tienes una solicitud pendiente. Consulta Mis compras.', 409);
      const c = await cart(db, user);
      if (!c.items.length || c.items.length > 100 || c.total <= 0)
        throw fail('Revisa las prendas y el total de tu carrito.');
      if (c.items.some((item) => item.cantidad > item.existencia))
        throw fail('Cambió la disponibilidad. Revisa tu carrito.', 409);
      const solicitud = (
        await db.query(
          'INSERT INTO solicitud_pago(id_solicitud,id_usuario,id_cliente,items,total,id_cupon,descuento) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING id_solicitud,estado,total',
          [
            b.id_solicitud,
            user,
            req.usuario.id_cliente,
            JSON.stringify(c.items),
            c.total,
            c.cupon?.aplicable ? c.cupon.id_cupon : null,
            c.descuento
          ]
        )
      ).rows[0];
      await db.query('COMMIT');
      res.status(202).json(solicitud);
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });

  // Lista las solicitudes de pago que revisa administración.
  ruta('get', '/api/pagos-pendientes', async (req, res) => {
    res.json(
      (
        await db.query(`SELECT p.id_solicitud,p.estado,p.total,p.fecha,p.items,c.nombre AS cliente
   FROM solicitud_pago p JOIN cliente c USING(id_cliente)
   ORDER BY (p.estado='pendiente') DESC,p.fecha DESC`)
      ).rows
    );
  });

  // Al aprobar un pago, registra la venta y actualiza el stock dentro de la transacción.
  ruta('post', '/api/pagos-pendientes/:id', async (req, res) => {
    const { id } = req.params;
    const estado = req.body?.estado;
    if (!uuid.test(id) || !['aprobada', 'rechazada'].includes(estado))
      throw fail('Decisión inválida.');
    await db.query('BEGIN');
    try {
      const solicitud = (
        await db.query('SELECT * FROM solicitud_pago WHERE id_solicitud=$1 FOR UPDATE', [id])
      ).rows[0];
      if (!solicitud || solicitud.estado !== 'pendiente')
        throw fail('La solicitud ya fue revisada o no existe.', 409);
      if (estado === 'rechazada') {
        await db.query(
          "UPDATE solicitud_pago SET estado='rechazada',revisada_por=$2,revisada_en=CURRENT_TIMESTAMP WHERE id_solicitud=$1",
          [id, req.usuario.id_usuario]
        );
        await db.query('COMMIT');
        return res.json({ estado });
      }
      if (solicitud.id_cupon) {
        const claim = (
          await db.query(
            'SELECT redimido_en FROM cupon_cliente WHERE id_cliente=$1 AND id_cupon=$2 FOR UPDATE',
            [solicitud.id_cliente, solicitud.id_cupon]
          )
        ).rows[0];
        if (!claim || claim.redimido_en)
          throw fail('El cupón ya no está disponible para esta compra.', 409);
      }
      const venta = (
        await db.query(
          'INSERT INTO venta(id_cliente,id_usuario,descuento) VALUES($1,$2,$3) RETURNING id_venta',
          [solicitud.id_cliente, solicitud.id_usuario, solicitud.descuento]
        )
      ).rows[0];
      for (const item of [...solicitud.items].sort(
        (a, b) => Number(a.id_variante) - Number(b.id_variante)
      )) {
        const updated = await db.query(
          'UPDATE inventario SET existencia=existencia-$1 WHERE id_variante=$2 AND existencia>=$1 RETURNING existencia',
          [item.cantidad, item.id_variante]
        );
        if (!updated.rows.length)
          throw fail(
            'Cambió la disponibilidad. Puedes rechazar la solicitud para que el cliente ajuste su carrito.',
            409
          );
        await db.query(
          'INSERT INTO detalle_venta(id_venta,id_variante,cantidad,precio_unitario,proveedor_atribuido) VALUES($1,$2,$3,$4,(SELECT CASE WHEN COUNT(*)=1 THEN MIN(id_proveedor) END FROM proveedor_producto WHERE id_producto=$5))',
          [venta.id_venta, item.id_variante, item.cantidad, item.precio_venta, item.id_producto]
        );
      }
      const metodo = (
        await db.query("SELECT id_metodo_pago FROM metodo_pago WHERE nombre='Tarjeta simulada'")
      ).rows[0];
      await db.query('INSERT INTO pago(id_venta,id_metodo_pago,monto) VALUES($1,$2,$3)', [
        venta.id_venta,
        metodo.id_metodo_pago,
        solicitud.total
      ]);
      const folio = 'SIM-' + String(venta.id_venta).padStart(6, '0');
      await db.query('INSERT INTO factura(id_venta,folio) VALUES($1,$2)', [venta.id_venta, folio]);
      await db.query(
        'INSERT INTO venta_simulada(id_venta,id_usuario,id_solicitud) VALUES($1,$2,$3)',
        [venta.id_venta, solicitud.id_usuario, id]
      );
      if (solicitud.id_cupon)
        await db.query(
          'UPDATE cupon_cliente SET redimido_en=CURRENT_TIMESTAMP,id_venta=$3 WHERE id_cliente=$1 AND id_cupon=$2',
          [solicitud.id_cliente, solicitud.id_cupon, venta.id_venta]
        );
      await db.query('DELETE FROM carrito_item WHERE id_usuario=$1', [solicitud.id_usuario]);
      await db.query('DELETE FROM carrito_cupon WHERE id_usuario=$1', [solicitud.id_usuario]);
      await db.query(
        "UPDATE solicitud_pago SET estado='aprobada',id_venta=$2,revisada_por=$3,revisada_en=CURRENT_TIMESTAMP WHERE id_solicitud=$1",
        [id, venta.id_venta, req.usuario.id_usuario]
      );
      await db.query('COMMIT');
      res.json({ estado, folio, id_venta: venta.id_venta, total: Number(solicitud.total) });
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });
}
module.exports = { instalar };
