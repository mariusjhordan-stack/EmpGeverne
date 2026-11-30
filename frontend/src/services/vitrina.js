/**
 * API local de la vitrina: catálogo, cuentas, compras y administración viven en este navegador.
 * El concierge responde con el catálogo local en modo básico, sin IA.
 */
import { AxiosError } from 'axios';
import {
  open, save, ApiError, hashPassword, now, money2, PAID, STATUS, TRANSITIONS,
  primaryImage, findWatch, findBrand, findCollection, brandOut, collectionOut, watchRow, watchDetail,
  userOut, newSession, currentUser, createUser, passwordProblems, cartOut, addToCart, setQuantity,
  buildOrder, orderOut, orderListOut, adminOrderOut, restock, receiptPdf,
} from './vitrinaStore';

const PAGE_SIZE = 12; // igual que la API (PAGE_SIZE en settings.py)
const ok = (config, data, status = 200) => ({ data, status, statusText: String(status), headers: {}, config, request: null });
function fail(config, err) {
  const response = { data: err.body, status: err.status, statusText: String(err.status), headers: {}, config };
  return Promise.reject(new AxiosError(err.message, AxiosError.ERR_BAD_RESPONSE, config, null, response));
}

const clean = ({ _brand, _brand_slug, _collection, _collection_slug, _movement, _stock, _featured, _reference, _created, _price, ...w }) => w; // eslint-disable-line no-unused-vars

/* ------------------------------ catálogo ------------------------------ */
function listWatches(all, params) {
  const p = (k) => params.get(k) ?? '';
  let rows = all;
  const search = p('search').trim().toLowerCase();
  if (search) {
    const terms = search.split(/\s+/);
    rows = rows.filter((w) => terms.every((t) => [w.name, w.brand_name, w._reference].some((f) => (f || '').toLowerCase().includes(t))));
  }
  if (p('brand')) rows = rows.filter((w) => String(w._brand) === p('brand'));
  if (p('brand_slug')) rows = rows.filter((w) => w._brand_slug === p('brand_slug'));
  if (p('collection')) rows = rows.filter((w) => String(w._collection) === p('collection'));
  if (p('collection_slug')) rows = rows.filter((w) => w._collection_slug === p('collection_slug'));
  if (p('min_price')) rows = rows.filter((w) => w._price >= Number(p('min_price')));
  if (p('max_price')) rows = rows.filter((w) => w._price <= Number(p('max_price')));
  if (p('movement')) rows = rows.filter((w) => w._movement === p('movement'));
  if (p('is_featured')) rows = rows.filter((w) => w._featured === (p('is_featured') === 'true'));
  if (p('in_stock')) rows = rows.filter((w) => (p('in_stock') === 'true' ? w._stock > 0 : w._stock === 0));

  const ordering = p('ordering') || '-created_at';
  const desc = ordering.startsWith('-');
  const key = { price: '_price', created_at: '_created', name: 'name' }[ordering.replace('-', '')] || '_created';
  rows = [...rows].sort((a, b) => {
    const x = a[key]; const y = b[key];
    const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'es');
    return desc ? -c : c;
  });

  const page = Math.max(1, parseInt(p('page'), 10) || 1);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const link = (n) => `/api/catalog/watches/?page=${n}`;
  return {
    count: rows.length,
    next: page < pages ? link(page + 1) : null,
    previous: page > 1 ? link(page - 1) : null,
    results: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(clean),
  };
}

/* --------------------------- concierge básico --------------------------- */
const CURRENCY = {
  USD: { rate: 1, symbol: 'US$ ', name: 'dólares' },
  PEN: { rate: 3.38, symbol: 'S/ ', name: 'soles' },
  EUR: { rate: 0.86, symbol: '€', name: 'euros' },
};
const money = (code, value) => `${CURRENCY[code].symbol}${Math.round(value).toLocaleString('en-US')}`;
const normalize = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// "20000", "20 000", "20.000", "20,000", "20k", "20 mil"; no medidas, profundidades ni horas
const AMOUNT = /(?<![\w.,])(\d{1,3}(?:[.,\s]\d{3})+|\d{1,7})(?:[.,]\d{1,2})?\s*(k\b|mil\b|thousand\b)?(?!\s*(?:mm|m|cm|metros?|meters?|atm|bar|horas?|hours?|anos?|years?)\b)(?!\w)/g;
const STYLE_ASK = [
  [/buce|buzo|\bdiv(e|er|ing)|\bmar\b|nadar|swim/, 'div', 'de buceo'],
  [/cronog|chrono/, 'chrono', 'cronógrafos'],
  [/deport|sport/, 'sport', 'deportivas'],
  [/formal|vestir|elegan|dress|boda|wedding|oficina|office/, 'dress', 'de vestir'],
  [/pilot|aviador|aviacion|campo\b|field|explorad|aventura|adventure/, 'field', 'de piloto o de campo'],
  [/\bgmt\b|viaj|travel|zona horaria/, 'gmt', 'GMT para viajar'],
  [/minimal|sencill|simple/, 'minimal', 'minimalistas'],
];
const STYLE_WATCH = {
  div: /buceo|buzo|diver|submarin|inmersion|fathoms|dweller|deepsea|pelagos|marinemaster|superocean|aquanaut|abismo|seamaster|black bay/,
  sport: /deport|sport|regata|carrera|racing|offshore/,
  dress: /vestir|elegan|dress|formal|clasic|classic|ultra thin|calatrava|reverso|tank|alba|petite|reserva/,
  chrono: /cronograf|chronograph|chronomat|daytona|speedmaster/,
  field: /piloto|pilot|aviaci|navitimer|campo|field|explor|militar|andes/,
  gmt: /\bgmt\b|zona horaria|world ?time|travel/,
  minimal: /minimal|sencill|simple|pureza/,
};
const FAQ = [
  [/automatic.*(cuarzo|quartz)|(cuarzo|quartz).*automatic/, 'Un automático se da cuerda con el movimiento de la muñeca y se valora por su mecánica. Uno de cuarzo usa pila, es más preciso y necesita menos cuidado.'],
  [/(que es|que significa|diferencia|como funciona|explica).*(cronografo|chronograph)/, 'Un cronógrafo es un reloj que además mide intervalos de tiempo, como un cronómetro, con pulsadores.'],
  [/(que es|que significa|para que sirve|explica).*\bgmt\b/, 'GMT indica que el reloj muestra una segunda zona horaria, útil para viajar.'],
  [/(que es|que significa|para que sirve|explica).*(bisel|bezel)/, 'El bisel es el anillo que rodea el cristal. En los relojes de buceo gira para medir el tiempo de inmersión.'],
  [/(que es|que significa|explica|mejor).*(zafiro|sapphire)/, 'El cristal de zafiro es muy duro y resiste muy bien las rayaduras.'],
  [/(que es|que significa|explica).*(reserva de marcha|power reserve)/, 'La reserva de marcha es el tiempo que un reloj mecánico funciona sin darle cuerda.'],
  [/resistencia al agua|water resistance|\batm\b/, 'La resistencia al agua es la presión soportada en pruebas: como guía, 50 m resiste salpicaduras, 100 m sirve para nadar y 200 m o más para deportes acuáticos.'],
  [/cuidar|cuidado|limpi|manten/, 'Límpielo con un paño suave, evite golpes, imanes y químicos, y enjuáguelo con agua dulce tras el mar si es resistente al agua. Los mecánicos conviene revisarlos según indique el fabricante.'],
  [/que tamano|que talla|muneca/, 'Como guía, en muñecas pequeñas (menos de 16 cm) quedan bien 36–39 mm; en medianas (16–18 cm), 39–42 mm; y en grandes, 42 mm o más.'],
];

function budgetIn(text, shown) {
  const found = [...text.matchAll(AMOUNT)].map((m) => {
    const n = parseInt(m[1].replace(/[.,\s]/g, ''), 10) * (m[2] ? 1000 : 1);
    return n;
  }).filter((n) => n >= 100);
  if (!found.length) return null;
  const amount = found[found.length - 1];
  const code = /\b(soles?|pen)\b|s\//.test(text) ? 'PEN' : /\b(euros?|eur)\b|€/.test(text) ? 'EUR' : /\$|\busd\b|dolar|dollar/.test(text) ? 'USD' : shown;
  return { amount, code, usd: amount / CURRENCY[code].rate };
}

async function advise(config, db) {
  const body = typeof config.data === 'string' ? JSON.parse(config.data) : (config.data || {});
  const shown = CURRENCY[body.currency] ? body.currency : 'PEN';
  const said = (body.messages || []).filter((m) => m.role === 'user').map((m) => normalize(m.content));
  const last = said[said.length - 1] || '';
  await new Promise((r) => setTimeout(r, 650)); // que se vean los puntos de "escribiendo"

  const faq = FAQ.find(([re]) => re.test(last));
  if (faq) return { reply: faq[1], watches: [], mode: 'basic' };
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|hi|hello|hey|gracias)\b[\s!.,]*$/.test(last)) {
    return { reply: `${last.startsWith('gracias') ? 'Con mucho gusto.' : 'Bienvenido a Cronos Genève.'} ¿Qué estilo de reloj busca y cuál es su presupuesto aproximado, en ${CURRENCY[shown].name}?`, watches: [], mode: 'basic' };
  }

  let budget = null;
  for (let i = said.length - 1; i >= 0 && !budget; i -= 1) budget = budgetIn(said[i], shown);
  let style = null;
  for (let i = said.length - 1; i >= 0 && !style; i -= 1) style = STYLE_ASK.find(([re]) => re.test(said[i])) || null;

  if (!budget && !style) {
    return { reply: `Con gusto le ayudo. ¿Cuál es su presupuesto aproximado, en ${CURRENCY[shown].name}? Si prefiere, dígame también el estilo: buceo, vestir, cronógrafo, piloto…`, watches: [], mode: 'basic' };
  }

  const all = db.catalog.watches.filter((w) => w.is_active).map((w) => watchRow(db, w)).filter((w) => w._stock > 0);
  const blob = (w) => normalize(`${w.name} ${w.collection_name || ''} ${w._collection_slug} ${w._reference}`);
  const styled = style ? all.filter((w) => STYLE_WATCH[style[1]]?.test(blob(w)) || (style[1] === 'sport' && w._collection_slug.startsWith('deport')) || (style[1] === 'dress' && w._collection_slug.startsWith('clasic'))) : all;
  const pool = styled.length ? styled : all;

  let picks = budget ? pool.filter((w) => w._price <= budget.usd).sort((a, b) => b._price - a._price) : [...pool].sort((a, b) => a._price - b._price);
  let reply;
  const styleText = style ? ` ${style[2]}` : '';
  const show = (w) => ({ ...clean(w), shown_price: money(shown, w._price * CURRENCY[shown].rate) });

  if (budget && !picks.length) {
    picks = [...pool].sort((a, b) => a._price - b._price).slice(0, 3);
    reply = `Con ${money(budget.code, budget.amount)} no tengo piezas${styleText} disponibles por ahora. Las más accesibles empiezan en ${money(shown, picks[0]._price * CURRENCY[shown].rate)}:`;
  } else if (budget) {
    picks = picks.slice(0, 3);
    reply = `Con ${money(budget.code, budget.amount)}, estas son las piezas${styleText} que mejor aprovechan su presupuesto:`;
  } else {
    picks = picks.slice(0, 3);
    reply = `Estas son algunas piezas${styleText} de nuestro catálogo. Si me dice su presupuesto, afino la búsqueda:`;
  }
  if (style && !styled.length) reply = `No encontré piezas${styleText} en este momento, así que le muestro otras opciones. ${reply}`;
  return { reply, watches: picks.map(show), mode: 'basic' };
}

/* ------------------------------ enrutador ------------------------------ */
const sortedNewest = (items) => [...items].sort((a, b) => b.created_at.localeCompare(a.created_at));
const byName = (a, b) => a.name.localeCompare(b.name, 'es');
const asBoolean = (value) => value === true || value === 1 || value === '1' || value === 'true';
const bodyOf = (config) => typeof config.data === 'string' ? JSON.parse(config.data || '{}') : (config.data || {});
const error = (status, detail, errors) => { throw new ApiError(status, detail, errors); };
const requiredUser = (user) => user || error(401, 'Debe iniciar sesión.');
const requiredAdmin = (user) => { requiredUser(user); if (!user.is_staff) error(403, 'No tiene permiso para realizar esta acción.'); };
const nextId = (rows) => Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1;
const adminWatch = (db, w) => ({ ...w, brand_name: findBrand(db, w.brand)?.name || '', primary_image: primaryImage(w) });
const publicRows = (db) => db.catalog.watches.filter((w) => w.is_active).map((w) => watchRow(db, w));
const pagination = (rows, params, path) => {
  const page = Math.max(1, parseInt(params.get('page'), 10) || 1);
  return {
    count: rows.length,
    next: page * PAGE_SIZE < rows.length ? `/api${path}?page=${page + 1}` : null,
    previous: page > 1 ? `/api${path}?page=${page - 1}` : null,
    results: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  };
};
const addressOut = ({ id, label, street, city, state, postal_code, country, is_default, created_at }) =>
  ({ id, label, street, city, state, postal_code, country, is_default, created_at });
const addressesFor = (db, user) => db.addresses.filter((a) => a.user === user.id)
  .sort((a, b) => Number(b.is_default) - Number(a.is_default) || b.created_at.localeCompare(a.created_at)).map(addressOut);
const addressFields = ['label', 'street', 'city', 'state', 'postal_code', 'country', 'is_default'];
const watchFields = ['name', 'slug', 'reference', 'brand', 'collection', 'description', 'price', 'stock', 'movement',
  'case_material', 'case_diameter', 'water_resistance', 'crystal', 'strap_material', 'dial_color', 'warranty', 'is_active', 'is_featured'];
const catalogFields = { brands: ['name', 'slug', 'description', 'country', 'is_active'],
  collections: ['name', 'slug', 'description', 'is_active'] };

function updateWatch(db, watch, body) {
  const merged = { ...watch };
  watchFields.forEach((key) => { if (Object.hasOwn(body, key)) merged[key] = body[key]; });
  const errors = {};
  if (!String(merged.name || '').trim()) errors.name = ['Este campo es obligatorio.'];
  if (!findBrand(db, merged.brand)) errors.brand = ['Marca no encontrada.'];
  if (merged.collection === '') merged.collection = null;
  if (merged.collection && !findCollection(db, merged.collection)) errors.collection = ['Colección no encontrada.'];
  if (merged.price === '' || merged.price == null || !Number.isFinite(Number(merged.price)) || Number(merged.price) < 0) errors.price = ['Ingrese un precio válido.'];
  if (!merged.slug) merged.slug = String(merged.name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  if (db.catalog.watches.some((w) => w.id !== watch.id && w.slug === merged.slug)) errors.slug = ['Ya existe un reloj con este slug.'];
  if (merged.reference && db.catalog.watches.some((w) => w.id !== watch.id && w.reference === merged.reference)) errors.reference = ['Ya existe un reloj con esta referencia.'];
  const stock = Number(merged.stock);
  if (!Number.isInteger(stock) || stock < 0) errors.stock = ['Ingrese un stock válido.'];
  if (Object.keys(errors).length) error(400, 'Datos inválidos.', errors);
  merged.brand = Number(merged.brand);
  merged.collection = merged.collection ? Number(merged.collection) : null;
  merged.price = money2(merged.price);
  merged.stock = stock;
  merged.is_active = asBoolean(merged.is_active);
  merged.is_featured = asBoolean(merged.is_featured);
  merged.updated_at = now();
  Object.assign(watch, merged);
  return adminWatch(db, watch);
}

function updateCatalog(db, kind, item, body) {
  const merged = { ...item };
  catalogFields[kind].forEach((key) => { if (Object.hasOwn(body, key)) merged[key] = body[key]; });
  const errors = {};
  if (!String(merged.name || '').trim()) errors.name = ['Este campo es obligatorio.'];
  if (!merged.slug) merged.slug = String(merged.name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  if (db.catalog[kind].some((x) => x.id !== item.id && x.slug === merged.slug)) errors.slug = ['Este slug ya existe.'];
  if (db.catalog[kind].some((x) => x.id !== item.id && x.name.toLowerCase() === String(merged.name).toLowerCase())) errors.name = ['Este nombre ya existe.'];
  if (Object.keys(errors).length) error(400, 'Datos inválidos.', errors);
  Object.assign(item, merged, { is_active: asBoolean(merged.is_active) });
  return kind === 'brands' ? brandOut(db, item) : collectionOut(db, item);
}

function dashboard(db) {
  const watches = db.catalog.watches;
  const orders = db.orders;
  const paid = orders.filter((o) => PAID.includes(o.status));
  const revenue = paid.reduce((sum, o) => sum + Number(o.total), 0);
  const localDay = (date) => {
    const d = new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const sales_by_day = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - 13 + i);
    const date = localDay(d);
    const daily = paid.filter((o) => localDay(o.created_at) === date);
    return { date, revenue: daily.length ? money2(daily.reduce((sum, o) => sum + Number(o.total), 0)) : '0', orders: daily.length };
  });
  const tally = new Map();
  paid.forEach((o) => o.items.forEach((item) => {
    const t = tally.get(item.watch) || { units: 0, revenue: 0 };
    t.units += item.quantity; t.revenue += Number(item.subtotal); tally.set(item.watch, t);
  }));
  const top_watches = [...tally].sort((a, b) => b[1].units - a[1].units || b[1].revenue - a[1].revenue)
    .slice(0, 5).map(([id, t]) => { const w = findWatch(db, id); return w && {
      id, name: w.name, brand: findBrand(db, w.brand)?.name || '', units: t.units, revenue: money2(t.revenue), image: primaryImage(w),
    }; }).filter(Boolean);
  const low_stock = watches.filter((w) => w.is_active && w.stock <= 2)
    .sort((a, b) => a.stock - b.stock || byName(a, b)).slice(0, 6).map((w) => ({
      id: w.id, name: w.name, brand: findBrand(db, w.brand)?.name || '', stock: w.stock, image: primaryImage(w),
    }));
  const orders_by_status = {};
  orders.forEach((o) => { orders_by_status[o.status] = (orders_by_status[o.status] || 0) + 1; });
  const recent_orders = sortedNewest(orders).slice(0, 5).map((o) => {
    const u = db.users.find((x) => x.id === o.user) || {};
    return { order_number: o.order_number, customer: u.email || '',
      customer_name: `${u.first_name || ''} ${u.last_name || ''}`.trim(), total: o.total,
      status: o.status, status_display: STATUS[o.status], created_at: o.created_at };
  });
  return {
    total_watches: watches.length, active_watches: watches.filter((w) => w.is_active).length,
    out_of_stock: watches.filter((w) => w.is_active && w.stock === 0).length,
    total_orders: orders.length, pending_orders: orders.filter((o) => o.status === 'pending').length,
    total_customers: db.users.filter((u) => !u.is_staff).length, total_revenue: paid.length ? money2(revenue) : '0',
    total_brands: db.catalog.brands.filter((b) => b.is_active).length,
    recent_orders, orders_by_status, sales_by_day, avg_ticket: paid.length ? money2(revenue / paid.length) : '0',
    paid_orders: paid.length, top_watches, low_stock,
  };
}

async function route(db, config, method, path, params) {
  const body = bodyOf(config);
  const user = currentUser(db, config);
  const result = (data, status = 200) => ({ data, status });

  if (method === 'post' && path === '/auth/login/') {
    const name = String(body.email || '').toLowerCase();
    const found = db.users.find((u) => u.is_active && (u.email.toLowerCase() === name || u.username.toLowerCase() === name));
    if (!found?.password || found.password !== await hashPassword(body.password || '')) error(401, 'Correo o contraseña incorrectos.');
    return result(newSession(db, found));
  }
  if (method === 'post' && path === '/auth/register/') {
    const errors = {};
    if (!body.email) errors.email = ['Este campo es obligatorio.'];
    else if (db.users.some((u) => u.email.toLowerCase() === String(body.email).toLowerCase())) errors.email = ['Este correo ya está registrado.'];
    if (!body.username) errors.username = ['Este campo es obligatorio.'];
    if (!body.first_name) errors.first_name = ['Este campo es obligatorio.'];
    if (!body.last_name) errors.last_name = ['Este campo es obligatorio.'];
    else if (db.users.some((u) => u.username.toLowerCase() === String(body.username).toLowerCase())) errors.username = ['Este nombre de usuario ya existe.'];
    if (!body.password) errors.password = ['Este campo es obligatorio.'];
    else { const problems = passwordProblems(body.password, body); if (problems.length) errors.password = problems; }
    if (body.password !== body.password_confirm) errors.password_confirm = ['Las contraseñas no coinciden.'];
    if (Object.keys(errors).length) error(400, 'Datos inválidos.', errors);
    const created = createUser(db, { email: body.email, username: body.username, first_name: body.first_name || '',
      last_name: body.last_name || '', password: await hashPassword(body.password) });
    return result({ user: userOut(created), tokens: newSession(db, created) }, 201);
  }
  if (method === 'post' && path === '/auth/google/') {
    let identity;
    try {
      const payload = String(body.id_token).split('.')[1];
      identity = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
      if (typeof identity.email !== 'string' || !identity.email) throw new Error('Correo ausente');
    } catch { error(401, 'No pudimos verificar su cuenta de Google.'); }
    let found = db.users.find((u) => u.email.toLowerCase() === identity.email.toLowerCase());
    let status = 200;
    if (!found) {
      const base = String(identity.email.split('@')[0]).replace(/[^\w.@+-]/g, '') || 'cliente';
      let username = base; let suffix = 1;
      while (db.users.some((u) => u.username === username)) { suffix += 1; username = `${base}${suffix}`; }
      const [first, ...rest] = String(identity.name || '').split(' ');
      found = createUser(db, { email: identity.email, username, first_name: identity.given_name || first || '',
        last_name: identity.family_name || rest.join(' '), password: null });
      status = 201;
    }
    if (!found.is_active) error(401, 'No pudimos verificar su cuenta de Google.');
    return result({ user: userOut(found), tokens: newSession(db, found) }, status);
  }
  if (method === 'post' && path === '/auth/token/refresh/') {
    const id = db.sessions[body.refresh];
    if (!String(body.refresh || '').startsWith('vr.') || !id) error(401, 'Token de refresco inválido.');
    const found = db.users.find((u) => u.id === id && u.is_active);
    if (!found) error(401, 'Token de refresco inválido.');
    const tokens = newSession(db, found);
    delete db.sessions[tokens.refresh];
    return result({ access: tokens.access, refresh: body.refresh });
  }
  if (method === 'post' && path === '/advisor/chat/') return result(await advise(config, db));

  if (method === 'get' && path === '/catalog/brands/') return result(db.catalog.brands.filter((b) => b.is_active).sort(byName).map((b) => brandOut(db, b)));
  if (method === 'get' && path === '/catalog/collections/') return result(db.catalog.collections.filter((c) => c.is_active).sort(byName).map((c) => collectionOut(db, c)));
  if (method === 'get' && path === '/catalog/watches/featured/') return result(sortedNewest(db.catalog.watches.filter((w) => w.is_active && w.is_featured)).slice(0, 8).map((w) => clean(watchRow(db, w))));
  if (method === 'get' && path === '/catalog/watches/') return result(listWatches(publicRows(db), params));
  const publicWatch = path.match(/^\/catalog\/watches\/([\w-]+)\/$/);
  if (method === 'get' && publicWatch) {
    const w = db.catalog.watches.find((x) => x.slug === publicWatch[1] && x.is_active);
    if (!w) error(404, 'No encontrado.');
    return result(watchDetail(db, w, user));
  }

  if (path.startsWith('/catalog/admin/') || path.startsWith('/orders/admin/') || path.startsWith('/dashboard/')) requiredAdmin(user);
  else if (path.startsWith('/auth/') || path.startsWith('/cart/') || path === '/cart/' || path.startsWith('/orders/') || path.startsWith('/catalog/favorites/')) requiredUser(user);

  if (method === 'post' && path === '/auth/logout/') {
    delete db.sessions[body.refresh];
    const auth = config.headers?.get?.('Authorization') || config.headers?.Authorization || '';
    delete db.sessions[String(auth).replace(/^Bearer\s+/i, '')];
    return result({ message: 'Sesión cerrada correctamente.' });
  }
  if (path === '/auth/profile/') {
    if (method === 'get') return result(userOut(user));
    if (['patch', 'put'].includes(method)) {
      if (body.username && db.users.some((u) => u.id !== user.id && u.username.toLowerCase() === String(body.username).toLowerCase()))
        error(400, 'Datos inválidos.', { username: ['Este nombre de usuario ya existe.'] });
      ['username', 'first_name', 'last_name', 'phone'].forEach((key) => { if (Object.hasOwn(body, key)) user[key] = body[key]; });
      return result(userOut(user));
    }
  }
  if (method === 'post' && path === '/auth/change-password/') {
    const errors = {};
    if (!user.password || user.password !== await hashPassword(body.old_password || '')) errors.old_password = ['La contraseña actual es incorrecta.'];
    const problems = passwordProblems(body.new_password, user);
    if (problems.length) errors.new_password = problems;
    if (Object.keys(errors).length) error(400, 'Datos inválidos.', errors);
    user.password = await hashPassword(body.new_password);
    return result({ message: 'Contraseña actualizada correctamente.' });
  }
  if (path === '/auth/addresses/') {
    if (method === 'get') return result(addressesFor(db, user));
    if (method === 'post') {
      const errors = {};
      ['street', 'city', 'state', 'postal_code'].forEach((key) => { if (!body[key]) errors[key] = ['Este campo es obligatorio.']; });
      if (Object.keys(errors).length) error(400, 'Datos inválidos.', errors);
      const a = { id: nextId(db.addresses), user: user.id, label: 'Casa', country: 'Perú', is_default: false, created_at: now() };
      addressFields.forEach((key) => { if (Object.hasOwn(body, key)) a[key] = body[key]; });
      a.is_default = asBoolean(a.is_default);
      if (a.is_default) db.addresses.filter((x) => x.user === user.id).forEach((x) => { x.is_default = false; });
      db.addresses.push(a);
      return result(addressOut(a), 201);
    }
  }
  const address = path.match(/^\/auth\/addresses\/(\d+)\/$/);
  if (address) {
    const a = db.addresses.find((x) => x.id === Number(address[1]) && x.user === user.id);
    if (!a) error(404, 'No encontrado.');
    if (method === 'get') return result(addressOut(a));
    if (['put', 'patch'].includes(method)) {
      addressFields.forEach((key) => { if (Object.hasOwn(body, key)) a[key] = body[key]; });
      a.is_default = asBoolean(a.is_default);
      if (a.is_default) db.addresses.filter((x) => x.user === user.id && x.id !== a.id).forEach((x) => { x.is_default = false; });
      return result(addressOut(a));
    }
    if (method === 'delete') { db.addresses = db.addresses.filter((x) => x.id !== a.id); return result('', 204); }
  }

  if (method === 'get' && path === '/cart/') return result(cartOut(db, user));
  if (method === 'post' && path === '/cart/add/') { addToCart(db, user, body.watch_id, body.quantity); return result(cartOut(db, user)); }
  const cartItem = path.match(/^\/cart\/items\/(\d+)\/$/);
  if (cartItem) {
    if (method === 'patch') { setQuantity(db, user, cartItem[1], body.quantity); return result(cartOut(db, user)); }
    if (method === 'delete') {
      const items = db.carts[user.id] || [];
      if (!items.some((item) => item.id === Number(cartItem[1]))) error(404, 'Producto no encontrado en el carrito.');
      db.carts[user.id] = items.filter((item) => item.id !== Number(cartItem[1]));
      return result(cartOut(db, user));
    }
  }
  if (method === 'delete' && path === '/cart/clear/') { db.carts[user.id] = []; return result('', 204); }

  if (method === 'post' && path === '/orders/create/') {
    let shipping;
    if (body.address_id) {
      const a = db.addresses.find((x) => x.id === Number(body.address_id) && x.user === user.id);
      if (!a) error(400, 'Dirección no encontrada.', { address_id: ['Dirección no encontrada.'] });
      shipping = { shipping_street: a.street, shipping_city: a.city, shipping_state: a.state,
        shipping_postal_code: a.postal_code, shipping_country: a.country, notes: body.notes || '' };
    } else {
      if (!['shipping_street', 'shipping_city', 'shipping_state', 'shipping_postal_code'].every((key) => body[key]))
        error(400, 'Proporcione una dirección de envío completa o un address_id.');
      shipping = { shipping_street: body.shipping_street, shipping_city: body.shipping_city,
        shipping_state: body.shipping_state, shipping_postal_code: body.shipping_postal_code,
        shipping_country: body.shipping_country || 'Perú', notes: body.notes || '' };
    }
    const items = db.carts[user.id] || [];
    if (!items.length) error(400, 'El carrito está vacío.');
    const lines = items.map((item) => {
      const w = findWatch(db, item.watch);
      if (!w || !w.is_active) error(400, `El reloj "${w?.name || ''}" ya no está disponible.`);
      if (w.stock < item.quantity) error(400, `Stock insuficiente para "${w.name}". Disponible: ${w.stock}`);
      return { watch: w, quantity: item.quantity };
    });
    const methodName = body.payment_method === 'demo_transfer' ? 'demo_transfer' : 'demo_card';
    const order = buildOrder(db, user, lines, shipping, methodName);
    lines.forEach(({ watch, quantity }) => { watch.stock -= quantity; });
    db.carts[user.id] = [];
    return result({ ...orderOut(order), receipt_sent: false }, 201);
  }
  if (method === 'get' && path === '/orders/') return result(sortedNewest(db.orders.filter((o) => o.user === user.id)).map(orderListOut));
  if (method === 'get' && path === '/orders/admin/list/') return result(sortedNewest(db.orders).map((o) => adminOrderOut(db, o)));
  const adminOrder = path.match(/^\/orders\/admin\/(\d+)\/(status\/)?$/);
  if (adminOrder) {
    const o = db.orders.find((x) => x.id === Number(adminOrder[1]));
    if (!o) error(404, 'Pedido no encontrado.');
    if (method === 'get' && !adminOrder[2]) return result(adminOrderOut(db, o));
    if (method === 'patch' && adminOrder[2]) {
      if (!TRANSITIONS[o.status]?.includes(body.status))
        error(400, 'Estado inválido.', { status: [`No se puede cambiar de "${STATUS[o.status]}" a "${STATUS[body.status] || body.status}".`] });
      if (body.status === 'cancelled' && ['paid', 'preparing'].includes(o.status)) restock(db, o);
      o.status = body.status; o.updated_at = now();
      return result(adminOrderOut(db, o));
    }
  }
  const orderRoute = path.match(/^\/orders\/([^/]+)\/(send-receipt\/|confirm-payment\/|receipt\.pdf)?$/);
  if (orderRoute) {
    const o = db.orders.find((x) => x.order_number === orderRoute[1] && x.user === user.id);
    if (!o) error(404, 'No encontrado.');
    if (method === 'get' && !orderRoute[2]) return result(orderOut(o));
    if (method === 'get' && orderRoute[2] === 'receipt.pdf') {
      if (!PAID.includes(o.status)) error(400, 'La boleta está disponible solo para pedidos pagados.');
      return result(receiptPdf(o, user));
    }
    if (method === 'post' && orderRoute[2] === 'send-receipt/') error(503, 'En la vitrina de demostración no se envían correos. Descargue la boleta en PDF.');
    if (method === 'post' && orderRoute[2] === 'confirm-payment/') error(400, 'El pedido no tiene un pago Stripe pendiente.');
  }

  if (method === 'get' && path === '/dashboard/stats/') return result(dashboard(db));
  if (method === 'get' && path === '/dashboard/customers/') return result(db.users.filter((u) => !u.is_staff)
    .sort((a, b) => b.date_joined.localeCompare(a.date_joined)).map((u) => ({
      id: u.id, email: u.email, first_name: u.first_name, last_name: u.last_name,
      date_joined: u.date_joined, order_count: db.orders.filter((o) => o.user === u.id).length, is_active: u.is_active,
    })));

  if (path === '/catalog/favorites/') {
    if (method === 'get') return result(sortedNewest(db.favorites.filter((f) => f.user === user.id)).map((f) => ({
      id: f.id, watch: clean(watchRow(db, findWatch(db, f.watch))), created_at: f.created_at,
    })));
    if (method === 'post') {
      const w = findWatch(db, body.watch_id);
      if (!w) error(400, 'Reloj no encontrado.', { watch_id: ['Reloj no encontrado.'] });
      if (db.favorites.some((f) => f.user === user.id && f.watch === w.id))
        error(400, 'Este reloj ya está en favoritos.', { non_field_errors: ['Este reloj ya está en favoritos.'] });
      const f = { id: nextId(db.favorites), user: user.id, watch: w.id, created_at: now() };
      db.favorites.push(f);
      return result({ id: f.id, watch: clean(watchRow(db, w)), created_at: f.created_at }, 201);
    }
  }
  const favorite = path.match(/^\/catalog\/favorites\/(\d+)\/$/);
  if (favorite && method === 'delete') {
    const f = db.favorites.find((x) => x.id === Number(favorite[1]) && x.user === user.id);
    if (!f) error(404, 'No encontrado.');
    db.favorites = db.favorites.filter((x) => x.id !== f.id);
    return result('', 204);
  }

  if (path === '/catalog/admin/watches/') {
    if (method === 'get') {
      const search = String(params.get('search') || '').toLowerCase();
      const rows = sortedNewest(db.catalog.watches).filter((w) =>
        [w.name, w.reference, findBrand(db, w.brand)?.name].some((s) => String(s || '').toLowerCase().includes(search))).map((w) => adminWatch(db, w));
      return result(pagination(rows, params, path));
    }
    if (method === 'post') {
      const w = { id: nextId(db.catalog.watches), name: '', slug: '', reference: '', brand: null, collection: null,
        description: '', price: '', stock: 0, movement: 'automatic', case_material: 'Acero inoxidable',
        case_diameter: '40mm', water_resistance: '100m', crystal: 'sapphire', strap_material: 'Acero inoxidable',
        dial_color: '', warranty: '2 años', is_active: true, is_featured: false, images: [], created_at: now(), updated_at: now() };
      updateWatch(db, w, body);
      db.catalog.watches.push(w);
      return result(adminWatch(db, w), 201);
    }
  }
  const adminWatchRoute = path.match(/^\/catalog\/admin\/watches\/(\d+)\/$/);
  if (adminWatchRoute) {
    const w = findWatch(db, adminWatchRoute[1]);
    if (!w) error(404, 'No encontrado.');
    if (method === 'get') return result(adminWatch(db, w));
    if (['put', 'patch'].includes(method)) return result(updateWatch(db, w, body));
    if (method === 'delete') {
      db.catalog.watches = db.catalog.watches.filter((x) => x.id !== w.id);
      Object.keys(db.carts).forEach((id) => { db.carts[id] = db.carts[id].filter((item) => item.watch !== w.id); });
      db.favorites = db.favorites.filter((f) => f.watch !== w.id);
      return result('', 204);
    }
  }
  const catalogAdmin = path.match(/^\/catalog\/admin\/(brands|collections)\/(?:(\d+)\/)?$/);
  if (catalogAdmin) {
    const kind = catalogAdmin[1];
    const rows = db.catalog[kind];
    const out = kind === 'brands' ? brandOut : collectionOut;
    if (!catalogAdmin[2]) {
      if (method === 'get') return result([...rows].sort(byName).map((x) => out(db, x)));
      if (method === 'post') {
        const item = { id: nextId(rows), name: '', slug: '', description: '', is_active: true,
          ...(kind === 'brands' ? { country: '', logo: null } : { image: null }) };
        updateCatalog(db, kind, item, body);
        rows.push(item);
        return result(out(db, item), 201);
      }
    } else {
      const item = rows.find((x) => x.id === Number(catalogAdmin[2]));
      if (!item) error(404, 'No encontrado.');
      if (method === 'get') return result(out(db, item));
      if (['put', 'patch'].includes(method)) return result(updateCatalog(db, kind, item, body));
      if (method === 'delete') {
        const field = kind === 'brands' ? 'brand' : 'collection';
        if (db.catalog.watches.some((w) => w[field] === item.id)) error(400, 'No se puede eliminar: tiene relojes asociados.');
        db.catalog[kind] = rows.filter((x) => x.id !== item.id);
        return result('', 204);
      }
    }
  }
  error(404, 'No encontrado.');
}

export default async function vitrinaAdapter(config) {
  const method = (config.method || 'get').toLowerCase();
  const url = new URL(config.url, 'http://vitrina');
  const path = url.pathname.replace(/^\/api/, '');
  const params = new URLSearchParams(url.search);
  Object.entries(config.params || {}).forEach(([k, v]) => { if (v !== undefined && v !== null) params.set(k, v); });
  try {
    const db = await open();
    const response = await route(db, config, method, path, params);
    if (!['get', 'head'].includes(method)) save(db);
    return ok(config, response.data, response.status);
  } catch (err) {
    return fail(config, err instanceof ApiError ? err : new ApiError(500, 'No se pudo procesar la solicitud.'));
  }
}
