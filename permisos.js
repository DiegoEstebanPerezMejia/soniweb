'use strict';

const fail = (message, status = 400) => Object.assign(Error(message), { status });

// Registra las rutas de solicitud y revisión del permiso para subir prendas.
function instalar(app, db, ruta) {
  // Consulta el estado del permiso para el proveedor de la sesión.
  ruta('get', '/api/portal/proveedor/permiso', async (req, res) => {
    const permiso = (
      await db.query(
        `SELECT puede_subir,estado_solicitud,solicitado_en,actualizado_en
   FROM permiso_producto_proveedor WHERE id_proveedor=$1`,
        [req.usuario.id_proveedor]
      )
    ).rows[0];
    res.json(permiso || { puede_subir: false, estado_solicitud: 'no_solicitado' });
  });

  // Crea o actualiza una solicitud para que la administración la revise.
  ruta('post', '/api/portal/proveedor/permiso', async (req, res) => {
    const result = await db.query(
      `INSERT INTO permiso_producto_proveedor(id_proveedor,estado_solicitud,solicitado_en,actualizado_en)
   VALUES($1,'pendiente',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
   ON CONFLICT(id_proveedor) DO UPDATE SET estado_solicitud='pendiente',solicitado_en=CURRENT_TIMESTAMP,actualizado_en=CURRENT_TIMESTAMP
   WHERE permiso_producto_proveedor.puede_subir=FALSE AND permiso_producto_proveedor.estado_solicitud<>'pendiente'
   RETURNING puede_subir,estado_solicitud,solicitado_en`,
      [req.usuario.id_proveedor]
    );
    if (!result.rows.length) {
      const current = (
        await db.query(
          'SELECT puede_subir,estado_solicitud FROM permiso_producto_proveedor WHERE id_proveedor=$1',
          [req.usuario.id_proveedor]
        )
      ).rows[0];
      if (current?.puede_subir)
        return res
          .status(409)
          .json({ error: 'Tu tienda ya tiene permiso para subir prendas.', ...current });
      if (current?.estado_solicitud === 'pendiente')
        return res
          .status(409)
          .json({ error: 'Tu solicitud de permiso ya está pendiente.', ...current });
      throw fail('No se pudo registrar la solicitud.');
    }
    res.status(202).json({ ok: true, ...result.rows[0] });
  });

  // Lista los proveedores y sus solicitudes para el panel de administración.
  ruta('get', '/api/permisos-productos', async (req, res) => {
    res.json(
      (
        await db.query(`SELECT p.id_proveedor,p.nombre,u.nombre AS responsable,u.correo,
   COALESCE(pp.puede_subir,FALSE) AS puede_subir,
   COALESCE(pp.estado_solicitud,'no_solicitado') AS estado_solicitud,pp.solicitado_en,pp.actualizado_en
   FROM proveedor p JOIN usuario u ON u.id_proveedor=p.id_proveedor AND u.rol='proveedor'
   LEFT JOIN permiso_producto_proveedor pp ON pp.id_proveedor=p.id_proveedor
   WHERE u.activo=TRUE ORDER BY (pp.estado_solicitud='pendiente') DESC,p.nombre`)
      ).rows
    );
  });

  // Aplica la decisión de administración sobre el permiso de un proveedor.
  ruta('post', '/api/permisos-productos/:id', async (req, res) => {
    if (
      !/^\d{1,19}$/.test(req.params.id) ||
      !['aprobar', 'rechazar', 'revocar'].includes(req.body?.decision)
    )
      throw fail('Decisión de permiso inválida.');
    const decision = req.body.decision,
      canUpload = decision === 'aprobar';
    const state = decision === 'revocar' ? 'no_solicitado' : canUpload ? 'aprobada' : 'rechazada';
    const result = await db.query(
      `UPDATE permiso_producto_proveedor pp SET
   puede_subir=$2,estado_solicitud=$3,actualizado_en=CURRENT_TIMESTAMP,actualizado_por=$4
   FROM usuario u WHERE pp.id_proveedor=$1 AND u.id_proveedor=pp.id_proveedor AND u.rol='proveedor' AND u.activo=TRUE
   AND ($5=FALSE OR pp.estado_solicitud='pendiente')
   RETURNING pp.id_proveedor,pp.puede_subir,pp.estado_solicitud`,
      [req.params.id, canUpload, state, req.usuario.id_usuario, decision !== 'revocar']
    );
    if (!result.rows.length)
      throw fail('No hay una solicitud pendiente para esa tienda activa.', 409);
    res.json({ ok: true, ...result.rows[0] });
  });
}

module.exports = { instalar };
