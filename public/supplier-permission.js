'use strict';
(async () => {
  // Prepara la pantalla que muestra el estado del permiso y controla el acceso al formulario.
  const box = document.getElementById('supplier-access'),
    form = document.getElementById('supplier-form'),
    title = document.getElementById('supplier-access-title'),
    copy = document.getElementById('supplier-access-copy'),
    button = document.getElementById('request-product-permission');
  if (!box || !form) return;
  const api = async (options = {}) => {
    const response = await fetch('/api/portal/proveedor/permiso', options),
      data = await response.json();
    if (response.status === 401) {
      location.assign('/login.html');
      throw Error('Inicia sesión para continuar.');
    }
    if (!response.ok) throw Error(data.error || 'No se pudo consultar el permiso.');
    return data;
  };
  try {
    // Habilita el formulario de prendas o muestra la acción de solicitar permiso.
    const permission = await api();
    if (permission.puede_subir) {
      box.hidden = true;
      form.hidden = false;
      return;
    }
    box.hidden = false;
    form.hidden = true;
    if (permission.estado_solicitud === 'pendiente') {
      title.textContent = 'Permiso en revisión';
      copy.textContent =
        'La administración recibió tu solicitud. Podrás enviar prendas cuando autorice la subida.';
    } else if (permission.estado_solicitud === 'rechazada') {
      title.textContent = 'Solicitud no aprobada';
      copy.textContent = 'Puedes volver a solicitar permiso para enviar prendas a revisión.';
      button.hidden = false;
    } else {
      title.textContent = 'Solicita permiso para subir prendas';
      copy.textContent =
        'Cada tienda necesita autorización administrativa antes de enviar productos nuevos.';
      button.hidden = false;
    }

    // Envía la solicitud de permiso y actualiza su estado en pantalla.
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = 'Enviando solicitud…';
      try {
        await api({ method: 'POST' });
        title.textContent = 'Permiso en revisión';
        copy.textContent =
          'La administración recibió tu solicitud. Podrás enviar prendas cuando autorice la subida.';
        button.hidden = true;
      } catch (error) {
        copy.textContent = error.message;
        button.disabled = false;
        button.textContent = 'Solicitar permiso de subida';
      }
    };
  } catch (error) {
    box.hidden = false;
    form.hidden = true;
    title.textContent = 'No pudimos consultar tus permisos';
    copy.textContent = error.message;
  }
})();
