const $ = (s) => document.querySelector(s);
const RECENT_MS = 48 * 3600 * 1000;   // "recent" = last two days
const MIN_FEATURED = 3;               // always feature at least this many per paper
const LATEST_SHOWN = 12;

const state = { sources: [], digests: new Map(), loading: new Set(), selected: '', lang: '', expanded: new Set(), latestAll: false };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ts = (a) => (a.date ? new Date(a.date).getTime() : 0);
const isRecent = (a) => a.date && Date.now() - ts(a) <= RECENT_MS;

function ago(iso) {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.round(m / 60)} h`;
  if (m < 2880) return 'yesterday';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const matches = (a, q) => !q || (a.title + ' ' + a.summary).toLowerCase().includes(q);
const byNewest = (a, b) => ts(b) - ts(a);

function artHtml(a, s, cls = '', showSrc = false) {
  return `<button class="art ${cls}" data-url="${esc(a.link)}">
    <span class="t">${isRecent(a) && !cls.includes('old') ? '<i class="new"></i>' : ''}${esc(a.title)}</span>
    <span class="m">${showSrc ? `<span class="src">${esc(s.name)}</span> · ` : ''}${ago(a.date)}</span>
    ${a.summary ? `<span class="s">${esc(a.summary)}</span>` : ''}</button>`;
}

function renderIndex(q) {
  const tabs = [`<button class="tab ${!state.selected ? 'on' : ''}" data-id="">All</button>`];
  for (const s of state.sources) {
    if (state.lang && s.lang !== state.lang) continue;
    const d = state.digests.get(s.id);
    const n = d && !d.error ? d.articles.filter(isRecent).length : 0;
    tabs.push(`<button class="tab ${state.selected === s.id ? 'on' : ''} ${d?.error ? 'bad' : ''}" data-id="${s.id}" title="${esc(d?.error || '')}">${esc(s.name)}${n ? `<sup>${n}</sup>` : ''}</button>`);
  }
  $('#index').innerHTML = tabs.join('');
}

function renderLatest(list, q) {
  const all = [];
  for (const s of list) {
    const d = state.digests.get(s.id);
    if (d && !d.error) d.articles.filter((a) => isRecent(a) && matches(a, q)).forEach((a) => all.push({ a, s }));
  }
  all.sort((x, y) => byNewest(x.a, y.a));
  const show = state.selected ? false : all.length > 0;
  $('#latest-box').hidden = !show;
  if (!show) return;
  const cut = state.latestAll ? all : all.slice(0, LATEST_SHOWN);
  $('#latest').innerHTML = cut.map(({ a, s }, i) => artHtml(a, s, i === 0 ? 'hero' : '', true)).join('');
  const more = $('#latest-more');
  more.hidden = all.length <= LATEST_SHOWN;
  more.textContent = state.latestAll ? 'Show fewer' : `Show all ${all.length}`;
}

function renderSection(s, q) {
  const d = state.digests.get(s.id);
  let html = `<section id="p-${s.id}"><div class="sec-title"><h2>${esc(s.name)}</h2><small>${d && !d.error ? d.articles.length + ' articles' : ''}</small>
    <button class="x" data-remove="${s.id}" title="Remove source">✕</button></div>`;
  if (!d) html += '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  else if (d.error) html += `<p class="err">Could not load this feed (${esc(d.error)}). <button data-retry="${s.id}">Retry</button></p>`;
  else {
    const arts = d.articles.filter((a) => matches(a, q)).sort(byNewest);
    if (!arts.length) return q ? '' : html + '<p class="empty">No articles.</p></section>';
    // Featured: everything from the last 48 h, and never fewer than MIN_FEATURED
    let cut = arts.findIndex((a) => !isRecent(a));
    if (cut === -1) cut = arts.length;
    cut = Math.max(cut, Math.min(MIN_FEATURED, arts.length));
    const featured = arts.slice(0, cut), older = arts.slice(cut);
    const open = state.expanded.has(s.id) || !!q;
    html += featured.map((a, i) => artHtml(a, s, i === 0 ? 'hero' : '')).join('');
    if (older.length) {
      if (open) html += older.map((a) => artHtml(a, s, 'old')).join('');
      if (!q) html += `<button class="more" data-toggle="${s.id}">${open ? 'Show fewer' : `Earlier · ${older.length}`}</button>`;
    }
  }
  return html + '</section>';
}

function render() {
  const q = $('#search').value.trim().toLowerCase();
  const list = state.sources.filter((s) => (!state.selected || s.id === state.selected) && (!state.lang || s.lang === state.lang));
  renderIndex(q);
  renderLatest(list, q);
  const html = list.map((s) => renderSection(s, q)).join('');
  $('#content').innerHTML = html || '<p class="empty">Nothing to show.</p>';
}

async function refresh(id) {
  state.sources.filter((s) => !id || s.id === id).forEach((s) => state.loading.add(s.id));
  $('#refresh').classList.add('spin');
  render();
  await (id ? window.api.fetchOne(id) : window.api.fetchAll());
}

async function reloadSources(list) {
  state.sources = list ?? (await window.api.sources());
  for (const k of [...state.digests.keys()]) if (!state.sources.some((s) => s.id === k)) state.digests.delete(k);
  if (state.selected && !state.sources.some((s) => s.id === state.selected)) state.selected = '';
}

window.api.onResult((r) => {
  state.loading.delete(r.source.id);
  state.digests.set(r.source.id, r);
  if (!state.loading.size) $('#refresh').classList.remove('spin');
  render();
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-url],[data-id],[data-remove],[data-retry],[data-toggle],[data-lang]');
  if (!t) return;
  if (t.dataset.url) return window.api.open(t.dataset.url);
  if (t.dataset.retry) return refresh(t.dataset.retry);
  if (t.dataset.toggle) { const id = t.dataset.toggle; state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id); return render(); }
  if (t.dataset.lang !== undefined) {
    state.lang = t.dataset.lang;
    document.querySelectorAll('#langs button').forEach((b) => b.classList.toggle('on', b === t));
    return render();
  }
  if (t.dataset.remove) {
    const s = state.sources.find((x) => x.id === t.dataset.remove);
    if (confirm(`Remove "${s.name}"?`)) { await reloadSources(await window.api.removeSource(s.id)); render(); }
    return;
  }
  if (t.dataset.id !== undefined) { state.selected = t.dataset.id; render(); window.scrollTo(0, 0); }
});

$('#latest-more').addEventListener('click', () => { state.latestAll = !state.latestAll; render(); });
$('#search').addEventListener('input', render);
$('#refresh').addEventListener('click', () => refresh());
$('#reset-btn').addEventListener('click', async () => {
  if (!confirm('Restore the default newspaper list and remove custom sources?')) return;
  await reloadSources(await window.api.resetSources());
  await refresh();
});
$('#add-btn').addEventListener('click', () => { $('#add-err').textContent = ''; $('#add-form').reset(); $('#dlg').showModal(); });
$('#add-form').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'ok') return;
  e.preventDefault();
  const f = new FormData($('#add-form'));
  try {
    await reloadSources(await window.api.addSource({ name: f.get('name').trim(), url: f.get('url').trim(), lang: f.get('lang') }));
    $('#dlg').close();
    await refresh(state.sources[state.sources.length - 1].id);
  } catch (err) { $('#add-err').textContent = err.message.replace(/^.*Error: /, ''); }
});

$('#today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
(async () => {
  await reloadSources(); render(); await refresh();
  setInterval(() => refresh(), 15 * 60 * 1000);   // auto-refresh
  setInterval(render, 60 * 1000);                  // keep "x min ago" labels fresh
})();
