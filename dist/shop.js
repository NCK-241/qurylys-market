'use strict';

let groups = window.marketGroups;
let products = window.marketProducts;
let byId = new Map();
let hasServer = false;
let account = null;
const $ = selector => document.querySelector(selector);
const amount = value => new Intl.NumberFormat('kk-KZ').format(value);
const money = value => amount(value) + ' ₸';
const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
};
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const cartKey = 'qmarket-cart-v1';
const orderKey = 'qmarket-orders-v1';
let cart;
function loadCart() {
  cart = Object.fromEntries(Object.entries(read(cartKey, {})).filter(([id, quantity]) => {
  const product = byId.get(Number(id));
  return product && Number.isInteger(quantity) && quantity > 0 && quantity <= product.stock;
  }));
}

let calculation = null;
let timer;

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function photo(product, extra = '') {
  return product.image === null
    ? '<div aria-hidden="true" class="photo no-photo ' + extra + '"><span>▨</span></div>'
    : '<div aria-hidden="true" class="photo ' + extra + '" style="background-image:url(product-' + product.image + '.webp)"></div>';
}

function productUrl(product) {
  return 'product.html?id=' + product.id;
}

function productCards(list) {
  const favorites=new Set(read('qmarket-favorites-v1',[]));
  const comparison=new Set(read('qmarket-comparison-v1',[]));
  return list.map(product=>`<article class="product"><a href="${productUrl(product)}">${photo(product)}</a><div class="product-content">
    <span class="stock ${product.stock?'':'unavailable'}">${product.stock?'Қоймада бар':'Қоймада жоқ'}</span>
    <a class="name" href="${productUrl(product)}">${escapeText(product.name)}</a><span class="item-meta">${escapeText(product.spec)}</span>
    <div class="product-extras"><button class="quiet" data-favorite="${product.id}" aria-pressed="${favorites.has(product.id)}">${favorites.has(product.id)?'♥':'♡'} Таңдаулы</button><button class="quiet" data-compare="${product.id}" aria-pressed="${comparison.has(product.id)}">${comparison.has(product.id)?'✓':'+'} Салыстыру</button>${comparison.has(product.id)?'<a class="button quiet" data-open-compare href="compare.html">Салыстыруды ашу →</a>':''}</div>
    <div class="buy"><span class="price">${money(product.price)}</span><button class="orange" data-add="${product.id}" ${product.stock?'':'disabled'}>Себетке</button></div></div></article>`).join('');
}

function renderCatalog() {
  const query = $('#search').value.toLocaleLowerCase('kk').trim();
  const category = Number($('#category').value);
  const minimum = $('#price-min').valueAsNumber;
  const maximum = $('#price-max').valueAsNumber;
  const found = products.filter(product =>
    (Number.isNaN(minimum) || product.price >= minimum) &&
    (Number.isNaN(maximum) || product.price <= maximum) &&
    (!category || category === product.group) &&
    (!$('#stock').checked || product.stock > 0) &&
    (product.name + ' ' + product.spec + ' ' + groups[product.group] + ' ' + product.id).toLocaleLowerCase('kk').includes(query)
  );
  const favorites = new Set(read('qmarket-favorites-v1', []));
  const comparison = new Set(read('qmarket-comparison-v1', []));
  const sort = $('#sort').value;
  if (sort !== 'featured') found.sort((a,b) => sort === 'low' ? a.price - b.price : b.price - a.price);
  $('#result-count').textContent = found.length + ' тауар';
  $('#products').innerHTML = productCards(found) || '<p class="surface catalog-empty">Тауар табылмады. Сүзгілерді өзгертіп көріңіз.</p>';
}

function renderComparison() {
  const ids = read('qmarket-comparison-v1', []);
  const selected = ids.map(id => byId.get(id)).filter(Boolean).slice(0, 3);
  for (const counter of document.querySelectorAll('[data-compare-count]')) {
    counter.textContent = selected.length ? '(' + selected.length + '/3)' : '';
  }
  const page = $('#compare-page');
  if (!page) return;
  if (!selected.length) {
    page.innerHTML = '<p>Каталогта «Салыстыру» батырмасын басып, үш тауарға дейін таңдаңыз.</p>';
    return;
  }
  const fields = [
    ['Бағасы', p => money(p.price) + ' / ' + p.unit],
    ['Сипаттамасы', p => p.spec],
    ['Қоймада', p => p.stock + ' ' + p.unit],
    ['Салмағы', p => p.weight + ' кг'],
    ['Қамту ауданы', p => p.coverage ? p.coverage + ' м²' : '—']
  ];
  page.innerHTML = `<div class="comparison-scroll"><table class="comparison-table">
    <thead><tr><th scope="col">Сипаттама</th>${selected.map(p => `<th scope="col"><a href="${productUrl(p)}">${escapeText(p.name)}</a><br><button type="button" class="quiet" data-compare="${p.id}" aria-label="${escapeText(p.name)} — тізімнен алып тастау">Алып тастау</button></th>`).join('')}</tr></thead>
    <tbody>${fields.map(([label, value]) => `<tr><th scope="row">${label}</th>${selected.map(p => `<td>${escapeText(value(p))}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

function toast(message) {
  $('#toast').textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => { $('#toast').textContent = ''; }, 2800);
}

function setQuantity(product, quantity) {
  if (quantity > product.stock) return false;
  if (quantity > 0) cart[product.id] = quantity;
  else delete cart[product.id];
  write(cartKey, cart);
  $('#cart-count').textContent = Object.values(cart).reduce((total, item) => total + item, 0);
  return true;
}

function add(product, count = 1) {
  const changed = setQuantity(product, (cart[product.id] || 0) + count);
  toast(changed ? 'Себетке қосылды' : 'Себеттегі мөлшерді ескергенде қойма қоры жеткіліксіз');
}

function show(title, html) {
  $('#panel-title').textContent = title;
  $('#panel-body').innerHTML = html;
  if (!$('#panel').open) $('#panel').showModal();
}

function renderProduct() {
  const product = byId.get(Number(new URLSearchParams(location.search).get('id')));
  if (!product) {
    $('#product-page').innerHTML = '<h1>Тауар табылмады</h1>';
    return;
  }
  document.title = product.name + ' — Qurylys Market';
  $('#product-page').innerHTML = `${photo(product, 'detail-photo')}<div class="detail-content">
    <p class="eyebrow">${groups[product.group]}</p><h1>${escapeText(product.name)}</h1><p>${escapeText(product.description)}</p>
    <dl class="panel-details"><dt>Артикул</dt><dd>${product.id}</dd><dt>Сипаттамасы</dt><dd>${escapeText(product.spec)}</dd>
    <dt>Бірлік салмағы</dt><dd>${amount(product.weight)} кг</dd><dt>Қоймада</dt><dd>${product.stock} ${escapeText(product.unit)}</dd>
    ${product.coverage ? `<dt>Қамту ауданы</dt><dd>${amount(product.coverage)} м²</dd>` : ''}</dl>
    <div class="cart-actions"><strong>${money(product.price)} / ${escapeText(product.unit)}</strong>
    <button class="orange" data-add="${product.id}" ${product.stock ? '' : 'disabled'}>Себетке</button>
    ${product.coverage ? `<a class="button quiet" href="calculator.html?material=${product.id}">Мөлшерін есептеу</a>` : ''}</div></div>`;
  const extras=$('#product-page .detail-content');
  api('/api/related/'+product.id).then(items=>{if(!items.length)return;const section=document.createElement('section');section.className='related-products';const heading=document.createElement('h2');heading.textContent='Бірге алуға болады';section.append(heading);const grid=document.createElement('div');grid.className='products';grid.innerHTML=productCards(items);section.append(grid);extras.append(section);}).catch(()=>{});
  const favorite=read('qmarket-favorites-v1',[]).includes(product.id);
  const compare=read('qmarket-comparison-v1',[]).includes(product.id);
  extras.insertAdjacentHTML('beforeend', `<div class="product-extras"><button class="quiet" data-favorite="${product.id}" aria-pressed="${favorite}">${favorite?'♥':'♡'} Таңдаулы</button><button class="quiet" data-compare="${product.id}" aria-pressed="${compare}">${compare?'✓':'+'} Салыстыру</button>${compare?'<a class="button quiet" data-open-compare href="compare.html">Салыстыруды ашу →</a>':''}</div><section class="reviews" id="reviews"><h2>Пікірлер</h2><div data-reviews></div><form data-review><label>Баға<select name="rating"><option value="5">5</option><option value="4">4</option><option value="3">3</option><option value="2">2</option><option value="1">1</option></select></label><label>Пікір<textarea name="body" minlength="3" maxlength="1500" required></textarea></label><button class="orange">Пікір жіберу</button></form></section>`);
  api('/api/related/'+product.id).then(items=>{if(!items.length)return;const box=document.createElement('section');box.className='related-products';box.append(Object.assign(document.createElement('h2'),{textContent:'Қажет болуы мүмкін'}));for(const item of items){const a=document.createElement('a');a.href=productUrl(item);a.textContent=item.name+' · '+money(item.price);box.append(a);}extras.append(box);}).catch(()=>{});
  api('/api/reviews/'+product.id).then(rows=>{const target=extras.querySelector('[data-reviews]');for(const row of rows){const card=document.createElement('article');card.className='surface';card.textContent=row.name+' · '+row.rating+'/5 · '+row.body;target.append(card);}if(!rows.length)target.textContent='Жарияланған пікір әзірге жоқ.';}).catch(()=>{});
  extras.querySelector('[data-review]').addEventListener('submit',async event=>{event.preventDefault();try{const fields=new FormData(event.currentTarget);await api('/api/reviews',{method:'POST',body:JSON.stringify({product_id:product.id,rating:Number(fields.get('rating')),body:fields.get('body')})});toast('Пікір модерацияға жіберілді.');}catch(error){toast(error.message);}});
}

function totals() {
  const rows = Object.entries(cart).map(([id, quantity]) => ({product: byId.get(Number(id)), quantity}));
  const favoriteSet=new Set(read('qmarket-favorites-v1',[]));
  const preferred=products.filter(product=>favoriteSet.has(product.id));
  if(preferred.length){const suggestion=document.createElement('section');suggestion.className='compare-box';suggestion.append(Object.assign(document.createElement('h3'),{textContent:'Сізге ұнауы мүмкін'}));for(const product of preferred.slice(0,4)){const a=document.createElement('a');a.href=productUrl(product);a.textContent=product.name+' · '+money(product.price);suggestion.append(a);}$('#panel-body').prepend(suggestion);}
  return {
    rows,
    subtotal: rows.reduce((sum, {product, quantity}) => sum + product.price * quantity, 0),
    weight: rows.reduce((sum, {product, quantity}) => sum + product.weight * quantity, 0)
  };
}

function showCart() {
  const {rows, subtotal, weight} = totals();
  show('Себет', rows.length ? rows.map(({product, quantity}) => `
    <div class="line"><div><strong>${escapeText(product.name)}</strong><small>${money(product.price)} / ${escapeText(product.unit)}</small></div>
    <div class="quantity"><button class="quiet" data-adjust="${product.id}" data-delta="-1" aria-label="${escapeText(product.name)} санын азайту">−</button>
    <span>${quantity}</span><button class="quiet" data-adjust="${product.id}" data-delta="1" aria-label="${escapeText(product.name)} санын арттыру" ${quantity >= product.stock ? 'disabled' : ''}>+</button></div>
    <strong>${money(product.price * quantity)}</strong></div>`).join('') +
    `<div class="cart-total"><span>${amount(weight)} кг</span><strong>${money(subtotal)}</strong></div>
    <label class="promo-entry">Промокод<input name="promo_code" id="promo-code" maxlength="30"></label><button class="quiet" data-apply-promo>Қолдану</button><p id="promo-result" role="status"></p>
    <button class="orange" data-checkout>Тапсырысты рәсімдеу</button>` : '<p>Себет бос.</p>');
  if(rows.length) {
    const picked=products.filter(product=>read('qmarket-comparison-v1',[]).includes(product.id));
    const section=document.createElement('section');section.className='compare-box';
    section.append(Object.assign(document.createElement('h3'),{textContent:'Салыстыру · '+picked.length+'/3'}));
    if(picked.length){const table=document.createElement('table');const body=document.createElement('tbody');
      for(const [label,value] of [['Бағасы',p=>money(p.price)],['Өлшемі',p=>p.spec],['Қоймада',p=>p.stock+' '+p.unit],['Салмағы',p=>p.weight+' кг']]){const tr=document.createElement('tr');const th=document.createElement('th');th.textContent=label;tr.append(th);for(const product of picked){const td=document.createElement('td');td.textContent=value(product);tr.append(td);}body.append(tr);}
      table.append(body);section.append(table);}
    $('#panel-body').prepend(section);
  }
}

function shippingCost(weight) {
  if (weight <= 100) return 2500;
  if (weight <= 500) return 5000;
  return 9000;
}

function checkout() {
  const {rows, subtotal, weight} = totals();
  if (!rows.length) return showCart();
  if (hasServer && !account) {
    show('Аккаунтқа кіріңіз', '<p>Тапсырысты аккаунтыңыз арқылы рәсімдеңіз.</p><a class="button orange" href="account.html?checkout=1">Кіру немесе тіркелу</a>');
    return;
  }
  show('Тапсырысты рәсімдеу', `<form id="checkout">
    <p>Тапсырысты рәсімдеу</p>
    <label>Аты<input name="customer" ${window.QM_SHOWCASE ? 'readonly value="Үлгі алушы"' : ''} required maxlength="60" placeholder="Сынақ сатып алушысы"></label>
    <label>Қала<select name="city"></select></label>
    <label>Телефон<input name="phone" ${window.QM_SHOWCASE ? 'readonly value="+7 000 000 00 00"' : ''} type="tel" required minlength="10" maxlength="20" placeholder="+7 700 000 00 00"></label>
    <label>Алу тәсілі<select name="method"><option value="pickup">Өзім алып кетемін</option><option value="delivery">Қала ішінде жеткізу</option></select></label>
    <label id="address-label" hidden>Жеткізу мекенжайы<input name="address" ${window.QM_SHOWCASE ? 'readonly value="Оқу көшесі, 1"' : ''} maxlength="180" disabled></label>
    <label>Промокод<input name="promo_code" maxlength="30"></label>
    <div class="cart-total"><span id="shipping-label">Алып кету · 0 ₸</span><strong id="checkout-total">${money(subtotal)}</strong></div>
    <p id="discount-preview" role="status"></p>
    <button class="orange">Демо тапсырысты сақтау</button></form>`);
  const form = $('#checkout');
  window.marketCities.forEach(city => form.elements.city.add(new Option(city, city)));
  form.elements.city.value = window.marketCity();
  if(hasServer&&account){
    api('/api/saved/addresses').then(addresses=>{
      for(const address of addresses){const option=new Option(address.label+' · '+address.city,address.city);option.dataset.address=JSON.stringify(address);form.elements.city.add(option);}
      const preferred=addresses.find(address=>address.city===window.marketCity());
      if(preferred){const option=[...form.elements.city.options].find(item=>item.dataset.address&&JSON.parse(item.dataset.address).id===preferred.id);if(option){form.elements.city.value=option.value;const details=JSON.parse(option.dataset.address);form.elements.customer.value=details.customer;form.elements.phone.value=details.phone;form.elements.address.value=details.address;form.elements.method.value='delivery';form.elements.method.dispatchEvent(new Event('change'));}}
    }).catch(()=>{});
  }
  let shipping = 0;
  form.elements.method.addEventListener('change', () => {
    const deliver = form.elements.method.value === 'delivery';
    $('#address-label').hidden = !deliver;
    form.elements.address.disabled = !deliver;
    form.elements.address.required = deliver;
    shipping = deliver ? shippingCost(weight) : 0;
    $('#shipping-label').textContent = (deliver ? 'Жеткізу · ' : 'Алып кету · ') + money(shipping);
    $('#checkout-total').textContent = money(subtotal + shipping);
  });
  form.elements.promo_code.addEventListener('blur',async()=>{
    const code=form.elements.promo_code.value.trim();
    if(!code)return;
    try{const result=await api('/api/promotions/check',{method:'POST',body:JSON.stringify({code,subtotal})});$('#discount-preview').textContent='Жеңілдік: '+money(result.discount);}
    catch(error){$('#discount-preview').textContent=error.message;}
  });
  form.elements.city.addEventListener('change',()=>{
    const option=form.elements.city.selectedOptions[0];if(!option.dataset.address)return;
    const address=JSON.parse(option.dataset.address);form.elements.customer.value=address.customer;form.elements.phone.value=address.phone;form.elements.address.value=address.address;
  });
  if (account) form.elements.customer.value = account.name;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const orders = read(orderKey, []);
    const id = 'QM-' + String((orders[0]?.sequence || 0) + 1).padStart(5, '0');
    const {rows: currentRows, subtotal: currentSubtotal, weight: currentWeight} = totals();
    if (!currentRows.length) return showCart();
      const method = form.elements.method.value;
      const promoCode=(new FormData(form).get('promo_code')||'').trim().toUpperCase();
    shipping = method === 'delivery' ? shippingCost(currentWeight) : 0;
    if (hasServer) {
      const submit = form.querySelector('button');
      submit.disabled = true;
      try {
        const fields = new FormData(form);
        const order = await api('/api/orders', {method:'POST', body: JSON.stringify({
          customer: fields.get('customer'), phone: fields.get('phone'), address: fields.get('address') || '', city: fields.get('city'),
          method, items: cart, promo_code: promoCode
        })});
        cart = {};
        write(cartKey, cart);
        updateCartCount();
        for (const {product, quantity} of currentRows) product.stock -= quantity;
        if ($('#products')) renderCatalog();
        if ($('#product-page')) renderProduct();
        show('Тапсырыс сақталды', `<p><strong>${order.number}</strong> · ${money(order.total)}</p><a class="button dark" href="account.html">Тапсырыстарды ашу</a>`);
      } catch (error) {
        let message = form.querySelector('.form-error');
        if (!message) { message = document.createElement('p'); message.className = 'form-error'; message.setAttribute('role','alert'); form.append(message); }
        message.textContent = error.message;
        submit.disabled = false;
      }
      return;
    }
      orders.unshift({id, sequence: (orders[0]?.sequence || 0) + 1, time: Date.now(), total: currentSubtotal + shipping,
      items:currentRows.map(({product,quantity})=>({id:product.id,name:product.name,unit:product.unit,price:product.price,quantity})),
      method, shipping, discount:0, promo_code:promoCode, history:[{status:'new',placed:Math.floor(Date.now()/1000)}], city: form.elements.city.value, customer: form.elements.customer.value, phone: form.elements.phone.value,
      address: method === 'delivery' ? form.elements.address.value : '', rows: currentRows.map(({product, quantity}) => ({id: product.id, quantity, price: product.price}))});
    write(orderKey, orders);
    cart = {};
    write(cartKey, cart);
    $('#cart-count').textContent = '0';
    show('Тапсырыс сақталды', `<p><strong>${id}</strong> · ${money(currentSubtotal + shipping)}</p><p>Тапсырыс осы браузердің тарихына қосылды.</p><button class="dark" data-orders>Тапсырыстарды ашу</button>`);
  });
}

function showOrders() {
  const orders = read(orderKey, []);
  const content = document.createElement('div');
  for (const order of orders) {
    const details = document.createElement('details');
    details.className = 'line';
    const summary = document.createElement('summary');
    summary.textContent = order.id + ' · ' + new Date(order.time).toLocaleDateString('kk-KZ') + ' · ' + money(order.total);
    details.append(summary);
    const list = document.createElement('ul');
    for (const row of order.rows) {
      const item = document.createElement('li');
      item.textContent = (byId.get(row.id)?.name || row.id) + ' × ' + row.quantity + ' · ' + money(row.price * row.quantity);
      list.append(item);
    }
    const method = document.createElement('p');
    method.textContent = (order.method === 'delivery' ? 'Жеткізу · ' : 'Алып кету · ') + money(order.shipping);
    details.append(list, method);
    content.append(details);
  }
  show('Тапсырыстар', orders.length ? '' : '<p>Әзірге тапсырыс жоқ.</p>');
  if (orders.length) $('#panel-body').append(content);
}

function prepareEstimate() {
$('#material').innerHTML = products.filter(product => product.coverage).map(product =>
  `<option value="${product.id}">${escapeText(product.name)} — ${escapeText(product.spec)}</option>`).join('');

$('#estimate-form').addEventListener('input', () => {
  calculation = null;
  $('#estimate-result').replaceChildren();
});
$('#estimate-form').addEventListener('submit', event => {
  event.preventDefault();
  const product = byId.get(Number($('#material').value));
  const area = $('#area').valueAsNumber;
  const reserve = $('#reserve').valueAsNumber;
  const requiredArea = area * (1 + reserve / 100);
  const count = Math.ceil(Number((requiredArea / product.coverage).toPrecision(12)));
  calculation = {product, count};
  $('#estimate-result').innerHTML = `<p><strong>${count} ${escapeText(product.unit)} · ${money(count * product.price)}</strong></p>
    <p>Қормен бірге: ${amount(requiredArea)} м². Сатып алынатын мөлшер: ${amount(count * product.coverage)} м².</p>
    ${count <= product.stock ? '<button class="orange" type="button" data-add-estimate>Есепті себетке қосу</button>' : '<p>Таңдалған мөлшерге қойма қоры жеткіліксіз.</p>'}`;
});

  const selected = byId.get(Number(new URLSearchParams(location.search).get('material')));
  if (selected?.coverage) $('#material').value = selected.id;
}

function updateCartCount() {
  $('#cart-count').textContent = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
}

async function api(path, options = {}) {
  const response = await fetch(path, {...options, headers: {'Content-Type':'application/json'}});
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Енгізілген деректерді тексеріңіз.');
  return payload;
}

function initialize() {
  loadCart();
  updateCartCount();
  renderComparison();
  const parameters = new URLSearchParams(location.search);
  if ($('#products')) {
    groups.forEach((name, index) => $('#category').add(new Option(name, index)));
    if (parameters.has('q')) $('#search').value = parameters.get('q');
    renderCatalog();
  }
  if ($('#estimate-form')) prepareEstimate();
  if ($('#product-page')) renderProduct();
  if (parameters.has('checkout')) checkout();
  const oldSections = {'#catalog': 'catalog.html', '#estimate': 'calculator.html', '#delivery': 'delivery.html'};
  if (oldSections[location.hash]) location.replace(oldSections[location.hash]);
}

$('#search-form').addEventListener('submit', event => {
  event.preventDefault();
  if ($('#catalog')) renderCatalog();
  else location.href = 'catalog.html?q=' + encodeURIComponent($('#search').value);
});
$('#search').addEventListener('input', () => { if ($('#catalog') && byId.size) renderCatalog(); });
$('#search').addEventListener('keydown',event=>{if(event.key==='Enter'&&$('#catalog')){event.preventDefault();renderCatalog();}});
$('#stock')?.addEventListener('change', renderCatalog);
$('#sort')?.addEventListener('change', renderCatalog);
$('#category')?.addEventListener('change', renderCatalog);
$('#price-min')?.addEventListener('input', renderCatalog);
$('#price-max')?.addEventListener('input', renderCatalog);
$('#reset-filters')?.addEventListener('click', () => {
  $('#search').value = $('#price-min').value = $('#price-max').value = '';
  $('#category').value = '0';
  $('#sort').value = 'featured';
  $('#stock').checked = false;
  history.replaceState(null, '', location.pathname);
  renderCatalog();
});
$('#view-cart').addEventListener('click', showCart);
async function saveSaved(kind, data) {
  write('qmarket-'+kind+'-v1',data);
  if (hasServer && account) {
    const target=kind==='comparison'?'projects':kind;
    const payload=kind==='comparison'?[{id:'compare',name:'Салыстыру',items:Object.fromEntries(data.map(id=>[String(id),1]))}]:data;
    await api('/api/saved/'+target,{method:'PUT',body:JSON.stringify({data:payload})});
  }
}
async function syncSaved() {
  if (!account) return;
  for (const kind of ['favorites','projects']) {
    try { const server=await api('/api/saved/'+kind); if(kind==='favorites') write('qmarket-favorites-v1',server); else {const comparison=server.find(project=>project.id==='compare');if(comparison && localStorage.getItem('qmarket-comparison-v1') === null)write('qmarket-comparison-v1',Object.keys(comparison.items).map(Number));} }
    catch { /* Comparison state remains available in this browser. */ }
  }
}
$('#panel-body').addEventListener('click',async event=>{
  const action=event.target.closest('[data-apply-promo]');
  if(!action)return;
  const input=$('#panel-body [name=promo_code]');
  try{const promo=await api('/api/promotions/check',{method:'POST',body:JSON.stringify({code:input.value,subtotal:totals().subtotal})});$('#panel-body [role=status]').textContent='Жеңілдік: '+money(promo.discount);}
  catch(error){$('#panel-body [role=status]').textContent=error.message;}
});
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || !cart) return;
  const data = button.dataset;
  if(data.favorite){
    const fav=new Set(read('qmarket-favorites-v1',[])), id=Number(data.favorite);
    fav.has(id)?fav.delete(id):fav.add(id);
    saveSaved('favorites',[...fav]).catch(error=>toast(error.message));
    if($('#products'))renderCatalog();if($('#product-page'))renderProduct();
  }
  if(data.compare){
    const cmp=new Set(read('qmarket-comparison-v1',[])),id=Number(data.compare);
    if(cmp.has(id))cmp.delete(id);else if(cmp.size<3)cmp.add(id);else{toast('Үш тауарға дейін салыстыруға болады.');return;}
    write('qmarket-comparison-v1',[...cmp]);renderComparison();if($('#products'))renderCatalog();if($('#product-page'))renderProduct();
    toast('Салыстыру тізімі жаңартылды.');
  }
  if(data.applyPromo){
    const field=$('#panel-body [name=promo_code]');
    api('/api/promotions/check',{method:'POST',body:JSON.stringify({code:field?.value||'',subtotal:totals().subtotal})})
      .then(result=>{$('#panel-body [role=status]').textContent='Жеңілдік: '+money(result.discount);})
      .catch(error=>{$('#panel-body [role=status]').textContent=error.message;});
  }
  if(data.repeat){
    const order=read(orderKey,[]).find(row=>row.id===data.repeat);
    if(order){for(const row of order.rows){const product=byId.get(row.id);if(product)add(product,row.quantity);}$('#panel').close();}
  }
  if (data.add) add(byId.get(Number(data.add)));
  if (data.adjust) {
    const product = byId.get(Number(data.adjust));
    setQuantity(product, (cart[product.id] || 0) + Number(data.delta));
    showCart();
    document.querySelector('[data-adjust="' + product.id + '"][data-delta="' + data.delta + '"]:not(:disabled)')?.focus();
  }
  if (data.checkout !== undefined) checkout();
  if (data.orders !== undefined) showOrders();
  if (data.addEstimate !== undefined && calculation) add(calculation.product, calculation.count);
});

async function start() {
  try {
    const serverCatalog = await api('/api/catalog');
    if (!Array.isArray(serverCatalog.products)) throw new Error('Missing catalog');
    hasServer = true;
    groups = serverCatalog.groups;
    products = serverCatalog.products;
    try { account = await api('/api/me'); } catch { account = null; }
  } catch { /* The hosted demo uses the included snapshot. */ }
  byId = new Map(products.map(product => [product.id, product]));
  await syncSaved();
  initialize();
}

start();
