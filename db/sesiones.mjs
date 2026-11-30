import { createHash } from 'node:crypto';
import { and, eq, gt, lte } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/netlify-db';
import { sesiones } from './schema.ts';

// Deriva la clave que se guarda en la base a partir del token de la sesión.
const clave = (token) => createHash('sha256').update(token).digest('hex');

// Crea el almacén de sesiones persistentes que usa Express en Netlify.
export function crearSesiones(database) {
  const db = drizzle({ client: database });
  return {
    // Limpia las sesiones vencidas y reemplaza la sesión anterior dentro de una transacción.
    async crear(anterior, id, idUsuario, vence) {
      await db.transaction(async (transaccion) => {
        await transaccion.delete(sesiones).where(lte(sesiones.vence, new Date()));
        if (anterior) await transaccion.delete(sesiones).where(eq(sesiones.clave, clave(anterior)));
        await transaccion.insert(sesiones).values({
          clave: clave(id),
          idUsuario: BigInt(idUsuario),
          vence: new Date(vence)
        });
      });
    },
    // Recupera el usuario solo cuando la sesión sigue vigente.
    async buscar(id) {
      if (!id) return;
      const [sesion] = await db
        .select({ id_usuario: sesiones.idUsuario })
        .from(sesiones)
        .where(and(eq(sesiones.clave, clave(id)), gt(sesiones.vence, new Date())));
      return sesion;
    },
    // Revoca la sesión al cerrar el acceso.
    async borrar(id) {
      if (id) await db.delete(sesiones).where(eq(sesiones.clave, clave(id)));
    }
  };
}
