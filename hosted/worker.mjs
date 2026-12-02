const DAY = 86400;
const statuses = ['new', 'confirmed', 'ready', 'completed', 'cancelled'];
const encoder = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const noStore = {'Cache-Control':'no-store'};
const json = (data, status = 200, headers = {}) => Response.json(data, {status, headers: {...noStore, ...headers}});

function fail(status, message) {
  throw new ApiError(status, message);
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cookie(request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)qm_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function sessionCookie(token, age, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return 'qm_session=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + secure;
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function hash(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

async function passwordHash(password, salt = hex(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: encoder.encode(salt), iterations: 100000, hash: 'SHA-256'
  }, key, 256);
  return salt + ':' + hex(bits);
}

function equal(a, b) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

async function getUser(db, request, requireAdmin = false) {
  const token = cookie(request);
  const user = token && await db.prepare(
    'SELECT users.id,email,name,role FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=? AND expires>?'
  ).bind(await hash(token), now()).first();
  if (!user) fail(401,'Аккаунтқа кіріңіз.');
  if (requireAdmin && user.role !== 'admin') fail(403,'Әкімші рұқсаты қажет.');
  return user;
}

async function signIn(db, request, user, status) {
  const old = cookie(request);
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const statements = [
    db.prepare('DELETE FROM sessions WHERE expires<=?').bind(now()),
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await hash(token), user.id, now()+7*DAY)
  ];
  if (old) statements.push(db.prepare('DELETE FROM sessions WHERE token=?').bind(await hash(old)));
  await db.batch(statements);
  const {id, email, name, role} = user;
  return json({id, email, name, role}, status, {'Set-Cookie':sessionCookie(token, 7*DAY, request)});
}

async function readBody(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail(415, 'JSON қажет.');
  const text = await request.text();
  if (text.length > 15000) fail(413, 'Дерек тым үлкен.');
  try {
    const object = JSON.parse(text);
    if (!object || Array.isArray(object) || typeof object !== 'object') throw new Error();
    return object;
  } catch { fail(422, 'Енгізілген деректерді тексеріңіз.'); }
}

function field(value, min, max) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max)
    fail(422, 'Енгізілген деректерді тексеріңіз.');
  return value.trim();
}

async function auth(db, request, register, env) {
  const input = await readBody(request);
  const email = field(input.email, 3, 254).toLowerCase();
  const password = input.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 128)
    fail(422, 'Электрондық пошта мен құпиясөзді тексеріңіз.');
  const adminEmail = env.QURYLYS_ADMIN_EMAIL?.trim().toLowerCase();
  if (register) {
    if (email === adminEmail) fail(409, 'Бұл электрондық пошта тіркелген.');
    const name = field(input.name, 2, 80);
    const inserted = await db.prepare(
      "INSERT INTO users(email,name,password) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id,email,name,role"
    ).bind(email, name, await passwordHash(password)).first();
    if (!inserted) fail(409, 'Бұл электрондық пошта тіркелген.');
    return signIn(db, request, inserted, 201);
  }
  let user = await db.prepare('SELECT id,email,name,role,password FROM users WHERE email=?').bind(email).first();
  if (email === adminEmail && env.QURYLYS_ADMIN_PASSWORD && equal(password, env.QURYLYS_ADMIN_PASSWORD)) {
    if (user && user.role !== 'admin') fail(403,'Әкімші мекенжайы бос емес.');
    const passwordValue = await passwordHash(password);
    user = await db.prepare(`INSERT INTO users(email,name,password,role) VALUES(?,?,?,'admin')
      ON CONFLICT(email) DO UPDATE SET password=excluded.password WHERE users.role='admin'
      RETURNING id,email,name,role,password`).bind(email,'Әкімші',passwordValue).first();
  } else {
    const [salt] = (user?.password || '00000000000000000000000000000000').split(':');
    const calculated = await passwordHash(password, salt);
    if (!user || user.role === 'admin' || !equal(calculated, user.password))
      fail(401, 'Электрондық пошта немесе құпиясөз қате.');
  }
  return signIn(db, request, user, 200);
}

async function seed(db) {
  const present = await db.prepare('SELECT id FROM products LIMIT 1').first();
  if (present) return;
  await db.batch(snapshot.products.map(product => db.prepare('INSERT OR IGNORE INTO products VALUES(?,?)')
    .bind(product.id, JSON.stringify(product))));
}

async function catalog(db) {
  await seed(db);
  const {results} = await db.prepare('SELECT data FROM products ORDER BY id').all();
  return {groups:snapshot.groups, products:results.map(row => JSON.parse(row.data))};
}

function orderView(order) {
  return {...order, items:JSON.parse(order.items), number:'QM-' + String(order.id).padStart(5,'0'),
    total:order.subtotal + order.shipping - (order.discount || 0)};
}

async function featureOrderView(db,order) {
  const discount=await db.prepare('SELECT amount,code FROM order_discounts WHERE order_id=?').bind(order.id).first();
  const rows=await db.prepare('SELECT status,placed FROM order_history WHERE order_id=? ORDER BY id').bind(order.id).all();
  return {...order,discount:discount?.amount||0,promo_code:discount?.code||'',items:JSON.parse(order.items),
    number:'QM-'+String(order.id).padStart(5,'0'),total:order.subtotal+order.shipping-(discount?.amount||0),
    history:rows.results.length?rows.results:[{status:order.status,placed:order.placed}]};
}

async function placeOrder(db, request, user) {
  const body = await readBody(request);
  const customer = field(body.customer, 2, 80);
  const city = field(body.city, 2, 60);
  const phone = field(body.phone, 10, 24);
  const method = body.method;
  if (!/^\+?[0-9() -]+$/.test(phone) || !/^.{10,15}$/.test(phone.replace(/\D/g,'')))
    fail(422, 'Телефон нөмірін тексеріңіз.');
  if (!['pickup','delivery'].includes(method)) fail(422,'Алу тәсілін таңдаңыз.');
  const address = method === 'delivery' ? field(body.address, 4, 200) : '';
  const quantities = Object.entries(body.items || {});
  if (!quantities.length || quantities.length > 100) fail(422,'Себетті тексеріңіз.');
  for (const [id, quantity] of quantities) {
    if (!/^[1-9][0-9]{0,8}$/.test(id) || !Number.isSafeInteger(quantity) || quantity < 1)
      fail(422,'Тауар мөлшерін тексеріңіз.');
  }
  const {products} = await catalog(db);
  const byId = new Map(products.map(product => [String(product.id), product]));
  const items = [];
  let subtotal = 0;
  let totalWeight = 0;
  for (const [id, quantity] of quantities) {
    const product = byId.get(id);
    if (!product || quantity > product.stock) fail(409,'Қоймадағы қалдық өзгерді. Себетті тексеріңіз.');
    const {name, price, unit, weight} = product;
    items.push({id:product.id, name, price, unit, weight, quantity});
    subtotal += price * quantity;
    totalWeight += weight * quantity;
  }
  const shipping = method === 'pickup' ? 0 : totalWeight <= 100 ? 2500 : totalWeight <= 500 ? 5000 : 9000;
  const promoCode = body.promo_code ? field(body.promo_code,3,30).toUpperCase() : "";
  const discount = await discountFor(db,promoCode,subtotal);
  try {
    const order = await db.prepare(`INSERT INTO orders(user_id,placed,customer,phone,city,method,address,shipping,subtotal,items)
      VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING *`).bind(
      user.id, now(), customer, phone, city, method, address, shipping, subtotal, JSON.stringify(items)).first();
    await db.prepare('INSERT INTO order_discounts VALUES(?,?,?)').bind(order.id,discount,promoCode).run();
    return json(await featureOrderView(db,order), 201);
  } catch (error) {
    if (String(error).includes('market_stock_changed')) fail(409,'Қоймадағы қалдық немесе баға өзгерді. Себетті тексеріңіз.');
    throw error;
  }
}

async function productUpdate(db, request, id) {
  await seed(db);
  const body = await readBody(request);
  const check = (value, minimum, maximum, integer = true) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum ||
        (integer && !Number.isInteger(value))) fail(422,'Тауар деректерін тексеріңіз.');
    return value;
  };
  const values = {name:field(body.name,2,160), spec:field(body.spec,1,240), unit:field(body.unit,1,40),
    description:field(body.description,1,1000), group:check(body.group,1,snapshot.groups.length-1),
    price:check(body.price,1,100000000), stock:check(body.stock,0,1000000),
    weight:check(body.weight,0.001,10000,false), coverage:check(body.coverage,0,10000,false)};
  if (id) {
    const row = await db.prepare(`UPDATE products SET data=json_patch(data, ?) WHERE id=? RETURNING data`)
      .bind(JSON.stringify(values),id).first();
    if (!row) fail(404,'Тауар табылмады.');
    return json(JSON.parse(row.data));
  }
  const row = await db.prepare(`INSERT INTO products(id,data) SELECT COALESCE(MAX(id),100)+1,
    json_set(?, '$.id', COALESCE(MAX(id),100)+1, '$.image', NULL) FROM products RETURNING data`)
    .bind(JSON.stringify(values)).first();
  return json(JSON.parse(row.data),201);
}

async function api(request, env, path) {
  const db = env.DB;
  if (!db) fail(503,'Деректер қоймасы уақытша қолжетімсіз.');
  const method = request.method;
  const origin = request.headers.get('Origin');
  if (method !== 'GET' && origin && new URL(request.url).origin !== origin)
    fail(403,'Сұрау қабылданбады.');
  const feature = await featureApi(request,env,path);
  if (feature) return feature;
  if (path === '/api/catalog' && method === 'GET') return json(await catalog(db));
  if (path === '/api/register' && method === 'POST') return auth(db,request,true,env);
  if (path === '/api/login' && method === 'POST') return auth(db,request,false,env);
  if (path === '/api/logout' && method === 'POST') {
    const token = cookie(request);
    if (token) await db.prepare('DELETE FROM sessions WHERE token=?').bind(await hash(token)).run();
    return json({ok:true},200,{'Set-Cookie':sessionCookie('',0,request)});
  }
  if (path === '/api/me' && method === 'GET') return json(await getUser(db,request));
  if (path === '/api/orders') {
    const user = await getUser(db,request);
    if (method === 'POST') return placeOrder(db,request,user);
    if (method === 'GET') {
      const result = await db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').bind(user.id).all();
      return json(await Promise.all(result.results.map(order=>featureOrderView(db,order))));
    }
  }
  const repeated=path.match(/^\/api\/orders\/(\d+)\/repeat$/);
  if(repeated&&method==='POST'){
    const user=await getUser(db,request);
    const order=await db.prepare('SELECT items FROM orders WHERE id=? AND user_id=?').bind(Number(repeated[1]),user.id).first();
    if(!order)fail(404,'Тапсырыс табылмады.');
    const items=JSON.parse(order.items),cart={};
    for(const item of items){const product=await db.prepare('SELECT data FROM products WHERE id=?').bind(item.id).first();if(product&&JSON.parse(product.data).stock>0)cart[item.id]=Math.min(item.quantity,JSON.parse(product.data).stock);}
    return json({items:cart});
  }
  if (path.startsWith('/api/admin/')) {
    await getUser(db,request,true);
    if (path === '/api/admin/orders' && method === 'GET') {
      const result = await db.prepare('SELECT orders.*, users.email FROM orders JOIN users ON users.id=orders.user_id ORDER BY orders.id DESC').all();
      return json(await Promise.all(result.results.map(order=>featureOrderView(db,order))));
    }
    const order = path.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (order && method === 'PATCH') {
      const {status} = await readBody(request);
      if (!statuses.includes(status)) fail(422,'Тапсырыс күйі белгісіз.');
      const updated = await db.prepare(`UPDATE orders SET status=? WHERE id=? AND
        (status NOT IN ('completed','cancelled') OR status=?) RETURNING *`).bind(status,Number(order[1]),status).first();
      if (!updated) {
        const exists = await db.prepare('SELECT id FROM orders WHERE id=?').bind(Number(order[1])).first();
        fail(exists ? 409 : 404, exists ? 'Тапсырыс жабық.' : 'Тапсырыс табылмады.');
      }
      return json(await featureOrderView(db,updated));
    }
    const product = path.match(/^\/api\/admin\/products\/(\d+)$/);
    if (product && method === 'PUT') return productUpdate(db,request,Number(product[1]));
    if (path === '/api/admin/products' && method === 'POST') return productUpdate(db,request);
  }
  fail(404,'Бет табылмады.');
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      try { return await api(request, env, pathname.replace(/\/$/,'')); }
      catch (error) {
        if (error instanceof ApiError) return json({detail:error.message},error.status);
        console.error(error);
        return json({detail:'Сервис уақытша қолжетімсіз.'},500);
      }
    }
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
    const name = pathname.replace(/^\//,'') || 'index.html';
    const key = Object.hasOwn(assets,name) ? name : name + '.html';
    const asset = Object.hasOwn(assets,key) && assets[key];
    if (!asset) return new Response('Бет табылмады.',{status:404});
    return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(asset.data), c => c.charCodeAt(0)),
      {headers:{'Content-Type':asset.type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'}});
  }
};
