'use strict';

const workspace = document.querySelector('#workspace');
const notice = document.querySelector('#notice');
const adminView = document.body.dataset.view === 'admin';
const returnToCheckout = new URLSearchParams(location.search).has('checkout');
const statuses = {
  new: 'Жаңа', confirmed: 'Расталды', ready: 'Дайын', completed: 'Аяқталды', cancelled: 'Тоқтатылды'
};
const money = value => new Intl.NumberFormat('kk-KZ').format(value) + ' ₸';

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function button(label, action, style = 'quiet') {
  const element = node('button', label, style);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function link(label, url) {
  const element = node('a', label, 'button quiet');
  element.href = url;
  return element;
}

async function request(path, method = 'GET', body) {
  const response = await fetch(path, {
    method, headers: {'Content-Type':'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)
  });
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error('Аккаунт пен басқару панелі FastAPI арқылы іске қосылады.'); }
  if (!response.ok) {
    const error = new Error(typeof payload.detail === 'string' ? payload.detail : 'Енгізілген деректерді тексеріңіз.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

function addInput(form, name, label, options = {}) {
  const field = node('label', label);
  const input = node('input');
  Object.assign(input, {name, required: true}, options);
  field.append(input);
  form.append(field);
  return input;
}

function submitForm(form, label, handler) {
  const submit = node('button', label, 'orange');
  submit.type = 'submit';
  form.append(submit);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    notice.textContent = '';
    submit.disabled = true;
    try { await handler(Object.fromEntries(new FormData(form))); }
    catch (error) { notice.textContent = error.message; }
    finally { submit.disabled = false; }
  });
}

async function createRepeatOrder(order) {
  const catalog=await request('/api/catalog');
  const quantities={};
  if(Number.isInteger(order.id)){
    const result=await request('/api/orders/'+order.id+'/repeat','POST',{});
    Object.assign(quantities,result.items);
  } else {
    for(const item of order.items||[])quantities[item.id]=item.quantity;
  }
  const cart=JSON.parse(localStorage.getItem('qmarket-cart-v1')||'{}');
  for(const [id,quantity] of Object.entries(quantities)){
    const product=catalog.products.find(item=>item.id===Number(id));
    if(product&&quantity>0)cart[id]=Math.min(product.stock,(cart[id]||0)+quantity);
  }
  localStorage.setItem('qmarket-cart-v1',JSON.stringify(cart));
  notice.textContent='Қоймада бар тауарлар себетке қосылды.';
}

function authForm(register = false) {
  const form = node('form', undefined, 'surface field-grid auth-form');
  const welcome = node('div', undefined, 'surface account-intro');
  welcome.append(node('h2', 'Qurylys Market'), node('p', 'Тапсырыстың күйін, тауарлар тізімін және жеткізу деректерін жеке кабинеттен көріңіз.'));
  form.append(node('h2', register ? 'Тіркелу' : 'Кіру', 'wide'));
  if (register) addInput(form, 'name', 'Атыңыз', {minLength: 2, maxLength: 80, autocomplete:'name'});
  addInput(form, 'email', 'Электрондық пошта', {type:'email', maxLength: 254, autocomplete:'email'});
  addInput(form, 'password', 'Құпиясөз', {type:'password', minLength:8, maxLength:128,
    autocomplete: register ? 'new-password' : 'current-password'});
  submitForm(form, register ? 'Аккаунт ашу' : 'Кіру', async fields => {
    const user = await request('/api/' + (register ? 'register' : 'login'), 'POST', fields);
    if (returnToCheckout) location.href = 'index.html?checkout=1';
    else await renderWorkspace(user);
  });
  if (window.QM_SHOWCASE) {
    const sample = window.QM_SHOWCASE, email = adminView ? sample.admin : sample.buyer;
    form.append(node('p', email + ' · ' + sample.password));
    form.append(button(adminView ? 'Демо-әкімші' : 'Демо-сатып алушы', () => {
      form.elements.email.value = email; form.elements.password.value = sample.password; form.requestSubmit();
    }));
  } else if (!adminView) form.append(button(register ? 'Кіру' : 'Тіркелу', () => authForm(!register)));
  const layout = node('div', undefined, 'account-login');
  layout.append(welcome, form);
  workspace.replaceChildren(layout);
}

function orderCard(order, editable) {
  const card = node('details', undefined, 'surface order-card');
  card.append(node('summary', order.number + ' · ' + statuses[order.status] + ' · ' + money(order.total)));
  card.append(node('p', new Date(order.placed * 1000).toLocaleString('kk-KZ')));
  const history = node('ol', undefined, 'status-history');
  for (const entry of order.history || [{status:order.status,placed:order.placed}])
    history.append(node('li', statuses[entry.status] + ' · ' + new Date(entry.placed * 1000).toLocaleString('kk-KZ')));
  card.append(history);
  const total=node('p','Жеңілдік: '+money(order.discount||0)+' · Тапсырыс сомасы: '+money(order.total),'order-total');card.append(total);
  const info = node('dl', undefined, 'panel-details');
  const fields = [
    ['Алушы', order.customer], ['Телефон', order.phone], ['Қала', order.city || '—'],
    ['Алу тәсілі', order.method === 'delivery' ? 'Жеткізу' : 'Өзі алып кету'],
    ['Мекенжай', order.address || 'Қоймадан алып кету'],
    ['Тауарлар', money(order.subtotal)], ['Жеткізу', money(order.shipping)], ['Жеңілдік', money(order.discount||0)], ['Жеңілдік', money(order.discount||0)]
  ];
  if (editable) fields.unshift(['Аккаунт', order.email]);
  for (const [label, value] of fields) info.append(node('dt', label), node('dd', value));
  card.append(info);
  const list = node('ul');
  for (const item of order.items) list.append(node('li', item.name + ' × ' + item.quantity + ' ' + item.unit + ' · ' + money(item.price * item.quantity)));
  card.append(list);
  const discount=node('p','Жеңілдік: '+money(order.discount||0)+' · Барлығы: '+money(order.total||order.subtotal+order.shipping),'order-total');
  card.append(discount);
  const historyList=node('ol',undefined,'status-history');
  for(const entry of order.history||[{status:order.status,placed:order.placed}])
    historyList.append(node('li',statuses[entry.status]+' · '+new Date(entry.placed*1000).toLocaleString('kk-KZ')));
  card.append(historyList);
  const repeatCost=node('p','Жеңілдік: '+money(order.discount||0)+' · Барлығы: '+money(order.total),'order-total');card.append(repeatCost);
  if(!editable&&order.status==='completed'){
    const reviewForm=node('form',undefined,'field-grid review-form');
    const selected=node('select');selected.name='product_id';
    for(const item of order.items){const option=new Option(item.name,item.id);selected.add(option);}
    const productField=node('label','Тауар');productField.append(selected);reviewForm.append(productField);
    const rating=node('select');rating.name='rating';for(let value=5;value>=1;value--)rating.add(new Option(value+'/5',value));
    const ratingField=node('label','Баға');ratingField.append(rating);reviewForm.append(ratingField);
    const body=node('textarea');body.name='body';body.required=true;body.minLength=3;body.maxLength=1500;
    const bodyField=node('label','Пікір мәтіні');bodyField.append(body);reviewForm.append(bodyField);
    submitForm(reviewForm,'Пікір қалдыру',async fields=>{await request('/api/reviews','POST',{product_id:Number(fields.product_id),rating:Number(fields.rating),body:fields.body});notice.textContent='Пікір модерацияға жіберілді.';reviewForm.replaceWith(node('p','Пікір модерацияға жіберілді.'));});
    card.append(reviewForm);
  }
  if(!editable) card.append(button('Қайталау',async()=>{
    try{await createRepeatOrder(order);}catch(error){notice.textContent=error.message;}
  },'orange'));
  if (editable && !['completed','cancelled'].includes(order.status)) {
    const form = node('form', undefined, 'field-grid');
    const field = node('label', 'Тапсырыс күйі');
    const select = node('select');
    select.name = 'status';
    for (const [status, label] of Object.entries(statuses)) select.add(new Option(label, status));
    select.value = order.status;
    field.append(select);
    form.append(field);
    submitForm(form, 'Күйді сақтау', async data => {
      const updated = await request('/api/admin/orders/' + order.id, 'PATCH', data);
      const replacement = orderCard({...updated, email: order.email}, true);
      replacement.open = true;
      card.replaceWith(replacement);
      notice.textContent = 'Тапсырыс күйі сақталды.';
    });
    card.append(form);
  }
  return card;
}

function productEditor(groups, product, refresh) {
  const section = node('details', undefined, 'surface order-card');
  section.append(node('summary', product ? product.id + ' · ' + product.name + ' · ' + money(product.price) : 'Тауар қосу'));
  const form = node('form', undefined, 'field-grid editor');
  for (const [key, label, type] of [['name','Атауы','text'],['spec','Өлшемі / сипаттамасы','text'],
    ['unit','Сату бірлігі','text'],['description','Толық сипаттама','text'],['price','Бағасы, ₸','number'],
    ['stock','Қоймадағы саны','number'],['weight','Салмағы, кг','number'],['coverage','Қамту ауданы, м²','number']]) {
    const input = addInput(form, key, label, {type, value: product?.[key] ?? (key === 'coverage' || key === 'stock' ? 0 : '')});
    if (type === 'number') {
      input.min = key === 'price' ? '1' : '0';
      input.step = ['weight','coverage'].includes(key) ? 'any' : '1';
    }
  }
  const label = node('label', 'Санат');
  const select = node('select');
  select.name = 'group';
  groups.slice(1).forEach((group, index) => select.add(new Option(group, index + 1)));
  select.value = product?.group ?? 1;
  label.append(select);
  form.append(label);
  submitForm(form, 'Тауарды сақтау', async fields => {
    for (const key of ['group','price','stock','weight','coverage']) fields[key] = Number(fields[key]);
    const saved = await request('/api/admin/products' + (product ? '/' + product.id : ''), product ? 'PUT' : 'POST', fields);
    if (product) section.replaceWith(productEditor(groups, saved, refresh));
    else await refresh();
    notice.textContent = 'Тауар сақталды.';
  });
  section.append(form);
  return section;
}

async function renderWorkspace(user) {
    const actions = node('div', undefined, 'cart-actions account-actions');
  actions.append(node('strong', user.name + ' · ' + user.email));
  if (user.role === 'admin' && !adminView) actions.append(link('Басқару панелі', 'admin.html'));
  actions.append(button('Шығу', async () => {
    try { await request('/api/logout', 'POST'); authForm(); }
    catch (error) { notice.textContent = error.message; }
  }));
  let content = workspace;
  if (adminView) {
    workspace.replaceChildren(actions);
  } else {
    const sidebar = node('aside', undefined, 'surface profile-sidebar');
    sidebar.append(node('h2', 'Профиль'), actions, link('Каталог', 'catalog.html'));
    content = node('section', undefined, 'profile-orders');
    const layout = node('div', undefined, 'profile-layout');
    layout.append(sidebar, content);
    workspace.replaceChildren(layout);
  }
  if (adminView && user.role !== 'admin') {
    workspace.append(node('p', 'Бұл бөлімге әкімші рұқсаты қажет.'));
    return;
  }
  const records = await request(adminView ? '/api/admin/orders' : '/api/orders');
  content.append(node('h2', 'Тапсырыстар'));
  if (!records.length) content.append(node('p', 'Әзірге тапсырыс жоқ.', 'surface'));
  for (const order of records) content.append(orderCard(order, adminView));
  if (adminView) {
    const stats = await request('/api/admin/stats');
    const summary = node('div', undefined, 'admin-metrics');
    for (const [title, value] of [['Барлық тапсырыс',stats.orders],['Жаңа тапсырыс',stats.new_orders||0],['Орындалған сатылым',money(stats.revenue||0)]]) {
      const card = node('article', undefined, 'surface');
      card.append(node('span',title),node('strong',String(value)));
      summary.append(card);
    }
    workspace.append(summary,node('h2','Танымал тауарлар және аз қалған қор'));
    const insights = node('div',undefined,'admin-insights');
    const popular = node('article',undefined,'surface');
    popular.append(node('h3','Танымал тауарлар'));
    for (const item of stats.popular) popular.append(node('p',item.name+' · '+item.quantity+' дана'));
    if (!stats.popular.length) popular.append(node('p','Әзірге сатылым жоқ.'));
    const low = node('article',undefined,'surface');
    low.append(node('h3','Қоры аз тауарлар'));
    for (const item of stats.low_stock) low.append(node('p',item.name+' · '+item.stock+' '+item.unit));
    if (!stats.low_stock.length) low.append(node('p','Қоры аз тауар жоқ.'));
    insights.append(popular,low);
    workspace.append(insights);
    const reviewPanel = node('section',undefined,'admin-section');
    reviewPanel.append(node('h2','Пікірлерді тексеру'));
    const reviews = await request('/api/admin/reviews');
    for (const review of reviews) {
      const item = node('article',undefined,'surface review-card');
      item.append(node('p',review.name+' · '+review.rating+'/5'),node('p',review.body));
      item.append(button(review.approved?'Жарияланды':'Жариялау',async()=>{
        await request('/api/admin/reviews/'+review.id+'?approved='+(!review.approved),'PATCH',{});
        await renderWorkspace(user);
      },review.approved?'quiet':'orange'));
      reviewPanel.append(item);
    }
    if (!reviews.length) reviewPanel.append(node('p','Жаңа пікір жоқ.'));
    workspace.append(reviewPanel);
    const promotionPanel = node('section',undefined,'admin-section');
    promotionPanel.append(node('h2','Промокодтар'));
    const promotionForm = node('form',undefined,'surface field-grid editor');
    addInput(promotionForm,'code','Промокод',{maxLength:30,pattern:'[A-Za-z0-9_-]+'});
    addInput(promotionForm,'percent','Жеңілдік, %',{type:'number',min:1,max:90,value:10});
    addInput(promotionForm,'minimum','Ең аз тапсырыс сомасы, ₸',{type:'number',min:0,value:0});
    addInput(promotionForm,'expires','Аяқталу күні',{type:'date'});
    submitForm(promotionForm,'Промокодты сақтау',async fields=>{
      await request('/api/admin/promotions','PUT',{code:fields.code,percent:Number(fields.percent),minimum:Number(fields.minimum),expires:Math.floor(new Date(fields.expires+'T23:59:59').getTime()/1000),active:true});
      await renderWorkspace(user);
    });
    promotionPanel.append(promotionForm);
    const promos = await request('/api/admin/promotions');
    for (const promo of promos) {
      const row=node('div',undefined,'address-row');
      row.append(node('p',promo.code+' · '+promo.percent+'% · '+new Date(promo.expires*1000).toLocaleDateString('kk-KZ')+(promo.active?' · белсенді':' · тоқтатылған')));
      row.append(button(promo.active?'Тоқтату':'Қайта қосу',async()=>{
        await request('/api/admin/promotions','PUT',{code:promo.code,percent:promo.percent,minimum:promo.minimum,expires:promo.expires,active:!promo.active});
        await renderWorkspace(user);
      }));
      promotionPanel.append(row);
    }
    workspace.append(promotionPanel);
    workspace.append(node('h2', 'Тауарлар'));
    const catalog = await request('/api/catalog');
    const refresh = () => renderWorkspace(user);
    workspace.append(productEditor(catalog.groups, null, refresh));
    for (const product of catalog.products) workspace.append(productEditor(catalog.groups, product, refresh));
  } else {
    const controls = node('section',undefined,'profile-tools');
    const favorites = node('article',undefined,'surface');
    favorites.append(node('h2','Таңдаулылар'));
    for (const id of await request('/api/saved/favorites')) {
      const product = window.marketProducts.find(item=>item.id===id);
      if (product) favorites.append(link(product.name+' · '+money(product.price),'product.html?id='+id));
    }
    if (!favorites.querySelector('a')) favorites.append(node('p','Таңдаулы тауар әзірге жоқ.'));
    controls.append(favorites);
    const addressCard = node('article',undefined,'surface');
    addressCard.append(node('h2','Сақталған мекенжайлар'));
    const addresses = await request('/api/saved/addresses');
    for (const address of addresses) {
      const row=node('div',undefined,'address-row');
      row.append(node('p',address.label+' · '+address.city+' · '+address.address+' · '+address.phone));
      row.append(button('Жеткізуді таңдау',()=>{localStorage.setItem('qmarket-city',address.city);location.href='catalog.html?checkout=1';},'quiet'));
      addressCard.append(row);
    }
    const addressForm = node('form',undefined,'field-grid editor');
    for (const [key,label] of [['label','Мекенжай атауы'],['customer','Алушы'],['city','Қала'],['address','Мекенжай'],['phone','Телефон']]) addInput(addressForm,key,label);
    submitForm(addressForm,'Мекенжайды сақтау',async fields=>{
      addresses.push({id:crypto.randomUUID(),...fields});
      await request('/api/saved/addresses','PUT',{data:addresses});
      await renderWorkspace(user);
    });
    addressCard.append(addressForm);
    controls.append(addressCard);
    const projectCard = node('article',undefined,'surface');
    projectCard.append(node('h2','Жобаның сметалары'));
    const projects = await request('/api/saved/projects');
    for (const project of projects) {
      const rows = Object.entries(project.items).map(([id,count])=>{const p=window.marketProducts.find(item=>item.id===Number(id));return p?(p.name+' × '+count+' · '+money(p.price*count)):'';}).filter(Boolean);
      const total=Object.entries(project.items).reduce((sum,[id,count])=>sum+(window.marketProducts.find(p=>p.id===Number(id))?.price||0)*count,0);
      const totalNode=node('p',project.name+' · '+money(total));projectCard.append(totalNode);
      projectCard.append(node('p',rows.join(' · ')));
      projectCard.append(button('PDF ретінде сақтау',()=>downloadProject(project,[...rows,'Жалпы сома: '+money(total)])));
    }
    if (!projects.length) projectCard.append(node('p','Сақталған смета жоқ.'));
    if(projects.length){
      const selectProject=node('select');
      selectProject.add(new Option('Сметаны таңдаңыз',''));
      projects.forEach((project,index)=>selectProject.add(new Option(project.name,String(index))));
      const addProject=button('Сметаны себетке қосу',async()=>{
        const project=projects[Number(selectProject.value)];
        if(!project)return;
        for(const [id,count] of Object.entries(project.items))await fetch('api/catalog').then(response=>response.json()).then(data=>{
          const product=data.products.find(item=>item.id===Number(id));
          if(!product)return;
          const cart=JSON.parse(localStorage.getItem('qmarket-cart-v1')||'{}');
          cart[id]=Math.min(product.stock,(cart[id]||0)+count);
          localStorage.setItem('qmarket-cart-v1',JSON.stringify(cart));
        });
        notice.textContent='Жобаның тауарлары себетке қосылды.';
      },'orange');
      const projectActions=node('div',undefined,'cart-actions');
      projectActions.append(selectProject,addProject);projectCard.append(projectActions);
    }
    const saveProject = node('form',undefined,'field-grid editor');
    addInput(saveProject,'name','Смета атауы');
    const chooser = node('div',undefined,'project-chooser');
    for (const product of window.marketProducts) {
      const label=node('label',product.name+' · '+money(product.price));
      const check=node('input');check.type='checkbox';check.value=product.id;label.prepend(check);
      const quantity=node('input');quantity.type='number';quantity.min='1';quantity.max='100000';quantity.value='1';quantity.setAttribute('aria-label',product.name+' саны');
      label.append(quantity);chooser.append(label);
    }
    saveProject.append(chooser);
    submitForm(saveProject,'Сметаны сақтау',async fields=>{
      const items={};for(const row of chooser.querySelectorAll('label')){const check=row.querySelector('[type=checkbox]');if(check.checked)items[check.value]=Number(row.querySelector('[type=number]').value);}
      projects.push({id:crypto.randomUUID(),name:fields.name,items});
      await request('/api/saved/projects','PUT',{data:projects});
      await renderWorkspace(user);
    });
    projectCard.append(saveProject);
    controls.append(projectCard);
    content.append(controls);
    let old = [];
    try { old = JSON.parse(localStorage.getItem('qmarket-orders-v1') || '[]'); } catch { /* Ignore stale browser data. */ }
    if (old.length) {
      content.append(node('h2', 'Осы браузердегі демо тапсырыстар'));
      for (const order of old) {
        const items = order.items || order.rows.map(row => ({...row,
          name: window.marketProducts.find(product => product.id === row.id)?.name || String(row.id), unit: ''}));
        content.append(orderCard({...order, number: order.id, placed: order.time / 1000,
          subtotal: order.total - order.shipping, status: 'new', customer: order.customer || '—',
          phone: order.phone || '—', address: order.address || '', items}, false));
      }
    }
  }
}

function downloadProject(project, rows) {
  const printWindow=window.open('','_blank');
  if(!printWindow){notice.textContent='PDF сақтау үшін қалқымалы терезеге рұқсат беріңіз.';return;}
  const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const html='<!doctype html><html lang="kk"><meta charset="utf-8"><title>'+escape(project.name)+'</title><style>body{font:16px Arial,sans-serif;color:#20251f;max-width:760px;margin:48px auto;padding:0 24px}h1{font-size:26px}li{padding:8px 0;border-bottom:1px solid #ddd}@media print{body{margin:18mm auto}}</style><h1>'+escape(project.name)+'</h1><ol>'+rows.map(row=>'<li>'+escape(row)+'</li>').join('')+'</ol><p>Qurylys Market · '+new Date().toLocaleDateString('kk-KZ')+'</p></html>';
  printWindow.document.write(html);
  printWindow.document.close();
  setTimeout(()=>printWindow.print(),250);
}

async function start() {
  try { await renderWorkspace(await request('/api/me')); }
  catch (error) {
    if (error.status === 401) authForm();
    else {
      notice.textContent = error.message;
      if (!adminView) {
        try {
          const orders = JSON.parse(localStorage.getItem('qmarket-orders-v1') || '[]');
          for (const order of orders) {
            const items = order.items || order.rows.map(row => ({...row, name: window.marketProducts.find(product => product.id === row.id)?.name || String(row.id), unit: ''}));
            workspace.append(orderCard({...order, number: order.id, placed: order.time / 1000,
              subtotal: order.total - order.shipping, status: 'new', customer: '—', phone: '—',
              address: order.method === 'delivery' ? '—' : '', items}, false));
          }
        } catch { /* Ignore unavailable browser-local history. */ }
      }
    }
  }
}
start();
