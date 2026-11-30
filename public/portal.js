'use strict';

// Prepara el portal común de cliente y proveedor a partir del rol indicado en la página.
const $ = (id) => document.getElementById(id),
  role = document.body.dataset.role;
const money = (n) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n));
const date = (s) => new Date(s).toLocaleString('es-MX');
function node(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
async function api(url, options = {}) {
  const r = await fetch(url, options);
  const d = await r.json();
  if (r.status === 401) {
    location.assign('/login.html');
    throw Error('Inicia sesión para continuar.');
  }
  if (!r.ok) throw Error(d.error || 'No pudimos cargar la información.');
  return d;
}
function error(e) {
  $('status').hidden = false;
  $('status').className = 'notice error';
  $('status').textContent = e.message;
}
function table(headers, rows) {
  const wrap = node('div', undefined, 'scroll'),
    t = node('table'),
    head = node('thead'),
    hr = node('tr'),
    body = node('tbody');
  headers.forEach((h) => hr.append(node('th', h)));
  head.append(hr);
  rows.forEach((cells) => {
    const tr = node('tr');
    cells.forEach((value) => {
      const td = node('td');
      if (value instanceof Node) td.append(value);
      else td.textContent = value;
      tr.append(td);
    });
    body.append(tr);
  });
  t.append(head, body);
  wrap.append(t);
  return wrap;
}

// Construye el formulario para subir o reemplazar la foto asociada a una prenda.
function controlFoto(prenda) {
  const form = node('form', undefined, 'prenda-foto');
  const preview = node('img');
  preview.alt = 'Foto de ' + prenda.nombre;
  preview.hidden = !prenda.foto;
  if (prenda.foto) preview.src = prenda.foto;
  const label = node('label', 'Foto JPEG o PNG (máx. 3 MB)');
  const input = node('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png';
  input.required = true;
  label.append(input);
  const button = node('button', prenda.foto ? 'Reemplazar foto' : 'Subir foto', 'button secondary');
  const status = node('p', undefined, 'muted');
  status.setAttribute('role', 'status');
  form.append(preview, label, button, status);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const file = input.files[0];
    if (!file || file.size > 3 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(file.type)) {
      status.textContent = 'Elige una foto JPEG o PNG de hasta 3 MB.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Subiendo foto…';
    try {
      const data = await api('/api/portal/proveedor/foto/' + prenda.id_producto, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file
      });
      preview.src = data.foto + '?v=' + Date.now();
      preview.hidden = false;
      button.textContent = 'Reemplazar foto';
      input.value = '';
      status.textContent = 'Foto guardada para esta prenda.';
    } catch (e) {
      status.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
  return form;
}
$('logout').onclick = async () => {
  try {
    await api('/api/logout', { method: 'POST' });
    location.assign('/login.html');
  } catch (e) {
    error(e);
  }
};
if ($('close-ticket')) $('close-ticket').onclick = () => $('ticket').close();

// Verifica la sesión, carga el perfil y selecciona el contenido del portal.
(async () => {
  try {
    const me = await api('/api/sesion');
    if (me.rol !== role) {
      location.assign(me.destino);
      return;
    }
    if ($('session-name')) $('session-name').textContent = me.nombre;
    const d = await api('/api/portal/' + role),
      person = d.cliente || d.proveedor;
    $('welcome').textContent =
      role === 'cliente' ? `Hola, ${person.nombre.split(' ')[0]}.` : 'Mi negocio';
    for (const [label, key] of [
      ['Nombre', 'nombre'],
      ['Correo', 'correo'],
      ['Teléfono', 'telefono']
    ]) {
      $('profile').append(node('p', label, 'muted'), node('p', person[key] || 'No registrado'));
    }

    // Muestra los pagos, los cupones disponibles y los tickets de compras del cliente.
    if (role === 'cliente') {
      const pagos = await api('/api/portal/cliente/pagos');
      $('payment-requests').append(
        pagos.length
          ? table(
              ['Fecha', 'Importe', 'Estado'],
              pagos.map((p) => [date(p.fecha), money(p.total), p.estado])
            )
          : node('p', 'Aún no tienes solicitudes de pago.', 'muted')
      );
      const coupons = await api('/api/portal/cliente/cupones'),
        available = coupons.filter((c) => c.obtenido && !c.redimido_en);
      $('customer-coupon-count').textContent =
        `${available.length} ${available.length === 1 ? 'cupón disponible' : 'cupones disponibles'}`;
      if (!available.length)
        $('customer-coupon-summary').append(
          node('p', 'Explora las promociones activas y guarda un cupón en tu cuenta.', 'muted')
        );
      else
        available
          .slice(0, 2)
          .forEach((c) =>
            $('customer-coupon-summary').append(
              node(
                'p',
                `${c.codigo} · ${Number(c.porcentaje)}% OFF · mínimo ${money(c.compra_minima)}`,
                'coupon-profile-item'
              )
            )
          );
      if (!d.ventas.length)
        $('content').append(
          node(
            'p',
            'Tu próxima prenda favorita te espera. Explora la tienda y tus compras aparecerán aquí.',
            'empty'
          )
        );
      else
        $('content').append(
          table(
            ['Folio', 'Fecha', 'Total', 'Detalle'],
            d.ventas.map((v) => {
              const b = node('button', 'Ver compra', 'button secondary');
              b.type = 'button';
              b.onclick = async () => {
                try {
                  const x = await api('/api/portal/cliente/ventas/' + v.id_venta);
                  $('ticket-content').replaceChildren(node('p', `${x.folio} · ${date(x.fecha)}`));
                  x.detalles.forEach((i) =>
                    $('ticket-content').append(
                      node(
                        'p',
                        `${i.cantidad} × ${i.nombre} · ${i.talla} / ${i.color} · ${money(i.cantidad * i.precio_unitario)}`
                      )
                    )
                  );
                  $('ticket-content').append(node('strong', 'Total: ' + money(x.total)));
                  if (x.simulada)
                    $('ticket-content').append(
                      node('p', 'Pago simulado. No se realizó ningún cargo real.', 'muted')
                    );
                  $('ticket').showModal();
                } catch (e) {
                  error(e);
                }
              };
              return [
                (v.folio || 'Sin folio') + (v.simulada ? ' · Simulada' : ''),
                date(v.fecha),
                money(v.total),
                b
              ];
            })
          )
        );
    } else {
      // Resume las prendas vinculadas y las ventas atribuidas al proveedor.
      const stats = $('supplier-stats'),
        pending = d.productos.filter((p) => p.estado === 'pendiente').length;
      const stat = (label, value) => {
        const card = node('article', undefined, 'card');
        card.append(node('span', label), node('b', value));
        stats.append(card);
      };
      stat('Prendas vinculadas', String(new Set(d.productos.map((p) => p.id_producto)).size));
      stat('En revisión', String(pending).padStart(2, '0'));
      stat('Ventas registradas', money(d.resumen?.importe || 0));

      // Actualiza el estado del permiso y habilita su solicitud cuando corresponde.
      const permission = await api('/api/portal/proveedor/permiso'),
        badge = $('permission-badge'),
        copy = $('permission-copy'),
        request = $('request-product-permission'),
        addLink = $('add-products-link');
      if (permission.puede_subir) {
        badge.textContent = 'Activo';
        copy.textContent =
          'Tu tienda puede enviar prendas nuevas. La administración revisa cada publicación.';
        addLink.hidden = false;
      } else if (permission.estado_solicitud === 'pendiente') {
        badge.textContent = 'En revisión';
        copy.textContent =
          'Tu solicitud para subir productos está pendiente de aprobación administrativa.';
      } else if (permission.estado_solicitud === 'rechazada') {
        badge.textContent = 'Negado';
        copy.textContent =
          'La solicitud anterior no fue aprobada. Puedes volver a solicitar el permiso.';
        request.hidden = false;
      } else {
        badge.textContent = 'Sin permiso';
        copy.textContent = 'Solicita permiso para agregar productos y enviarlos a revisión.';
        request.hidden = false;
      }
      request.onclick = async () => {
        request.disabled = true;
        try {
          await api('/api/portal/proveedor/permiso', { method: 'POST' });
          badge.textContent = 'En revisión';
          copy.textContent =
            'Tu solicitud para subir productos está pendiente de aprobación administrativa.';
          request.hidden = true;
        } catch (e) {
          error(e);
          request.disabled = false;
        }
      };
      if (!d.productos.length)
        $('content').append(
          node('p', 'Todavía no hay productos vinculados a tu negocio.', 'empty')
        );
      else
        $('content').append(
          table(
            ['Prenda', 'Marca', 'Categoría', 'Estado', 'Foto para el catálogo'],
            d.productos.map((p) => [
              p.nombre,
              p.marca || '—',
              p.categoria,
              p.estado,
              controlFoto(p)
            ])
          )
        );
      if (!d.cuestionarios.length)
        $('questionnaires').append(
          node('p', 'Aún no hay cuestionarios registrados para tu negocio.', 'muted')
        );
      else
        d.cuestionarios.forEach((q) =>
          $('questionnaires').append(
            node('p', `Cuestionario #${q.id_cuestionario} · ${date(q.fecha)}`)
          )
        );
      if (!d.ultimasVentas?.length)
        $('activity').append(node('p', 'Aún no hay ventas atribuidas a tu tienda.', 'muted'));
      else
        $('activity').append(
          table(
            ['Folio', 'Fecha', 'Unidades', 'Importe'],
            d.ultimasVentas.map((v) => [
              v.folio || '—',
              date(v.fecha),
              String(v.unidades),
              money(v.importe)
            ])
          )
        );
    }
    $('status').hidden = true;
  } catch (e) {
    error(e);
  }
})();
