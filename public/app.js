const $ = id => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';
const compact = window.matchMedia('(max-width: 850px)');

function el(tag, name, text) {
  const node = document.createElement(tag);
  if (name) node.className = name;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgElement(tag, attributes) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function icon(id) {
  const svg = svgElement('svg', { 'aria-hidden': 'true' });
  svg.append(svgElement('use', { href: '#' + id }));
  return svg;
}

function button(label, action, symbol, name) {
  const node = el('button', name);
  if (symbol) node.append(icon(symbol));
  if (label) node.append(label);
  node.onclick = action;
  return node;
}

let toastTimeout;
function notify(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { $('toast').hidden = true; }, 2600);
}

function copyButton(value, label) {
  const copy = button('', async () => {
    try {
      await navigator.clipboard.writeText(value);
      notify('Скопировано');
    } catch { notify('Браузер запретил копирование'); }
  }, 'copy', 'icon');
  copy.title = label;
  copy.setAttribute('aria-label', label);
  return copy;
}

for (const host of document.querySelectorAll('.host')) host.textContent = location.host;
for (let i = 0; i < 38; i++) {
  $('lines').append(svgElement('use', {
    href: '#wave', transform: 'translate(0 ' + (i * 3.5) + ') rotate(' + (-i * 0.26) + ' 130 120)',
    opacity: 1 - i * .021,
  }));
}
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('theme').replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
}
setTheme(localStorage.getItem('theme') || 'light');
$('theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  localStorage.setItem('theme', theme);
};

const dateFormat = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function time(record) { return timeFormat.format(new Date(record.receivedAt)); }
function size(bytes) {
  if (bytes < 1024) return bytes + ' Б';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' КиБ';
  return (bytes / 1048576).toFixed(1) + ' МиБ';
}
function badge(record) { return el('span', 'badge ' + record.method, record.method); }
function path(record) { return record.url.split('?')[0]; }
function fullUrl(record) {
  if (/^https?:\/\//i.test(record.url)) return record.url;
  const scheme = record.headers['x-forwarded-proto'] === 'https' ? 'https:' : location.protocol;
  return scheme + '//' + (record.headers.host || location.host) + record.url;
}
function mime(record) { return record.headers['content-type']?.split(';')[0].trim().toLowerCase(); }
function pairs(data) {
  return Object.entries(data).flatMap(([name, value]) => [value].flat().map(item => [name, item]));
}
function table(entries, empty) {
  if (!entries.length) return el('p', 'note', empty);
  const list = el('dl');
  let offset = 0;
  const more = button('Показать ещё', appendRows, null, 'more');
  function appendRows() {
    for (const [key, value] of entries.slice(offset, offset + 100)) {
      const row = el('div');
      row.append(el('dt', '', key || '(без имени)'), el('dd', value === '' ? 'note' : '', value === '' ? '(пусто)' : value));
      list.append(row);
    }
    offset += 100;
    more.hidden = offset >= entries.length;
  }
  appendRows();
  if (more.hidden) return list;
  const wrapper = el('div');
  wrapper.append(list, more);
  return wrapper;
}
function group(title, symbol, data, label, copy) {
  const section = el('section', 'group');
  const heading = el('h3');
  heading.append(icon(symbol), title);
  if (label !== undefined) heading.append(el('span', 'type', label));
  if (copy !== undefined) heading.append(copyButton(copy, 'Скопировать ' + title.toLowerCase()));
  section.append(heading, data);
  return section;
}

// Use the original tokens, including duplicate keys and numbers outside JS precision.
function jsonCode(text) {
  if (text.length > 150000) return el('pre', 'code', text);
  const node = el('pre', 'code');
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[^\s",:\[\]{}]+|[,\[\]{}:]/g);
  if (tokens.length > 6000) return el('pre', 'code', text);
  let depth = 0;
  const line = () => '\n' + '  '.repeat(Math.min(24, depth));
  tokens.forEach((token, i) => {
    const next = tokens[i + 1];
    if (token === '{' || token === '[') {
      depth++;
      node.append(token + (next === '}' || next === ']' ? '' : line()));
    } else if (token === '}' || token === ']') {
      depth--;
      node.append((tokens[i - 1] === '{' || tokens[i - 1] === '[' ? '' : line()) + token);
    } else if (token === ',') node.append(',' + line());
    else if (token === ':') node.append(': ');
    else {
      const cls = next === ':' ? 'key' : token.startsWith('"') ? 'string'
        : /^[-0-9]/.test(token) ? 'number' : 'literal';
      node.append(el('span', cls, token));
    }
  });
  return node;
}

function bodyGroup(record) {
  if (record.receivedBytes === 0) return group('Тело запроса', 'braces', el('p', 'note', 'Тело отсутствует'));
  const { body, bodyEncoding } = record;
  const type = mime(record);
  const binary = bodyEncoding === 'base64';
  const display = (node, title) => group('Тело запроса', 'braces', node, title, body);
  if (type === 'multipart/form-data') {
    const holder = el('div');
    const data = binary ? Uint8Array.from(atob(body), c => c.charCodeAt(0)) : body;
    new Response(data, { headers: { 'Content-Type': record.headers['content-type'] } }).formData()
      .then(form => {
        const fields = [...form].map(([key, item]) => [key, typeof item === 'string' ? item
          : item.name + ' · ' + (item.type || 'файл') + ' · ' + size(item.size)]);
        holder.replaceChildren(table(fields, 'Нет полей'));
      }).catch(() => holder.replaceChildren(el('pre', 'code', body)));
    return display(holder, 'Multipart');
  }
  if (binary) return display(el('pre', 'code', body), 'Base64');
  if (type === 'application/x-www-form-urlencoded') {
    const form = new URLSearchParams(body);
    return display(table([...form], 'Нет полей'), 'Форма · ' + form.size);
  }
  try {
    JSON.parse(body);
    return display(jsonCode(body), 'JSON');
  } catch {
    return display(el('pre', 'code', body), type || 'Текст');
  }
}

function empty(symbol, title, description) {
  const block = el('div', 'empty');
  const box = el('i');
  box.append(icon(symbol));
  block.append(box, el('h2', '', title), el('p', '', description));
  return block;
}

let tab = 'Обзор';
function renderDetails(record) {
  const root = $('details');
  if (!record) {
    root.replaceChildren(empty('braces', 'Детали запроса', 'Здесь появятся параметры URL, тело и заголовки выбранного запроса.'));
    return;
  }
  const link = fullUrl(record);
  const params = [...new URL(record.url, location.origin).searchParams];
  const headers = pairs(record.headers);
  const summary = el('div', 'summary');
  const heading = el('div', 'heading');
  heading.append(badge(record), el('h2', '', path(record)), copyButton(link, 'Скопировать URL'));
  const meta = el('div', 'meta');
  const date = dateFormat.format(new Date(record.receivedAt));
  for (const [symbol, text] of [['clock', date + ' · ' + time(record)], ['globe', record.clientIp], ['box', size(record.receivedBytes)]]) {
    const item = el('span');
    item.append(icon(symbol), text);
    meta.append(item);
  }
  summary.append(heading, el('div', 'url', link), meta);
  const tabs = el('div', 'tabs');
  const content = el('div', 'content');
  function show(name) {
    tab = name;
    for (const node of tabs.children) node.setAttribute('aria-pressed', node.dataset.tab === tab);
    content.replaceChildren();
    content.scrollTop = 0;
    if (tab === 'Обзор' || tab === 'Параметры') {
      content.append(group('Параметры URL', 'sliders', table(params, 'Параметров нет'), params.length));
    }
    if (tab === 'Обзор' || tab === 'Тело') content.append(bodyGroup(record));
    if (tab === 'Обзор' || tab === 'Заголовки') {
      content.append(group('Заголовки', 'stack', table(headers, 'Заголовков нет'), headers.length));
    }
    if (tab === 'Обзор') {
      content.append(group('Сведения о запросе', 'globe', table([
        ['ID', record.id], ['Время UTC', record.receivedAt], ['IP отправителя', record.clientIp],
        ['IP соединения', record.peerIp], ['Размер тела', record.receivedBytes + ' Б'], ['Кодировка', record.bodyEncoding],
      ])));
    }
    if (tab === 'Исходник') {
      const raw = [record.method + ' ' + record.url, ...headers.map(([k, v]) => k + ': ' + v), '', record.body].join('\n');
      content.append(group('Запрос', 'braces', el('pre', 'code', raw), record.bodyEncoding, raw));
    }
  }
  for (const [name, count] of [['Обзор'], ['Параметры', params.length], ['Тело'], ['Заголовки', headers.length], ['Исходник']]) {
    const node = button(name, () => show(name));
    node.dataset.tab = name;
    if (count !== undefined) node.append(el('span', 'num', count));
    tabs.append(node);
  }
  root.replaceChildren(summary, tabs, content);
  show(tab);
}

let recent = [];
let paused = null;
let method = 'all';
let filtered = [];
let selected;
let pinned = false;
let live = false;
let source;
let retry;
let frame;
const searchable = new WeakMap();

function drawChart() {
  const values = Array(60).fill(0);
  const now = Math.floor((paused?.time || Date.now()) / 1000);
  for (const record of paused?.list || recent) {
    const age = now - Math.floor(record.arrived / 1000);
    if (age >= 0 && age < 60) values[59 - age]++;
  }
  const max = Math.max(...values, 1);
  $('chart').replaceChildren(...values.map((amount, index) => {
    const height = amount ? 6 + 36 * amount / max : 3;
    const rect = svgElement('rect', {
      x: index * 10, y: 42 - height, width: 7, height, rx: 2, class: amount ? 'bar' : 'base',
    });
    const title = svgElement('title', {});
    title.textContent = (59 - index) + ' сек. назад · ' + amount;
    rect.append(title);
    return rect;
  }));
}
setInterval(() => { if (!document.hidden && !paused && !$('dashboard').hidden) drawChart(); }, 1000);

function select(record) {
  pinned = true;
  selected = record;
  for (const row of $('list').children) row.setAttribute('aria-current', row.dataset.id === record.id);
  renderDetails(record);
  if (compact.matches) {
    document.body.classList.add('inspecting');
    $('return').focus();
  }
}

$('details').addEventListener('pointerdown', () => { pinned = true; });
$('details').addEventListener('focusin', () => { pinned = true; });
$('details').addEventListener('wheel', () => { pinned = true; }, { passive: true });

function goBack() {
  document.body.classList.remove('inspecting');
  $('list').querySelector('[aria-current=true]')?.focus({ preventScroll: true });
}
$('return').onclick = goBack;
compact.onchange = goBack;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.body.classList.contains('inspecting')) goBack();
});

function requestRow(record) {
  const row = button('', () => select(record), null, 'row');
  row.setAttribute('aria-current', selected?.id === record.id);
  row.dataset.id = record.id;
  row.title = record.url;
  const desc = el('span', 'desc');
  const label = record.clientIp + '  ·  ' + size(record.receivedBytes);
  desc.append(el('b', '', record.url), el('small', '', label));
  const when = el('time', '', time(record));
  when.dateTime = record.receivedAt;
  row.append(badge(record), desc, when, icon('chevron'));
  return row;
}

function update(reset = false) {
  const list = paused?.list || recent;
  const getCount = list.filter(record => record.method === 'GET').length;
  $('total').textContent = list.length;
  $('gets').textContent = getCount;
  $('posts').textContent = list.length - getCount;
  drawChart();
  for (const node of document.querySelectorAll('[data-method]')) {
    node.setAttribute('aria-pressed', node.dataset.method === method);
  }
  const query = $('search').value.trim().toLowerCase();
  filtered = list.filter(record => {
    if (method !== 'all' && record.method !== method) return false;
    if (!query) return true;
    if (!searchable.has(record)) searchable.set(record, JSON.stringify(record).toLowerCase());
    return searchable.get(record).includes(query);
  });
  const feed = $('list');
  const anchor = !reset && feed.scrollTop > 0 && feed.firstElementChild;
  const first = anchor && filtered.findIndex(r => r.id === anchor.dataset.id);
  const scroll = reset ? 0 : feed.scrollTop + (first > 0 ? first * anchor.offsetHeight : 0);
  if (reset || !filtered.some(r => r.id === selected?.id)) pinned = false;
  if (reset || (!pinned && selected !== filtered[0]) || !selected) {
    selected = filtered[0];
    renderDetails(selected);
  }
  if (filtered.length) {
    // Keep existing buttons in place while new records arrive, including the focused row.
    const ids = new Set(filtered.map(record => record.id));
    for (const child of [...feed.children]) {
      if (!ids.has(child.dataset.id)) child.remove();
    }
    let node = feed.firstElementChild;
    for (const record of filtered) {
      if (node?.dataset.id === record.id) {
        node.setAttribute('aria-current', selected?.id === record.id);
        node = node.nextElementSibling;
      } else {
        feed.insertBefore(requestRow(record), node);
      }
    }
    feed.scrollTop = scroll;
  } else if (list.length) {
    const block = empty('search-icon', 'Ничего не найдено', 'Измените поисковый запрос или метод.');
    block.append(button('Сбросить фильтры', clearFilters));
    feed.replaceChildren(block);
  } else {
    feed.replaceChildren(empty('pulse', paused ? 'Лента приостановлена' : 'Ожидание запросов',
      paused ? 'Нажмите «Продолжить», чтобы увидеть новые запросы.' : 'Отправьте GET или POST на сервер или попробуйте тестовый запрос.'));
  }
  $('shown').textContent = 'Показано ' + filtered.length + ' из ' + list.length;
  $('export').disabled = filtered.length === 0;
}

function clearFilters() {
  method = 'all';
  $('search').value = '';
  update(true);
}
for (const node of document.querySelectorAll('[data-method]')) {
  node.onclick = () => { method = node.dataset.method; update(true); };
}
$('search').oninput = () => update(true);

function status() {
  $('status').className = !live ? '' : paused ? 'paused' : 'live';
  $('status').textContent = !live ? 'Подключение…' : paused ? 'На паузе' : 'В эфире';
  const label = paused ? 'Продолжить' : 'Пауза';
  $('pause').replaceChildren(icon(paused ? 'play' : 'pause-icon'), label);
  $('pause').title = label;
  $('pause').setAttribute('aria-label', label);
  $('test').disabled = !live || Boolean(paused);
}
$('pause').onclick = () => {
  paused = paused ? null : { list: recent.slice(), time: Date.now() };
  status();
  update();
};

$('export').onclick = () => {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json' }));
  link.download = 'requests-' + new Date().toISOString().replaceAll(':', '-') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};

const examples = {
  GET: { path: '/save?message=hello&tag=one&tag=two' },
  POST: { path: '/webhook?source=test', body: JSON.stringify({ message: 'Привет!', order: { id: 123, paid: true } }, null, 2) },
};
let demo;
function showExample(name) {
  demo = name;
  for (const item of document.querySelectorAll('[data-demo]')) item.setAttribute('aria-pressed', item.dataset.demo === name);
  const { path, body } = examples[name];
  $('example').textContent = name + ' ' + path + (body ? '\n\n' + body : '');
}
$('test').onclick = () => {
  showExample(method === 'GET' ? 'GET' : 'POST');
  $('sample').showModal();
};
for (const item of document.querySelectorAll('[data-demo]')) item.onclick = () => showExample(item.dataset.demo);
$('send-test').onclick = async () => {
  const { path, body } = examples[demo];
  $('sample').close();
  try {
    const response = await fetch(path, {
      method: demo, body, credentials: 'omit', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
    });
    if (!response.ok) throw Error();
    const result = await response.json();
    tab = 'Обзор';
    clearFilters();
    const record = recent.find(r => r.id === result.requestId);
    if (record) select(record);
    notify('Запрос сохранён');
  } catch { notify('Не удалось отправить запрос'); }
};

function remember(record) {
  Object.defineProperty(record, 'arrived', { value: Date.parse(record.receivedAt) });
  return record;
}

function login(message = '') {
  clearTimeout(retry);
  cancelAnimationFrame(frame);
  frame = null;
  source?.close();
  source = null;
  live = false;
  recent = [];
  paused = null;
  selected = undefined;
  tab = 'Обзор';
  $('sample').close();
  document.body.classList.remove('inspecting');
  $('dashboard').hidden = true;
  $('login').hidden = false;
  $('error').textContent = message;
  clearFilters();
  $('password').type = 'password';
  $('password').value = '';
  $('password').focus();
}

async function connect() {
  clearTimeout(retry);
  try {
    const response = await fetch('/monitor/session', { cache: 'no-store' });
    if (response.status === 401) return login();
    if (!response.ok) throw Error();
  } catch {
    if ($('dashboard').hidden) login('Сервер недоступен. Повторите вход.');
    else retry = setTimeout(connect, 3000);
    return;
  }
  $('login').hidden = true;
  $('dashboard').hidden = false;
  status();
  source?.close();
  const stream = new EventSource('/monitor/events');
  source = stream;
  stream.addEventListener('snapshot', event => {
    recent = JSON.parse(event.data).map(remember);
    live = true;
    status();
    update();
  });
  stream.addEventListener('request', event => {
    const { record, count } = JSON.parse(event.data);
    recent.unshift(remember(record));
    recent.length = Math.min(count, recent.length);
    if (!paused && !frame) frame = requestAnimationFrame(() => { frame = null; update(); });
  });
  stream.onerror = () => {
    stream.close();
    if (stream !== source) return;
    live = false;
    status();
    retry = setTimeout(connect, 2000);
  };
}

$('credentials').onsubmit = async event => {
  event.preventDefault();
  const password = $('password');
  const submit = $('credentials').querySelector('.primary');
  submit.disabled = true;
  $('error').textContent = '';
  try {
    const token = btoa(String.fromCharCode(...new TextEncoder().encode(password.value)));
    const response = await fetch('/monitor/session', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    password.value = '';
    if (response.status === 401) return login('Неверный пароль');
    if (response.status === 429) return login('Повторите вход через минуту');
    if (!response.ok) throw Error();
    await connect();
  } catch { login('Не удалось войти. Проверьте соединение.'); }
  finally { submit.disabled = false; }
};
$('reveal').onclick = () => {
  const visible = $('password').type === 'text';
  $('password').type = visible ? 'password' : 'text';
  $('reveal').setAttribute('aria-label', visible ? 'Показать пароль' : 'Скрыть пароль');
};
$('logout').onclick = async () => {
  try {
    const response = await fetch('/monitor/session', { method: 'DELETE' });
    if (!response.ok) throw Error();
    login();
  } catch { notify('Сервер недоступен. Повторите выход.'); }
};
connect();
