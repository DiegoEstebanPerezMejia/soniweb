import { getDatabase } from '@netlify/database';
import { getContext, onShutdown } from '@netlify/server';
import app from '../../servidor.js';
import db from '../../base.js';
import { crearSesiones } from '../../db/sesiones.mjs';

// Conecta la aplicación al pool de Netlify y activa el almacén persistente de sesiones.
const database = getDatabase();
database.pool.on('error', () =>
  console.error('Se perdió una conexión inactiva con la base de datos.')
);
db.usarPool(database.pool);
app.locals.sesiones = crearSesiones(database);

// Resuelve la URL pública según el entorno local o el contexto del despliegue.
const urlDev =
  process.env.NETLIFY_DEV === 'true' && process.env.URL ? new URL(process.env.URL) : null;
app.locals.urlPublica = () => urlDev ?? getContext().url;

// Espera a que terminen las solicitudes antes de cerrar el pool.
onShutdown(async ({ drained }) => {
  await drained;
  await database.pool.end();
});

export default app;
