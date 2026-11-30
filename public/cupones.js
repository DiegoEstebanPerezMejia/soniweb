'use strict';

// Prepara el contenedor del catálogo de cupones y el área de avisos.
const container = document.getElementById('coupons'),
  status = document.getElementById('coupon-status');
const money = (value) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(value || 0));
const node = (tag, text, cls) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
};
async function api(url, options) {
  const response = await fetch(url, options || {}),
    data = await response.json();
  if (response.status === 401) {
    location.assign('/login.html');
    throw Error('Inicia sesión para consultar tus cupones.');
  }
  if (!response.ok) throw Error(data.error || 'No pudimos cargar los cupones.');
  return data;
}
function message(text, isError = false) {
  status.textContent = text;
  status.className = 'notice' + (isError ? ' error' : '');
  status.hidden = false;
}

// Consulta los cupones y muestra las acciones disponibles según su estado.
async function load() {
  try {
    const coupons = await api('/api/portal/cliente/cupones');
    container.replaceChildren();
    if (!coupons.length) {
      container.append(node('p', 'No hay promociones activas en este momento.', 'muted'));
      return;
    }
    coupons.forEach((coupon) => {
      const card = node('article', undefined, 'coupon-card'),
        ribbon = node('span', 'SONICLOTHES · BENEFICIO', 'coupon-ribbon'),
        main = node('div', undefined, 'coupon-main');
      main.append(
        node('span', coupon.codigo, 'coupon-code'),
        node('strong', `${Number(coupon.porcentaje)}% OFF`, 'coupon-value'),
        node('h2', coupon.titulo),
        node('p', coupon.descripcion, 'muted')
      );
      const meta = node('div', undefined, 'coupon-meta');
      meta.append(node('span', `Compra mínima ${money(coupon.compra_minima)}`));
      if (coupon.descuento_maximo)
        meta.append(node('span', `Hasta ${money(coupon.descuento_maximo)} de descuento`));

      // Permite obtener un cupón nuevo o abrir el carrito con un cupón ya obtenido.
      const action = node('div', undefined, 'coupon-action'),
        button = node('button', 'Obtener ahora', 'button');
      button.type = 'button';
      if (coupon.redimido_en) {
        button.textContent = 'Cupón utilizado';
        button.disabled = true;
        button.className = 'button secondary';
      } else if (coupon.obtenido) {
        button.textContent = 'Usar en mi carrito';
        button.className = 'button';
        button.onclick = () => location.assign('/carrito.html');
      } else
        button.onclick = async () => {
          button.disabled = true;
          button.textContent = 'Guardando…';
          try {
            await api(`/api/portal/cliente/cupones/${coupon.id_cupon}/obtener`, { method: 'POST' });
            message('Cupón agregado a tu cuenta. Puedes aplicarlo en el carrito.');
            await load();
          } catch (error) {
            message(error.message, true);
            button.disabled = false;
            button.textContent = 'Obtener ahora';
          }
        };
      action.append(button);
      card.append(ribbon, main, meta, action);
      container.append(card);
    });
  } catch (error) {
    message(error.message, true);
  }
}
load();
