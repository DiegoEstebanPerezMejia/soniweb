-- Existing supplier accounts keep their current ability to submit products.
-- New accounts start without permission and request it from the supplier portal.
-- Guarda el permiso y el seguimiento de la solicitud para subir prendas.
CREATE TABLE IF NOT EXISTS permiso_producto_proveedor (
  id_proveedor BIGINT PRIMARY KEY REFERENCES proveedor(id_proveedor) ON DELETE RESTRICT,
  puede_subir BOOLEAN NOT NULL DEFAULT FALSE,
  estado_solicitud TEXT NOT NULL DEFAULT 'no_solicitado'
    CHECK (estado_solicitud IN ('no_solicitado','pendiente','aprobada','rechazada')),
  solicitado_en TIMESTAMPTZ,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_por BIGINT REFERENCES usuario(id_usuario) ON DELETE RESTRICT
);

INSERT INTO permiso_producto_proveedor(id_proveedor,puede_subir,estado_solicitud)
SELECT id_proveedor,TRUE,'aprobada' FROM proveedor
ON CONFLICT (id_proveedor) DO NOTHING;
