function validateSaved(kind, data) {
  if (!Array.isArray(data) || data.length>100) fail(422,'Деректерді тексеріңіз.');
  if (kind==='favorites') {
    if (data.some(id=>!Number.isSafeInteger(id)||id<1)) fail(422,'Тауарларды тексеріңіз.');
    return [...new Set(data)];
  }
  for (const item of data) {
    if (!item || typeof item!=='object' || Array.isArray(item)) fail(422,'Деректерді тексеріңіз.');
    const fields=kind==='addresses'
      ? {id:[1,80],label:[1,80],city:[2,60],address:[4,200],phone:[10,24],customer:[2,80]} : {id:[1,80],name:[1,100]};
    for (const [key,[min,max]] of Object.entries(fields)) field(item[key],min,max);
    if (kind==='projects') {
      const rows=item.items;
      if (!rows||typeof rows!=='object'||Array.isArray(rows)||!Object.keys(rows).length||Object.keys(rows).length>100||
          Object.entries(rows).some(([id,q])=>!/^[1-9][0-9]{0,8}$/.test(id)||!Number.isSafeInteger(q)||q<1||q>100000))
        fail(422,'Смета мөлшерін тексеріңіз.');
    }
    if (Object.keys(item).sort().join()!==[...Object.keys(fields),...(kind==='projects'?['items']:[])].sort().join())
      fail(422,'Деректер құрылымын тексеріңіз.');
  }
  return data;
}

async function discountFor(db,code,subtotal) {
  if (!code) return 0;
  const promo=await db.prepare('SELECT * FROM promotions WHERE code=? AND active=1 AND expires>?')
    .bind(field(code,3,30).toUpperCase(),now()).first();
  if (!promo||subtotal<promo.minimum) fail(422,'Промокод жарамсыз немесе тапсырыс сомасы жеткіліксіз.');
  return Math.floor(subtotal*promo.percent/100);
}

async function productRelations(db,id) {
  const product=JSON.parse((await db.prepare('SELECT data FROM products WHERE id=?').bind(id).first())?.data||'null');
  if(!product)return [];
  const rows=await db.prepare('SELECT products.data FROM product_relations JOIN products ON products.id=product_relations.related_id WHERE product_relations.product_id=? ORDER BY products.id LIMIT 4').bind(id).all();
  return rows.results.map(row=>JSON.parse(row.data));
}

async function withHistory(db,order) {
  const rows=await db.prepare('SELECT status,placed FROM order_history WHERE order_id=? ORDER BY id').bind(order.id).all();
  return {...orderView(order),history:rows.results.length?rows.results:[{status:order.status,placed:order.placed}]};
}

async function featureApi(request,env,path) {
  const db=env.DB, method=request.method;
  const saved=path.match(/^\/api\/saved\/(favorites|addresses|projects)$/);
  if (saved) {
    const user=await getUser(db,request);
    if (method==='GET') {
      const row=await db.prepare('SELECT data FROM saved_data WHERE user_id=? AND kind=?').bind(user.id,saved[1]).first();
      return json(row?JSON.parse(row.data):[]);
    }
    if (method==='PUT') {
      const data=validateSaved(saved[1],(await readBody(request)).data);
      if(saved[1]==='favorites'){
        const products=await catalog(db), valid=new Set(products.products.map(item=>item.id));
        if(data.some(id=>!valid.has(id)))fail(422,'Таңдалған тауар табылмады.');
      }
      await db.prepare('INSERT INTO saved_data VALUES(?,?,?) ON CONFLICT(user_id,kind) DO UPDATE SET data=excluded.data')
        .bind(user.id,saved[1],JSON.stringify(data)).run();
      return json(data);
    }
  }
  const reviews=path.match(/^\/api\/reviews\/(\d+)$/);
  if (reviews&&method==='GET') {
    const rows=await db.prepare('SELECT reviews.id,product_id,rating,body,placed,users.name FROM reviews JOIN users ON users.id=reviews.user_id WHERE product_id=? AND approved=1 ORDER BY placed DESC').bind(Number(reviews[1])).all();
    return json(rows.results);
  }
  if (path==='/api/reviews'&&method==='POST') {
    const user=await getUser(db,request), body=await readBody(request);
    if (!Number.isInteger(body.rating)||body.rating<1||body.rating>5||!Number.isSafeInteger(body.product_id)) fail(422,'Бағаны тексеріңіз.');
    const text=field(body.body,3,1500);
    const eligible=await db.prepare("SELECT 1 FROM orders,json_each(orders.items) AS item WHERE user_id=? AND status='completed' AND json_extract(item.value,'$.id')=? LIMIT 1").bind(user.id,body.product_id).first();
    if (!eligible) fail(403,'Пікірді аяқталған тапсырыстағы тауарға қалдыруға болады.');
    await db.prepare('INSERT INTO reviews(user_id,product_id,rating,body,placed) VALUES(?,?,?,?,?) ON CONFLICT(user_id,product_id) DO UPDATE SET rating=excluded.rating,body=excluded.body,placed=excluded.placed,approved=0')
      .bind(user.id,body.product_id,body.rating,text,now()).run();
    return json({ok:true},201);
  }
  if(path==='/api/promotions/check'&&method==='POST'){
    await getUser(db,request);
    const body=await readBody(request);
    if(!Number.isSafeInteger(body.subtotal)||body.subtotal<0)fail(422,'Деректерді тексеріңіз.');
    const discount=await discountFor(db,body.code,body.subtotal);
    return json({discount});
  }
  const guardedAdmin=path.startsWith('/api/admin/promotions')||path.startsWith('/api/admin/stats')||path.startsWith('/api/admin/reviews');
  if(guardedAdmin)await getUser(db,request,true);
  const relations=path.match(/^\/api\/related\/(\d+)$/);
  if(relations&&method==='GET')return json(await productRelations(db,Number(relations[1])));
  if (path.startsWith('/api/admin/')) {
    if(!guardedAdmin)await getUser(db,request,true);
    if (path==='/api/admin/stats'&&method==='GET') {
      const summary=await db.prepare("SELECT COUNT(*) AS orders,COALESCE(SUM(CASE WHEN status='completed' THEN subtotal-COALESCE((SELECT amount FROM order_discounts WHERE order_id=orders.id),0) ELSE 0 END),0) AS revenue,COALESCE(SUM(CASE WHEN status='new' THEN 1 ELSE 0 END),0) AS new_orders FROM orders").first();
      const popular=await db.prepare("SELECT json_extract(item.value,'$.id') AS id,json_extract(item.value,'$.name') AS name,SUM(json_extract(item.value,'$.quantity')) AS quantity FROM orders,json_each(orders.items) AS item WHERE status='completed' GROUP BY 1 ORDER BY quantity DESC LIMIT 5").all();
      const low=await db.prepare("SELECT data FROM products WHERE json_extract(data,'$.stock')<=10 ORDER BY json_extract(data,'$.stock')").all();
      return json({...summary,popular:popular.results,low_stock:low.results.map(row=>JSON.parse(row.data))});
    }
    if (path==='/api/admin/reviews'&&method==='GET')
      return json((await db.prepare('SELECT reviews.*,users.name FROM reviews JOIN users ON users.id=reviews.user_id ORDER BY approved,placed DESC').all()).results);
    const review=path.match(/^\/api\/admin\/reviews\/(\d+)$/);
    if (review&&method==='PATCH') {
      const approved=new URL(request.url).searchParams.get('approved');
      if (!['true','false'].includes(approved)) fail(422,'Деректерді тексеріңіз.');
      const row=await db.prepare('UPDATE reviews SET approved=? WHERE id=? RETURNING id').bind(approved==='true'?1:0,Number(review[1])).first();
      if (!row) fail(404,'Пікір табылмады.');
      return json({ok:true});
    }
    if (path==='/api/admin/promotions') {
      if (method==='GET') return json((await db.prepare('SELECT * FROM promotions ORDER BY code').all()).results);
      if (method==='PUT') {
        const body=await readBody(request), code=field(body.code,3,30).toUpperCase();
        if (!/^[A-Z0-9_-]+$/.test(code)||!Number.isInteger(body.percent)||body.percent<1||body.percent>90||
            !Number.isInteger(body.minimum)||body.minimum<0||body.minimum>100000000||!Number.isSafeInteger(body.expires)||
            body.expires<1||typeof body.active!=='boolean') fail(422,'Промокод деректерін тексеріңіз.');
        await db.prepare('INSERT INTO promotions VALUES(?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET percent=excluded.percent,minimum=excluded.minimum,expires=excluded.expires,active=excluded.active')
          .bind(code,body.percent,body.minimum,body.expires,body.active?1:0).run();
        return json({ok:true});
      }
    }
  }
  return null;
}
