/**
 * Base de datos de la vitrina (Firebase Hosting, sin servidor).
 *
 * El catálogo sale de /static-api/db.json (lo exporta backend/scripts/export_vitrina.py) y se copia a
 * localStorage la primera vez. Encima se guardan cuentas, direcciones, carritos, favoritos y pedidos,
 * con las mismas reglas que el backend de Django: precios recalculados aquí, IGV 18 %, stock que baja
 * al comprar y vuelve al cancelar, y la misma máquina de estados de pedidos.
 *
 * Es una demostración: todo vive en el navegador de cada visitante (no se comparte entre equipos).
 */

const KEY = 'cronos-vitrina-db';
const SALT = 'cronos-vitrina:';
// Administrador de la vitrina: admin123@cronos.com (o "admin123"). Solo se guarda el hash de la contraseña.
const ADMIN_HASH = '9ec9748af271745201c4196625d963685536cb36cc08f0fb46bc2ca49a874b4e';

export const PAID = ['paid', 'preparing', 'shipped', 'delivered'];
export const STATUS = {
  pending: 'Pendiente', paid: 'Pagado', preparing: 'En preparación',
  shipped: 'Enviado', delivered: 'Entregado', cancelled: 'Cancelado',
};
export const TRANSITIONS = {
  pending: ['paid', 'cancelled'], paid: ['preparing', 'cancelled'], preparing: ['shipped'],
  shipped: ['delivered'], delivered: [], cancelled: [],
};
export const METHODS = {
  demo_card: 'Tarjeta de demostración', demo_transfer: 'Transferencia de demostración',
  stripe_card: 'Tarjeta de crédito (Stripe)',
};

/** Error con la forma de DRF: el enrutador lo convierte en respuesta HTTP. */
export class ApiError extends Error {
  constructor(status, detail, errors) {
    super(detail);
    this.status = status;
    this.body = errors ? { errors, detail } : { detail, error: detail };
  }
}

export const now = () => new Date().toISOString();
export const money2 = (n) => (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
const nextId = (db, name) => { db.seq[name] = (db.seq[name] || 0) + 1; return db.seq[name]; };
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

export async function hashPassword(password) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SALT + password));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------ guardar y cargar ------------------------------ */
let memory = null; // por si localStorage está bloqueado (modo privado estricto)
let basePromise = null;

function readStored() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return memory; }
}

export function save(db) {
  memory = db;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* queda en memoria */ }
}

function loadBase() {
  basePromise ??= fetch('/static-api/db.json').then((r) => {
    if (!r.ok) throw new Error('db.json');
    return r.json();
  }).catch((e) => { basePromise = null; throw e; });
  return basePromise;
}

const copyCatalog = (base) => structuredClone({ brands: base.brands, collections: base.collections, watches: base.watches });

/**
 * Devuelve la base lista para usar. Todas las peticiones de la pestaña comparten el mismo objeto
 * (si cada una leyera y guardara su propia copia, las que llegan juntas se pisarían entre sí).
 */
let current = null;
export function open() {
  current ??= (async () => {
    let db = readStored() || memory;
    if (db?.catalog && db.version) {
      // si hay una exportación nueva, se renueva el catálogo y se conservan cuentas y pedidos
      loadBase().then((base) => {
        if (base.version !== db.version) {
          db.catalog = copyCatalog(base);
          db.version = base.version;
          save(db);
        }
      }).catch(() => {});
      return db;
    }
    const base = await loadBase();
    db = {
      version: base.version, catalog: copyCatalog(base),
      users: [], addresses: [], carts: {}, favorites: [], orders: [], sessions: {}, seq: {},
    };
    seed(db);
    save(db);
    return db;
  })().catch((e) => { current = null; throw e; });
  return current;
}

// otra pestaña de la tienda guardó cambios (ingresó, compró…): se usa su versión
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try { current = Promise.resolve(JSON.parse(e.newValue)); } catch { /* se ignora */ }
  });
}

/* ------------------------------ datos de ejemplo ------------------------------ */
function seed(db) {
  const joined = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const user = (fields) => {
    const u = { id: nextId(db, 'user'), phone: '', is_staff: false, is_active: true, password: null, ...fields };
    db.users.push(u);
    return u;
  };
  user({ email: 'admin123@cronos.com', username: 'admin123', first_name: 'Administrador', last_name: 'Cronos',
    is_staff: true, password: ADMIN_HASH, date_joined: joined(40) });
  const clients = [
    user({ email: 'lucia.ramirez@correo.com', username: 'lucia', first_name: 'Lucía', last_name: 'Ramírez', date_joined: joined(30) }),
    user({ email: 'diego.torres@correo.com', username: 'diego', first_name: 'Diego', last_name: 'Torres', date_joined: joined(21) }),
    user({ email: 'valeria.soto@correo.com', username: 'valeria', first_name: 'Valeria', last_name: 'Soto', date_joined: joined(12) }),
  ];

  // pedidos de ejemplo para que el panel de administración tenga movimiento
  const stocked = db.catalog.watches.filter((w) => w.is_active && w.stock > 2);
  const plan = [
    [0, 0, 1, 13, 'delivered'], [1, 1, 1, 10, 'delivered'], [2, 2, 1, 8, 'shipped'], [0, 3, 1, 6, 'preparing'],
    [1, 0, 1, 4, 'paid'], [2, 4, 1, 2, 'paid'], [0, 5, 1, 1, 'pending'], [1, 2, 1, 0, 'paid'],
  ];
  plan.forEach(([c, w, qty, days, status]) => {
    const watch = stocked[w % Math.max(stocked.length, 1)];
    if (!watch) return;
    const date = new Date(Date.now() - days * 864e5 - (w + 1) * 3.6e6).toISOString();
    const order = buildOrder(db, clients[c], [{ watch, quantity: qty }], {
      shipping_street: 'Av. Larco 1150', shipping_city: 'Lima', shipping_state: 'Lima',
      shipping_postal_code: '15074', shipping_country: 'Perú', notes: '',
    }, 'demo_card', date);
    order.status = status;
    if (status === 'pending') order.payment = null;
    if (status !== 'cancelled') watch.stock -= qty;
  });
}

/* ------------------------------ catálogo ------------------------------ */
const byPrimary = (images = []) => [...images].sort((a, b) => (b.is_primary - a.is_primary) || (a.order - b.order) || (a.id - b.id));
export const primaryImage = (w) => w.primary_image || byPrimary(w.images)[0]?.image || null;
export const findWatch = (db, id) => db.catalog.watches.find((w) => w.id === Number(id));
export const findBrand = (db, id) => db.catalog.brands.find((b) => b.id === Number(id));
export const findCollection = (db, id) => db.catalog.collections.find((c) => c.id === Number(id));

function previews(db, key, id, limit) {
  return db.catalog.watches
    .filter((w) => w[key] === id && w.is_active && primaryImage(w))
    .sort((a, b) => (b.is_featured - a.is_featured) || (Number(b.price) - Number(a.price)))
    .slice(0, limit).map(primaryImage);
}

export function brandOut(db, b) {
  return { ...b, watch_count: db.catalog.watches.filter((w) => w.brand === b.id).length, preview_image: previews(db, 'brand', b.id, 1)[0] || null };
}
export function collectionOut(db, c) {
  return { ...c, watch_count: db.catalog.watches.filter((w) => w.collection === c.id).length, preview_images: previews(db, 'collection', c.id, 3) };
}

/** Reloj en formato de lista (WatchListSerializer) con campos internos "_" para filtrar y ordenar. */
export function watchRow(db, w) {
  const brand = findBrand(db, w.brand);
  const collection = w.collection ? findCollection(db, w.collection) : null;
  const ordered = [...(w.images || [])].sort((a, b) => (a.order - b.order) || (a.id - b.id));
  const primary = ordered.find((i) => i.is_primary) || ordered[0];
  return {
    id: w.id, name: w.name, slug: w.slug, reference: w.reference, brand: w.brand, brand_name: brand?.name || '',
    collection: w.collection, collection_name: collection?.name ?? null, price: money2(w.price), stock: w.stock,
    movement: w.movement, dial_color: w.dial_color, is_active: w.is_active, is_featured: w.is_featured,
    is_available: w.is_active && w.stock > 0, primary_image: primaryImage(w),
    secondary_image: ordered.find((i) => i !== primary)?.image || null, created_at: w.created_at,
    _brand: w.brand, _brand_slug: brand?.slug || '', _collection: w.collection, _collection_slug: collection?.slug || '',
    _movement: w.movement, _stock: w.stock, _featured: w.is_featured, _reference: w.reference || '',
    _created: w.created_at, _price: Number(w.price),
  };
}

export function watchDetail(db, w, user) {
  const brand = findBrand(db, w.brand);
  const collection = w.collection ? findCollection(db, w.collection) : null;
  const { brand_name, primary_image, ...rest } = w; // eslint-disable-line no-unused-vars
  return {
    ...rest,
    price: money2(w.price),
    brand: brand ? brandOut(db, brand) : null,
    collection: collection ? collectionOut(db, collection) : null,
    is_available: w.is_active && w.stock > 0,
    is_favorited: Boolean(user && db.favorites.some((f) => f.user === user.id && f.watch === w.id)),
    related_watches: db.catalog.watches.filter((o) => o.brand === w.brand && o.is_active && o.id !== w.id)
      .slice(0, 4).map((o) => watchRow(db, o)),
  };
}

/* ------------------------------ cuentas ------------------------------ */
export const userOut = (u) => ({
  id: u.id, email: u.email, username: u.username, first_name: u.first_name, last_name: u.last_name,
  phone: u.phone || '', is_staff: u.is_staff, date_joined: u.date_joined,
});

export function newSession(db, user) {
  const access = `vt.${randomToken()}`;
  const refresh = `vr.${randomToken()}`;
  db.sessions[access] = user.id;
  db.sessions[refresh] = user.id;
  return { access, refresh };
}

export function currentUser(db, config) {
  const h = config.headers || {};
  const auth = (typeof h.get === 'function' ? h.get('Authorization') : null) || h.Authorization || h.authorization || '';
  const token = String(auth).replace(/^Bearer\s+/i, '');
  const id = db.sessions[token];
  const user = id && db.users.find((u) => u.id === id && u.is_active);
  return user || null;
}

export function createUser(db, fields) {
  const user = {
    id: nextId(db, 'user'), phone: '', is_staff: false, is_active: true, date_joined: now(), ...fields,
  };
  db.users.push(user);
  return user;
}

/** Validación de contraseña parecida a la de Django. */
export function passwordProblems(password, user = {}) {
  const problems = [];
  if (!password || password.length < 8) problems.push('La contraseña es demasiado corta. Debe contener al menos 8 caracteres.');
  if (/^\d+$/.test(password || '')) problems.push('La contraseña está completamente en números.');
  if (['12345678', 'password', 'contraseña', 'qwerty123', 'admin123'].includes((password || '').toLowerCase())) problems.push('La contraseña es demasiado común.');
  if (user.email && password && user.email.split('@')[0].toLowerCase() === password.toLowerCase()) problems.push('La contraseña es demasiado similar a su correo.');
  return problems;
}

/* ------------------------------ carrito ------------------------------ */
export function cartOut(db, user) {
  const items = (db.carts[user.id] || []).map((item) => {
    const w = findWatch(db, item.watch);
    if (!w) return null;
    return {
      id: item.id, watch: w.id, watch_name: w.name, watch_slug: w.slug, watch_brand: findBrand(db, w.brand)?.name || '',
      watch_price: money2(w.price), watch_stock: w.stock, watch_image: primaryImage(w), quantity: item.quantity,
      subtotal: money2(Number(w.price) * item.quantity),
    };
  }).filter(Boolean);
  return {
    id: user.id, items, total: money2(items.reduce((s, i) => s + Number(i.subtotal), 0)),
    item_count: items.length, updated_at: now(),
  };
}

export function addToCart(db, user, watchId, quantity) {
  const w = findWatch(db, watchId);
  if (!w || !w.is_active) throw new ApiError(400, 'Reloj no encontrado.', { watch_id: ['Reloj no encontrado.'] });
  const qty = Math.max(1, parseInt(quantity, 10) || 1);
  const cart = (db.carts[user.id] ||= []);
  const item = cart.find((i) => i.watch === w.id);
  const wanted = (item?.quantity || 0) + qty;
  if (wanted > w.stock) throw new ApiError(400, `Stock insuficiente. Disponible: ${w.stock}`, { quantity: [`Stock insuficiente. Disponible: ${w.stock}`] });
  if (item) item.quantity = wanted;
  else cart.push({ id: nextId(db, 'cartItem'), watch: w.id, quantity: qty });
}

export function setQuantity(db, user, itemId, quantity) {
  const item = (db.carts[user.id] || []).find((i) => i.id === Number(itemId));
  if (!item) throw new ApiError(404, 'Producto no encontrado en el carrito.');
  const qty = parseInt(quantity, 10);
  if (!qty || qty < 1) throw new ApiError(400, 'La cantidad debe ser al menos 1.');
  const w = findWatch(db, item.watch);
  if (w && qty > w.stock) throw new ApiError(400, `Stock insuficiente. Disponible: ${w.stock}`);
  item.quantity = qty;
}

/* ------------------------------ pedidos ------------------------------ */
export function buildOrder(db, user, lines, shipping, method, createdAt = now()) {
  const items = lines.map(({ watch, quantity }) => ({
    id: nextId(db, 'orderItem'), watch: watch.id, watch_slug: watch.slug, watch_name: watch.name,
    watch_brand: findBrand(db, watch.brand)?.name || '', watch_reference: watch.reference || '',
    unit_price: money2(watch.price), quantity, subtotal: money2(Number(watch.price) * quantity),
    watch_image: primaryImage(watch),
  }));
  const subtotal = items.reduce((s, i) => s + Number(i.subtotal), 0);
  const tax = Math.round(subtotal * 0.18 * 100) / 100;
  const id = nextId(db, 'order');
  const code = randomToken().slice(0, 8).toUpperCase();
  const order = {
    id, order_number: `CG-${code}`, user: user.id, status: 'paid', ...shipping,
    subtotal: money2(subtotal), tax: money2(tax), total: money2(subtotal + tax), notes: shipping.notes || '',
    items,
    payment: {
      id, method, method_display: METHODS[method] || METHODS.demo_card, amount: money2(subtotal + tax),
      reference: `DEMO-${code}`, is_demo: true, paid_at: createdAt,
    },
    created_at: createdAt, updated_at: createdAt,
  };
  db.orders.push(order);
  return order;
}

export function orderOut(order) {
  const { user, ...rest } = order; // eslint-disable-line no-unused-vars
  return { ...rest, status_display: STATUS[order.status] };
}

export function orderListOut(order) {
  return {
    id: order.id, order_number: order.order_number, status: order.status, status_display: STATUS[order.status],
    total: order.total, item_count: order.items.length, created_at: order.created_at,
  };
}

export function adminOrderOut(db, order) {
  const u = db.users.find((x) => x.id === order.user) || {};
  return {
    ...orderOut(order), user: order.user, user_email: u.email || '',
    user_name: `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || '',
  };
}

/** Vuelve a poner en stock lo que se había reservado (al cancelar un pedido pagado o en preparación). */
export function restock(db, order) {
  order.items.forEach((item) => {
    const w = findWatch(db, item.watch);
    if (w) w.stock += item.quantity;
  });
}

/* ------------------------------ boleta en PDF ------------------------------ */
const LATIN1 = { '—': '-', '–': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', '€': 'EUR', '•': '·' };
const pdfText = (s) => String(s ?? '').replace(/[^\x20-\xff]/g, (c) => LATIN1[c] ?? '').replace(/[\\()]/g, (c) => `\\${c}`);
const usd = (n) => `US$ ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** PDF de una página con fuentes estándar (Helvetica): no necesita librerías. */
export function receiptPdf(order, user) {
  const ops = [];
  const text = (x, y, s, size = 10, bold = false, right = false) => {
    const t = pdfText(s);
    // ancho aproximado de Helvetica para alinear a la derecha
    const width = right ? t.length * size * (bold ? 0.56 : 0.52) : 0;
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${(x - width).toFixed(1)} ${y} Td (${t}) Tj ET`);
  };
  const rule = (y, gray = 0.75) => ops.push(`${gray} G 0.6 w 50 ${y} m 545 ${y} l S`);

  text(50, 790, 'CRONOS GENÈVE', 20, true);
  text(50, 772, 'Relojería de lujo · Lima, Perú', 9);
  text(545, 790, 'BOLETA DE VENTA', 12, true, true);
  text(545, 774, order.order_number, 11, false, true);
  rule(758, 0.2);

  const date = new Date(order.created_at).toLocaleString('es-PE', { dateStyle: 'long', timeStyle: 'short' });
  text(50, 736, 'Cliente', 9, true);
  text(50, 722, `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email);
  text(50, 708, user.email);
  text(320, 736, 'Fecha', 9, true);
  text(320, 722, date);
  text(320, 708, `Pago: ${order.payment?.method_display || 'Demostración'}`);
  text(50, 686, 'Envío', 9, true);
  text(50, 672, `${order.shipping_street}, ${order.shipping_city}, ${order.shipping_state} ${order.shipping_postal_code}, ${order.shipping_country}`);

  let y = 640;
  text(50, y, 'Producto', 9, true); text(360, y, 'Cant.', 9, true); text(470, y, 'P. unit.', 9, true, true); text(545, y, 'Importe', 9, true, true);
  rule(y - 8);
  y -= 26;
  order.items.forEach((item) => {
    text(50, y, item.watch_name.slice(0, 52), 10, true);
    text(50, y - 13, `${item.watch_brand}${item.watch_reference ? ` · Ref. ${item.watch_reference}` : ''}`, 8);
    text(372, y, String(item.quantity));
    text(470, y, usd(item.unit_price), 10, false, true);
    text(545, y, usd(item.subtotal), 10, false, true);
    y -= 34;
  });
  rule(y + 14);
  [['Subtotal', order.subtotal], ['IGV (18 %)', order.tax]].forEach(([label, value]) => {
    text(420, y - 4, label); text(545, y - 4, usd(value), 10, false, true); y -= 18;
  });
  text(420, y - 8, 'Total', 12, true); text(545, y - 8, usd(order.total), 12, true, true);

  text(50, 70, 'Documento de demostración generado por la vitrina de Cronos Genève. No tiene valor tributario.', 8);
  text(50, 58, 'Gracias por su compra.', 8);

  const stream = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([Uint8Array.from(out, (c) => c.charCodeAt(0))], { type: 'application/pdf' });
}
