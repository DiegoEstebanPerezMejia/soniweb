// Configura la conexión de datos para PostgreSQL, Netlify o la base integrada.
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('node:async_hooks');
require('dotenv').config();
let driver;
let pool;
let netlifyPool;
const conexion = new AsyncLocalStorage();
let cola = Promise.resolve();

// Serializa las operaciones y les asigna una sola conexión del pool cuando corresponde.
function exclusive(fn) {
  const result = cola.then(async () => {
    if (!netlifyPool) return fn();
    const cliente = await netlifyPool.connect();
    try {
      return await conexion.run(cliente, fn);
    } finally {
      cliente.release();
    }
  });
  cola = result.catch(() => {});
  return result;
}

// Abre la base local o PostgreSQL y aplica los archivos SQL en su orden de dependencia.
async function iniciar() {
  if (process.env.DB_MODE === 'postgres') {
    const { Pool } = require('pg');
    pool = new Pool();
    driver = await pool.connect();
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    driver = new PGlite(process.env.DEMO_DATA_DIR || path.join(__dirname, 'datos'));
    await driver.waitReady;
  }

  // Ejecuta cada migración dentro de una transacción y carga los datos ficticios en modo demo.
  const archivos = [
    '01_esquema.sql',
    '02_cuestionario.sql',
    '04_accesos.sql',
    '05_solicitudes.sql',
    '06_tienda.sql',
    '07_fotos.sql',
    '08_revision.sql',
    '09_solicitud_pago.sql',
    '10_permisos_proveedor.sql',
    '11_cupones.sql'
  ];
  const demo = process.env.SONICLOTHES_DEMO === '1';
  if (demo && process.env.DB_MODE === 'postgres')
    throw new Error('Las cuentas demo solo se permiten en la base integrada.');
  const ejecutar = (sql) => (driver.exec ? driver.exec(sql) : driver.query(sql));
  for (const archivo of archivos) {
    const sql = fs.readFileSync(
      path.join(__dirname, 'netlify/database/migrations', archivo),
      'utf8'
    );
    await ejecutar(`BEGIN;\n${sql}\nCOMMIT;`);
  }
  if (demo) await ejecutar(fs.readFileSync(path.join(__dirname, '03_datos_demo.sql'), 'utf8'));
}

// Expone las consultas sobre la conexión activa y el cierre del controlador local.
module.exports = {
  iniciar,
  exclusive,
  usarPool: (nueva) => {
    netlifyPool = nueva;
  },
  query: (sql, params = []) => (conexion.getStore() || netlifyPool || driver).query(sql, params),
  cerrar: async () => {
    if (!driver) return;
    if (driver.close) await driver.close();
    else {
      driver.release();
      await pool.end();
    }
    driver = null;
  }
};
