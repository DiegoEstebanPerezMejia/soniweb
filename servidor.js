const express = require('express');
const path = require('path');
const db = require('./base');
const { randomBytes } = require('node:crypto');
const { roles, destinos, hashPassword, verifyPassword } = require('./acceso');
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

// Ofrece un almacén de sesiones en memoria para el servidor local.
const sesionesLocales = new Map();
app.locals.sesiones = {
  crear(anterior, id, id_usuario, vence) {
    sesionesLocales.delete(anterior);
    for (const [key, sesion] of sesionesLocales)
      if (sesion.vence <= Date.now()) sesionesLocales.delete(key);
    sesionesLocales.set(id, { id_usuario, vence });
  },
  buscar(id) {
    const sesion = sesionesLocales.get(id);
    if (sesion?.vence > Date.now()) return sesion;
  },
  borrar(id) {
    sesionesLocales.delete(id);
  }
};

// Prepara la configuración HTTP y los límites de intentos de acceso.
const intentos = new Map();
const duracion = 8 * 60 * 60 * 1000;
const esSegura = (req) => app.locals.urlPublica?.().protocol === 'https:' || req.secure;
app.use(express.json({ limit: '256kb' }));
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  // The storefront login dialog embeds /login.html from this same origin.
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  const origin =
    process.env.APP_ORIGIN ||
    app.locals.urlPublica?.().origin ||
    `${req.protocol}://${req.get('host')}`;
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    req.headers.origin &&
    req.headers.origin !== origin
  )
    return res.status(403).json({ error: 'La solicitud no pertenece a esta aplicación.' });
  next();
});
app.use('/vendor/bootstrap', express.static(path.join(__dirname, 'node_modules/bootstrap/dist')));
app.use(
  '/vendor/bootstrap-icons',
  express.static(path.join(__dirname, 'node_modules/bootstrap-icons/font'))
);

// Centraliza la lectura de la cookie, el cierre de sesión y el perfil público de la cuenta.
const token = (req) =>
  (req.headers.cookie || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith('pos_sesion='))
    ?.slice(11);
const clearCookie = (req, res) =>
  res.setHeader(
    'Set-Cookie',
    `pos_sesion=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${esSegura(req) ? '; Secure' : ''}`
  );
const sanitize = (u) => ({ nombre: u.nombre, rol: u.rol, destino: destinos[u.rol] });
app.get('/api/publico/config', (req, res) =>
  res.json({ demo: process.env.SONICLOTHES_DEMO === '1' })
);

// Limita las solicitudes de registro según su origen.
const registros = new Map();
function limitarRegistro(req, res, next) {
  const now = Date.now();
  for (const [k, v] of registros) if (v.vence <= now) registros.delete(k);
  const v = registros.get(req.ip) || { numero: 0, vence: now + 3600000 };
  if (v.numero >= 20)
    return res.status(429).json({ error: 'Demasiadas solicitudes. Inténtalo más tarde.' });
  v.numero++;
  registros.set(req.ip, v);
  next();
}
app.use((req, res, next) => {
  req.crearSesion = async (usuario) => {
    const id = randomBytes(32).toString('hex');
    await app.locals.sesiones.crear(token(req), id, usuario.id_usuario, Date.now() + duracion);
    res.setHeader(
      'Set-Cookie',
      `pos_sesion=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${duracion / 1000}${esSegura(req) ? '; Secure' : ''}`
    );
  };
  next();
});
require('./registro').instalar(app, db, limitarRegistro);

// Valida las credenciales, actualiza los hashes antiguos y abre una sesión para el rol solicitado.
app.post('/api/login', async (req, res, next) => {
  try {
    const b = req.body || {};
    const now = Date.now();
    for (const [key, v] of intentos) if (v.vence < now) intentos.delete(key);
    const ip = req.ip;
    const count = intentos.get(ip) || { numero: 0, vence: now + 15 * 60 * 1000 };
    if (count.numero >= 30) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((count.vence - now) / 1000))));
      return res
        .status(429)
        .json({ error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.' });
    }
    count.numero++;
    intentos.set(ip, count);
    const invalid = () =>
      res.status(401).json({ error: 'Revisa tu usuario, contraseña y tipo de acceso.' });
    if (
      typeof b.usuario !== 'string' ||
      !b.usuario.trim() ||
      b.usuario.length > 190 ||
      typeof b.contrasena !== 'string' ||
      !b.contrasena ||
      b.contrasena.length > 255 ||
      !roles.includes(b.rol)
    )
      return invalid();
    const usuario = b.usuario.trim();
    // Los nombres no contienen @, por lo que usuario y correo no son ambiguos.
    const field = usuario.includes('@') ? 'correo' : 'nombre_usuario';
    const u = await db.exclusive(
      async () =>
        (
          await db.query(
            `SELECT id_usuario,nombre,hash_contrasena,rol,activo FROM usuario WHERE ${field}=$1`,
            [usuario]
          )
        ).rows[0]
    );
    if (!(await verifyPassword(b.contrasena, u?.hash_contrasena)) || !u?.activo || u.rol !== b.rol)
      return invalid();
    if (u.hash_contrasena.startsWith('scrypt:')) {
      const hash = await hashPassword(b.contrasena);
      const updated = await db.exclusive(() =>
        db.query(
          `WITH cuenta_actualizada AS (
       UPDATE usuario SET hash_contrasena=$1
       WHERE id_usuario=$2 AND hash_contrasena=$3 AND activo AND rol=$4
       RETURNING id_usuario
     ), solicitud_actualizada AS (
       UPDATE solicitud_acceso SET hash_contrasena=$1
       WHERE estado='aprobada' AND hash_contrasena=$3
         AND id_usuario_creado IN (SELECT id_usuario FROM cuenta_actualizada)
     )
     SELECT id_usuario FROM cuenta_actualizada`,
          [hash, u.id_usuario, u.hash_contrasena, u.rol]
        )
      );
      if (!updated.rows.length) {
        const current = await db.exclusive(() =>
          db.query(
            'SELECT hash_contrasena FROM usuario WHERE id_usuario=$1 AND activo AND rol=$2',
            [u.id_usuario, u.rol]
          )
        );
        if (!(await verifyPassword(b.contrasena, current.rows[0]?.hash_contrasena)))
          return invalid();
      }
    }
    intentos.delete(ip);
    await req.crearSesion(u);
    res.json({ ok: true, ...sanitize(u) });
  } catch (e) {
    next(e);
  }
});

// Enumera las páginas, recursos y consultas disponibles para visitantes.
const publicos = new Set(['/login.html', '/login.css', '/login.js']);
const tiendaPublica = new Set([
  '/tienda.html',
  '/carrito.html',
  '/app.css',
  '/app-shell.js',
  '/tienda.css',
  '/tienda.js',
  '/catalogo-prendas.js',
  '/api/portal/cliente/catalogo',
  '/api/portal/cliente/catalogo/word'
]);
const rutaFoto = (req) => /^\/fotos\/\d+\/\d+$/.test(req.path);
const esLectura = (req) => req.method === 'GET' || req.method === 'HEAD';
const permiteVisitante = (req) =>
  esLectura(req) &&
  (req.path === '/' || req.path === '/index.html' || tiendaPublica.has(req.path) || rutaFoto(req));

// Recupera la cuenta de la sesión y decide cómo dirigir una solicitud sin usuario activo.
app.use(async (req, res, next) => {
  if (publicos.has(req.path)) return next();
  try {
    const id = token(req),
      sesion = await app.locals.sesiones.buscar(id);
    if (sesion) {
      const u = await db.exclusive(
        async () =>
          (
            await db.query(
              'SELECT id_usuario,nombre,rol,id_cliente,id_proveedor,activo FROM usuario WHERE id_usuario=$1',
              [sesion.id_usuario]
            )
          ).rows[0]
      );
      if (u?.activo && roles.includes(u.rol)) {
        req.usuario = u;
        return next();
      }
    }
    if (id) {
      await app.locals.sesiones.borrar(id);
      clearCookie(req, res);
    }
    if (permiteVisitante(req)) return next();
    if (req.path.startsWith('/api/'))
      return res.status(401).json({ error: 'Tu sesión terminó. Inicia sesión para continuar.' });
    if (req.path === '/pago.html') return res.redirect('/login.html?continuar=pago');
    if (req.path === '/cliente.html') return res.redirect('/login.html?continuar=compras');
    res.redirect('/login.html');
  } catch (e) {
    next(e);
  }
});

// Expone la sesión actual y permite revocarla desde el navegador.
app.get('/api/sesion', (req, res) => res.json(sanitize(req.usuario)));
app.post('/api/logout', async (req, res, next) => {
  try {
    await app.locals.sesiones.borrar(token(req));
    clearCookie(req, res);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
app.get(['/', '/index.html'], (req, res) =>
  res.redirect(req.usuario ? destinos[req.usuario.rol] : '/tienda.html')
);
// Antes de servir HTML o API, se comprueba el acceso en el servidor.
app.use((req, res, next) => {
  if (publicos.has(req.path) || (!req.usuario && permiteVisitante(req))) return next();
  const rol = req.usuario.rol;
  const portal = rol === 'cliente' ? '/cliente.html' : '/proveedor.html';
  if (rol === 'administrador') {
    const lectura = [
      '/api/pagos-pendientes',
      '/api/directorio',
      '/api/ingresos',
      '/api/revision',
      '/api/solicitudes',
      '/api/proveedores',
      '/api/permisos-productos',
      '/api/reportes/ventas'
    ];
    const permitido =
      (req.method === 'GET' && lectura.includes(req.path)) ||
      (req.method === 'POST' &&
        /^\/api\/(pagos-pendientes\/[0-9a-f-]{36}|revision\/\d+|solicitudes\/\d+\/decision|permisos-productos\/\d+)$/.test(
          req.path
        ));
    if (req.path.startsWith('/api/') && !permitido)
      return res.status(403).json({ error: 'Esta operación no corresponde a Administración.' });
    if (
      [
        '/proveedores.html',
        '/catalogo.html',
        '/tienda.html',
        '/carrito.html',
        '/pago.html',
        '/cliente.html',
        '/proveedor.html'
      ].includes(req.path)
    )
      return res.redirect('/ventas.html');
    return next();
  }
  if (
    rol === 'proveedor' &&
    ((req.method === 'GET' &&
      ['/proveedores.html', '/supplier.css', '/supplier-permission.js'].includes(req.path)) ||
      (req.method === 'POST' && req.path === '/api/cuestionarios'))
  )
    return next();
  const assets = [
    '/portal.css',
    '/portal.js',
    '/app.css',
    '/app-shell.js',
    '/tienda.css',
    '/tienda.js',
    '/cupones.js',
    '/supplier.css',
    '/supplier-permission.js'
  ];
  const api =
    rol === 'cliente'
      ? /^\/api\/portal\/cliente(?:\/ventas\/\d+|\/catalogo(?:\/word)?|\/carrito(?:\/transferir|\/cupon)?|\/cupones(?:\/\d+\/obtener)?|\/pagos|\/checkout)?$/
      : /^\/api\/portal\/proveedor(?:\/permiso)?$|^\/api\/reportes\/ventas$/;
  const paginasCliente = ['/tienda.html', '/carrito.html', '/pago.html', '/cupones.html'];
  if (
    rol === 'proveedor' &&
    req.method === 'GET' &&
    (req.path.startsWith('/vendor/bootstrap/') || req.path.startsWith('/vendor/bootstrap-icons/'))
  )
    return next();
  if (
    (esLectura(req) && rutaFoto(req)) ||
    (rol === 'proveedor' &&
      req.method === 'PUT' &&
      /^\/api\/portal\/proveedor\/foto\/\d+$/.test(req.path))
  )
    return next();
  if (
    req.path === portal ||
    assets.includes(req.path) ||
    (rol === 'cliente' &&
      (paginasCliente.includes(req.path) || req.path === '/catalogo-prendas.js')) ||
    api.test(req.path)
  )
    return next();
  if (req.path.startsWith('/api/'))
    return res.status(403).json({ error: 'Tu cuenta no tiene acceso a esta sección.' });
  return res.redirect(destinos[rol]);
});
app.use(express.static(path.join(__dirname, 'public')));

// Consulta el perfil del cliente y su historial de ventas.
app.get('/api/portal/cliente', async (req, res, next) => {
  try {
    res.json(
      await db.exclusive(async () => ({
        cliente: (
          await db.query('SELECT nombre,telefono,correo FROM cliente WHERE id_cliente=$1', [
            req.usuario.id_cliente
          ])
        ).rows[0],
        ventas: (
          await db.query(
            'SELECT v.id_venta,v.fecha,v.total,f.folio,(s.id_venta IS NOT NULL) AS simulada FROM vista_venta_total v LEFT JOIN factura f USING(id_venta) LEFT JOIN venta_simulada s USING(id_venta) WHERE v.id_cliente=$1 ORDER BY v.fecha DESC LIMIT 100',
            [req.usuario.id_cliente]
          )
        ).rows
      }))
    );
  } catch (e) {
    next(e);
  }
});

// Entrega el ticket de una venta que pertenece al cliente de la sesión.
app.get('/api/portal/cliente/ventas/:id', async (req, res, next) => {
  try {
    await db.exclusive(async () => {
      const venta = (
        await db.query(
          'SELECT v.id_venta,v.fecha,v.total,f.folio,(s.id_venta IS NOT NULL) AS simulada FROM vista_venta_total v LEFT JOIN factura f USING(id_venta) LEFT JOIN venta_simulada s USING(id_venta) WHERE v.id_venta=$1 AND v.id_cliente=$2',
          [req.params.id, req.usuario.id_cliente]
        )
      ).rows[0];
      if (!venta) return res.status(404).json({ error: 'Compra no encontrada.' });
      venta.detalles = (
        await db.query(
          'SELECT d.cantidad,d.precio_unitario,p.nombre,v.talla,v.color FROM detalle_venta d JOIN variante_producto v USING(id_variante) JOIN producto p USING(id_producto) WHERE d.id_venta=$1',
          [req.params.id]
        )
      ).rows;
      res.json(venta);
    });
  } catch (e) {
    next(e);
  }
});

// Reúne las prendas, cuestionarios y ventas atribuidas al proveedor de la sesión.
app.get('/api/portal/proveedor', async (req, res, next) => {
  try {
    res.json(
      await db.exclusive(async () => ({
        proveedor: (
          await db.query('SELECT nombre,telefono,correo FROM proveedor WHERE id_proveedor=$1', [
            req.usuario.id_proveedor
          ])
        ).rows[0],
        productos: (
          await db.query(
            `SELECT p.id_producto,p.nombre,p.marca,c.nombre AS categoria, COALESCE(r.estado,'publicada') AS estado, CASE WHEN f.id_producto IS NOT NULL THEN '/fotos/'||pp.id_proveedor||'/'||p.id_producto END AS foto FROM proveedor_producto pp JOIN producto p USING(id_producto) JOIN categoria c USING(id_categoria) LEFT JOIN propuesta_prenda r ON r.id_producto=p.id_producto LEFT JOIN foto_prenda f ON f.id_producto=p.id_producto AND f.id_proveedor=pp.id_proveedor WHERE pp.id_proveedor=$1 ORDER BY p.nombre`,
            [req.usuario.id_proveedor]
          )
        ).rows,
        cuestionarios: (
          await db.query(
            'SELECT id_cuestionario,fecha FROM cuestionario_proveedor WHERE id_proveedor=$1 ORDER BY fecha DESC',
            [req.usuario.id_proveedor]
          )
        ).rows,
        resumen: (
          await db.query(
            `SELECT COUNT(DISTINCT v.id_venta)::INTEGER AS ventas,
   COALESCE(SUM(d.cantidad),0)::INTEGER AS unidades,
   COALESCE(SUM(d.cantidad*d.precio_unitario),0)::NUMERIC(14,2) AS importe
   FROM venta v JOIN detalle_venta d USING(id_venta) WHERE d.proveedor_atribuido=$1`,
            [req.usuario.id_proveedor]
          )
        ).rows[0],
        ultimasVentas: (
          await db.query(
            `SELECT f.folio,v.fecha,SUM(d.cantidad)::INTEGER AS unidades,
   SUM(d.cantidad*d.precio_unitario)::NUMERIC(14,2) AS importe,
   (s.id_venta IS NOT NULL) AS simulada FROM venta v JOIN detalle_venta d USING(id_venta)
   LEFT JOIN factura f USING(id_venta) LEFT JOIN venta_simulada s USING(id_venta)
   WHERE d.proveedor_atribuido=$1 GROUP BY v.id_venta,f.folio,v.fecha,s.id_venta
   ORDER BY v.fecha DESC LIMIT 5`,
            [req.usuario.id_proveedor]
          )
        ).rows
      }))
    );
  } catch (e) {
    next(e);
  }
});

// Conecta los módulos de negocio con Express y centraliza sus respuestas de error.
const ruta = (method, url, fn) =>
  app[method](url, async (req, res, next) => {
    try {
      await db.exclusive(() => fn(req, res));
    } catch (e) {
      next(e);
    }
  });
require('./registro').instalarAdministracion(app, db, ruta);
require('./fotos').instalar(app, db, express);
require('./tienda').instalar(app, db, ruta);
require('./revision').instalar(db, ruta);
require('./permisos').instalar(app, db, ruta);
require('./reportes').instalar(app, db, ruta);
ruta('get', '/api/proveedores', async (req, res) =>
  res.json(
    (
      await db.query(
        'SELECT p.*,q.id_cuestionario,q.fecha FROM proveedor p LEFT JOIN cuestionario_proveedor q USING(id_proveedor) ORDER BY p.id_proveedor DESC'
      )
    ).rows
  )
);
app.use((e, req, res, next) => {
  console.error(e.message);
  res
    .status(e.status || 500)
    .json({ error: e.status ? e.message : 'No se pudo completar la operación.' });
});
module.exports = app;

// Arranca la base y el servidor al ejecutar este archivo directamente.
if (require.main === module)
  db.iniciar()
    .then(async () => {
      if (process.env.SONICLOTHES_DEMO === '1') await require('./demo').preparar(db);
      const server = app.listen(process.env.PORT || 3000, '127.0.0.1', () =>
        console.log(`SoniClothes listo: http://localhost:${process.env.PORT || 3000}/`)
      );
      async function terminar() {
        server.close();
        try {
          await db.cerrar();
        } finally {
          process.exit(0);
        }
      }
      process.on('SIGTERM', terminar);
      process.on('SIGINT', terminar);
    })
    .catch((e) => {
      console.error('No se pudo iniciar:', e.message);
      process.exit(1);
    });
