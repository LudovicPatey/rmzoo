import { buildZoo, orderView, RULES, CLASS_NAMES, questionStatus } from './engine.js';
// formula classes (data/classes.yaml): KaTeX notation, linked to their definition on the About page
const classOf = (id) => (Z.raw.classes || []).find((c) => c.id === id);
const classHtml = (id) => {
  const c = classOf(id);
  if (!c) return esc(CLASS_NAMES[id] || id);
  return `<a class="cls" href="#/about?class=${id}" title="${esc(c.name || '')}${c.aliases ? ` (also written ${esc(c.aliases.join(', '))})` : ''}">${tex(c.notation)}</a>`;
};
import { layered, verticalSpline } from './layout.js';
import { fillBases, resultBases } from './bases.js';
import { bibtex } from './bibtex.js';
import { surname, fullName } from './names.js';
import { relatedIndex, relatedStatements } from './related.js';
import { queryIndex, tokenize, interpret, answer, complete, redText, stmtText, sentenceReading } from './query.js';
import { createCommunity } from './community.js';
import { personBadges, personCredits } from './badges.js';
import { KINDS, STATUS_NAMES, reviewStatus, itemResults, resultKey } from './review.js';
import { proofDocHtml, proofSize } from './proofdoc.js';
import { parseWatch, describeWatch, watchItems, newKeys, addFilter, markSeen, removeFilter, completeWatch } from './watch.js';

// ============================================================================
// helpers
// ============================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const texCache = new Map();
function tex(src) {
  if (texCache.has(src)) return texCache.get(src);
  let out;
  try { out = window.katex.renderToString(src, { throwOnError: false }); } catch { out = esc(src); }
  texCache.set(src, out);
  return out;
}
// Escape text and render $...$ as inline math.
const rich = (text) => String(text ?? '').split(/(\$[^$]+\$)/g)
  .map((p) => (p.length > 1 && p.startsWith('$') && p.endsWith('$') ? tex(p.slice(1, -1)) : esc(p))).join('');
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const plain = (label) => label
  .replace(/\\(lim|min|max|log)\b/g, '$1')
  .replace(/\\text\{([^}]*)\}/g, '$1').replace(/\\(mathsf|mathrm|mathbf)\{([^}]*)\}/g, '$2')
  .replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}^_\s]/g, '');

// ============================================================================
// state
// ============================================================================
let Z; // the zoo (engine output)
let C; // endorsements and comments (community.js)
const resultIdx = new Map(); // result key → index in Z.raw.results
const state = {
  sel: store.get('rmzoo.sel', ['rca0', 'wkl', 'aca', 'rt22', 'srt22', 'coh']),
  r: store.get('rmzoo.r', 'rca0'),
  sep: store.get('rmzoo.sep', true),
  open: store.get('rmzoo.open', false),
  bases: store.get('rmzoo.bases', null), // the selected bases (data/bases.yaml); null: the main ones (set at load)
};
const saveState = () => {
  store.set('rmzoo.sel', state.sel); store.set('rmzoo.r', state.r);
  store.set('rmzoo.sep', state.sep); store.set('rmzoo.open', state.open);
  store.set('rmzoo.bases', state.bases);
};

// ---- bases (data/bases.yaml, docs/DESIGN.md "Bases") ---------------------------------
// The reader selects bases in the diagram of bases (front page, "Base" in the header);
// the frameworks of data/modes.yaml are presets. The viewer then keeps the statements,
// reductions and results of the selected bases. The inference always uses all results.
let BASES = []; // fillBases(data/bases.yaml), at load
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const mainBases = () => BASES.filter((b) => b.main).map((b) => b.id);
let modeCache;
// the selection as a lens: null when every base is selected (nothing filtered)
const MODE = () => {
  const key = state.bases.join(',');
  if (modeCache?.key === key) return modeCache.m;
  const sel = BASES.filter((b) => state.bases.includes(b.id));
  let m = null;
  if (sel.length && sel.length < BASES.length) {
    const preset = (Z.raw.modes || []).find((x) => sameSet(x.bases, state.bases));
    const reds = [...new Set(sel.map((b) => b.reduction))];
    m = { id: preset?.id || '', preset, bases: sel.map((b) => b.id), reductions: reds,
      name: preset?.name || (sameSet(state.bases, mainBases()) ? 'the main bases' : sel.map((b) => b.short).join(', ')),
      description: preset?.description || '',
      default: preset?.default || (reds.includes('rca0') ? 'rca0' : reds[0]),
      properties: [...new Set(sel.flatMap((b) => b.properties))], conservation: sel.some((b) => b.conservation) };
  }
  modeCache = { key, m };
  return m;
};
const inMode = (i) => !MODE() || (S(i)._bases || []).some((b) => MODE().bases.includes(b));
const rInMode = (r) => !MODE() || MODE().reductions.includes(Z.R[r].id);
// property groups (data/properties.yaml `group`), in the order of the properties tab
const PGROUPS = [['computability', 'Computability-theoretic properties'], ['proof', 'Proof-theoretic properties'], ['weihrauch', 'Weihrauch properties']];
const groupShown = (g) => { const m = MODE(); return !m || m.properties === true || (Array.isArray(m.properties) && m.properties.includes(g)); };
const propShown = (pi) => groupShown(Z.raw.properties[pi].group);
const stmtOrder = (id) => { const i = idx(id); return i === undefined ? 2 : S(i).order || 2; };
const resBases = (res) => (res._b ||= resultBases(res, BASES, stmtOrder, (p) => Z.raw.properties[Z.pidx.get(p)]?.group));
const resInMode = (res) => !MODE() || resBases(res).some((b) => MODE().bases.includes(b));
// a question's comparisons (its own, or those of its sub-questions) and its text
const qFormal = (q) => (q.parts?.length ? q.parts.flatMap((p) => p.formal || []) : q.formal || []);
const qText = (q) => [q.question, ...(q.parts || []).map((p) => p.question)].filter(Boolean).join(' ');
// a question belongs to the mode when one of its formal parts does, or (without
// formal parts) when one of its statements does
const qInMode = (q) => !MODE() || (qFormal(q).length ? qFormal(q).some((f) => MODE().reductions.includes(f.over))
  : (q.statements || []).some((id) => idx(id) !== undefined && inMode(idx(id))));
// select bases without redrawing the page (the router draws it)
function setBasesQuiet(list) {
  state.bases = BASES.map((b) => b.id).filter((id) => list.includes(id));
  if (!state.bases.length) state.bases = mainBases();
  const m = MODE();
  if (m && !m.reductions.includes(state.r)) state.r = m.default;
  saveState();
  renderModeSwitch();
}
function setBases(list) {
  setBasesQuiet(list);
  const y = window.scrollY;
  route();
  window.scrollTo(0, y);
}
const setMode = (id) => setBases(id ? Z.raw.modes.find((m) => m.id === id)?.bases || mainBases() : BASES.map((b) => b.id));

// the diagram of bases: the reductions ordered by "finer than" (finer above), RCA₀^ω beside RCA₀
let basesGeom;
function basesLayout() {
  if (basesGeom) return basesGeom;
  const at = new Map(BASES.map((b, i) => [b.id, i]));
  const primary = new Map(BASES.filter((b) => !b.beside).map((b) => [b.reduction, at.get(b.id)]));
  const nodes = BASES.map((b) => ({ w: Math.max(40, b.short.replace(/\^/g, '').length * 8.2 + 22), h: 26 }));
  const edges = [], layout = [];
  BASES.forEach((b, i) => {
    const R = Z.R[Z.ridx.get(b.reduction)];
    for (const c of R.finerThan || []) {
      const j = primary.get(c);
      if (j === undefined) continue;
      (b.beside ? layout : edges).push([i, j]); // a base beside another is laid out like it, its edges not drawn
    }
  });
  const besides = BASES.map((b, i) => [i, at.get(b.beside)]).filter(([, j]) => j !== undefined);
  // and on the row of its partner: the partner's incoming edges too
  for (const [i, j] of besides) for (const [u, v] of edges) if (v === j) layout.push([u, i]);
  const g = layered(nodes, [...edges, ...layout], { hgap: 22, vgap: 38 });
  return (basesGeom = { ...g, edgeList: edges, besides });
}
const baseText = (s) => esc(s).replace(/\^(\S+)/, '<tspan baseline-shift="super" font-size="75%">$1</tspan>');
function basesSvg(scale = 1) {
  const g = basesLayout();
  const pad = 4, w = g.width + 2 * pad, h = g.height + 2 * pad;
  const on = new Set(state.bases);
  const principle = (s) => !s.conjunction && !s.op && !s.minor && !s.formulationOf;
  const count = (b) => Z.S.filter((s) => principle(s) && (s._bases || []).includes(b.id)).length;
  return `<svg class="lattice bases" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="${-pad} ${-pad} ${w} ${h}" role="group" aria-label="Bases">
    ${g.edgeList.map(([a, b]) => `<path class="edge" d="${verticalSpline([[g.nodes[a].x, g.nodes[a].y + 13], [g.nodes[b].x, g.nodes[b].y - 13]])}"/>`).join('')}
    ${g.besides.map(([a, b]) => `<path class="edge beside" d="M${g.nodes[a].x} ${g.nodes[a].y}L${g.nodes[b].x} ${g.nodes[b].y}"/>`).join('')}
    ${g.nodes.map((nd, i) => {
      const b = BASES[i];
      return `<g class="node pick${on.has(b.id) ? ' on' : ''}${b.main ? ' main' : ''}" data-base="${b.id}" tabindex="0" role="checkbox" aria-checked="${on.has(b.id)}">
        <title>${esc(b.name)}: ${count(b)} principles${b.main ? ' (a main base)' : ''}. Click to ${on.has(b.id) ? 'remove' : 'add'} it.</title>
        <rect x="${nd.x - nd.w / 2}" y="${nd.y - nd.h / 2}" width="${nd.w}" height="${nd.h}" rx="7"/>
        <text x="${nd.x}" y="${nd.y + 4}" text-anchor="middle">${baseText(b.short)}</text></g>`;
    }).join('')}
  </svg>`;
}
// the panel: diagram, frameworks (presets), all / main
function basesPanel(scale = 1) {
  const all = BASES.map((b) => b.id);
  const is = (list) => sameSet(state.bases, list);
  return `<div class="bases-panel">
    ${basesSvg(scale)}
    <div class="bases-presets">
      <button class="chip${is(mainBases()) ? ' on' : ''}" data-bases="${mainBases()}" title="${esc(BASES.filter((b) => b.main).map((b) => b.short).join(', '))}">Main bases</button>
      <button class="chip${is(all) ? ' on' : ''}" data-bases="${all}" title="Every base: nothing is filtered">All</button>
      ${(Z.raw.modes || []).map((x) => `<button class="chip${is(x.bases) ? ' on' : ''}" data-bases="${x.bases}" title="${esc(x.description || '')}">${esc(x.name)}</button>`).join('')}
    </div>
    <p class="small muted">Finer bases are higher: an implication over a base holds over the bases below it. Click a base to add or remove it; the viewer shows the statements, reductions and results of the selected bases.</p>
  </div>`;
}
function renderModeSwitch() {
  const m = MODE();
  const sw = $('#mode-switch');
  const n = state.bases.length;
  if (sw) {
    const open = sw.classList.contains('open');
    sw.className = `mode-switch base-switch${open ? ' open' : ''}`;
    sw.innerHTML = `<button class="base-btn" type="button" aria-haspopup="true" title="Select the base systems shown">Base<span class="base-cur">${
      !m ? 'all' : m.preset ? esc(m.preset.short) : sameSet(state.bases, mainBases()) ? 'main' : `${n}/${BASES.length}`}</span><span class="caret">▾</span></button>
      <div class="popover base-pop">${basesPanel()}</div>`;
  }
  const bar = $('#mode-bar');
  if (!bar) return;
  // the bar tells when the selection is not the default one
  bar.hidden = !m || sameSet(state.bases, mainBases());
  if (bar.hidden) { bar.innerHTML = ''; return; }
  const principle = (s) => !s.conjunction && !s.op && !s.minor && !s.formulationOf; // as counted on the front page
  const k = Z.S.filter((s, i) => inMode(i) && principle(s)).length;
  bar.innerHTML = `<b>${esc(m.preset?.name || 'Bases')}</b> <span class="muted">· ${BASES.filter((b) => state.bases.includes(b.id)).map((b) => tex(b.tex || b.short)).join(', ')}
    · ${k} of ${Z.S.filter(principle).length} principles</span>
    <span class="grow"></span><span class="small muted mode-desc">${esc(m.description || '')}</span>
    <button class="btn small" data-bases="${mainBases()}">Main bases</button> <button class="btn small" id="mode-off">Show all bases</button>`;
}
document.addEventListener('click', (e) => {
  if (e.target.id === 'mode-off') return setMode('');
  const preset = e.target.closest?.('[data-bases]');
  if (preset) return setBases(preset.dataset.bases.split(','));
  const node = e.target.closest?.('[data-base]');
  if (node) { const id = node.dataset.base; return setBases(state.bases.includes(id) ? state.bases.filter((x) => x !== id) : [...state.bases, id]); }
  const sw = $('#mode-switch');
  if (e.target.closest?.('.base-btn')) sw.classList.toggle('open'); // touch screens: no hover
  else if (sw && !sw.contains(e.target)) sw.classList.remove('open');
});
document.addEventListener('keydown', (e) => {
  const node = e.target.closest?.('[data-base]');
  if (node && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); node.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
});

const S = (i) => Z.S[i];
const idx = (id) => Z.sidx.get(id);
const rIdx = () => {
  const r = Z.ridx.get(state.r) ?? 0;
  return rInMode(r) ? r : Z.ridx.get(MODE().default);
};
function labelOf(i, r = rIdx()) {
  const s = S(i);
  return s.label;
}
const L = (i, r) => tex(labelOf(i, r));
const sLink = (i, r) => `<a href="#/s/${S(i).id}">${L(i, r)}</a>`;
// what kind of statement: a problem (instances and solutions, compared also by
// Weihrauch-style reductions) or a second-order sentence (theories and ω-models only)
const kindBadge = (s) => (s.conjunction ? ''
  : s.kind === 'problem' ? '<span class="badge kind-problem" title="A problem: instances and solutions. Compared over theories and ω-models, and by computable and Weihrauch reductions">problem</span>'
  : '<span class="badge kind-sentence" title="A second-order sentence: compared over theories and ω-models only, not by computable or Weihrauch reductions">second-order</span>');
const tagName = (id) => (Z.raw.tags.find((t) => t.id === id) || { name: id }).name;
const isSel = (id) => state.sel.includes(id);
function toggleSel(id) {
  state.sel = isSel(id) ? state.sel.filter((x) => x !== id) : [...state.sel, id];
  saveState(); renderTray();
}

function refShort(key) {
  const r = Z.raw.references[key];
  if (!r) return key;
  const last = surname;
  const au = r.authors.length > 3 ? `${last(r.authors[0])} et al.` : r.authors.map(last).join(', ');
  return `${au} ${r.year}`;
}
const refLink = (ref) => `<a href="#/refs/${ref.ref}">${esc(refShort(ref.ref))}</a>${ref.loc ? `, ${esc(ref.loc)}` : ''}`;

// ============================================================================
// long lists: render a first page, then "Show more" / "Show all" on demand
// ============================================================================
// lazy(items, render, { size, wrap, head, empty, noun }) returns a placeholder;
// a MutationObserver fills it as soon as it is attached to the document.
const lazyLists = new Map();
let lazyId = 0;
function lazy(items, render, opt = {}) {
  if (!items.length) return opt.empty ?? '<p class="muted">None.</p>';
  const id = ++lazyId;
  lazyLists.set(id, { items, render, shown: 0, size: opt.size || 50, wrap: opt.wrap || 'div', head: opt.head || '', noun: opt.noun || 'items' });
  return `<div class="lazy" data-lazy="${id}"></div>`;
}
const WRAPS = {
  table: (head) => [`<table class="grid">${head}<tbody>`, '</tbody></table>'],
  chips: () => ['<div class="rel-list">', '</div>'],
  div: () => ['<div class="lazy-items">', '</div>'],
};
function fillLazy(el, all = false) {
  const L = lazyLists.get(+el.dataset.lazy);
  if (!L) return;
  const next = all ? L.items.length : Math.min(L.items.length, L.shown + L.size);
  const html = L.items.slice(L.shown, next).map(L.render).join('');
  if (!L.shown) {
    const [open, close] = WRAPS[L.wrap](L.head);
    el.innerHTML = `${open}${html}${close}<div class="more-bar"></div>`;
  } else {
    const body = el.querySelector('tbody') || el.firstElementChild;
    body.insertAdjacentHTML('beforeend', html);
  }
  L.shown = next;
  const left = L.items.length - L.shown;
  const bar = el.querySelector('.more-bar');
  bar.innerHTML = left > 0
    ? `<span class="small muted">Showing ${L.shown} of ${L.items.length} ${esc(L.noun)}</span>
       <button class="btn small" data-more>Show ${Math.min(L.size, left)} more</button>
       ${left > L.size ? `<button class="btn small" data-all>Show all</button>` : ''}`
    : '';
}
function hydrateLazy(root) {
  root.querySelectorAll?.('[data-lazy]:not([data-ready])').forEach((el) => { el.dataset.ready = '1'; fillLazy(el); });
}
new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) {
    if (n.matches?.('[data-lazy]:not([data-ready])')) { n.dataset.ready = '1'; fillLazy(n); }
    hydrateLazy(n);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-more],[data-all]');
  if (!b) return;
  const el = b.closest('[data-lazy]');
  if (el) { e.stopPropagation(); fillLazy(el, b.hasAttribute('data-all')); }
}, true);

// ============================================================================
// search
// ============================================================================
let hay;
function buildHaystack() {
  hay = Z.S.map((s) => {
    const ascii = plain(s.label).toLowerCase();
    return {
      ascii,
      text: [s.id, ascii, s.name, ...(s.aliases || []), s.definition, ...(s.tags || []).map(tagName)]
        .join(' ').toLowerCase(),
    };
  });
}
// number of results mentioning each statement (search tie-breaker)
function usage() {
  if (usage.u) return usage.u;
  const u = new Array(Z.n).fill(0);
  for (const r of Z.raw.results) for (const id of [r.from, r.to, r.statement, r.base]) { const i = id && idx(id); if (i !== undefined && i !== '') u[i]++; }
  return (usage.u = u);
}
function search(q, limit = 50) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const toks = q.split(/\s+/);
  const qs = q.replace(/\s+/g, '');
  const res = [];
  Z.S.forEach((s, i) => {
    const h = hay[i];
    if (!toks.every((t) => h.text.includes(t) || h.ascii.includes(t.replace(/[^a-z0-9]/g, '')))) return;
    let score = 0;
    if (h.ascii === qs || s.id === qs) score += 100;
    else if (h.ascii.startsWith(qs)) score += 50;
    if (s.name.toLowerCase().includes(q)) score += 10;
    if (s.conjunction) score -= 5;
    if (s.minor) score -= 3;
    if (s.formulationOf) score -= 2;
    if (!inMode(i)) score -= 20; // outside the current mode: after its members
    score += Math.min(8, Math.log2(1 + usage()[i])); // well-studied statements first among similar matches
    res.push([score, i]);
  });
  return res.sort((a, b) => b[0] - a[0]).slice(0, limit).map((x) => x[1]);
}

// Papers matching a query: every word is the start of a word of the title, an author's
// name, the year or the key; title matches first, then the most recent.
let paperHay;
function searchPapers(q, limit = 6) {
  const norm = (x) => String(x).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const toks = norm(q).split(/[^a-z0-9]+/).filter(Boolean);
  if (!toks.length || toks.join('').length < 3) return [];
  paperHay ||= Object.entries(Z.raw.references).map(([k, r]) => {
    const title = norm(String(r.title).replace(/\$([^$]*)\$/g, (m, x) => plain(x))).split(/[^a-z0-9]+/).filter(Boolean);
    const names = (r.authors || []).flatMap((a) => norm(a).split(/[^a-z0-9]+/)).filter(Boolean);
    return { k, r, title, words: [...title, ...names, String(r.year), k] };
  });
  const res = [];
  for (const p of paperHay) {
    if (!toks.every((t) => p.words.some((w) => w.startsWith(t)))) continue;
    const score = toks.filter((t) => p.title.some((w) => w.startsWith(t))).length * 2 + (p.k === toks.join('') ? 10 : 0);
    res.push([score, p]);
  }
  return res.sort((a, b) => b[0] - a[0] || b[1].r.year - a[1].r.year).slice(0, limit).map((x) => x[1]);
}
// opts.papers: also propose papers (opening their page); items are statement indices or {paper: key}
// opts.query: the field has a query mode (switch on its right, query.js)
function attachSearch(input, pop, onPick, opts = {}) {
  let hl = 0, items = [];
  const qOn = () => opts.query && queryOn();
  const show = () => {
    if (qOn()) { showQuery(input, pop); return; }
    const papers = opts.papers ? searchPapers(input.value) : [];
    items = [...search(input.value, papers.length ? 8 : 12), ...papers.map((p) => ({ paper: p.k }))];
    if (!items.length) { pop.hidden = true; return; }
    hl = Math.min(hl, items.length - 1);
    pop.innerHTML = items.map((it, k) => {
      if (typeof it === 'object') {
        const r = Z.raw.references[it.paper];
        return `${k && typeof items[k - 1] !== 'object' ? '<div class="opt-sep small muted">Papers</div>' : ''}<div class="opt paper ${k === hl ? 'hl' : ''}" data-k="${k}">
          <span><i>${rich(r.title)}</i></span><span class="muted">${esc(refShort(it.paper))}</span></div>`;
      }
      return `<div class="opt ${k === hl ? 'hl' : ''}" data-k="${k}">
      <span>${L(it)}</span><span class="muted">${esc(S(it).name)}</span>${inMode(it) ? '' : '<span class="badge other-mode" title="Not studied over the selected bases">other bases</span>'}</div>`;
    }).join('');
    pop.hidden = false;
  };
  const pick = (it) => { if (typeof it === 'object') location.hash = `#/refs/${it.paper}`; else onPick(it); };
  input.addEventListener('input', () => { hl = 0; show(); });
  input.addEventListener('focus', show);
  input.addEventListener('blur', () => setTimeout(() => (pop.hidden = true), 150));
  if (opts.query) queryToggle(input, pop, () => { hl = 0; show(); });
  input.addEventListener('keydown', (e) => {
    if (qOn()) { queryKey(e, input, pop); return; }
    if (pop.hidden) return;
    if (e.key === 'ArrowDown') { hl = Math.min(hl + 1, items.length - 1); show(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hl = Math.max(hl - 1, 0); show(); e.preventDefault(); }
    else if (e.key === 'Enter' && items[hl] !== undefined) { pick(items[hl]); input.value = ''; pop.hidden = true; e.preventDefault(); }
    else if (e.key === 'Escape') { pop.hidden = true; input.blur(); }
  });
  pop.addEventListener('mousedown', (e) => {
    const o = e.target.closest('.opt');
    if (!o) return;
    e.preventDefault();
    if (qOn()) { queryPick(+o.dataset.k, input, pop); return; }
    pick(items[+o.dataset.k]); input.value = ''; pop.hidden = true;
  });
}

// ---- query mode (query.js): questions answered by the engine --------------------
const queryOn = () => store.get('rmzoo.query', false);
let QX;
const qx = () => (QX ||= queryIndex(Z, { related: (relIndex ||= relatedIndex(Z)) }));
const Q_PLACEHOLDER = 'Ask: Is RT22 c-reducible to BRT32? · Does RT12 admit cone avoidance? · RCA0 ⊢ RT22 → COH…';
const VERDICT = { yes: ['✓', 'yes', 'yes'], no: ['✗', 'no', 'no'], open: ['?', 'open', 'unknown'], na: ['–', 'na', 'not applicable'], contradiction: ['‼', 'no', 'contradiction'] };
// the switch on the right of the field; all fields follow the same setting
function queryToggle(input, pop, redraw) {
  const wrap = input.parentElement;
  wrap.classList.add('has-q');
  const base = input.placeholder;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'q-toggle';
  btn.textContent = 'Query';
  wrap.insertBefore(btn, pop);
  const sync = () => {
    const on = queryOn();
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? 'Query mode on: ask questions (comparisons, properties, provability). Click to search by name instead.'
      : 'Query mode: ask questions such as “Is RT22 c-reducible to BRT32?” or “Does RT12 admit cone avoidance?”';
    input.placeholder = on ? Q_PLACEHOLDER : base;
  };
  sync();
  document.addEventListener('rmzoo-query', sync);
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep the focus in the field
  btn.addEventListener('click', () => {
    store.set('rmzoo.query', !queryOn());
    document.dispatchEvent(new Event('rmzoo-query'));
    input.focus();
    redraw();
  });
}
const qState = new WeakMap(); // input → {hl, rows}
const curStmt = () => { const m = /^#\/s\/([^?]+)/.exec(location.hash); return m ? idx(decodeURIComponent(m[1])) : undefined; };
const qParse = (raw) => interpret(qx(), tokenize(qx(), raw).toks, { search, r: rIdx() });
// the question in mathematical notation
function queryHtml(q) {
  const lab = (i) => labelOf(i, q.r);
  if (q.type === 'prop') {
    const p = Z.raw.properties[q.p];
    return `${L(q.s)} ${q.neg ? 'fails' : 'has'} <b>${esc(p.name)}</b>`;
  }
  if (q.type === 'rel') {
    const R = Z.R[q.r], prob = R.domain === 'problems';
    const sub = `_{\\mathrm{${R.short}}}`;
    const [a, op, b] = prob
      ? { imp: [q.y, '\\leq', q.x], ge: [q.y, '\\leq', q.x], le: [q.x, '\\leq', q.y], eq: [q.x, '\\equiv', q.y], lt: [q.x, '<', q.y], gt: [q.y, '<', q.x], vs: [q.x, '\\mathrel{?}', q.y] }[q.kind]
      : { imp: [q.x, '\\to', q.y], ge: [q.x, '\\to', q.y], le: [q.y, '\\to', q.x], eq: [q.x, '\\leftrightarrow', q.y], lt: [q.y, '\\to', q.x], gt: [q.x, '\\to', q.y], vs: [q.x, '\\mathrel{?}', q.y] }[q.kind];
    const strict = !prob && (q.kind === 'lt' || q.kind === 'gt') ? ' <span class="muted small">strictly</span>' : '';
    const math = prob ? `${lab(a)} ${q.neg ? '\\not' : ''}${op}${op === '\\mathrel{?}' ? '' : sub} ${lab(b)}` : `${q.neg ? '\\neg(' : ''}${lab(a)} ${op} ${lab(b)}${q.neg ? ')' : ''}`;
    return `${tex(math)}${strict}${prob ? '' : ` <span class="muted small">over ${esc(R.short)}</span>`}`;
  }
  const list = q.ids.map((i) => L(i)).join(', ');
  return { display: `Open ${list}`, diagram: `Diagram of ${list}`, compare: `Compare ${list}`, questions: `Questions about ${list}`, results: `Results about ${list}` }[q.type];
}
function queryVerdict(q) {
  const a = answer(qx(), q);
  if (!a) return '';
  if (a.verdict === null) { const [s, c] = compareSym(a.xy, a.yx); return `<span class="q-v ${c}">${s}</span>`; }
  const [s, c, word] = VERDICT[a.verdict] || VERDICT.open;
  return `<span class="q-v ${c}" title="${word}">${s} ${word}</span>`;
}
function showQuery(input, pop) {
  const raw = input.value;
  const c = complete(qx(), raw, { search, r: rIdx(), rInMode, inMode, cur: curStmt() });
  const q = raw.trim() ? qParse(raw) : null;
  const comps = c.items.slice(0, q ? 8 : 10).map((it) => ({ comp: it }));
  const rows = q && (q.exact || !comps.length) ? [{ answer: q }, ...comps] : [...comps, ...(q ? [{ answer: q }] : [])];
  const st = qState.get(input) || { hl: 0 };
  st.rows = rows;
  st.hl = Math.min(st.hl, Math.max(0, rows.length - 1));
  qState.set(input, st);
  if (!rows.length) {
    pop.innerHTML = `<div class="opt-sep small muted">Not understood. Try: Is RT22 c-reducible to BRT32? · Does RT12 admit cone avoidance? · Display RT22</div>`;
    pop.hidden = !raw.trim();
    return;
  }
  pop.innerHTML = rows.map((row, k) => {
    if (row.answer) {
      return `<div class="opt q-answer ${k === st.hl ? 'hl' : ''}" data-k="${k}"><span class="grow">${queryHtml(row.answer)}</span>${queryVerdict(row.answer)}<span class="q-enter small muted">↵</span></div>`;
    }
    const it = row.comp;
    const full = raw.slice(0, it.from) + it.insert;
    let main = esc(it.insert.trim()), hint = it.hint ? esc(it.hint) : '';
    if (it.kind === 'stmt') { main = `${it.insert.trimStart().startsWith(',') ? ', ' : it.insert.trimStart().startsWith('and') ? 'and ' : ''}${L(it.i)}`; hint = esc(S(it.i).name); }
    else if (it.kind === 'prop') hint = esc(Z.raw.properties[it.p].group || '');
    else if (it.kind === 'red' && !it.template) hint = esc(Z.R[it.r].name);
    // when the completion finishes a question, its answer
    const fq = it.kind === 'stmt' || it.kind === 'prop' || (it.kind === 'red' && it.pair) ? qParse(full) : null;
    const v = fq && fq.exact && (fq.type === 'rel' || fq.type === 'prop') ? queryVerdict(fq) : '';
    return `<div class="opt ${k === st.hl ? 'hl' : ''}" data-k="${k}"><span class="q-prefix muted">${esc(raw.slice(Math.max(0, it.from - 18), it.from).replace(/^\S*\s/, '…'))}</span>
      <span class="q-ins">${main}</span><span class="muted grow">${hint}</span>${v}</div>`;
  }).join('') + `<div class="opt-sep small muted q-help">Tab completes · ↵ answers · <a href="#/about?tab=query" tabindex="-1">what can I ask?</a></div>`;
  pop.hidden = false;
}
function queryPick(k, input, pop) {
  const st = qState.get(input);
  const row = st?.rows?.[k];
  if (!row) return;
  if (row.answer) { runQuery(row.answer); input.blur(); pop.hidden = true; return; }
  const it = row.comp;
  input.value = input.value.slice(0, it.from) + it.insert;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  st.hl = 0;
  showQuery(input, pop);
}
function queryKey(e, input, pop) {
  const st = qState.get(input) || { hl: 0, rows: [] };
  const n = st.rows?.length || 0;
  if (e.key === 'ArrowDown' && n) { st.hl = Math.min(st.hl + 1, n - 1); showQuery(input, pop); e.preventDefault(); }
  else if (e.key === 'ArrowUp' && n) { st.hl = Math.max(st.hl - 1, 0); showQuery(input, pop); e.preventDefault(); }
  else if (e.key === 'Tab' && n && !e.shiftKey) {
    const k = st.rows[st.hl]?.comp ? st.hl : st.rows.findIndex((r) => r.comp);
    if (k >= 0) { queryPick(k, input, pop); e.preventDefault(); }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const q = qParse(input.value);
    const row = st.rows?.[st.hl];
    if (row && !pop.hidden && (row.comp || row.answer)) queryPick(st.hl, input, pop);
    else if (q) { runQuery(q); input.blur(); pop.hidden = true; }
  } else if (e.key === 'Escape') { pop.hidden = true; input.blur(); }
}
function runQuery(q) {
  const ids = (q.ids || []).map((i) => S(i).id);
  if (q.type === 'rel') {
    const [a, b] = q.kind === 'le' || q.kind === 'lt' ? [q.y, q.x] : [q.x, q.y];
    pairPanel(a, b, q.r);
    const h = drawer().querySelector('h2');
    if (h) h.insertAdjacentHTML('afterend', `<div class="q-asked"><span class="small muted">Your question</span> ${queryHtml(q)} ${queryVerdict(q)}</div>`);
  } else if (q.type === 'prop') propertyPanel(q.p, q.s);
  else if (q.type === 'display') location.hash = `#/s/${ids[0]}`;
  else if (q.type === 'diagram') location.hash = `#/diagram?s=${ids.join(',')}${q.r !== undefined ? `&r=${Z.R[q.r].id}` : ''}`;
  else if (q.type === 'compare') location.hash = `#/compare?s=${ids.join(',')}`;
  else if (q.type === 'questions') location.hash = `#/questions?s=${ids[0]}`;
  else if (q.type === 'results') location.hash = `#/results?q=${encodeURIComponent(ids[0])}`;
}

// ============================================================================
// reduction lattice widget
// ============================================================================
let latticeGeom;
function latticeLayout() {
  if (latticeGeom) return latticeGeom;
  const nodes = Z.R.map((r) => ({ w: Math.max(34, r.short.length * 8 + 18), h: 22 }));
  const edges = [];
  Z.R.forEach((r, i) => (r.finerThan || []).forEach((c) => edges.push([i, Z.ridx.get(c)])));
  latticeGeom = { ...layered(nodes, edges, { hgap: 12, vgap: 18 }), edgeList: edges };
  return latticeGeom;
}
// opts: { pick: true, selected: r } or { status: (r) => 'implies'|... , small: true }
function latticeSvg(opts = {}) {
  const g = latticeLayout();
  const pad = 4;
  if (opts.small) {
    const k = 0.32;
    const pts = g.nodes.map((nd) => [nd.x * k + pad, nd.y * k + pad]);
    const w = g.width * k + 2 * pad, h = g.height * k + 2 * pad;
    const color = { implies: 'var(--yes)', separated: 'var(--no)', open: 'var(--open)', na: 'var(--line)', contradiction: '#000' };
    return `<svg width="${w.toFixed(0)}" height="${h.toFixed(0)}" class="mini">
      ${g.edgeList.map(([a, b]) => `<line x1="${pts[a][0]}" y1="${pts[a][1]}" x2="${pts[b][0]}" y2="${pts[b][1]}" stroke="var(--line)" stroke-width="1"/>`).join('')}
      ${pts.map((p, r) => `<circle cx="${p[0]}" cy="${p[1]}" r="4.2" fill="${color[opts.status(r)]}"${rInMode(r) ? '' : ' class="off"'}><title>${esc(Z.R[r].short)}</title></circle>`).join('')}
    </svg>`;
  }
  const w = g.width + 2 * pad, h = g.height + 2 * pad;
  return `<svg class="lattice" width="${w}" height="${h}" viewBox="${-pad} ${-pad} ${w} ${h}">
    ${g.edgeList.map(([a, b]) => `<path class="edge" d="${verticalSpline([[g.nodes[a].x, g.nodes[a].y + 11], [g.nodes[b].x, g.nodes[b].y - 11]])}"/>`).join('')}
    ${g.nodes.map((nd, r) => {
      const cls = ['node'];
      if (opts.pick && rInMode(r)) cls.push('pick');
      if (!rInMode(r)) cls.push('off');
      if (opts.selected === r) cls.push('sel');
      if (opts.status) cls.push('st-' + opts.status(r), 'pick');
      return `<g class="${cls.join(' ')}" data-r="${r}"><title>${esc(Z.R[r].name)}</title>
        <rect x="${nd.x - nd.w / 2}" y="${nd.y - nd.h / 2}" width="${nd.w}" height="${nd.h}"/>
        <text x="${nd.x}" y="${nd.y + 4}" text-anchor="middle">${esc(Z.R[r].short)}${opts.status ? ' ' + sym(opts.status(r)) : ''}</text></g>`;
    }).join('')}
  </svg>`;
}
const sym = (st) => ({ implies: '✓', separated: '✗', open: '?', na: '–', contradiction: '‼' })[st];

function reductionPicker(onPick) {
  const el = document.createElement('div');
  el.innerHTML = latticeSvg({ pick: true, selected: rIdx() }) +
    `<div class="small muted" style="margin-top:6px">${esc(Z.R[rIdx()].name)}</div>`;
  el.addEventListener('click', (e) => {
    const g = e.target.closest('[data-r]');
    if (!g || !rInMode(+g.dataset.r)) return;
    state.r = Z.R[+g.dataset.r].id; saveState(); onPick();
  });
  return el;
}

// ============================================================================
// proofs and pair panel (drawer)
// ============================================================================
const drawer = () => $('#drawer');
function openDrawer(html) {
  const d = drawer();
  d.innerHTML = `<button class="btn small close" data-close>✕</button>${html}`;
  d.hidden = false;
  d.scrollTop = 0;
}
function closeDrawer() { drawer().hidden = true; }

function factHtml(f) {
  if (f.t === 'P') {
    const p = Z.raw.properties[f.p];
    return `${L(f.s)} ${f.v ? '<span class="yes">has</span>' : '<span class="no">fails</span>'} ${esc(p.name)}`;
  }
  const arrow = f.t === 'I' ? '<span class="yes">⇒</span>' : '<span class="no">⇏</span>';
  return `${L(f.a, f.r)} ${arrow} ${L(f.b, f.r)} <span class="muted small">over ${esc(Z.R[f.r].short)}</span>`;
}
const JUSTIFICATION_KINDS = {
  restriction: 'restriction of instances',
  reduction: 'short reduction',
  classical: 'classical fact',
  'personal-communication': 'personal communication',
  unreferenced: 'no reference found',
};
// a justification: its text, and its proof steps (collapsed unless open)
// a structured proof (site/js/proofdoc.js): definitions, lemmas, theorems with their proofs
// subscripts and superscripts written X_N, O_{r−1}, 2^ℕ, 2^{<ω} in plain text (outside $…$)
const SUBSUP = /([A-Za-z0-9Α-Ωα-ωℕ𝒦𝔽′)\]≤≥≰≱≡≢|])([_^])(\{([^{}$]+)\}|[A-Za-z0-9ℕωα-ω∗*<]+)/g;
const subsup = (t) => String(t ?? '').split(/(\$[^$]+\$|\[\[[^\]]+\]\]|\[@[^\]]+\]|\[#[^\]]+\])/g)
  .map((p, i) => (i % 2 ? p : p.replace(SUBSUP, (m, b, op, x, inner) => `${b}${op === '_' ? '\u0001' : '\u0003'}${inner ?? x}${op === '_' ? '\u0002' : '\u0004'}`))).join('');
const proofFmt = (t) => richLinks(subsup(t)).replace(/\u0001/g, '<sub>').replace(/\u0002/g, '</sub>').replace(/\u0003/g, '<sup>').replace(/\u0004/g, '</sup>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/(^|[\s(])\*([^*\s](?:[^*]*[^*\s])?)\*(?=[\s.,;:)]|$)/g, '$1<i>$2</i>'); // **bold**, *emphasis* (not LPO*)
let proofSeq = 0;
function proofDoc(doc, { open = false } = {}) {
  return proofDocHtml(doc, proofFmt, { prefix: `pf${++proofSeq}`, open });
}
function proofSizeText(doc) {
  const { blocks, steps } = proofSize(doc);
  return [blocks ? `${blocks} block${blocks === 1 ? '' : 's'}` : '', steps ? `${steps} steps` : ''].filter(Boolean).join(', ');
}
function justificationHtml(j, open = false) {
  if (j.proof) return `<div class="note"><b>${esc(JUSTIFICATION_KINDS[j.kind] || j.kind)}.</b> ${richCite(j.text)}
    <details class="proof-steps"${open ? ' open' : ''}><summary>Proof (${proofSizeText(j.proof)})</summary>${proofDoc(j.proof, { open })}</details></div>`;
  const steps = j.steps?.length ? `<details class="proof-steps"${open ? ' open' : ''}><summary>Proof (${j.steps.length} step${j.steps.length === 1 ? '' : 's'})</summary>
    <ol>${j.steps.map((t) => `<li>${richCite(t)}</li>`).join('')}</ol></details>` : '';
  return `<div class="note"><b>${esc(JUSTIFICATION_KINDS[j.kind] || j.kind)}.</b> ${richCite(j.text)}${steps}</div>`;
}
const resultHref = (res) => `#/result/${encodeURIComponent(res._key)}`;
function resultCite(ri, { open = false } = {}) {
  const res = Z.raw.results[ri];
  const refs = (res.refs || []).map(refLink).join('; ');
  const j = res.justification;
  return `<div class="cite">${endorseMark(ri)}${refs}${res.folklore ? ' <span class="badge folk">folklore</span>' : ''}
    ${res.provenance === 'ai' ? ' <span class="badge ai" title="Not taken from the literature: derived by an AI assistant and to be checked">AI-derived</span>' : ''}
    ${res.provenance === 'direct' ? ' <span class="badge folk" title="An immediate consequence of a cited result: a specialization or a restriction of its instances">direct</span>' : ''}
    ${res.provenance === 'contributed' ? ` <span class="badge folk" title="Contributed by ${esc(j?.by || 'a researcher')} with the argument below, and checked on the review page; no paper states it">contributed</span>` : ''}
    ${j?.by === 'ai' && res.provenance !== 'ai' ? ' <span class="badge ai" title="The justification below was written by an AI assistant">argument by AI</span>' : ''}
    ${res.status === 'needs-check' ? ' <span class="badge warn">needs check</span>' : ''}
    ${res._review ? ` <a class="badge yes" href="#/review/${esc(res._review)}" title="Proposed by the AI reader and validated on the review page; not yet committed to the database">validated on the review page</a>` : ''}</div>
    ${j ? justificationHtml(j, open) : ''}${(j?.steps?.length || j?.proof) && !open ? ` <a class="small" href="${resultHref(res)}">Open the proof on its own page</a>` : ''}
    ${res.note ? `<div class="note">${rich(res.note)}</div>` : ''}`;
}
function proofHtml(node) {
  const rule = (node.rule === 'prop-sep' || node.rule === 'prop-elim') && node.prop !== undefined
    ? `${RULES[node.rule]}: ${esc(Z.raw.properties[node.prop].name)}`
    : RULES[node.rule] || node.rule;
  const kids = node.children && node.children.length
    ? `<ul>${node.children.map(proofHtml).join('')}</ul>` : '';
  return `<li><span class="fact">${factHtml(node.fact)}</span><span class="rule">${esc(rule)}${node.ref ? ' (shown above)' : ''}</span>
    ${node.result !== undefined ? resultCite(node.result) : ''}${kids}</li>`;
}
function proofBlock(f) {
  const st = f.t === 'P' ? null : Z.status(f.r, f.a, f.b);
  if (f.t !== 'P' && st === 'open') return `<p class="muted">No proof either way is known to the database.
    <a href="#" data-suggest="${esc(`${S(f.a).id}|${S(f.b).id}|${Z.R[f.r].id}`)}">Known in the literature? Suggest the result with its source.</a></p>`;
  const tree = Z.proof(f);
  const srcs = Z.sources(f);
  return `<ul class="proof">${proofHtml(tree)}</ul>
    <p class="small muted">Relies on ${srcs.length} published result${srcs.length === 1 ? '' : 's'}.</p>`;
}

// the short name of a reduction, RCA₀^ω when one of the statements is third-order
const rShort = (r, ...ids) => { const R = Z.R[r]; return R.shortHigher && ids.some((i) => i !== undefined && S(i).order === 3) ? R.shortHigher : R.short; };
function verdictText(a, b, r) {
  const st = Z.status(r, a, b);
  const R = Z.R[r];
  const base = { implies: 'implies', separated: 'does not imply', open: 'is not known to imply', na: 'cannot be compared with', contradiction: 'CONTRADICTION:' }[st];
  const third = S(a).order === 3 || S(b).order === 3;
  return `<div class="verdict ${st}">${L(a, r)} <b>${base}</b> ${L(b, r)} over <b>${esc(rShort(r, a, b))}</b>
    ${st === 'na' ? `<div class="small muted">${third && !R.higherOrder ? `${esc(R.name)} does not apply to third-order statements, which are compared over RCA₀^ω only.` : `${esc(R.name)} only compares problems.`}</div>` : ''}</div>`;
}

function pairPanel(a, b, r = rIdx()) {
  const section = (x, y) => `
    <h3>${L(x, r)} ⇒ ${L(y, r)} ?</h3>
    <div class="pair-lattice" data-x="${x}" data-y="${y}">${latticeSvg({ status: (rr) => Z.status(rr, x, y) })}</div>`;
  const render = (rr) => {
    openDrawer(`
      <h2 style="margin-top:0">${sLink(a, rr)} vs ${sLink(b, rr)}</h2>
      <p class="small muted">Each diagram shows the status at every notion of reduction. Click one to see the proof there.</p>
      <div class="two-col">${section(a, b)}${section(b, a)}</div>
      ${verdictText(a, b, rr)}${proofBlock(Z.status(rr, a, b) === 'separated' ? { t: 'N', r: rr, a, b } : { t: 'I', r: rr, a, b })}
      ${verdictText(b, a, rr)}${proofBlock(Z.status(rr, b, a) === 'separated' ? { t: 'N', r: rr, a: b, b: a } : { t: 'I', r: rr, a: b, b: a })}
      ${citedResults([[a, b], [b, a]].map(([x, y]) => ({ t: Z.status(rr, x, y) === 'separated' ? 'N' : 'I', r: rr, a: x, b: y })))}
    `);
    $$('.pair-lattice [data-r]', drawer()).forEach((g) => g.addEventListener('click', () => render(+g.dataset.r)));
  };
  render(r);
}

// The published results the proofs rely on, each with its endorsements and, on the live
// instance, a button to endorse it (or withdraw one's endorsement) in place.
function citedResults(facts) {
  const ris = [...new Set(facts.filter((f) => f.t === 'P' || ['implies', 'separated'].includes(Z.status(f.r, f.a, f.b))).flatMap((f) => Z.sources(f)))]
    .filter((ri) => !Z.raw.results[ri]._review);
  if (!ris.length) return '';
  return `<h3>Results used</h3>
    <p class="small muted">${C.live ? (C.user ? 'Endorse a result whose proof you have read and believe correct.' : `<a href="${C.loginUrl()}">Sign in with ORCID</a> to endorse the results whose proof you have read.`)
      : 'Endorsements are collected on the live instance.'}</p>
    <ul class="cited-results">${ris.map((ri) => `<li data-cited="${ri}">${citedRow(ri)}</li>`).join('')}</ul>`;
}
function citedRow(ri) {
  const res = Z.raw.results[ri], key = res._key, n = C.endorsers(key).length, mine = C.endorsedByMe(key);
  return `<div class="row"><span class="grow">${resultFact(res)}</span>
      ${C.user ? `<button class="btn small ${mine ? 'on' : ''}" data-endorse-inline="${ri}" title="${mine ? 'Withdraw your endorsement' : ENDORSE_TEXT}">${mine ? '✓ Endorsed' : 'Endorse'}</button>` : ''}
      ${endorseMark(ri)}</div>
    <div class="small muted">${(res.refs || []).map(refLink).join('; ') || ({ ai: 'AI-derived', direct: 'direct consequence', contributed: 'contributed' }[res.provenance] || 'folklore')}${n ? ` · endorsed by ${n}` : ''}</div>`;
}

// The first-order and deterministic parts of a problem, read off the operator statements
// ¹Q and Det(Q) of the problems Q Weihrauch equivalent to it, and their known equivalents
// (or the properties "computable first-order part" and "computable deterministic part").
function partsHtml(i) {
  const w = Z.ridx.get('w');
  if (w === undefined || S(i).kind !== 'problem' || ['fop', 'det'].includes(S(i).op) || !Z.inDomain(w, i)) return '';
  const eq = (a, b) => a === b || (Z.status(w, a, b) === 'implies' && Z.status(w, b, a) === 'implies');
  const all = Z.S.map((_, j) => j);
  const rows = [['fop', 'First-order part', 'computable-fop'], ['det', 'Deterministic part', 'computable-det']].map(([op, name, prop]) => {
    const cands = all.filter((j) => S(j).op === op && idx(S(j).args?.[0]) !== undefined && eq(idx(S(j).args[0]), i));
    const o = cands.find((j) => idx(S(j).args[0]) === i) ?? cands[0];
    const p = Z.pidx.get(prop);
    const computable = p !== undefined && Z.prop(p, i)?.v === true;
    if (o === undefined) return computable ? `<li>${name}: computable</li>` : '';
    const vals = all.filter((j) => j !== o && !['fop', 'det'].includes(S(j).op) && eq(o, j))
      .sort((x, y) => (S(x).op ? 1 : 0) - (S(y).op ? 1 : 0) || S(x).label.length - S(y).label.length).slice(0, 3);
    const via = idx(S(o).args[0]) === i ? '' : ` (${L(i)} ≡<sub>W</sub> ${sLink(idx(S(o).args[0]))})`;
    if (!vals.length && !computable) return `<li>${name}: ${sLink(o)}${via}</li>`;
    return `<li>${name}: ${sLink(o)} ${vals.length ? `≡<sub>W</sub> ${vals.map((j) => sLink(j)).join(' ≡<sub>W</sub> ')}` : ''}${computable ? `${vals.length ? ', ' : ''}computable` : ''}${via}</li>`;
  }).filter(Boolean);
  return rows.length ? `<ul class="small parts-list">${rows.join('')}</ul>` : '';
}

function propertyPanel(p, s) {
  const prop = Z.raw.properties[p];
  const e = Z.prop(p, s);
  openDrawer(`<h2 style="margin-top:0">${esc(prop.name)}</h2>
    <p>${rich(prop.description)}</p>
    <p class="small muted">${prop.direction === 'equiv' ? `A property of the ${prop.closedUnder === 'sw' ? 'strong ' : ''}Weihrauch degree: it is shared by all problems
      equivalent under ${esc(Z.R[Z.ridx.get(prop.closedUnder)].name)}, but not preserved downwards, so it separates nothing by itself.`
      : prop.closedUnder ? `Preserved downwards under ${esc(Z.R[Z.ridx.get(prop.closedUnder)].name)}:
      if a statement has it, so does every statement it implies; if A has it and B does not, A does not imply B.`
      : 'Preserved by no reduction (it cannot be iterated to build models): it is only related to the other properties.'}</p>
    ${sentencePropHtml(p, s) || (e ? `<ul class="proof">${proofHtml(Z.proof({ t: 'P', p, s, v: e.v }))}</ul>`
      : `<div class="verdict open">Not known whether ${L(s)} has this property.</div>`)}`);
}
// a property of problems asked of a sentence, read through its characterization (computably
// true: the base implies it over ω-models)
function sentencePropHtml(p, s) {
  const via = sentenceReading(Z, p, s);
  if (!via) return '';
  const R = Z.R[via.r], c = Z.status(via.r, via.b, s);
  const head = `<p class="small muted">${L(s)} is a sentence: read as ${L(via.b)} implies it over ${esc(R.name)}.</p>`;
  if (c !== 'implies' && c !== 'separated') return `${head}<div class="verdict open">Not known whether ${L(s)} holds in every model of ${L(via.b)} over ${esc(R.name)}.</div>`;
  return `${head}<ul class="proof">${proofHtml(Z.proof({ t: c === 'implies' ? 'I' : 'N', r: via.r, a: via.b, b: s }))}</ul>`;
}

// ============================================================================
// selection tray
// ============================================================================
function renderTray() {
  const t = $('#tray');
  const route = currentRoute();
  if (!state.sel.length || route === 'diagram' || route === 'compare') { t.hidden = true; return; }
  t.hidden = false;
  t.innerHTML = `<span class="small muted">${state.sel.length} selected</span>
    <div class="items">${state.sel.map((id) => idx(id) !== undefined
      ? `<span class="chip" data-id="${id}" title="Remove">${L(idx(id), null)} ×</span>` : '').join('')}</div>
    <a class="btn primary" href="#/diagram">Diagram</a>
    <a class="btn" href="#/compare">Compare</a>
    <button class="btn" data-clear>Clear</button>`;
  t.onclick = (e) => {
    const c = e.target.closest('[data-id]');
    if (c) { toggleSel(c.dataset.id); rerender(); }
    if (e.target.closest('[data-clear]')) { state.sel = []; saveState(); renderTray(); rerender(); }
  };
}

// ============================================================================
// views
// ============================================================================
const main = () => $('#main');

// ---- open questions -------------------------------------------------------------
const QSTATUS = { open: ['open', 'warn'], partial: ['partially answered', 'partial'], resolved: ['resolved', 'ok'], untracked: ['status not recorded', 'na'] };
const qInfo = (q) => (q._st ||= questionStatus(Z, q));
const questionCounts = () => {
  const c = { open: 0, partial: 0, resolved: 0 };
  for (const q of Z.raw.questions || []) if (qInMode(q)) c[qInfo(q).status]++;
  return c;
};
const firstAsked = (q) => Math.min(...q.asked.map((a) => Z.raw.references[a.ref]?.year || 9999));
// statements a question is about: listed ones and those of its formal parts
const qStatements = (q) => [...new Set([...(q.statements || []), ...qFormal(q).flatMap((f) => [f.from, f.to])])].filter((id) => idx(id) !== undefined);
// the papers that answered it: given by hand, or the papers cited by the database's proofs that appeared after it was asked
// (sub: the index of a sub-question, for its own solvers)
function qSolvers(q, sub) {
  const part = sub === undefined ? q : q.parts[sub];
  if (part.resolvedBy?.length) return part.resolvedBy;
  if (sub === undefined && q.parts?.length) { // the solvers of its parts
    const all = new Map();
    q.parts.forEach((_, i) => { for (const r of qSolvers(q, i)) if (!all.has(r.ref)) all.set(r.ref, r); });
    return [...all.values()].sort((a, b) => (Z.raw.references[a.ref]?.year || 0) - (Z.raw.references[b.ref]?.year || 0));
  }
  const y = firstAsked(q);
  const refs = new Map();
  for (const ri of sub === undefined ? qInfo(q).results : qInfo(q).subs[sub].results) {
    const res = Z.raw.results[ri];
    if (res.provenance) continue;
    for (const r of res.refs || []) if ((Z.raw.references[r.ref]?.year || 0) >= y && !refs.has(r.ref)) refs.set(r.ref, r);
  }
  return [...refs.values()].sort((a, b) => (Z.raw.references[a.ref]?.year || 0) - (Z.raw.references[b.ref]?.year || 0));
}
const stBadge = (status) => { const [label, cls] = QSTATUS[status]; return `<span class="badge q-${cls}">${label}</span>`; };
const qBadge = (q) => stBadge(qInfo(q).status);
// sub-questions, numbered, each with its status (full: with its answer and solvers)
const refList = (rs) => rs.map((r) => `<a href="#/refs/${r.ref}">${esc(refShort(r.ref))}</a>${r.loc ? `, ${esc(r.loc)}` : ''}`).join('; ');
function qSubList(q, full) {
  const subs = qInfo(q).subs;
  return `<ol class="q-subs">${q.parts.map((p, i) => {
    const st = subs[i].status, sol = full && st !== 'open' ? qSolvers(q, i) : [];
    return `<li>${full ? `<span class="q-sub-text">${rich(p.question)}</span>` : `<a class="q-text" href="#/questions/${q.id}">${rich(p.question)}</a>`} ${stBadge(st)}${full && p.answer ? `<div class="small">${esc(p.answer)}</div>` : ''}${
      sol.length ? `<div class="small muted">Answered in ${refList(sol)}.</div>` : ''}</li>`;
  }).join('')}</ol>`;
}
const qSubCount = (q) => { const s = qInfo(q).subs.filter((x) => x.status !== 'untracked'); return `${s.filter((x) => x.status === 'resolved').length} of ${s.length} answered`; };
const qAskedShort = (q) => q.asked.map((a) => `<a href="#/refs/${a.ref}">${esc(refShort(a.ref))}</a>`).join(', ');
function questionRow(q) {
  return `<div class="card q-row">
    <div class="row" style="align-items:baseline;gap:8px">${qBadge(q)}${q.kind === 'conjecture' ? '<span class="badge folk">conjecture</span>' : ''}
      ${q.question ? `<a class="q-text grow" href="#/questions/${q.id}">${rich(q.question)}</a>` : '<span class="grow"></span>'}${q.parts?.length ? `<span class="small muted">${qSubCount(q)}</span>` : ''}</div>
    ${q.parts?.length ? qSubList(q, false) : ''}
    <div class="small muted" style="margin-top:4px">Asked in ${qAskedShort(q)}
      ${qInfo(q).status !== 'open' ? ` · answered in ${qSolvers(q).map((r) => `<a href="#/refs/${r.ref}">${esc(refShort(r.ref))}</a>`).join(', ') || 'the database'}` : ''}</div>
  </div>`;
}

function viewQuestions(params, id) {
  const m = main();
  m.className = '';
  const all = (Z.raw.questions || []).slice().sort((a, b) => firstAsked(a) - firstAsked(b) || a.id.localeCompare(b.id));
  const listed = all.filter(qInMode); // the list follows the mode; a question's own page is always shown
  if (id) {
    const q = all.find((x) => x.id === id);
    if (!q) { m.innerHTML = '<h1>Unknown question</h1><p><a href="#/questions">All questions</a></p>'; return; }
    const st = qInfo(q);
    const solvers = st.status !== 'open' ? qSolvers(q) : [];
    const stm = qStatements(q);
    const over = qFormal(q)[0]?.over || 'rca0';
    m.innerHTML = `<p><a href="#/questions">← Open questions</a></p>
      <div class="row" style="gap:8px;align-items:center">${qBadge(q)}${q.kind === 'conjecture' ? '<span class="badge folk">conjecture</span>' : ''}</div>
      <h1 class="q-title">${q.question ? rich(q.question) : `${q.parts.length} related questions`}</h1>
      ${q.parts?.length ? qSubList(q, true) : ''}
      <p><b>${q.asked.length > 1 ? 'Asked in' : 'Asked in'}</b> ${q.asked.map((a) => `<a href="#/refs/${a.ref}">${esc(refShort(a.ref))}</a>${a.loc ? `, ${esc(a.loc)}` : ''}`).join('; ')}.</p>
      ${st.status !== 'open' ? `<div class="verdict ${st.status === 'resolved' ? 'implies' : 'open'}">
        <b>${st.status === 'resolved' ? 'Resolved' : `Partially answered${q.parts?.length ? ` (${qSubCount(q)})` : ''}`}</b>${q.answer ? ` — ${esc(q.answer)}` : ''}
        ${solvers.length ? `<div class="small" style="margin-top:4px">Answered in ${solvers.map((r) => `<a href="#/refs/${r.ref}">${esc(refShort(r.ref))}</a>${r.loc ? `, ${esc(r.loc)}` : ''}`).join('; ')}.</div>` : ''}</div>`
        : `<div class="verdict open"><b>Open.</b> ${qFormal(q).length ? 'None of its parts is settled by the results of the database.' : 'No answer is recorded.'}</div>`}
      ${st.status !== 'resolved' ? `<div class="row" style="margin:10px 0">
        <button class="btn primary" data-suggest="" data-question="${esc(q.id)}" title="The facts that answer it, with their sources (signed in with ORCID)">Answer with facts</button>
        <button class="btn" data-scroll="q-discussion">Discussion (${C.questionComments(q.id).length})</button></div>` : ''}
      ${q.context ? `<h2>Context</h2><div class="context">${richCite(q.context)}</div>` : ''}
      ${st.parts.length ? `<h2>In the database</h2>
        <p class="small muted">The question as comparisons of the zoo. Click a row for the proof or the current state of knowledge.</p>
        <table class="grid q-parts">${st.parts.map((p) => {
          const R = Z.R[p.r];
          const v = { implies: ['yes', 'yes'], separated: ['no', 'no'], open: ['open', 'open'] }[p.status] || [p.status, 'na'];
          return `<tr data-pair="${p.a},${p.b},${p.r}" style="cursor:pointer">${p.sub !== undefined ? `<td class="small muted">${p.sub + 1}.</td>` : ''}<td>Does ${sLink(p.a, p.r)} imply ${sLink(p.b, p.r)} over ${esc(R.short)}?</td>
            <td class="c ${v[1]}"><b>${v[0]}</b></td></tr>`;
        }).join('')}</table>` : ''}
      ${stm.length ? `<h2>Statements</h2><div class="rel-list">${stm.map((s) => `<a class="chip" href="#/s/${s}" style="color:var(--ink)">${L(idx(s))}</a>`).join('')}</div>
        <p><a class="btn small" href="#/diagram?s=${stm.join(',')}&r=${over}&sep=1&open=1">Diagram of these statements</a></p>` : ''}
      <h2 id="q-discussion">Discussion</h2><div id="q-thread"></div>`;
    drawThread(q);
    m.onclick = (e) => {
      const sc = e.target.closest('[data-scroll]');
      if (sc) { document.getElementById(sc.dataset.scroll)?.scrollIntoView({ behavior: 'smooth' }); return; }
      const t = e.target.closest('[data-pair]');
      if (t && !e.target.closest('a')) { const [a, b, r] = t.dataset.pair.split(',').map(Number); pairPanel(a, b, r); }
    };
    return;
  }
  const c = questionCounts();
  m.innerHTML = `<h1>Open questions</h1>
    <p class="muted">Questions and conjectures stated explicitly in the literature, with their status. When a question can be phrased as comparisons of the zoo,
      its status is derived from the database, so it becomes resolved as soon as the answering result is entered.</p>
    <div class="filters">
      <input class="text" id="q-q" placeholder="Search…" value="${esc(params.get('q') || '')}" style="width:220px">
      <select id="q-status"><option value="">All (${listed.length})</option><option value="open">Open (${c.open})</option>
        <option value="partial">Partially answered (${c.partial})</option><option value="resolved">Resolved (${c.resolved})</option></select>
      <select id="q-sort"><option value="asc">Oldest first</option><option value="desc">Newest first</option></select>
    </div>
    <div id="q-count" class="small muted"></div><div id="q-list"></div>`;
  if (params.get('status')) $('#q-status').value = params.get('status');
  const sid = params.get('s');
  const draw = () => {
    const text = $('#q-q').value.trim().toLowerCase(), stv = $('#q-status').value, dir = $('#q-sort').value === 'desc' ? -1 : 1;
    const hit = (q) => !text || [qText(q), q.context, q.id, ...q.asked.map((a) => refShort(a.ref)), ...qStatements(q).map((s) => S(idx(s)).name + ' ' + hay[idx(s)].ascii)]
      .join(' ').toLowerCase().includes(text);
    const list = listed.filter((q) => (!stv || qInfo(q).status === stv) && (!sid || qStatements(q).includes(sid)) && hit(q))
      .sort((a, b) => dir * (firstAsked(a) - firstAsked(b)));
    $('#q-count').textContent = `${list.length} question${list.length === 1 ? '' : 's'}${sid ? ` about ${S(idx(sid))?.name || sid}` : ''}`;
    $('#q-list').innerHTML = lazy(list, questionRow, { size: 30, noun: 'questions', empty: '<p class="muted">No question matches.</p>' });
  };
  ['#q-q', '#q-status', '#q-sort'].forEach((x) => $(x).addEventListener('input', draw));
  draw();
}

// ---- front page -------------------------------------------------------------
function zooCounts() { // derived facts over all (statement, statement, reduction) triples
  if (zooCounts.c) return zooCounts.c;
  let nI = 0, nN = 0, nO = 0;
  for (let r = 0; r < Z.R.length; r++) for (let a = 0; a < Z.n; a++) for (let b = 0; b < Z.n; b++) {
    if (a === b) continue;
    const st = Z.status(r, a, b);
    if (st === 'implies') nI++; else if (st === 'separated') nN++; else if (st === 'open') nO++;
  }
  return (zooCounts.c = { nI, nN, nO });
}
const fmt = (n) => n.toLocaleString('en-US');
const newest = (list) => list.filter((x) => x[1]._t).sort((a, b) => b[1]._t - a[1]._t || b[1]._pos - a[1]._pos);
const presetHref = (z) => `#/diagram?s=${z.statements.join(',')}&r=${z.reduction}&sep=1&open=0`;

function viewHome() {
  const m = main();
  m.className = 'home';
  const mains = Z.S.filter((s, i) => !s.conjunction && !s.op && !s.formulationOf && !s.minor && inMode(i)).length;
  const refs = Object.values(Z.raw.references);
  const parsed = refs.filter((r) => /^pdf/.test(r.read || '')).length;
  const modeResults = Z.raw.results.filter(resInMode);
  const cited = new Set(modeResults.flatMap((r) => (r.refs || []).map((x) => x.ref))).size;
  const lastDate = Z.raw.results.concat(Z.raw.statements).reduce((d, x) => (x._date > d ? x._date : d), '');
  const N = 6;
  const recentRefs = newest(Object.entries(Z.raw.references)).slice(0, N);
  const recentStmts = newest(Z.S.map((s, i) => [i, Z.raw.statements.find((x) => x.id === s.id) || s])).filter(([i]) => !S(i).conjunction && !S(i).minor && inMode(i)).slice(0, N);
  const recentRes = newest(Z.raw.results.map((res, ri) => [ri, res]).filter(([, res]) => resInMode(res))).slice(0, N);
  const stat = (num, label, href, title = '') => `<a class="card stat" href="${href}" title="${esc(title)}"><div class="num">${num}</div><div class="small muted">${label}</div></a>`;
  m.innerHTML = `
    <section class="hero">
      <h1>The Reverse Mathematics Zoo</h1>
      <p class="muted">Principles of reverse mathematics and the Weihrauch lattice, how they compare under ${Z.R.length} notions of reduction, and where each fact was proved.</p>
      <div class="search big"><input id="home-q" type="search" placeholder="Search a statement or a paper — RT22, WKL, Ramsey, induction, Hirst…" autocomplete="off" autofocus>
        <div id="home-pop" class="popover" hidden></div></div>
      <div class="chips hero-tags">${Z.raw.tags.map((t) => `<a class="chip" href="#/catalogue?tags=${t.id}">${esc(t.name)}</a>`).join('')}</div>
    </section>
    <section class="home-bases card">
      <div class="row"><h2 class="grow">Base systems</h2><span class="small muted">${state.bases.length} of ${BASES.length} selected</span></div>
      ${basesPanel(1.4)}
    </section>

    <div class="stats">
      ${stat(fmt(mains), 'principles', '#/catalogue', `${Z.S.length} statements counting all formulations and combinations`)}
      ${stat(fmt(modeResults.length), 'cited results', '#/results')}
      ${stat(fmt(cited), 'papers cited', '#/refs', `${refs.length} papers in the bibliography`)}
      ${stat(fmt(parsed), 'papers read in full', '#/refs', 'Papers whose full text was parsed when building the database')}
      ${(() => { const c = questionCounts(); return stat(fmt(c.open), 'open questions', '#/questions?status=open',
        `Questions stated explicitly in the literature and still unanswered (${c.partial} more are partially answered, ${c.resolved} resolved)`); })()}
      ${Z.raw.review?.open ? stat(fmt(Z.raw.review.open), 'proposals to review', '#/review', 'Results, statements and leads proposed by the AI reader and the consolidation, not yet in the database') : ''}
    </div>

    <h2>Predefined zoos</h2>
    <p class="small muted">Each opens the diagram of a classical selection of statements (it replaces your current selection).</p>
    <div class="presets">${(Z.raw.zoos || []).filter((z) => rInMode(Z.ridx.get(z.reduction))).map((z) => {
      const R = Z.R[Z.ridx.get(z.reduction)];
      return `<a class="card preset" href="${presetHref(z)}">
        <div class="row"><h3 class="grow">${esc(z.name)}</h3><span class="badge" title="${esc(R.name)}">${esc(R.short)}</span></div>
        <p class="small muted">${rich(z.description)}</p>
        <div class="preset-labels">${z.statements.map((id) => `<span>${L(idx(id))}</span>`).join('')}</div></a>`;
    }).join('')}</div>

    <h2>Recently added${lastDate ? ` <span class="small muted">· last update ${esc(lastDate)}</span>` : ''}</h2>
    <div class="recent">
      <div class="card"><h3><a href="#/results">Results</a></h3><ul>${recentRes.map(([ri, res]) =>
        `<li>${resultFact(res)}<div class="small muted">${(res.refs || []).slice(0, 2).map(refLink).join('; ') || ({ ai: 'AI-derived', direct: 'direct consequence', contributed: 'contributed' }[res.provenance] || 'folklore')} · ${esc(res._date)}</div></li>`).join('')}</ul></div>
      <div class="card"><h3><a href="#/catalogue">Statements</a></h3><ul>${recentStmts.map(([i, s]) =>
        `<li>${sLink(i)} <span class="muted">${esc(S(i).name)}</span><div class="small muted">${esc(s._date)}</div></li>`).join('')}</ul></div>
      <div class="card"><h3><a href="#/refs">Papers</a></h3><ul>${recentRefs.map(([k, r]) =>
        `<li><a href="#/refs/${k}"><i>${rich(r.title)}</i></a><div class="small muted">${esc(refShort(k))} · ${esc(r._date)}</div></li>`).join('')}</ul></div>
    </div>`;
  const q = $('#home-q');
  attachSearch(q, $('#home-pop'), (i) => { location.hash = '#/s/' + S(i).id; }, { papers: true, query: true });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !queryOn() && $('#home-pop').hidden && q.value.trim()) location.hash = '#/catalogue?q=' + encodeURIComponent(q.value.trim());
  });
}

// ---- catalogue ------------------------------------------------------------
function viewCatalogue(params) {
  const q = params.get('q') || '';
  const tags = new Set((params.get('tags') || '').split(',').filter(Boolean));
  const over = new Set((params.get('over') || '').split(',').filter(Boolean));
  const showForms = params.get('forms') !== '0';
  let showConj = params.get('conj') === '1';
  let showOps = params.get('ops') === '1';
  let showMinor = params.get('minor') === '1';
  const m = main();
  m.className = '';
  const setParams = (next) => {
    const p = new URLSearchParams();
    if (next.q) p.set('q', next.q);
    if (next.tags.size) p.set('tags', [...next.tags].join(','));
    if (next.over.size) p.set('over', [...next.over].join(','));
    history.replaceState(null, '', '#/catalogue?' + p.toString());
    draw(next);
  };
  m.innerHTML = `
    <div class="cat-layout">
      <aside class="facets">
        <input class="text" id="cat-q" type="search" placeholder="Filter…" value="${esc(q)}">
        <h3>Studied over</h3><div class="chips" id="over-chips"></div>
        <h3>Categories</h3><div class="chips" id="tag-chips"></div>
        <h3>Show</h3>
        <label class="toggle"><input type="checkbox" id="cat-conj" ${showConj ? 'checked' : ''}> Combinations (A + B)</label>
        <label class="toggle" title="Jumps, parallelizations, products and compositional products of problems (Weihrauch algebra)"><input type="checkbox" id="cat-ops" ${showOps ? 'checked' : ''}> Weihrauch operations (P′, P̂, P*, P × Q, P ⋆ Q)</label>
        <label class="toggle" title="Statements studied in a single paper or of secondary interest, such as classical theorems equivalent to a Big Five system; they are listed on the pages of the statements equivalent to them"><input type="checkbox" id="cat-minor" ${showMinor ? 'checked' : ''}> Minor statements (${Z.S.filter((s) => s.minor).length})</label>
        <h3>Database</h3>
        <div class="small muted">${Z.S.length} statements · ${Z.raw.results.length} results ·
          ${Object.keys(Z.raw.references).length} papers</div>
      </aside>
      <section><div class="row" style="margin-bottom:12px"><h1 style="margin:0" class="grow">Catalogue</h1>
        <span class="small muted" id="cat-count"></span>
        <button class="btn small" id="cat-selall" title="Add every statement of the list to the selection">+ Select all</button>
        <button class="btn small" id="cat-unselall" title="Remove the statements of the list from the selection" hidden>− Deselect all</button></div>
        <div class="cat-list" id="cat-list"></div></section>
    </div>`;
  const cur = { q, tags, over };
  let listed = [];
  const syncSelButtons = () => {
    const n = listed.filter((id) => !isSel(id)).length;
    $('#cat-selall').hidden = !n;
    $('#cat-selall').textContent = `+ Select all${n === listed.length ? '' : ' remaining'} (${n})`;
    $('#cat-unselall').hidden = !listed.some(isSel);
  };
  $('#cat-selall').addEventListener('click', () => {
    const add = listed.filter((id) => !isSel(id));
    if (add.length > 80 && !confirm(`Add ${add.length} statements to the selection? Diagrams of that size are slow to read.`)) return;
    state.sel = [...state.sel, ...add]; saveState(); renderTray(); draw(cur);
  });
  $('#cat-unselall').addEventListener('click', () => {
    const drop = new Set(listed);
    state.sel = state.sel.filter((id) => !drop.has(id)); saveState(); renderTray(); draw(cur);
  });
  $('#cat-q').addEventListener('input', (e) => setParams({ ...cur, q: (cur.q = e.target.value) }));
  $('#cat-conj').addEventListener('change', (e) => { showConj = e.target.checked; draw(cur); });
  $('#cat-ops').addEventListener('change', (e) => { showOps = e.target.checked; draw(cur); });
  $('#cat-minor').addEventListener('change', (e) => { showMinor = e.target.checked; draw(cur); });
  function draw(c) {
    let ids = c.q ? search(c.q, 1000)
      : Z.S.map((_, i) => i).sort((x, y) => (S(y).base ? 1 : 0) - (S(x).base ? 1 : 0) || hay[x].ascii.localeCompare(hay[y].ascii, 'en', { numeric: true }));
    ids = ids.filter(inMode);
    const matchesTags = (i) => [...c.tags].every((t) => (S(i).tags || []).includes(t));
    const tagCounts = new Map();
    ids.forEach((i) => (S(i).tags || []).forEach((t) => tagCounts.set(t, (tagCounts.get(t) || 0) + 1)));
    const overCounts = new Map();
    ids.filter(matchesTags).forEach((i) => FRAMES.forEach(([f]) => S(i).studied?.[f] && overCounts.set(f, (overCounts.get(f) || 0) + 1)));
    ids = ids.filter(matchesTags).filter((i) => [...c.over].every((f) => S(i).studied?.[f])).filter((i) => (showConj || !S(i).conjunction) && (showOps || !S(i).op) && (showMinor || !S(i).minor));
    $('#over-chips').innerHTML = FRAMES.map(([f, label, what]) => `<span class="chip ${c.over.has(f) ? 'on' : ''}" data-over="${f}"
      title="Statements studied with ${what} in at least one paper">${label} <span class="count">${overCounts.get(f) || 0}</span></span>`).join('');
    $('#over-chips').onclick = (e) => {
      const t = e.target.closest('[data-over]');
      if (!t) return;
      c.over.has(t.dataset.over) ? c.over.delete(t.dataset.over) : c.over.add(t.dataset.over);
      setParams(c);
    };
    $('#tag-chips').innerHTML = Z.raw.tags.map((t) => `<span class="chip ${c.tags.has(t.id) ? 'on' : ''}" data-tag="${t.id}" title="${esc(t.description)}">
      ${esc(t.name)} <span class="count">${tagCounts.get(t.id) || 0}</span></span>`).join('');
    $('#tag-chips').onclick = (e) => {
      const t = e.target.closest('[data-tag]');
      if (!t) return;
      c.tags.has(t.dataset.tag) ? c.tags.delete(t.dataset.tag) : c.tags.add(t.dataset.tag);
      setParams(c);
    };
    // group formulations under their main formulation; conjunctions last
    const shown = new Set(ids);
    const mains = [];
    for (const i of ids) {
      const s = S(i);
      const mainI = s.formulationOf ? idx(s.formulationOf) : i;
      if (!mains.includes(mainI)) mains.push(mainI);
    }
    mains.sort((x, y) => (!!S(x).conjunction - !!S(y).conjunction) || (!!S(x).op - !!S(y).op));
    $('#cat-count').textContent = `${ids.length} statement${ids.length === 1 ? '' : 's'}`;
    listed = ids.map((i) => S(i).id);
    syncSelButtons();
    $('#cat-list').innerHTML = lazy(mains, (i) => card(i, shown, showForms),
      { size: 30, noun: 'principles', empty: '<p class="muted">No statement matches.</p>' });
  }
  $('#cat-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sel]');
    if (b) { toggleSel(b.dataset.sel); b.classList.toggle('on', isSel(b.dataset.sel)); b.textContent = isSel(b.dataset.sel) ? '✓ Selected' : '+ Select'; syncSelButtons(); }
  });
  draw(cur);
}

// frameworks in which a statement has been studied in the literature (computed by the build)
const FRAMES = [['rca0', 'Over RCA₀', 'provability over RCA₀'], ['rca0star', 'Over RCA₀*', 'provability over RCA₀*'],
  ['weihrauch', 'Weihrauch', '(strong) Weihrauch reducibility']];
const frameBadges = (s, link = true) => FRAMES.filter(([f]) => s.studied?.[f]).map(([f, label, what]) => {
  const n = s.studied[f].length;
  const t = `Studied with ${what} in ${n} paper${n === 1 ? '' : 's'}`;
  return link ? `<a class="badge frame frame-${f}" href="#/catalogue?over=${f}" title="${t}">${label}</a>` : `<span class="badge frame frame-${f}" title="${t}">${label}</span>`;
}).join('');

function card(i, shown) {
  const s = S(i);
  const forms = Z.S.map((t, j) => [t, j]).filter(([t]) => t.formulationOf === s.id);
  const def = s.conjunction ? `Conjunction of ${s.conjunction.map((c) => sLink(idx(c))).join(' and ')}.` : richLinks(s.definition);
  return `<article class="card stmt-card">
    <div class="label">${sLink(i)}</div>
    <div>
      <div class="name"><a href="#/s/${s.id}" style="color:inherit">${esc(s.name)}</a>
        ${kindBadge(s)}
        ${s.todo ? '<span class="badge warn" title="The precise definition should be checked against the source">to check</span>' : ''}
        ${cautionBadge(s)}
        ${frameBadges(s)}</div>
      <div class="def">${def}</div>
      ${forms.length ? `<div class="forms">Other formulations: ${forms.map(([t, j]) =>
        `<a href="#/s/${t.id}" style="${shown.has(j) ? '' : 'opacity:.5'}">${L(j)}</a>`).join('')}</div>` : ''}
      <div class="tags">${(s.tags || []).map((t) => `<a class="chip" href="#/catalogue?tags=${t}">${esc(tagName(t))}</a>`).join('')}</div>
    </div>
    <button class="btn small sel-toggle ${isSel(s.id) ? 'on' : ''}" data-sel="${s.id}">${isSel(s.id) ? '✓ Selected' : '+ Select'}</button>
  </article>`;
}

// ---- statement page ---------------------------------------------------------
// tabs of the statement page: [id, label]; the tab is kept in the URL (?tab=…)
const STMT_TABS = [['overview', 'Overview'], ['position', 'Position'], ['properties', 'Properties'],
  ['literature', 'Literature'], ['questions', 'Questions'], ['results', 'Results']];
let relIndex; // computed once per zoo
function relatedHtml(i) {
  const rel = relatedStatements(Z, i, { index: (relIndex ||= relatedIndex(Z)), limit: 30 }).filter((x) => inMode(x.j)).slice(0, 12);
  if (!rel.length) return '';
  const why = (x) => x.papers.length
    ? `<span title="${esc(x.papers.map(refShort).join('; '))}">${x.papers.length} paper${x.papers.length === 1 ? '' : 's'} in common</span>`
    : `same area: ${x.tags.map((t) => esc(tagName(t))).join(', ')}`;
  const top = [S(i).id, ...rel.slice(0, 5).map((x) => S(x.j).id)];
  return `<div class="row h2row"><h2 class="grow">Related statements</h2>
      <a class="btn small" href="#/compare?s=${top.join(',')}" title="Replaces the current selection">Compare with the first five</a></div>
    <p class="small muted">Statements studied in the same papers (papers about many statements count less), then in the same area.</p>
    <table class="grid related">${rel.map((x) => `<tr><td>${sLink(x.j)}</td><td>${esc(S(x.j).name)}</td><td class="small muted">${why(x)}</td>
      <td class="c"><button class="btn small sel-toggle ${isSel(S(x.j).id) ? 'on' : ''}" data-sel="${S(x.j).id}">${isSel(S(x.j).id) ? '✓ Selected' : '+ Select'}</button></td></tr>`).join('')}</table>`;
}

function viewStatement(id, params = new URLSearchParams()) {
  const i = idx(id);
  const m = main();
  m.className = '';
  if (i === undefined) { m.innerHTML = `<h1>Unknown statement</h1><p><a href="#/catalogue">Back to the catalogue</a></p>`; return; }
  const s = S(i);
  const r = rIdx();
  const mainId = s.formulationOf || s.id;
  const mainI = idx(mainId);
  const family = [mainI, ...Z.S.map((t, j) => (t.formulationOf === mainId ? j : -1)).filter((j) => j >= 0)];
  const refsOf = (s.refs || []);
  const allResults = Z.raw.results.map((res, ri) => [res, ri]).filter(([res]) =>
    [res.from, res.to, res.statement, res.base].includes(s.id));
  const directResults = allResults.filter(([res]) => resInMode(res));
  const hiddenResults = allResults.length - directResults.length;
  const qs = (Z.raw.questions || []).filter((q) => qStatements(q).includes(s.id) && qInMode(q));
  const count = { literature: refsOf.length, questions: qs.length, results: directResults.length };
  const tabs = STMT_TABS.filter(([t]) => (t !== 'questions' || qs.length) && (t !== 'properties' || PGROUPS.some(([g]) => groupShown(g))));
  const tab = tabs.some(([t]) => t === params.get('tab')) ? params.get('tab') : 'overview';
  const panel = (t) => `<section class="tab-panel" data-panel="${t}"${t === tab ? '' : ' hidden'}>`;

  m.innerHTML = `
    <div class="stmt-head">
      <span class="label">${L(i)}</span>
      <h1 style="margin:0" class="grow">${esc(s.name)}</h1>
      ${C.live ? `<button class="btn" data-feedback="comment|statement|${s.id}" title="Comment or report an error (signed in with ORCID)">Comment</button>
        <button class="btn" data-suggest="${s.id}||" title="Contribute facts about ${esc(s.name)} that the database lacks (signed in with ORCID)">Contribute facts</button>` : ''}
      <button class="btn" data-watch="about ${s.id}" title="Be told of new relations, properties, results and questions about ${esc(s.name)} (Watchlist)">${watching(`about ${s.id}`) ? '★ Watched' : '☆ Watch'}</button>
      <button class="btn sel-toggle ${isSel(s.id) ? 'on' : ''}" data-sel="${s.id}">${isSel(s.id) ? '✓ Selected' : '+ Select'}</button>
    </div>
    <div class="row" style="margin:6px 0 14px">
      ${kindBadge(s)}
      ${(s.tags || []).map((t) => `<a class="chip" href="#/catalogue?tags=${t}">${esc(tagName(t))}</a>`).join('')}
      ${frameBadges(s)}
      ${s.aliases ? `<span class="small muted">Also: ${s.aliases.map(esc).join(', ')}</span>` : ''}
    </div>
    ${s.caution ? `<div class="caution-box"><b>⚠ Beware of the name.</b> ${richLinks(s.caution)}</div>` : ''}
    ${!inMode(i) ? `<p class="mode-note">${MODE().reductions.every((x) => !Z.inDomain(Z.ridx.get(x), i))
      ? `${L(i)} is a second-order sentence: the reductions of <b>${esc(MODE().name)}</b> compare problems only and do not apply to it.`
      : `${L(i)} is not studied in <b>${esc(MODE().name)}</b>: no cited result about it uses
      ${MODE().reductions.map((x) => esc(Z.R[Z.ridx.get(x)].short)).join(', ')}. Its relations there are those the database derives.`}
      <button class="btn small" id="mode-off">Show all bases</button></p>` : ''}
    <nav class="tabs" role="tablist">${tabs.map(([t, label]) => `<button role="tab" data-tab="${t}" aria-selected="${t === tab}">${label}${count[t] ? ` <span class="count">${count[t]}</span>` : ''}</button>`).join('')}</nav>

    ${panel('overview')}
    ${s.formulationOf ? `<p>A formulation of ${sLink(mainI)} (the main formulation of this principle).</p>` : ''}
    ${s.minor ? `<p class="small muted">A minor statement: studied in few papers or of secondary interest, it is hidden from the catalogue by default and listed on the pages of the statements equivalent to it.</p>` : ''}
    ${s.op ? `<p class="small">Weihrauch operation — ${{ jump: 'jump', par: 'parallelization', fin: 'finite parallelization', ufin: 'unbounded finite parallelization', diamond: 'diamond (closure under compositional product)', fop: 'first-order part', det: 'deterministic part', product: 'product', compose: 'compositional product' }[s.op]} of
      ${(s.args || []).map((x) => (idx(x) !== undefined ? sLink(idx(x)) : esc(x))).join(' and ')}. Such statements are hidden in the catalogue unless "Weihrauch operations" is checked.</p>` : ''}
    ${partsHtml(i)}
    ${s.todo ? `<p><span class="badge warn">definition to be checked</span> <span class="small muted">The precise statement should be checked against the source paper.</span></p>` : ''}
    ${s.omegaAbsolute === false ? `<p class="small muted">Not ω-absolute: its instances or solutions are defined by a non-arithmetical condition, so an ω-model may judge them differently from the real world. Its ω-model results are read inside the model, and are not derived from Weihrauch or computable reductions (see the reductions on the About page).</p>` : ''}
    ${s.form || s.firstOrder ? `<p class="small muted">Syntactic form: ${classHtml(s.form || 'arith')} (used by conservation results).</p>` : ''}
    <div class="card def-box">${s.conjunction ? `Conjunction of ${s.conjunction.map((c) => sLink(idx(c))).join(' and ')}.` : richLinks(s.definition)}</div>
    ${s.kind === 'problem' && s.instance ? `<div class="io">
      <div class="card"><h3>Instances</h3>${rich(s.instance)}</div>
      <div class="card"><h3>Solutions</h3>${rich(s.solution)}</div></div>`
      : s.kind === 'sentence' && !s.conjunction ? `<p class="small muted">A second-order sentence, not a problem: compared only over theories and ω-models.</p>` : ''}
    ${conceptsHtml(s)}

    ${!s.conjunction ? `<h2>Context</h2>
      ${s.context ? `<div class="context">${richCite(s.context)}</div>` : ''}
      ${glance(i, directResults)}` : ''}
    ${relatedHtml(i)}
    </section>

    ${panel('position')}
    ${family.length > 1 ? `<h2>Formulations</h2>
      <p class="small muted">How each formulation compares with the main one, ${L(mainI)}, at each notion of reduction.
      ≡ equivalent · &gt; main is strictly stronger · &lt; strictly weaker · | incomparable · ? unknown · – not applicable. Click a cell for proofs.</p>
      <div style="overflow-x:auto"><table class="grid" id="forms"><tr><th></th>${Z.R.filter((_, rr) => rInMode(rr)).map((R) => `<th class="c">${esc(R.short)}</th>`).join('')}</tr>
      ${family.filter((j) => j !== mainI).map((j) => `<tr><td>${sLink(j)}</td>${Z.R.map((_, rr) => rr).filter(rInMode).map((rr) => {
        const [sy, cls] = compareSym(Z.status(rr, mainI, j), Z.status(rr, j, mainI));
        return `<td class="c ${cls}" style="cursor:pointer" data-pair="${mainI},${j},${rr}">${sy}</td>`;
      }).join('')}</tr>`).join('')}</table></div>` : ''}

    <h2>Position in the zoo</h2>
    <div class="row" style="align-items:flex-start;gap:24px">
      <div id="rpick"></div>
      <div class="grow" id="rels"></div>
    </div>
    </section>

    ${panel('properties')}
    ${(() => {
      // properties of problems do not apply to sentences not formulated as problems.
      // Listed: the extremal known ones and the open ones (Z.salientProps); the
      // others follow through the implications between properties and are hidden
      // behind a toggle. Members of infinite families (low₂, Σ⁰₂…) appear only
      // where something is known about them or around them.
      // the groups (computability-theoretic, proof-theoretic, Weihrauch) are listed
      // separately; a mode shows only its groups
      const salient = new Set(Z.salientProps(i));
      const visible = (pi) => propShown(pi) && Z.propIn(pi, i);
      const rest = Z.raw.properties.map((p, pi) => pi).filter((pi) => visible(pi) && !salient.has(pi) && Z.prop(pi, i));
      const shown = Z.raw.properties.map((p, pi) => [p, pi]).filter(([, pi]) => visible(pi) && (salient.has(pi) || rest.includes(pi)));
      const notApplicable = PGROUPS.filter(([g]) => groupShown(g) && Z.raw.properties.some((p, pi) => p.group === g && !Z.propIn(pi, i)) && !Z.raw.properties.some((p, pi) => p.group === g && Z.propIn(pi, i)));
      const note = notApplicable.length
        ? `<p class="muted small">${L(i)} is not formulated as a problem (instances and solutions), so the ${notApplicable.map(([, t]) => t.toLowerCase()).join(' and the ')} do not apply to it.</p>` : '';
      const toggle = rest.length ? `<p class="small muted">Only the strongest properties ${L(i)} has, the weakest it fails and the open ones are listed; the rest follows from the
        implications between properties. <button class="btn small" id="props-all">Show ${rest.length} more</button></p>` : '';
      const where = (p) => (p.closedUnder ? (p.direction === 'equiv' ? `≡ for ${esc(Z.R[Z.ridx.get(p.closedUnder)].short)}` : esc(Z.R[Z.ridx.get(p.closedUnder)].short)) : '—');
      const tables = PGROUPS.map(([g, title]) => {
        const rows = shown.filter(([p]) => p.group === g);
        if (!rows.length) return '';
        return `<h3 class="res-group">${title}</h3><table class="grid props"><tr><th>Property</th><th class="c">Status</th><th>${g === 'weihrauch' ? 'Invariant under' : 'Preserved under'}</th></tr>
        ${rows.map(([p, pi]) => {
          const e = Z.prop(pi, i);
          const st = e ? (e.v ? '<span class="yes">✓ has</span>' : '<span class="no">✗ fails</span>') : '<span class="open">?</span>';
          const hid = !salient.has(pi);
          return `<tr data-prop="${pi}" style="cursor:pointer${hid ? ';display:none' : ''}"${hid ? ' class="implied"' : ''}><td>${esc(p.name)}${hid ? ' <span class="small muted">(follows)</span>' : ''}</td><td class="c">${st}</td><td class="small muted">${where(p)}</td></tr>`;
        }).join('')}</table>`;
      }).join('');
      return note + (shown.length ? `${toggle}<div id="props">${tables}</div>` : '<p class="muted">No property recorded.</p>');
    })()}
    </section>

    ${panel('literature')}
    <div class="row h2row"><h2 class="grow">Literature</h2>${refsOf.length || directResults.length ? bibButton('bib-stmt', 'BibTeX (literature + cited in results)') : ''}</div>
    ${refsOf.length ? `<ul class="reflist">${refsOf.map((rf) => `<li><span class="role">${esc(rf.role || '')}</span>${refFull(rf.ref)}${rf.loc ? ` — ${esc(rf.loc)}` : ''}</li>`).join('')}</ul>`
      : '<p class="muted">No reference recorded.</p>'}
    </section>

    ${qs.length ? `${panel('questions')}<p class="small muted">Open questions from the literature that mention ${L(i)}.</p>${qs.map(questionRow).join('')}</section>` : ''}

    ${panel('results')}
    <p class="small muted">Results of the database that mention ${L(i)} (the others are derived from them).${hiddenResults
      ? ` ${hiddenResults} more concern other bases (<button class="linkish" id="mode-off">show all bases</button>).` : ''}</p>
    ${resultGroups(directResults)}
    </section>
  `;
  // reduction picker + relations
  const drawRels = () => {
    $('#rpick').replaceChildren(reductionPicker(() => drawRels()));
    $('#rels').innerHTML = relations(i, rIdx());
  };
  drawRels();
  $('#bib-stmt')?.addEventListener('click', () => downloadBib(sortKeys([...refsOf.map((x) => x.ref), ...citedKeys(directResults)]), s.id));
  m.onclick = (e) => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { // switch tab without re-rendering; the URL keeps it for links and reloads
      const t = tb.dataset.tab;
      m.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === tb));
      m.querySelectorAll('[data-panel]').forEach((x) => { x.hidden = x.dataset.panel !== t; });
      history.replaceState(null, '', `#/s/${s.id}${t === 'overview' ? '' : `?tab=${t}`}`);
      return;
    }
    const b = e.target.closest('[data-sel]');
    if (b) { toggleSel(b.dataset.sel); b.classList.toggle('on'); b.textContent = isSel(b.dataset.sel) ? '✓ Selected' : '+ Select'; return; }
    const pc = e.target.closest('[data-pair]');
    if (pc) { const [a, b2, rr] = pc.dataset.pair.split(',').map(Number); pairPanel(a, b2, rr); return; }
    if (e.target.id === 'props-all') {
      const on = e.target.dataset.on !== '1';
      e.target.dataset.on = on ? '1' : '';
      m.querySelectorAll('#props tr.implied').forEach((tr) => { tr.style.display = on ? '' : 'none'; });
      e.target.textContent = on ? 'Show fewer' : `Show ${m.querySelectorAll('#props tr.implied').length} more`;
      return;
    }
    const pr = e.target.closest('[data-prop]');
    if (pr) propertyPanel(+pr.dataset.prop, i);
  };
}

// ---- statement context ----------------------------------------------------------
// Prose with $math$ and [@key] citations.
const richCite = (text) => String(text ?? '').split(/(\[@[^\]]+\])/g).map((p) => {
  const m = p.match(/^\[@([^\]]+)\]$/);
  return m ? `<a class="cite" href="#/refs/${m[1]}" title="${esc(Z.raw.references[m[1]]?.title || '')}">[${esc(refShort(m[1]))}]</a>` : rich(p);
}).join('');
// the concepts its definition uses (data/concepts.yaml, attached by the build)
function conceptsHtml(s) {
  const cs = (s._concepts || []).map((id) => (Z.raw.concepts || []).find((c) => c.id === id)).filter(Boolean);
  if (!cs.length) return '';
  return `<h2>Concepts</h2><dl class="concepts">${cs.map((c) => `<dt>${esc(c.term)}</dt><dd>${rich(c.definition)}
    <span class="small muted">(${(c.refs || []).map(refLink).join('; ')})</span></dd>`).join('')}</dl>`;
}
// text of a caution: [@ref] citations and [[id]] links to statements
const richLinks = (text) => String(text ?? '').split(/(\[\[[^\]]+\]\])/g).map((p) => {
  const m = p.match(/^\[\[([^\]]+)\]\]$/);
  return m ? (idx(m[1]) !== undefined ? sLink(idx(m[1])) : esc(m[1])) : richCite(p);
}).join('');
// the caution of a statement as plain text (titles, tooltips)
const cautionText = (s) => String(s.caution || '').replace(/\s*\(\[\[[^\]]+\]\]\)/g, '').replace(/\[\[([^\]]+)\]\]/g, (_, k) => (idx(k) !== undefined ? plain(S(idx(k)).label) : k))
  .replace(/\s*\[@[^\]]+\]/g, '').replace(/\$([^$]+)\$/g, (_, x) => plain(x));
const cautionBadge = (s) => (s.caution ? `<span class="badge caution" title="${esc(cautionText(s))}">⚠ name</span>` : '');
const BIG5 = ['rca0', 'wwkl', 'wkl', 'aca', 'atr', 'pi11ca'];
const listL = (js, r) => js.map((j) => sLink(j, r)).join(', ');
// A computed summary: literature, position among the Big Five, and counts at RCA₀ and W.
function glance(i, directResults) {
  const s = S(i), out = [];
  const byRole = (role) => (s.refs || []).filter((x) => x.role === role).map((x) => `<a href="#/refs/${x.ref}">${esc(refShort(x.ref))}</a>`);
  const origin = byRole('origin'), rm = byRole('rm');
  if (origin.length) out.push(`<b>Introduced</b> in ${origin.join(', ')}${rm.length ? `; first analysed in reverse mathematics or computability theory in ${rm.join(', ')}` : ''}.`);
  else if (rm.length) out.push(`<b>Analysed</b> in ${rm.join(', ')}.`);
  const papers = [...new Set(directResults.flatMap(([res]) => (res.refs || []).map((x) => x.ref)))].filter((k) => Z.raw.references[k]);
  if (papers.length) {
    const ys = papers.map((k) => Z.raw.references[k].year).filter(Boolean).sort();
    out.push(`<b>Literature:</b> ${directResults.length} result${directResults.length === 1 ? '' : 's'} of the database mention it, from ${papers.length} paper${papers.length === 1 ? '' : 's'}${ys.length ? ` (${ys[0]}${ys.at(-1) !== ys[0] ? `–${ys.at(-1)}` : ''})` : ''}.`);
  }
  // the framework lines are shown where the statement has been studied (all of them if nowhere yet)
  const studiedAny = !!s.studied && Object.keys(s.studied).length > 0;
  const shown = (f) => !studiedAny || !!s.studied[f];
  const r0 = Z.ridx.get('rca0');
  if (r0 !== undefined && rInMode(r0) && (MODE() || shown('rca0')) && Z.inDomain(r0, i) && !(s.base || []).includes('rca0')) {
    const b5 = BIG5.map(idx).filter((j) => j !== undefined && j !== i);
    const eq = b5.filter((j) => Z.status(r0, i, j) === 'implies' && Z.status(r0, j, i) === 'implies');
    if (BIG5.includes(s.id)) out.push('<b>Big Five:</b> it is one of them.');
    else if (eq.length) out.push(`<b>Big Five:</b> equivalent to ${listL(eq, r0)} over RCA₀.`);
    else {
      const above = b5.find((j) => Z.status(r0, j, i) === 'implies');
      const below = [...b5].reverse().find((j) => Z.status(r0, i, j) === 'implies' && !(S(j).base || []).includes('rca0'));
      const notAbove = above !== undefined && Z.status(r0, i, above) === 'separated';
      const parts = [];
      if (above !== undefined) parts.push(notAbove ? `implied by ${sLink(above, r0)}, but does not imply it` : `the weakest of them known to imply it is ${sLink(above, r0)}`);
      if (below !== undefined) parts.push(`it implies ${sLink(below, r0)}`);
      else if (Z.status(r0, idx('rca0'), i) === 'separated') parts.push('it is not provable in RCA₀');
      if (parts.length) out.push(`<b>Big Five:</b> ${parts.join('; ')}.`);
    }
  }
  const counts = (r) => {
    let imp = 0, by = 0, open = 0;
    const eq = [], minorEq = [];
    for (let j = 0; j < Z.n; j++) {
      if (j === i || S(j).conjunction || !Z.inDomain(r, j) || !inMode(j)) continue;
      const ab = Z.status(r, i, j), ba = Z.status(r, j, i);
      if (ab === 'implies' && ba === 'implies') { (S(j).minor ? minorEq : eq).push(j); continue; }
      if (S(j).minor) continue; // minor statements are not counted
      if (ab === 'implies') imp++;
      if (ba === 'implies') by++;
      if (ab === 'open' || ba === 'open') open++;
    }
    const R = Z.R[r];
    return `<b>Over ${esc(R.short)}:</b> ${eq.length ? `equivalent to ${listL(eq.slice(0, 6), r)}${eq.length > 6 ? ` and ${eq.length - 6} more` : ''}; ` : ''}implies ${imp} and is implied by ${by} of the zoo's statements; ${open} comparison${open === 1 ? '' : 's'} open.`
      + (minorEq.length ? `<div class="minor-eq"><b>Equivalent statements</b> (minor, not in the catalogue by default): ${minorEq.map((j) => sLink(j, r)).join(' · ')}</div>` : '');
  };
  const frames = MODE() ? MODE().reductions.map((rid) => [rid, null]) : [['rca0', 'rca0'], ['rca0star', 'rca0star'], ['w', 'weihrauch']];
  for (const [rid, f] of frames) {
    const r = Z.ridx.get(rid);
    if (r === undefined || !Z.inDomain(r, i) || (s.base || []).includes(rid)) continue;
    if (!f || (rid === 'rca0star' ? s.studied?.rca0star : shown(f))) out.push(counts(r));
  }
  return out.length ? `<ul class="glance">${out.map((x) => `<li>${x}</li>`).join('')}</ul>` : '';
}

function compareSym(ab, ba) {
  if (ab === 'na' || ba === 'na') return ['–', 'na'];
  if (ab === 'implies' && ba === 'implies') return ['≡', 'yes'];
  if (ab === 'implies' && ba === 'separated') return ['&gt;', 'yes'];
  if (ab === 'separated' && ba === 'implies') return ['&lt;', 'yes'];
  if (ab === 'separated' && ba === 'separated') return ['|', 'no'];
  if (ab === 'implies') return ['≥ ?', 'open'];
  if (ba === 'implies') return ['≤ ?', 'open'];
  return ['?', 'open'];
}

function relations(i, r) {
  if (!Z.inDomain(r, i)) return `<p class="muted">${L(i)} is not a problem, so it is not compared over ${esc(Z.R[r].name)}.</p>`;
  const groups = { eq: [], implies: [], impliedBy: [], notImp: [], notImpBy: [], openTo: [], openFrom: [] };
  for (let j = 0; j < Z.n; j++) {
    if (j === i || !Z.inDomain(r, j) || !inMode(j)) continue;
    const ab = Z.status(r, i, j), ba = Z.status(r, j, i);
    if (ab === 'implies' && ba === 'implies') { groups.eq.push(j); continue; }
    if (ab === 'implies') groups.implies.push(j);
    if (ba === 'implies') groups.impliedBy.push(j);
    if (ab === 'separated') groups.notImp.push(j);
    if (ba === 'separated') groups.notImpBy.push(j);
    if (ab === 'open') groups.openTo.push(j);
    if (ba === 'open') groups.openFrom.push(j);
  }
  const box = (title, list, dir) => `<div class="card"><h3>${title} <span class="muted">${list.length}</span></h3>
    ${lazy(list, (j) => `<span class="chip" data-pair="${dir ? `${i},${j}` : `${j},${i}`},${r}">${L(j, r)}</span>`,
      { size: 24, wrap: 'chips', noun: 'statements', empty: '<span class="small muted">none</span>' })}</div>`;
  const R = Z.R[r];
  return `<p class="small muted" style="margin-top:0">Over <b>${esc(R.name)}</b>. Click a statement for the proof.</p>
  <div class="rel-cols">
    ${box('Equivalent to', groups.eq, true)}
    ${box(`${L(i, r)} implies`, groups.implies, true)}
    ${box(`Implies ${L(i, r)}`, groups.impliedBy, false)}
    ${box(`${L(i, r)} does not imply`, groups.notImp, true)}
    ${box(`Does not imply ${L(i, r)}`, groups.notImpBy, false)}
    ${box(`Open: does ${L(i, r)} imply…`, groups.openTo, true)}
    ${box(`Open: does … imply ${L(i, r)}`, groups.openFrom, false)}
  </div>`;
}

const READ = {
  'pdf-zotero': ['full text parsed', 'The PDF (from the maintainer\'s Zotero library) was parsed when extracting results.'],
  'pdf-arxiv': ['full text parsed', 'The arXiv PDF was parsed when extracting results.'],
  'pdf-oa': ['full text parsed', 'An open-access PDF (arXiv, OpenAlex, Crossref or an author\'s page) was parsed when extracting results.'],
  'pdf-author': ['full text parsed', 'A PDF shared by a researcher on this site was parsed when extracting results.'],
  'pdf-local': ['full text parsed', 'A copy provided by the maintainer was parsed when extracting results.'],
  abstract: ['abstract read', 'Only the abstract was read; theorem numbers may be missing.'],
  screened: ['abstract screened', 'The abstract was only screened by keywords; results may be missing.'],
};
const readBadge = (r) => {
  const [label, title] = READ[r.read] || ['not read', 'This paper has not been read; its results come from other sources, if any.'];
  return `<span class="badge read-${r.read || 'none'}" title="${esc(title)}">${label}</span>`;
};
let abstractsP;
const loadAbstracts = () => (abstractsP ||= fetch('data/abstracts.json').then((r) => r.json()));

// ---- BibTeX export -----------------------------------------------------------
function downloadBib(keys, name) {
  const blob = new Blob([bibtex(Z.raw.references, [...new Set(keys)])], { type: 'application/x-bibtex' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name + '.bib' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const bibButton = (id, label = 'BibTeX') =>
  `<button class="btn small" id="${id}" title="Download the references in BibTeX format">⤓ ${label}</button>`;
const citedKeys = (results) => results.flatMap(([res]) => (res.refs || []).map((r) => r.ref));
const sortKeys = (keys) => [...new Set(keys)].filter((k) => Z.raw.references[k])
  .sort((a, b) => (Z.raw.references[a].year || 0) - (Z.raw.references[b].year || 0) || a.localeCompare(b));

function refFull(key) {
  const r = Z.raw.references[key];
  if (!r) return esc(key);
  return `${esc(r.authors.map(fullName).join(', '))}. <a href="#/refs/${key}"><i>${rich(r.title)}</i></a>. ${esc(r.venue)}, ${r.year}.
    ${r.doi ? `<a href="https://doi.org/${esc(r.doi)}" target="_blank" rel="noopener" class="small">doi</a>` : ''}
    ${r.arxiv ? `<a href="https://arxiv.org/abs/${esc(r.arxiv)}" target="_blank" rel="noopener" class="small">arXiv</a>` : ''}
    ${r.url && !r.doi ? `<a href="${esc(r.url)}" target="_blank" rel="noopener" class="small">link</a>` : ''}
    ${readBadge(r)}`;
}

// A fact that is an instance of a parametric result: hovering it (or focusing it) shows
// the general statement and its source (data/parametric.yaml).
function resultFact(res) {
  const core = resultFactCore(res);
  const p = res.instanceOf && (Z.raw.parametric || []).find((x) => x.id === res.instanceOf);
  if (!p) return core;
  return `<span class="param-inst" tabindex="0">${core}<span class="param-pop" role="tooltip"><b>Instance${res._params ? ` (${esc(res._params)})` : ''} of:</b>
    ${rich(p.text)}<span class="small muted"> — ${(p.refs || []).map(refLink).join('; ')}</span>${p.note ? `<span class="small"> ${rich(p.note)}</span>` : ''}</span></span>`;
}
function resultFactCore(res) {
  const R = (id) => Z.R[Z.ridx.get(id)];
  const overs = [].concat(res.over || []);
  const r0 = Z.ridx.get(overs[0]);
  const over = overs.map((o) => esc(rShort(Z.ridx.get(o), idx(res.from), idx(res.to)))).join(', ');
  if (res.type === 'property') {
    const p = Z.raw.properties[Z.pidx.get(res.property)];
    return `${sLink(idx(res.statement))} ${res.value ? '<span class="yes">has</span>' : '<span class="no">fails</span>'} ${esc(p.name)}`;
  }
  if (res.type === 'conservation') {
    const cls = classHtml(res.class);
    // "B + S is Γ-conservative over B": the base system B is RCA₀ + the base statement, or the
    // base statement itself when it is a base system (RCA₀, RCA₀*, PA); S is added to it (a
    // conjunct of S that is the base itself is not repeated)
    const r0 = Z.ridx.get('rca0');
    const b = idx(res.base), s = idx(res.statement);
    const baseSys = S(b).base?.length ? sLink(b, r0) : `RCA₀ + ${sLink(b, r0)}`;
    const parts = S(s).conjunction ? S(s).conjunction.filter((c) => c !== res.base).map((c) => sLink(idx(c), r0)) : [sLink(s, r0)];
    return `${baseSys} + ${parts.join(' + ')} is ${res.value === false ? '<b class="no">not</b> ' : ''}<b>${cls}</b>-conservative over ${baseSys}`;
  }
  const arrow = { implication: '<span class="yes">⇒</span>', equivalence: '<span class="yes">⇔</span>', separation: '<span class="no">⇏</span>' }[res.type];
  return `<span class="res-stmt">${sLink(idx(res.from), r0)} ${arrow} ${sLink(idx(res.to), r0)}</span> <span class="muted small">over ${over}</span>`;
}
// results of one statement, by kind: implications and equivalences, separations,
// properties, conservation (one table each, in the same tab)
const RESULT_GROUPS = [
  ['Implications and equivalences', (r) => r.type === 'implication' || r.type === 'equivalence'],
  ['Separations', (r) => r.type === 'separation'],
  ...PGROUPS.map(([g, title]) => [title, (r) => r.type === 'property' && Z.raw.properties[Z.pidx.get(r.property)]?.group === g]),
  ['Conservation', (r) => r.type === 'conservation'],
];
function resultGroups(list) {
  if (!list.length) return '<p class="muted">None.</p>';
  return RESULT_GROUPS.map(([title, test]) => {
    const part = list.filter(([res]) => test(res));
    return part.length ? `<h3 class="res-group">${title} <span class="count">${part.length}</span></h3>${resultsTable(part)}` : '';
  }).join('');
}
// one result on its own page (#/result/<key>): the fact, its sources and its full proof
function viewResult(key) {
  const m = main();
  m.className = '';
  const ri = Z.raw.results.findIndex((r) => r._key === key);
  if (ri < 0) { m.innerHTML = '<h1>Unknown result</h1><p><a href="#/results">All results</a></p>'; return; }
  const res = Z.raw.results[ri];
  const ids = [res.from, res.to, res.statement, res.base].filter((x) => x && idx(x) !== undefined);
  m.innerHTML = `<p><a href="#/results">← Results</a></p>
    <h1 class="q-title">${resultFact(res)}</h1>
    <div class="card">${resultCite(ri, { open: true })}</div>
    ${ids.length ? `<h2>Statements</h2><div class="rel-list">${ids.map((s) => `<a class="chip" href="#/s/${s}" style="color:var(--ink)">${L(idx(s))}</a>`).join('')}</div>` : ''}`;
}

function resultsTable(list, size = 25) {
  return lazy(list, ([res, ri]) => `<tr><td>${resultFact(res)}</td><td>${resultCite(ri)}</td></tr>`,
    { size, wrap: 'table', head: '<thead><tr><th>Result</th><th>Source</th></tr></thead>', noun: 'results' });
}

// ---- diagram --------------------------------------------------------------
let view = { k: 1, tx: 0, ty: 0 };
function viewDiagram(params) {
  if (params.get('s')) state.sel = params.get('s').split(',').filter((id) => idx(id) !== undefined);
  if (params.get('r') && Z.ridx.has(params.get('r'))) state.r = params.get('r');
  if (params.has('sep')) state.sep = params.get('sep') === '1';
  if (params.has('open')) state.open = params.get('open') === '1';
  saveState();
  const m = main();
  m.className = 'wide';
  m.style.padding = '0';
  m.innerHTML = `<div class="diagram-page">
    <aside class="diagram-side">
      <h3>Notion of reduction</h3><div id="rpick"></div>
      <h3>Show</h3>
      <label class="toggle"><input type="checkbox" id="t-sep" ${state.sep ? 'checked' : ''}> Separations</label>
      <label class="toggle"><input type="checkbox" id="t-open" ${state.open ? 'checked' : ''}> Open questions</label>
      <h3>Statements</h3>
      <div class="search" style="width:100%;margin-bottom:8px"><input id="add-q" type="search" placeholder="Add a statement…" autocomplete="off"><div id="add-pop" class="popover" hidden></div></div>
      <div class="row" style="margin-bottom:8px">
        <select id="add-tag" style="width:auto;flex:1"><option value="">Add a whole category…</option>
          ${Z.raw.tags.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
        <button class="btn small" id="clear-sel">Clear</button>
      </div>
      <div class="sel-list" id="sel-list"></div>
      <div id="excluded" class="small muted" style="margin-top:8px"></div>
      <h3>Legend</h3>
      <div class="legend">
        <div><svg width="44" height="10"><path d="M2 5H34" stroke="var(--ink)" stroke-width="1.6"/><path d="M34 1L42 5L34 9z" fill="var(--ink)"/></svg> implies (Hasse edge)</div>
        <div><svg width="44" height="10"><path d="M2 5H34" stroke="var(--no)" stroke-width="1.4" stroke-dasharray="6 4"/><path d="M34 1L42 5L34 9z" fill="var(--no)"/></svg> does not imply</div>
        <div><svg width="44" height="10"><path d="M2 5H34" stroke="var(--open)" stroke-width="1.4" stroke-dasharray="2 4"/><path d="M34 1L42 5L34 9z" fill="var(--open)"/></svg> open</div>
        <div><span class="endorse e-one static">✓</span> <span class="endorse e-several static">✓</span> every result of the proof endorsed (by someone, by several readers)</div>
        <div class="small muted">Stronger statements are higher. Equivalent statements share a node. Separations and open questions are reduced to the strongest ones (strongest hypothesis, weakest conclusion). Hover a node to see what it implies; click an arrow for its proof.</div>
      </div>
      <h3>Share</h3>
      <div class="row"><button class="btn small" id="copy-link">Copy link</button><button class="btn small" id="export-svg">Export SVG</button></div>
      ${C.live ? '<h3>My diagrams</h3><div id="my-diagrams"></div>' : ''}
    </aside>
    <div class="viewport" id="vp"><div class="stage" id="stage"></div>
      <div class="zoombar"><button class="btn small" id="z-in">+</button><button class="btn small" id="z-out">−</button><button class="btn small" id="z-fit">Fit</button></div>
    </div>
  </div>`;
  const redraw = () => {
    history.replaceState(null, '', '#/diagram?' + diagramParams());
    $('#rpick').replaceChildren(reductionPicker(redraw));
    drawSelList();
    drawDiagram();
    drawMyDiagrams();
  };
  const drawSelList = () => {
    $('#sel-list').innerHTML = state.sel.map((id) => `<div class="sel-item"><a href="#/s/${id}">${L(idx(id))}</a>
      <span class="small muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(S(idx(id)).name)}</span>
      <button class="x" data-rm="${id}" title="Remove">×</button></div>`).join('') || '<span class="small muted">Nothing selected.</span>';
  };
  $('#sel-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (b) { state.sel = state.sel.filter((x) => x !== b.dataset.rm); saveState(); redraw(); }
  });
  attachSearch($('#add-q'), $('#add-pop'), (i) => {
    if (!isSel(S(i).id)) state.sel.push(S(i).id);
    saveState(); redraw();
  });
  $('#add-tag').addEventListener('change', (e) => {
    const t = e.target.value;
    Z.S.forEach((s, i) => { if ((s.tags || []).includes(t) && !s.conjunction && !s.minor && inMode(i) && !isSel(s.id)) state.sel.push(s.id); });
    e.target.value = ''; saveState(); redraw();
  });
  $('#clear-sel').onclick = () => { state.sel = []; saveState(); redraw(); };
  $('#t-sep').onchange = (e) => { state.sep = e.target.checked; saveState(); redraw(); };
  $('#t-open').onchange = (e) => { state.open = e.target.checked; saveState(); redraw(); };
  $('#copy-link').onclick = async (e) => {
    try { await navigator.clipboard.writeText(location.href); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed'; }
    setTimeout(() => (e.target.textContent = 'Copy link'), 1500);
  };
  $('#export-svg').onclick = exportSvg;
  setupMyDiagrams();
  setupPanZoom();
  redraw();
}
const diagramParams = () => {
  const p = new URLSearchParams();
  p.set('s', state.sel.join(','));
  p.set('r', state.r);
  p.set('sep', state.sep ? '1' : '0');
  p.set('open', state.open ? '1' : '0');
  return p.toString().replace(/%2C/g, ',');
};


// ---- saved diagrams (live instance, signed in: docs/ENDORSEMENTS.md "Saved diagrams") ----
// A saved diagram is what its link holds: the statements (in order), the reduction and
// the two toggles. It is private to its owner; it is shared by its link (Copy link).
const diagramHref = (d) => `#/diagram?s=${d.s.join(',')}&r=${d.r}&sep=${d.sep ? 1 : 0}&open=${d.open ? 1 : 0}`;
const isCurrentDiagram = (d) => d.r === state.r && !!d.sep === state.sep && !!d.open === state.open
  && d.s.filter((id) => idx(id) !== undefined).join(',') === state.sel.join(',');
function diagramRows(list, { current = false } = {}) {
  return list.map((d) => {
    const n = d.s.filter((id) => idx(id) !== undefined).length;
    const red = Z.ridx.has(d.r) ? Z.R[Z.ridx.get(d.r)].short : d.r;
    const on = current && isCurrentDiagram(d);
    return `<div class="sel-item saved-diagram${on ? ' current' : ''}"><div class="dg-main"><a href="${diagramHref(d)}" title="Open this diagram (it replaces your current selection)">${esc(d.name)}</a>
      <span class="small muted">${n} statement${n === 1 ? '' : 's'} · ${esc(red)}${n < d.s.length ? ` · ${d.s.length - n} no longer in the zoo` : ''} · ${esc(String(d.updated || d.date).slice(0, 10))}</span></div>
      <button class="x" data-dg-del="${esc(d.id)}" title="Delete this diagram">×</button></div>`;
  }).join('');
}
function drawMyDiagrams() {
  const el = $('#my-diagrams');
  if (!el) return;
  if (!C.user) { el.innerHTML = `<p class="small"><a href="${C.loginUrl()}">Sign in with ORCID</a> <span class="muted">to save your diagrams.</span></p>`; return; }
  if (C.diagrams === null) {
    el.innerHTML = '<p class="small muted">Loading…</p>';
    C.listDiagrams().then(drawMyDiagrams).catch((e) => { el.innerHTML = `<p class="small no">${esc(e.message)}</p>`; });
    return;
  }
  const cur = C.diagrams.find(isCurrentDiagram);
  const name = $('#dg-name')?.value ?? cur?.name ?? '';
  el.innerHTML = `<form class="row" id="dg-save" style="margin-bottom:8px">
      <input id="dg-name" type="text" maxlength="100" placeholder="Name of this diagram" value="${esc(name)}" style="flex:1;min-width:0" required>
      <button class="btn small primary" type="submit" ${state.sel.length ? '' : 'disabled'}>Save</button></form>
    <div id="dg-msg" class="small"></div>
    <div class="sel-list">${diagramRows(C.diagrams, { current: true }) || '<span class="small muted">No saved diagram yet. Saved diagrams are private: share one with Copy link.</span>'}</div>`;
}
function setupMyDiagrams() {
  const el = $('#my-diagrams');
  if (!el) return;
  const msg = (t, cls = 'muted') => { const m = $('#dg-msg'); if (m) m.innerHTML = t ? `<span class="${cls}">${esc(t)}</span>` : ''; };
  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#dg-name').value.trim();
    if (!name) return;
    const same = C.diagrams.find((d) => d.name.toLowerCase() === name.toLowerCase());
    if (same && !isCurrentDiagram(same) && !confirm(`Replace your saved diagram “${same.name}”?`)) return;
    try {
      await C.saveDiagram({ name, s: state.sel, r: state.r, sep: state.sep, open: state.open });
      drawMyDiagrams();
      msg(same ? 'Replaced.' : 'Saved.', 'yes');
    } catch (err) { msg(err.message, 'no'); }
  });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-dg-del]');
    if (!b) return;
    const d = C.diagrams.find((x) => x.id === b.dataset.dgDel);
    if (!d || !confirm(`Delete your saved diagram “${d.name}”?`)) return;
    try { await C.deleteDiagram(d.id); drawMyDiagrams(); } catch (err) { msg(err.message, 'no'); }
  });
}

let lastDiagram;
function drawDiagram() {
  const r = rIdx();
  const v = orderView(Z, state.sel, r, { selectionOrder: state.sel });
  const stage = $('#stage');
  const vp = $('#vp');
  $('#excluded').innerHTML = v.excluded.length
    ? `Not shown (not problems, so not compared over ${esc(Z.R[r].short)}): ${v.excluded.map((id) => L(idx(id))).join(', ')}` : '';
  $('.empty-hint', vp)?.remove();
  if (!v.classes.length) {
    stage.innerHTML = '';
    vp.insertAdjacentHTML('beforeend', `<div class="empty-hint">Select statements from the catalogue or add them on the left.</div>`);
    return;
  }
  // 1. render nodes to measure them
  stage.innerHTML = v.classes.map((cl, ci) => {
    const others = cl.slice(1);
    return `<div class="dnode ${S(cl[0]).base ? 'base' : ''}" data-c="${ci}">${L(cl[0], r)}
      ${others.length ? `<span class="eq">≡ ${others.map((j) => L(j, r)).join(' ≡ ')}</span>` : ''}</div>`;
  }).join('');
  const els = $$('.dnode', stage);
  const sizes = els.map((el) => ({ w: el.offsetWidth, h: el.offsetHeight }));
  // 2. layout
  const g = layered(sizes, v.hasse, { hgap: 30, vgap: 62 });
  const pad = 40;
  g.nodes.forEach((nd, ci) => { els[ci].style.left = `${nd.x + pad}px`; els[ci].style.top = `${nd.y + pad}px`; });
  const W = g.width + 2 * pad, H = g.height + 2 * pad;
  stage.style.width = `${W}px`; stage.style.height = `${H}px`;
  // 3. edges
  const shift = (pts) => pts.map(([x, y]) => [x + pad, y + pad]);
  const imps = v.hasse.map(([a, b], k) => {
    const pts = shift(g.edges[k]);
    pts[pts.length - 1][1] -= 3; // leave room for the arrow head
    return { a, b, d: verticalSpline(pts), kind: 'imp' };
  });
  const box = (ci) => ({ x: g.nodes[ci].x + pad, y: g.nodes[ci].y + pad, w: g.nodes[ci].w, h: g.nodes[ci].h });
  const curved = (a, b, bend) => {
    const A = box(a), B = box(b);
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy) || 1;
    const cx = mx - (dy / len) * bend, cy = my + (dx / len) * bend;
    const clip = (P, tx, ty) => { // point on the border of P towards (tx, ty)
      const ux = tx - P.x, uy = ty - P.y;
      const s = Math.min((P.w / 2 + 3) / Math.abs(ux || 1e-9), (P.h / 2 + 3) / Math.abs(uy || 1e-9));
      return [P.x + ux * s, P.y + uy * s];
    };
    const p0 = clip(A, cx, cy), p1 = clip(B, cx, cy);
    return `M${p0[0].toFixed(1)},${p0[1].toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${p1[0].toFixed(1)},${p1[1].toFixed(1)}`;
  };
  const seps = state.sep ? v.separations.map(([a, b]) => ({ a, b, d: curved(a, b, 28), kind: 'sepa' })) : [];
  const opens = state.open ? v.open.map(([a, b]) => ({ a, b, d: curved(a, b, -28), kind: 'opn' })) : [];
  const all = [...imps, ...seps, ...opens];
  stage.insertAdjacentHTML('afterbegin', `<svg class="edges" width="${W}" height="${H}">
    <defs>
      <marker id="m-imp" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" style="fill:var(--ink)"/></marker>
      <marker id="m-hl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" style="fill:var(--accent)"/></marker>
      <marker id="m-sep" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" style="fill:var(--no)"/></marker>
      <marker id="m-opn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" style="fill:var(--open)"/></marker>
    </defs>
    ${all.map((e, k) => `<path class="${e.kind}" data-e="${k}" d="${e.d}" marker-end="url(#${{ imp: 'm-imp', sepa: 'm-sep', opn: 'm-opn' }[e.kind]})"/>
      <path class="hit" data-e="${k}" d="${e.d}"><title>${esc(plain(labelOf(v.reps[e.a], r)))} ${e.kind === 'imp' ? '⇒' : e.kind === 'sepa' ? '⇏' : '⇒?'} ${esc(plain(labelOf(v.reps[e.b], r)))}</title></path>`).join('')}
  </svg>`);
  lastDiagram = { v, g, all, W, H, r };
  // interactions
  const svg = $('svg.edges', stage);
  // endorsed arrows: a check at the middle of an arrow whose proof uses only endorsed
  // results (green: each by someone, bronze: each by several, like the marks of results)
  all.forEach((e, k) => {
    const lvl = arrowEndorsement(e.kind, v.reps[e.a], v.reps[e.b], r);
    if (!lvl) return;
    const path = $(`path.${e.kind}[data-e="${k}"]`, svg);
    const pt = path.getPointAtLength(path.getTotalLength() / 2);
    const [fill, line] = lvl >= 2 ? ['#b0703a', '#8f5a2b'] : ['#2f9e44', '#2b8a3e'];
    const title = lvl >= 2 ? 'Every result of this proof is endorsed by several readers' : 'Every result of this proof is endorsed';
    svg.insertAdjacentHTML('beforeend', `<g class="eb" data-e="${k}" transform="translate(${pt.x.toFixed(1)},${pt.y.toFixed(1)})"><title>${title}</title>
      <circle r="7" fill="${fill}" stroke="${line}" stroke-width="1"/><path d="M-3.2,0.2 L-1,2.6 L3.4,-2.4" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></g>`);
  });
  const less = (x, y) => x !== y && Z.I[r].has(v.reps[x] * Z.n + v.reps[y]);
  els.forEach((el, ci) => {
    el.addEventListener('mouseenter', () => {
      stage.classList.add('dim');
      el.classList.add('focus');
      els.forEach((o, cj) => { if (less(cj, ci)) o.classList.add('above'); if (less(ci, cj)) o.classList.add('below'); });
      all.forEach((e, k) => {
        if (e.kind !== 'imp') { if (e.a === ci || e.b === ci) $(`path.${e.kind}[data-e="${k}"]`, svg).classList.add('hl'); return; }
        // edge a → b lies in the cone of ci: above it (b ⪰ ci) or below it (a ⪯ ci)
        const upCone = e.b === ci || less(e.b, ci);
        const downCone = e.a === ci || less(ci, e.a);
        if (upCone || downCone) {
          const p = $(`path.imp[data-e="${k}"]`, svg);
          p.classList.add('hl'); p.setAttribute('marker-end', 'url(#m-hl)');
        }
      });
    });
    el.addEventListener('mouseleave', () => {
      stage.classList.remove('dim');
      els.forEach((o) => o.classList.remove('focus', 'above', 'below'));
      $$('path.hl', svg).forEach((p) => { p.classList.remove('hl'); if (p.classList.contains('imp')) p.setAttribute('marker-end', 'url(#m-imp)'); });
    });
    el.addEventListener('click', (e) => { if (!dragMoved) nodePanel(v, ci, r); e.stopPropagation(); });
  });
  svg.addEventListener('click', (e) => {
    const p = e.target.closest('[data-e]');
    if (!p || dragMoved) return;
    const ed = all[+p.dataset.e];
    pairPanel(v.reps[ed.a], v.reps[ed.b], r);
  });
  fit();
}

// endorsement of an arrow of the diagram (kind imp or sepa, a → b over r): 0 when some
// result of its proof is not endorsed (or it uses none), 1 when each is endorsed, 2 when
// each is endorsed by several readers
function arrowEndorsement(kind, a, b, r) {
  if (kind !== 'imp' && kind !== 'sepa') return 0;
  const rs = Z.sources({ t: kind === 'imp' ? 'I' : 'N', r, a, b });
  if (!rs.length) return 0;
  return Math.min(...rs.map((ri) => Math.min(2, C.endorsers(Z.raw.results[ri]._key).length)));
}

function nodePanel(v, ci, r) {
  const cl = v.classes[ci];
  const i = cl[0];
  const s = S(i);
  const others = v.classes.map((c, cj) => cj).filter((cj) => cj !== ci);
  const st = (cj) => Z.status(r, i, v.reps[cj]);
  openDrawer(`
    <div class="stmt-head"><span class="label" style="font-size:1.6rem">${L(i, r)}</span><h2 style="margin:0">${esc(s.name)}</h2></div>
    ${cl.length > 1 ? `<p>Equivalent over ${esc(Z.R[r].short)} to ${cl.slice(1).map((j) => sLink(j, r)).join(', ')}.</p>` : ''}
    <div class="card" style="margin:10px 0">${s.conjunction ? 'Conjunction.' : rich(s.definition)}</div>
    <p><a class="btn small" href="#/s/${s.id}">Open statement page</a>
       <button class="btn small" data-rmc="${ci}">Remove from diagram</button></p>
    <h3>Against the other displayed statements</h3>
    <table class="grid"><tr><th></th><th class="c">${L(i, r)} ⇒ it</th><th class="c">it ⇒ ${L(i, r)}</th></tr>
      ${others.map((cj) => `<tr><td>${L(v.reps[cj], r)}</td>
        <td class="c ${cls(st(cj))}" data-pair="${i},${v.reps[cj]},${r}" style="cursor:pointer">${sym(st(cj))}</td>
        <td class="c ${cls(Z.status(r, v.reps[cj], i))}" data-pair="${v.reps[cj]},${i},${r}" style="cursor:pointer">${sym(Z.status(r, v.reps[cj], i))}</td></tr>`).join('')}
    </table>`);
  drawer().onclick = (e) => {
    const pc = e.target.closest('[data-pair]');
    if (pc) { const [a, b, rr] = pc.dataset.pair.split(',').map(Number); pairPanel(a, b, rr); }
    const rm = e.target.closest('[data-rmc]');
    if (rm) {
      const ids = v.classes[+rm.dataset.rmc].map((j) => S(j).id);
      state.sel = state.sel.filter((x) => !ids.includes(x)); saveState(); closeDrawer(); route();
    }
  };
}
const cls = (st) => ({ implies: 'yes', separated: 'no', open: 'open', na: 'na' })[st] || '';

// pan & zoom
let dragMoved = false;
function applyView() { const st = $('#stage'); if (st) st.style.transform = `translate(${view.tx}px,${view.ty}px) scale(${view.k})`; }
function fit() {
  const vp = $('#vp'), st = $('#stage');
  if (!vp || !st) return;
  const W = st.offsetWidth, H = st.offsetHeight;
  const k = Math.min(1.4, vp.clientWidth / W, vp.clientHeight / H) * 0.96;
  view = { k, tx: (vp.clientWidth - W * k) / 2, ty: Math.max(8, (vp.clientHeight - H * k) / 2) };
  applyView();
}
function zoomAt(f, cx, cy) {
  const k2 = Math.min(4, Math.max(0.15, view.k * f));
  view.tx = cx - (cx - view.tx) * (k2 / view.k);
  view.ty = cy - (cy - view.ty) * (k2 / view.k);
  view.k = k2; applyView();
}
function setupPanZoom() {
  const vp = $('#vp');
  vp.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  let start = null;
  vp.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.zoombar')) return;
    start = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    dragMoved = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { dragMoved = true; vp.classList.add('dragging'); }
    if (dragMoved) { view.tx = start.tx + dx; view.ty = start.ty + dy; applyView(); }
  });
  window.addEventListener('pointerup', () => { start = null; vp.classList.remove('dragging'); setTimeout(() => (dragMoved = false), 0); });
  $('#z-in').onclick = () => zoomAt(1.25, vp.clientWidth / 2, vp.clientHeight / 2);
  $('#z-out').onclick = () => zoomAt(0.8, vp.clientWidth / 2, vp.clientHeight / 2);
  $('#z-fit').onclick = fit;
}

function exportSvg() {
  if (!lastDiagram) return;
  const stage = $('#stage');
  const cs = getComputedStyle(document.documentElement);
  const col = (v) => cs.getPropertyValue(v).trim();
  const svg = $('svg.edges', stage).cloneNode(true);
  $$('path.hit', svg).forEach((p) => p.remove());
  $$('path', svg).forEach((p) => {
    if (p.closest('.eb')) return;
    const c = getComputedStyle($(`path[data-e="${p.dataset.e}"].${p.classList[0]}`, stage) || p);
    p.setAttribute('stroke', c.stroke); p.setAttribute('stroke-width', c.strokeWidth);
    p.setAttribute('stroke-dasharray', c.strokeDasharray === 'none' ? '' : c.strokeDasharray); p.setAttribute('fill', 'none');
  });
  $$('marker path', svg).forEach((p) => p.setAttribute('fill', getComputedStyle($('marker path', stage)).fill));
  const nodes = $$('.dnode', stage).map((el) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    const x = parseFloat(el.style.left) - w / 2, y = parseFloat(el.style.top) - h / 2;
    return `<foreignObject x="${x}" y="${y}" width="${w + 2}" height="${h + 2}"><div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;width:${w}px;height:${h}px;border:1.5px solid ${col('--node-line')};border-radius:9px;background:${col('--node')};padding:6px 12px;text-align:center;white-space:nowrap;font-family:Inter,sans-serif;color:${col('--ink')}">${el.innerHTML}</div></foreignObject>`;
  }).join('');
  const W = lastDiagram.W, H = lastDiagram.H;
  const out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>@import url('https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css'); .eq{display:block;font-size:.78em;opacity:.7}</style>
<rect width="100%" height="100%" fill="${col('--bg')}"/>${svg.innerHTML}${nodes}</svg>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([out], { type: 'image/svg+xml' }));
  a.download = `rm-zoo-${state.r}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---- compare ----------------------------------------------------------------
function viewCompare(params) {
  if (params.get('s')) state.sel = params.get('s').split(',').filter((id) => idx(id) !== undefined);
  saveState();
  const m = main();
  m.className = 'wide';
  const ids = state.sel.map(idx).filter((i) => i !== undefined);
  if (!ids.length) { m.innerHTML = `<h1>Compare</h1><p class="muted">Select statements in the <a href="#/catalogue">catalogue</a> or open a <a href="#/">predefined zoo</a> first.</p>`; return; }
  const r = rIdx();
  const g = latticeLayout();
  // property columns: those listed on the page of some selected statement (its
  // extremal known properties and open ones, Z.salientProps)
  const salient = new Set(ids.flatMap((i) => Z.salientProps(i)));
  const pcols = Z.raw.properties.map((p, pi) => [p, pi]).filter(([, pi]) => salient.has(pi) && propShown(pi))
    .sort(([a], [b]) => PGROUPS.findIndex(([g]) => g === a.group) - PGROUPS.findIndex(([g]) => g === b.group));
  m.innerHTML = `
    <h1>Compare</h1>
    <p class="muted">Row <i>A</i>, column <i>B</i>: does <i>A</i> imply <i>B</i>? Each cell is the lattice of reductions below,
      coloured <span class="yes">implies</span> / <span class="no">does not imply</span> / <span class="open">open</span> / <span class="na">not applicable</span>.</p>
    <div class="row" style="align-items:flex-start;gap:32px">
      <div style="overflow-x:auto"><table class="matrix" id="mx">
        <tr><th></th>${ids.map((b) => `<th class="col">${L(b)}</th>`).join('')}</tr>
        ${ids.map((a) => `<tr><th style="text-align:right">${L(a)}</th>${ids.map((b) => a === b ? '<td class="diag"></td>'
          : `<td><span class="cell" data-pair="${a},${b}" title="${esc(plain(S(a).label))} ⇒ ${esc(plain(S(b).label))}: ${Z.R.map((R, rr) => [R, rr]).filter(([, rr]) => rInMode(rr)).map(([R, rr]) => `${R.short} ${sym(Z.status(rr, a, b))}`).join(', ')}">${latticeSvg({ small: true, status: (rr) => Z.status(rr, a, b) })}</span></td>`).join('')}</tr>`).join('')}
      </table></div>
      <div class="card"><h3>Key</h3>${latticeSvg({ pick: false })}<p class="small muted" style="max-width:${g.width + 10}px">Finer reductions are higher.</p></div>
    </div>

    ${!pcols.length ? '' : `<h2>Properties</h2>
    <p class="muted small">✓ has · ✗ fails · ? unknown. Columns where every selected statement agrees are highlighted. Click a cell for the proof.</p>
    <div style="overflow-x:auto"><table class="grid pmatrix"><tr><th></th>${pcols.map(([p, pi]) => {
      const vals = ids.filter((i) => Z.propIn(pi, i)).map((i) => Z.prop(pi, i)?.v);
      const common = vals.length && vals.every((x) => x === true) ? 'yes' : vals.length && vals.every((x) => x === false) ? 'no' : '';
      return `<th class="c" title="${esc(p.description)}">${esc(p.name)}${common ? ` <span class="${common}">●</span>` : ''}</th>`;
    }).join('')}</tr>
    ${ids.map((i) => `<tr><td>${sLink(i)}</td>${pcols.map(([p, pi]) => {
      if (!Z.propIn(pi, i)) return '<td class="c muted" title="Not formulated as a problem">–</td>';
      const e = Z.prop(pi, i);
      return `<td class="c ${e ? (e.v ? 'yes' : 'no') : 'open'}" data-prop="${pi},${i}">${e ? (e.v ? '✓' : '✗') : '?'}</td>`;
    }).join('')}</tr>`).join('')}</table></div>`}
    <h2>At ${esc(Z.R[r].name)}</h2>
    <div id="rpick"></div>
    <div id="eqs"></div>`;
  const drawEq = () => {
    $('#rpick').replaceChildren(reductionPicker(drawEq));
    const v = orderView(Z, state.sel, rIdx(), { selectionOrder: state.sel });
    $('#eqs').innerHTML = `<p>${v.classes.length} equivalence class${v.classes.length === 1 ? '' : 'es'}:
      ${v.classes.map((c) => c.map((j) => L(j, rIdx())).join(' ≡ ')).join(' · ')}</p>
      <p><a class="btn" href="#/diagram?${diagramParams()}">Open the diagram</a></p>`;
  };
  drawEq();
  m.onclick = (e) => {
    const c = e.target.closest('[data-pair]');
    if (c) { const [a, b] = c.dataset.pair.split(',').map(Number); pairPanel(a, b, rIdx()); return; }
    const p = e.target.closest('[data-prop]');
    if (p) { const [pi, i] = p.dataset.prop.split(',').map(Number); propertyPanel(pi, i); }
  };
}

// ---- results ------------------------------------------------------------------
function viewResults(params) {
  const m = main();
  m.className = '';
  m.innerHTML = `<h1>Results</h1>
    <p class="muted">The atomic facts of the database. Everything else in the zoo is derived from these.
      A result is missing? <a href="#" data-suggest="">Contribute it with its source</a>.</p>
    <div class="filters">
      <input class="text" id="f-q" placeholder="Statement…" value="${esc(params.get('q') || '')}" style="width:200px">
      <select id="f-type"><option value="">All types</option><option>implication</option><option>equivalence</option><option>separation</option><option>property</option><option>conservation</option></select>
      <select id="f-r"><option value="">${MODE() ? `All reductions of the selected bases` : 'All reductions'}</option>${Z.R.filter((_, r) => rInMode(r)).map((R) => `<option value="${R.id}">${esc(R.name)}</option>`).join('')}</select>
      <select id="f-prov"><option value="">Any provenance</option><option value="lit">From the literature</option>
        <option value="folk">Folklore</option><option value="direct">Direct consequences</option><option value="contributed">Contributed by researchers</option><option value="ai">AI-derived</option><option value="aiarg">Argument by AI</option>
        <option value="endorsed">Endorsed by a reader</option><option value="endorsed2">Endorsed by several readers</option></select>
      <label class="toggle"><input type="checkbox" id="f-check"> Needs check only</label>
      ${bibButton('bib-res', 'BibTeX of cited papers')}
    </div><div id="res"></div>`;
  let shown = [];
  const draw = () => {
    const q = $('#f-q').value.trim();
    const matchIds = q ? new Set(search(q, 1000).map((i) => S(i).id)) : null;
    const type = $('#f-type').value, rr = $('#f-r').value, chk = $('#f-check').checked, prov = $('#f-prov').value;
    const provOk = (res) => !prov
      || (prov === 'lit' && res.refs?.length && !res.folklore && !res.provenance)
      || (prov === 'direct' && res.provenance === 'direct')
      || (prov === 'contributed' && res.provenance === 'contributed')
      || (prov === 'folk' && res.folklore)
      || (prov === 'ai' && res.provenance === 'ai')
      || (prov === 'aiarg' && res.justification?.by === 'ai')
      || (prov === 'endorsed' && C.endorsers(res._key).length >= 1)
      || (prov === 'endorsed2' && C.endorsers(res._key).length >= 2);
    const list = Z.raw.results.map((res, ri) => [res, ri]).filter(([res]) => resInMode(res) &&
      (!type || res.type === type) &&
      (!rr || [].concat(res.over || []).includes(rr)) &&
      (!chk || res.status === 'needs-check') && provOk(res) &&
      (!matchIds || [res.from, res.to, res.statement, res.base].some((x) => matchIds.has(x))));
    shown = list;
    $('#res').innerHTML = `<p class="small muted">${list.length} result${list.length === 1 ? '' : 's'} citing ${(n => `${n} paper${n === 1 ? '' : 's'}`)(sortKeys(citedKeys(list)).length)}</p>${resultsTable(list, 50)}`;
  };
  $('#bib-res').addEventListener('click', () => downloadBib(sortKeys(citedKeys(shown)), 'rmzoo-results'));
  ['#f-q', '#f-type', '#f-r', '#f-check', '#f-prov'].forEach((s) => $(s).addEventListener('input', draw));
  draw();
}

// ---- literature ------------------------------------------------------------------
// errata (data/errata.yaml): wrong statements of a paper, with the correction
const ERRATUM_KINDS = { misprint: 'Misprint', error: 'Error', gap: 'Gap in the proof' };
const erratumHtml = (key) => {
  const list = (Z.raw.errata || []).filter((x) => x.ref === key);
  if (!list.length) return '';
  return `<h2>Errata</h2>${list.map((x) => `<div class="erratum">
    <div><b>${esc(x.loc)}</b> <span class="badge">${esc(ERRATUM_KINDS[x.kind] || x.kind)}</span></div>
    <div class="small"><span class="muted">Printed:</span> ${rich(x.claim)}</div>
    <div class="small"><span class="muted">Correction:</span> ${richLinks(x.correction)}</div>
    ${(x.refs || []).length ? `<div class="small muted">Sources: ${x.refs.map(refLink).join('; ')}</div>` : ''}</div>`).join('')}`;
};
function viewRefs(key) {
  const m = main();
  m.className = '';
  const refs = Object.entries(Z.raw.references).sort((a, b) => a[1].year - b[1].year || a[0].localeCompare(b[0]));
  const uses = (k) => Z.raw.results.map((res, ri) => [res, ri]).filter(([res]) => resInMode(res) && (res.refs || []).some((r) => r.ref === k));
  const intro = (k) => Z.S.map((s, i) => [s, i]).filter(([s, i]) => inMode(i) && (s.refs || []).some((r) => r.ref === k));
  if (key) {
    const r = Z.raw.references[key];
    if (!r) { m.innerHTML = '<h1>Unknown reference</h1>'; return; }
    const st = intro(key);
    m.innerHTML = `<p><a href="#/refs">← Literature</a></p>
      <h1>${rich(r.title)}</h1><p>${esc(r.authors.map(fullName).join(', '))} — ${esc(r.venue)}, ${r.year}
      ${r.doi ? ` · <a href="https://doi.org/${esc(r.doi)}" target="_blank" rel="noopener">doi:${esc(r.doi)}</a>` : ''}
      ${r.arxiv ? ` · <a href="https://arxiv.org/abs/${esc(r.arxiv)}" target="_blank" rel="noopener">arXiv:${esc(r.arxiv)}</a>` : ''}
      ${r.zbmath ? ` · <a href="https://zbmath.org/?q=an:${esc(r.zbmath)}" target="_blank" rel="noopener">Zbl ${esc(r.zbmath)}</a>` : ''}
      · ${readBadge(r)}${C.live ? ` · <a href="#" data-feedback="comment|reference|${key}">Comment or report an error</a>` : ''}</p>
      ${paperUploadPanel(key)}
      ${r.hasAbstract ? '<h2>Abstract</h2><div class="abstract" id="abstract"><span class="muted small">Loading…</span></div>' : ''}
      ${erratumHtml(key)}
      <details class="bib"><summary>BibTeX</summary><pre id="bib-one">${esc(bibtex(Z.raw.references, [key]))}</pre>
        <div class="row">${bibButton('bib-ref', 'Download')}<button class="btn small" id="bib-copy">Copy</button></div></details>
      ${st.length ? `<h2>Statements</h2><div class="rel-list">${st.map(([s, i]) => {
        const role = s.refs.find((x) => x.ref === key).role;
        return `<a class="chip" href="#/s/${s.id}" style="color:var(--ink)">${L(i)} <span class="muted">${esc(role || '')}</span></a>`;
      }).join('')}</div>` : ''}
      ${(() => {
        const asked = (Z.raw.questions || []).filter((q) => qInMode(q) && q.asked.some((a) => a.ref === key));
        const answered = (Z.raw.questions || []).filter((q) => qInMode(q) && qInfo(q).status !== 'open' && qSolvers(q).some((a) => a.ref === key));
        return (asked.length ? `<h2>Questions asked</h2>${asked.map(questionRow).join('')}` : '')
          + (answered.length ? `<h2>Questions answered</h2>${answered.map(questionRow).join('')}` : '');
      })()}
      <h2>Results</h2>${(() => {
        const other = Z.raw.results.filter((res) => !resInMode(res) && (res.refs || []).some((x) => x.ref === key)).length;
        return other ? `<p class="small muted">${other} more result${other === 1 ? '' : 's'} of this paper concern other bases (<button class="linkish" id="mode-off">show all bases</button>).</p>` : '';
      })()}${resultsTable(uses(key))}`;
    $('#bib-ref').addEventListener('click', () => downloadBib([key], key));
    if (r.hasAbstract) loadAbstracts().then((a) => {
      const el = $('#abstract');
      if (!el) return;
      const x = a[key];
      const src = x?.source === 'arxiv' ? `<a href="https://arxiv.org/abs/${esc(x.arxiv || r.arxiv)}" target="_blank" rel="noopener">arXiv</a>`
        : x?.source === 'pdf' ? 'the paper itself (extracted from the PDF; formulas were reconstructed automatically from the typesetting)'
        : 'OpenAlex — inline formulas are sometimes missing from abstracts taken from there';
      el.innerHTML = x ? `${rich(x.text)}<div class="small muted" style="margin-top:6px">Source: ${src}</div>` : '<span class="muted small">Not available.</span>';
    }).catch(() => { const el = $('#abstract'); if (el) el.innerHTML = '<span class="muted small">Could not load the abstract.</span>'; });
    $('#bib-copy').addEventListener('click', (e) => navigator.clipboard?.writeText($('#bib-one').textContent).then(() => { e.target.textContent = 'Copied'; }));
    wirePaperUpload();
    return;
  }
  const nUse = new Map();
  Z.raw.results.forEach((res) => resInMode(res) && (res.refs || []).forEach((r) => nUse.set(r.ref, (nUse.get(r.ref) || 0) + 1)));
  m.innerHTML = `<h1>Literature</h1>
    <p class="muted">${refs.length} papers. Papers with extracted results feed the zoo; the others come from Brattka's Bibliography on Weihrauch Complexity and sweeps of zbMATH Open and arXiv, and are waiting for their results to be entered.</p>
    <div class="filters"><input class="text" id="rq" placeholder="Author, title, year…" style="width:280px">
      <select id="rsrc"><option value="results">${MODE() ? `With results in ${esc(MODE().name)}` : 'With results in the zoo'}</option><option value="">All papers</option>
        <option value="weihrauch-bibliography">Weihrauch bibliography only</option><option value="arxiv">arXiv sweep only</option><option value="zbmath">zbMATH sweep only</option></select>
      <select id="rread"><option value="">Any reading status</option><option value="pdf">Full text parsed</option>
        <option value="abstract">Abstract read</option><option value="screened">Abstract screened</option><option value="none">Not read</option></select>
      <select id="rsort"><option value="desc">Newest first</option><option value="asc">Oldest first</option></select>
      ${bibButton('bib-lit', 'BibTeX of this list')}</div>
    <div id="rcount" class="small muted"></div><div id="rl"></div>`;
  const draw = () => {
    const q = $('#rq').value.toLowerCase();
    const src = $('#rsrc').value, dir = $('#rsort').value === 'asc' ? 1 : -1, rd = $('#rread').value;
    const readOk = (r) => !rd || (rd === 'pdf' ? /^pdf/.test(r.read || '') : rd === 'none' ? !r.read : r.read === rd);
    const list = refs.filter(([k, r]) => (!q || [k, r.title, r.venue, r.year, ...r.authors].join(' ').toLowerCase().includes(q)) &&
      (src === 'results' ? nUse.has(k) || intro(k).length : !src || r.source === src) && readOk(r))
      .sort((a, b) => dir * ((a[1].year || 0) - (b[1].year || 0)) || a[0].localeCompare(b[0]));
    shown = list.map(([k]) => k);
    $('#rcount').textContent = `${list.length} paper${list.length === 1 ? '' : 's'}`;
    $('#rl').innerHTML = lazy(list, ([k]) => {
      const u = nUse.get(k) || 0, s = intro(k).length;
      return `<div class="ref-entry">${refFull(k)}
        <div class="small muted">${u} result${u === 1 ? '' : 's'}${s ? ` · ${s} statement${s === 1 ? '' : 's'}` : ''}</div></div>`;
    }, { size: 40, noun: 'papers', empty: '<p class="muted">No paper matches.</p>' });
  };
  let shown = [];
  $('#bib-lit').addEventListener('click', () => downloadBib(shown, 'rmzoo-literature'));
  ['#rq', '#rsrc', '#rsort', '#rread'].forEach((sel) => $(sel).addEventListener('input', draw));
  draw();
}

// ---- about ---------------------------------------------------------------------
function viewAbout(params) {
  const m = main();
  m.className = '';
  const { nI, nN, nO } = zooCounts();
  const needs = Z.raw.results.filter((r) => r.status === 'needs-check').length;
  const nAi = Z.raw.results.filter((r) => r.provenance === 'ai').length;
  const nDirect = Z.raw.results.filter((r) => r.provenance === 'direct').length;
  const nFolk = Z.raw.results.filter((r) => r.folklore).length;
  const TABS = [['overview', 'Overview'], ['reductions', 'Reductions'], ['properties', 'Properties'], ['rules', 'Inference rules'], ['query', 'Query mode'], ['community', 'Community']];
  const tab = params.get('class') ? 'reductions' : TABS.some(([t]) => t === params.get('tab')) ? params.get('tab') : 'overview';
  const panel = (t) => `<section class="tab-panel" data-panel="${t}"${t === tab ? '' : ' hidden'}>`;
  m.innerHTML = `<h1>About the zoo</h1>
    <nav class="tabs" role="tablist">${TABS.map(([t, label]) => `<button role="tab" data-tab="${t}" aria-selected="${t === tab}">${label}</button>`).join('')}</nav>
    ${panel('overview')}
    <div class="stats">
      <div class="card"><div class="num">${Z.S.length}</div><div class="small muted">statements</div></div>
      <div class="card"><div class="num">${Z.raw.results.length}</div><div class="small muted">published results</div></div>
      <div class="card"><div class="num">${nI}</div><div class="small muted">derived implications</div></div>
      <div class="card"><div class="num">${nN}</div><div class="small muted">derived separations</div></div>
      <div class="card"><div class="num">${nO}</div><div class="small muted">open pairs</div></div>
      <div class="card"><div class="num">${nFolk}</div><div class="small muted"><a href="#/results">folklore results</a></div></div>
      <div class="card"><div class="num">${nDirect}</div><div class="small muted">direct consequences</div></div>
      <div class="card"><div class="num">${nAi}</div><div class="small muted">AI-derived results</div></div>
      <div class="card"><div class="num ${needs ? 'open' : ''}">${needs}</div><div class="small muted">results to check</div></div>
    </div>
    ${Z.contradictions.length || Z.errors.length ? `<div class="verdict separated">The database is inconsistent: ${Z.contradictions.length} contradiction(s), ${Z.errors.length} error(s). Run <code>npm run check</code>.</div>` : ''}
    <h2>How it works</h2>
    <p>The database only stores <b>atomic, cited facts</b>: implications, separations, and properties of statements, each over a notion of reduction.
       Everything else — equivalences, diagrams, separations obtained by preservation of properties — is derived, and every derived fact comes with a proof tree ending in citations.</p>
    ${frameworksHtml()}
    <h2>Credits</h2>
    <p>The zoo continues the <a href="https://www.rmzoo.math.uconn.edu/" target="_blank" rel="noopener">Reverse Mathematics Zoo</a>, created by
      Damir Dzhafarov (inspired by Joe Miller's Computability Menagerie) and largely rewritten by Eric Astor
      (<a href="https://github.com/ericastor/rmzoo" target="_blank" rel="noopener">github.com/ericastor/rmzoo</a>), whose results file seeded this
      database. The references on Weihrauch complexity were seeded from Vasco Brattka's
      <a href="https://cca-net.de/publications/weibib.php" target="_blank" rel="noopener">Bibliography on Weihrauch Complexity</a>.
      Manlio Valenti shared his own zoo of Weihrauch degrees, whose results were added to this database after being
      checked against their sources, and suggested several laws of the inference engine (choice elimination,
      continuous and arithmetic Weihrauch reducibility).
      Every result is credited to the papers that prove it.</p>
    <h2>How this site was made</h2>
    <p>The viewer, the inference engine and the tools that maintain the database were written entirely with
      <b>Claude Opus 5.5</b>, an AI model by Anthropic, under the direction of the maintainer; the full texts of the papers were
      also read by Claude models to propose results. Every fact cites the paper and the theorem it comes from, results derived
      by the AI are marked as such, and proposals that fail the automatic checks go to the <a href="#/review">review page</a>
      instead of the database. Mistakes remain possible: please report them.</p>
    <h2>Contact</h2>
    <p>For any remark or suggestion of improvement, write to Ludovic Patey:
      <button class="btn small" id="show-mail">Show the address</button> <span id="mail"></span></p>
    </section>
    ${panel('reductions')}
    <h2>Notions of reduction</h2>
    <div class="row" style="align-items:flex-start;gap:30px">${latticeSvg({})}
      <div class="grow"><p class="small muted">An implication at a reduction holds at every reduction below it; a separation at a reduction holds at every reduction above it.</p>
      <table class="grid">${Z.R.map((R) => `<tr><td><b>${esc(R.short)}</b></td><td>${esc(R.name)}<div class="small muted">${esc(R.description || '')}${R.refs ? ` (${R.refs.map(refLink).join('; ')})` : ''}</div>${R.warning ? `<div class="small warn">⚠ ${esc(R.warning)}</div>` : ''}</td></tr>`).join('')}</table></div></div>
    ${classesHtml()}
    </section>
    ${panel('properties')}
    <h2>Properties</h2>
    <p class="small muted">Computability-theoretic and proof-theoretic properties are preserved downwards along a reduction, so a statement
      having one and a statement failing it are separated. Weihrauch properties (cylinders, idempotency, parallelizability…) are
      properties of Weihrauch degrees: shared by equivalent problems, they separate nothing by themselves, but the engine reads several of
      them from the operations of the Weihrauch lattice (a problem is idempotent when P × P ≤W P), and a cylinder's Weihrauch reductions are strong.</p>
    ${PGROUPS.map(([g, title]) => `<h3>${title}</h3><table class="grid">${Z.raw.properties.filter((p) => p.group === g).map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${rich(p.description)}<div class="small muted">${p.direction === 'equiv' ? `Invariant under equivalence for ${esc(Z.R[Z.ridx.get(p.closedUnder)].name)}` : p.closedUnder ? `Preserved under ${esc(Z.R[Z.ridx.get(p.closedUnder)].name)}` : 'Preserved by no reduction'}${p.domain === 'problems' ? '; applies to statements formulated as problems' : ''}.</div></td></tr>`).join('')}</table>`).join('')}
    </section>
    ${panel('rules')}
    <h2>Inference rules</h2>
    <table class="grid">${Object.entries(RULES).map(([k, v]) => `<tr><td><code>${k}</code></td><td>${esc(v)}</td></tr>`).join('')}</table>
    </section>
    ${panel('query')}
    <p>Switch on <b>Query</b> on the right of the search field to ask questions; the answer comes from the database (with its proof on Enter).
      Names are those of the catalogue (RT22, RT^2_2, SRT22, “weak König's lemma”…); completions propose the statements studied together with
      the ones already typed, the reductions and properties for which the answer is known, and show the answer as you type. Tab completes, Enter answers.</p>
    <table class="grid"><tr><th>Kind</th><th>Examples</th></tr>
      <tr><td>Reductions</td><td><ul class="q-ex"><li><code>Is RT22 c-reducible to BRT32?</code></li><li><code>Is RT22 Weihrauch reducible to RT23?</code></li><li><code>Is K_N strongly Weihrauch reducible to PCC?</code></li><li><code>RT22 ≤c BRT32 · RT22 <=_W SRT22 · LLPO^* ≤_{sW} K_N</code></li><li><code>RT22 ≰W RT12 · Is SRT22 strictly weaker than RT22 over W?</code></li></ul></td></tr>
      <tr><td>Implications</td><td><ul class="q-ex"><li><code>Does RT22 imply COH?</code></li><li><code>Does RT22 imply COH over ω-models? · RT22 -> COH in omega models</code></li><li><code>Is every ω-model of RT22 a model of COH?</code></li><li><code>Does RT22 not imply WKL? · RT22 ⇏ WKL</code></li><li><code>Is ADS equivalent to CAC? · ADS ↔ CAC · ADS ≡ CAC over RCA0</code></li><li><code>Is WKL strictly stronger than WWKL? · WKL > WWKL</code></li><li><code>RT22 vs WKL · Compare RT22 and WKL</code></li></ul></td></tr>
      <tr><td>Provability</td><td><ul class="q-ex"><li><code>Does RCA0 prove RT22 → RT12?</code></li><li><code>RCA0 ⊢ RT22 → COH · RCA0* |- RT22 -> COH</code></li><li><code>RCA0 + RT22 ⊢ COH</code></li><li><code>Is COH provable in RCA0 + RT22?</code></li></ul></td></tr>
      <tr><td>Properties</td><td><ul class="q-ex"><li><code>Does RT12 admit cone avoidance?</code></li><li><code>Does RT22 have the low basis property?</code></li><li><code>Does COH preserve hyperimmunity?</code></li><li><code>Is LLPO idempotent? · Is SRT22 a cylinder? · Is WKL Π11-conservative?</code></li></ul></td></tr>
      <tr><td>Pages</td><td><ul class="q-ex"><li><code>Display RT22 · What is COH?</code></li><li><code>Diagram of RT22, COH, WKL · RT22 WKL COH</code></li><li><code>Compare RT22, COH, WKL</code></li><li><code>Questions about RT22 · Results about COH</code></li></ul></td></tr>
    </table>
    <p class="small muted">Without a reduction, a question uses the current one (the reduction picker of the diagram), or RCA₀ when it does not apply to the statements.</p>
    </section>
    ${panel('community')}
    <h2 id="endorsements">Endorsements</h2>
    <p>Researchers signed in with <a href="https://orcid.org" target="_blank" rel="noopener">ORCID</a> on the live instance can
      <b>endorse</b> a result, stating: “${ENDORSE_TEXT}” A result endorsed by one person carries a
      <span class="endorse e-one static">✓</span> green check, by several a <span class="endorse e-several static">✓<span>2</span></span> bronze one with their number;
      click a check to see who endorsed it. Endorsers are listed on their profile page with their name and ORCID iD, and can withdraw an
      endorsement at any time; the panel of a pair of the diagram lists the results its proofs use, each with an Endorse button, and an arrow of the diagram whose proof uses only endorsed results carries the same check.
      Signed-in readers can also contribute facts (the “+ Facts” button: facts typed in the query language, with their sources or
      justifications), which go to the review page; discuss the open questions on their pages (public comments); and report an error
      or comment on a result, a statement or a paper (messages to the maintainer, not published). Their profile lists their endorsements
      and contributions. Endorsements are periodically committed to the database
      (<code>data/endorsements.yaml</code>) with the rest of the data.</p>
    ${C.live ? '' : liveNote()}
    <h2>Review</h2>
    <p>The <a href="#/review">review page</a> lists proposals that are not part of the database: results and missing statements found
      by an AI reader of the full texts that did not pass its automatic checks, and candidates of the regular consolidation (theorems
      that may settle open relations, numbered questions, passages that may answer a recorded question, papers to add). Signed-in
      researchers validate or invalidate each one and comment; votes and comments are public. A proposed result validated by someone
      (and invalidated by no one) is shown in the database at once, marked “validated on the review page”, until the maintainer commits
      it; disputes and the other kinds are settled by the maintainer.</p>
    <h2>Contributing</h2>
    <p>Data lives in <code>data/*.yaml</code> (statements, results, references, properties, reductions, tags). Run <code>npm run check</code> to validate and detect contradictions, and <code>npm run build</code> to regenerate the viewer data. See <code>docs/DESIGN.md</code>.</p>
    <p class="small muted">Built ${esc(Z.raw.builtAt || '')}.</p>
    </section>`;
  m.onclick = (e) => {
    const tb = e.target.closest('[data-tab]');
    if (tb) { // switch tab without re-rendering; the URL keeps it for links and reloads
      const t = tb.dataset.tab;
      m.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === tb));
      m.querySelectorAll('[data-panel]').forEach((x) => { x.hidden = x.dataset.panel !== t; });
      history.replaceState(null, '', `#/about${t === 'overview' ? '' : `?tab=${t}`}`);
      return;
    }
    if (e.target.id === 'show-mail') showMail();
  };
}
// The contact address is not in the page: it is assembled when a reader asks for it,
// so that robots reading the HTML (or the script without running it) do not find it.
function showMail() {
  const r = (s) => s.split('').reverse().join('');
  const a = [r('yetap.civodul'), r('rf.ytilibatupmoc')].join(String.fromCharCode(64));
  const el = $('#mail');
  if (el) el.innerHTML = `<a href="mailto:${a}">${esc(a)}</a>`;
  $('#show-mail')?.remove();
}
// sections of the About page, also used by its tabs
const classesHtml = () => `<h2 id="classes">Formula classes</h2>
    <p class="small muted">Used by conservation results: <i>T</i> is Γ-conservative over <i>S</i> when every Γ sentence provable in <i>T</i> is provable in <i>S</i>.
      A conservation result for a class also applies to the classes it contains.</p>
    <table class="grid">${(Z.raw.classes || []).map((c) => {
      const members = (Z.classMembers?.[c.id] || []).filter((d) => d !== c.id);
      return `<tr id="class-${c.id}"><td style="white-space:nowrap"><b>${tex(c.notation)}</b>${c.aliases ? `<div class="small muted">formerly ${c.aliases.map(tex).join(', ')}</div>` : ''}</td>
        <td>${c.name ? `<b>${esc(c.name)}.</b> ` : ''}${rich(c.definition)}
        ${members.length ? `<div class="small muted">Contains: ${members.map((d) => tex(classOf(d)?.notation || d)).join(', ')}</div>` : ''}</td></tr>`;
    }).join('')}</table>`;
const frameworksHtml = () => `<h2>Base systems and frameworks</h2>
    <p>The zoo gathers several base systems. The diagram of bases (on the front page, and under “Base” in the header) selects those shown:
      the catalogue, the diagrams, the results, the literature and the questions then show only the statements studied over the selected
      bases, their reductions and the results stated with them. The main bases are selected at first. The inference itself always uses
      every result. A link with <code>?bases=rca0,omega</code> opens the viewer with these bases, <code>?mode=…</code> with a framework.</p>
    <table class="grid"><tr><th>Base</th><th>Reduction</th><th>Also shown</th></tr>${BASES.map((b) => `<tr><td><b>${tex(b.tex || b.short)}</b>${b.main ? ' <span class="badge">main</span>' : ''}<div class="small muted">${esc(b.name || '')}</div></td>
      <td>${esc(Z.R[Z.ridx.get(b.reduction)].name)}${b.order === 3 ? ', results with a third-order statement' : b.order === 2 ? ', results between second-order statements' : ''}</td>
      <td class="small">${[...PGROUPS.filter(([g]) => b.properties.includes(g)).map(([, t]) => t.toLowerCase()), b.conservation && 'conservation results'].filter(Boolean).join(', ') || '—'}</td></tr>`).join('')}</table>
    <p>The frameworks are presets of the diagram:</p>
    <table class="grid"><tr><th>Framework</th><th>Bases</th></tr>${(Z.raw.modes || []).map((x) => `<tr><td><a href="#/?mode=${x.id}">${esc(x.name)}</a><div class="small muted">${esc(x.description || '')}</div></td>
      <td>${x.bases.map((id) => esc(BASES.find((b) => b.id === id)?.short || id)).join(', ')}</td></tr>`).join('')}</table>
    <p class="small muted">A statement belongs to a base when a cited result about it is stated there, or when it is the base system of its reduction.</p>`;


// ============================================================================
// endorsements and comments (community.js, docs/ENDORSEMENTS.md)
// ============================================================================
// The mark of a result: green check when one person endorsed it, bronze with the
// count when several did; on the live instance an empty outline invites to
// endorse or report. Clicking opens the result panel.
function endorseMark(ri) {
  if (Z.raw.results[ri]._review) return '';
  const key = Z.raw.results[ri]._key;
  const ends = C.endorsers(key);
  if (!ends.length && !C.live) return '';
  const who = ends.map((e) => C.name(e.orcid)).join(', ');
  const title = ends.length
    ? `Endorsed by ${who}: read the proof and believe it is correct. Click for details.`
    : 'Not endorsed yet. Click to endorse, report an error or comment.';
  const cls = ends.length >= 2 ? 'e-several' : ends.length ? 'e-one' : 'e-none';
  return `<button class="endorse ${cls}" data-result="${ri}" title="${esc(title)}" aria-label="${esc(title)}">✓${ends.length >= 2 ? `<span>${ends.length}</span>` : ''}</button>`;
}
const personLink = (orcid) => `<a href="#/u/${orcid}">${esc(C.name(orcid))}</a>`;
// badges of a person (site/js/badges.js): credits of the database, endorsements, public
// comments and, on the live instance, the full texts they shared
const badgesOf = (orcid) => personBadges({
  credits: Z.raw.credits, orcid, endorsements: (C.byPerson.get(orcid) || []).length,
  comments: publicComments(orcid).length, uploads: C.uploadCounts?.[orcid],
});
const badgesHtml = (orcid, { empty = '' } = {}) => {
  const b = badgesOf(orcid);
  return b.length ? `<ul class="ubadges">${b.map((x) => `<li class="ubadge ub-${x.key}" title="${esc(x.title)}"><span class="ub-ic" aria-hidden="true">${x.icon}</span><b>${x.count}</b> ${esc(x.label)}</li>`).join('')}</ul>` : empty;
};
// hover card of a person: hovering (or focusing) a link to a profile shows their badges
const ucard = { el: null, timer: 0, for: null };
function showUserCard(a) {
  const orcid = decodeURIComponent(a.getAttribute('href').slice(4).split('?')[0]);
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcid)) return;
  if (!ucard.el) { ucard.el = document.createElement('div'); ucard.el.className = 'ucard'; ucard.el.setAttribute('role', 'tooltip'); document.body.append(ucard.el); }
  const el = ucard.el;
  el.innerHTML = `<div class="ucard-head"><div class="avatar" aria-hidden="true">${esc(initials(C.name(orcid)))}</div>
    <div><div class="profile-name">${esc(C.name(orcid))}</div><div class="small muted"><span class="orcid-dot"></span>${esc(orcid)}</div></div></div>
    ${badgesHtml(orcid, { empty: '<p class="small muted">No contribution yet.</p>' })}`;
  el.hidden = false;
  const r = a.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  const left = Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - w - 8));
  const below = r.bottom + h + 8 <= window.innerHeight;
  el.style.left = `${left}px`;
  el.style.top = `${(below ? r.bottom + 6 : r.top - h - 6) + window.scrollY}px`;
  ucard.for = a;
}
const hideUserCard = () => { clearTimeout(ucard.timer); if (ucard.el) ucard.el.hidden = true; ucard.for = null; };
const profileLink = (t) => t?.closest?.('a[href^="#/u/"]');
document.addEventListener('mouseover', (e) => {
  const a = profileLink(e.target);
  if (!a || a === ucard.for || a.closest('.ucard, .pnav')) return;
  clearTimeout(ucard.timer);
  ucard.timer = setTimeout(() => showUserCard(a), 350);
});
document.addEventListener('mouseout', (e) => { const a = profileLink(e.target); if (a && !a.contains(e.relatedTarget)) hideUserCard(); });
document.addEventListener('focusin', (e) => { const a = profileLink(e.target); if (a && !a.closest('.ucard, .pnav')) showUserCard(a); });
document.addEventListener('focusout', (e) => { if (profileLink(e.target)) hideUserCard(); });
window.addEventListener('hashchange', hideUserCard);
const ENDORSE_TEXT = 'I have read the proof of this result and believe it is correct.';
const liveNote = () => `<p class="small muted">Endorsements and comments are collected on the live instance,
  <a href="https://rmzoo.ludovicpatey.com/" target="_blank" rel="noopener">rmzoo.ludovicpatey.com</a>, by researchers signed in with ORCID.</p>`;
const signInPrompt = (what) => `<p><a class="btn primary" href="${C.loginUrl()}">Sign in with ORCID</a> <span class="small muted">to ${what}.</span></p>`;

function resultPanel(ri) {
  const res = Z.raw.results[ri];
  const key = res._key;
  const ends = C.endorsers(key);
  const mine = C.endorsedByMe(key);
  openDrawer(`<h2 style="margin-top:0">Result</h2>
    <p>${resultFact(res)}</p>
    ${resultCite(ri)}
    <h3>Endorsements</h3>
    ${ends.length ? `<ul class="endorsers">${ends.map((e) => `<li>${personLink(e.orcid)} <span class="small muted">${esc(e.date)}</span></li>`).join('')}</ul>`
      : '<p class="muted small">No one has endorsed this result yet.</p>'}
    ${!C.live ? liveNote()
      : !C.user ? signInPrompt('endorse this result, report an error or comment')
      : `<div class="endorse-box">${mine
          ? `<p class="small">You endorsed this result.</p><button class="btn" data-endorse="${ri}" data-on="0">Withdraw my endorsement</button>`
          : `<button class="btn primary" data-endorse="${ri}" data-on="1">Endorse</button>
             <p class="small muted">By endorsing, you state: “${ENDORSE_TEXT}” Your name and ORCID iD are shown with the result and on your profile.</p>`}
        </div>
        <div class="row" style="margin-top:12px"><button class="btn" data-feedback="error|result|${esc(key)}">Report an error</button>
          <button class="btn" data-feedback="comment|result|${esc(key)}">Comment</button></div>`}
    <div id="endorse-msg" class="small"></div>`);
}

const TARGET_NAME = { result: 'this result', statement: 'this statement', reference: 'this paper', question: 'this question', general: 'the zoo' };
function feedbackPanel(kind, type, id) {
  if (!C.user) { openDrawer(`<h2 style="margin-top:0">${kind === 'error' ? 'Report an error' : 'Comment'}</h2>${signInPrompt('send a message')}`); return; }
  const about = type === 'result' ? `<p>${resultFact(Z.raw.results[resultIdx.get(id)])}</p>`
    : type === 'statement' ? `<p>${L(idx(id))} — ${esc(S(idx(id)).name)}</p>`
    : type === 'reference' ? `<p>${refFull(id)}</p>` : '';
  openDrawer(`<h2 style="margin-top:0">${kind === 'error' ? 'Report an error' : 'Comment'} on ${TARGET_NAME[type]}</h2>
    ${about}
    <form id="fb-form" class="fb-form">
      <div class="row"><label class="toggle"><input type="radio" name="kind" value="error" ${kind === 'error' ? 'checked' : ''}> Error</label>
        <label class="toggle"><input type="radio" name="kind" value="comment" ${kind !== 'error' ? 'checked' : ''}> Comment</label></div>
      <textarea id="fb-text" rows="8" maxlength="10000" required placeholder="${kind === 'error'
        ? 'What is wrong (statement, direction, reduction, citation, theorem number…), and the correct version with its source if you know it.'
        : 'Your comment.'}"></textarea>
      <p class="small muted">Sent to the maintainer of the zoo with your name and ORCID iD (${esc(C.user.name)}); not published.</p>
      <div class="row"><button class="btn primary" type="submit">Send</button><span id="fb-msg" class="small"></span></div>
    </form>`);
  $('#fb-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await C.sendFeedback(new FormData(e.target).get('kind'), { type, id }, $('#fb-text').value);
      e.target.outerHTML = '<div class="verdict yes">Thank you: your message was recorded.</div>';
    } catch (err) {
      $('#fb-msg').textContent = err.message;
      btn.disabled = false;
    }
  });
}
// ---- contributing facts ------------------------------------------------------------
// A modal box: facts typed in the query language (query.js) are stacked in a list, each
// with its source (a paper of the references and where in it, or a citation) and/or a
// justification, then sent together. Each fact becomes, after the maintainer's sync, a
// pending item of the review page (origin: contributed) where researchers check it; the
// contributor follows them in the Messages section of their profile (docs/ENDORSEMENTS.md).
const CONTRIB_DRAFT = 'rmzoo.contrib';
// the facts a question states: le/lt/gt give the implication and, when strict, the separation
function factsOfQuery(q) {
  if (!q) return { error: 'Not understood: write a comparison or a property, e.g. “RT22 ≤c BRT32” or “Does RT12 admit cone avoidance?”.' };
  if (q.type === 'prop') return { facts: [{ type: 'property', statement: S(q.s).id, property: Z.raw.properties[q.p].id, value: !q.neg }] };
  if (q.type !== 'rel') return { error: 'A fact compares two statements or gives a property of one.' };
  const R = Z.R[q.r].id, x = S(q.x).id, y = S(q.y).id;
  const imp = (a, b) => ({ type: 'implication', from: a, to: b, over: R });
  const sep = (a, b) => ({ type: 'separation', from: a, to: b, over: R });
  if (q.kind === 'vs') return { error: 'Say which way: A → B, A ⇏ B, A ≤ B, A ≡ B…' };
  if (q.kind === 'eq') return q.neg ? { error: '“Not equivalent” does not say which direction fails: write A ⇏ B or B ⇏ A.' } : { facts: [{ type: 'equivalence', from: x, to: y, over: R }] };
  if (q.neg && (q.kind === 'lt' || q.kind === 'gt')) return { error: 'Write the non-implication itself: A ⇏ B.' };
  const down = q.kind === 'le' || q.kind === 'lt'; // x ≤ y: y ⇒ x
  const a = down ? y : x, b = down ? x : y; // a ⇒ b (b ≤ a)
  if (q.neg) return { facts: [sep(a, b)] };
  return { facts: q.kind === 'lt' || q.kind === 'gt' ? [imp(a, b), sep(b, a)] : [imp(a, b)] };
}
// what the database knows of a fact: known, contradicted or open
function factState(f) {
  if (f.type === 'property') {
    const e = Z.prop(Z.pidx.get(f.property), idx(f.statement));
    return !e ? 'open' : e.v === f.value ? 'known' : 'contradicts';
  }
  const r = Z.ridx.get(f.over), a = idx(f.from), b = idx(f.to);
  const one = (s, want) => (s === want ? 'known' : s === 'open' ? 'open' : s === 'na' ? 'na' : 'contradicts');
  if (f.type === 'implication') return one(Z.status(r, a, b), 'implies');
  if (f.type === 'separation') return one(Z.status(r, a, b), 'separated');
  const u = one(Z.status(r, a, b), 'implies'), v = one(Z.status(r, b, a), 'implies');
  if (u === 'contradicts' || v === 'contradicts') return 'contradicts';
  if (u === 'na' || v === 'na') return 'na';
  return u === 'known' && v === 'known' ? 'known' : 'open';
}
const FACT_STATE = { known: ['yes', 'in the database'], open: ['open', 'not known to the database'], contradicts: ['no', 'contradicts the database'], na: ['na', 'not applicable to these statements'] };
const factBadge = (f) => { const st = FACT_STATE[factState(f)]; return `<span class="badge st-${st[0]}">${st[1]}</span>`; };
const factKey = (f) => JSON.stringify([f.type, f.from ?? f.statement, f.to ?? f.property, f.over ?? f.value]);

function contributeModal(pre = {}) {
  closeDrawer();
  const q = pre.question && (Z.raw.questions || []).find((x) => x.id === pre.question);
  let draft = store.get(CONTRIB_DRAFT, null);
  if (!draft || !Array.isArray(draft.facts)) draft = { facts: [], text: '' };
  const save = () => store.set(CONTRIB_DRAFT, draft);
  const chips = q ? qInfo(q).parts.filter((p) => p.status === 'open')
    .map((p) => `<button class="chip" data-ct-insert="${esc(`${stmtText(qx(), p.a)} → ${stmtText(qx(), p.b)} over ${redText(Z, p.r)}`)}">${L(p.a, p.r)} → ${L(p.b, p.r)} <span class="muted">over ${esc(Z.R[p.r].short)}</span></button>`).join('') : '';
  const body = !C.live ? `<p>Facts are contributed on the live instance, by researchers signed in with ORCID.</p>${liveNote()}`
    : !C.user ? signInPrompt('contribute facts to the database') : `
    <p class="small muted">Type a fact as in the query mode of the search field, then press Enter to add it to the list:
      <code>RT22 ≤c BRT32</code>, <code>SRT22 ⇏ COH over ω-models</code>, <code>ADS ≡ CAC over RCA0</code>,
      <code>Does RT12 admit cone avoidance?</code>, <code>WKL &gt; WWKL over W</code> (the implication and the separation).</p>
    <div class="search ct-search"><input id="ct-q" type="text" autocomplete="off" placeholder="A fact: RT22 → COH over W" value="${esc(pre.text || '')}"><div id="ct-pop" class="popover" hidden></div></div>
    <div id="ct-err" class="small"></div>
    ${chips ? `<p class="small muted">Open parts of the question (click to edit, then Enter):</p><div class="ct-chips">${chips}</div>` : ''}
    <div id="ct-list"></div>
    <label class="small"><b>Message to the maintainer</b> (optional)</label>
    <textarea id="ct-text" rows="2" maxlength="10000" placeholder="Anything that applies to the whole list"></textarea>
    <p class="small muted">Sent with your name and ORCID iD (${esc(C.user.name)}). Each fact is then put on the <a href="#/review">review page</a>,
      where researchers check it against its source before it enters the database; follow them in the Messages section of
      <a href="#/u/me?tab=messages">your profile</a>.</p>
    <div class="row"><button class="btn primary" id="ct-send">Send</button><span id="ct-msg" class="small"></span></div>`;
  const box = openModal(`<div class="modal-head"><h2>${q ? 'Answer a question' : 'Contribute facts'}</h2><button class="btn small" data-close-modal>✕</button></div>
    ${q ? `<p class="small">About <a href="#/questions/${esc(q.id)}">${q.question ? rich(q.question) : rich(qText(q))}</a></p>` : ''}${body}`);
  if (!C.live || !C.user) return;
  const input = $('#ct-q', box), pop = $('#ct-pop', box), err = $('#ct-err', box);
  $('#ct-text', box).value = draft.text || '';
  $('#ct-text', box).addEventListener('input', (e) => { draft.text = e.target.value; save(); });
  const card = (f, k) => {
    const src = f.source || {};
    return `<div class="ct-fact" data-k="${k}">
      <div class="row ct-row"><span class="grow">${k + 1}. ${resultFact(f)}</span>${factBadge(f)}<button class="btn small" data-ct-del="${k}" title="Remove this fact">✕</button></div>
      <div class="ct-src">
        <span class="search"><input class="text" data-ct-ref="${k}" placeholder="Source: a paper (title, author, year)…" value="${esc(src.ref ? refShort(src.ref) : src.citation || '')}" autocomplete="off"><div class="popover" hidden></div></span>
        <input class="text ct-loc" data-ct-loc="${k}" placeholder="Where: Theorem 3.4" value="${esc(src.loc || '')}">
      </div>
      ${src.ref ? `<div class="small muted">${refFull(src.ref)}</div>` : src.citation ? '<div class="small muted">Not chosen in the references: kept as a citation.</div>' : ''}
      <textarea data-ct-just="${k}" rows="2" maxlength="5000" placeholder="Justification: how it follows, when no paper states it in these terms (optional with a source)">${esc(f.justification || '')}</textarea>
    </div>`;
  };
  const drawList = () => {
    $('#ct-list', box).innerHTML = draft.facts.length ? draft.facts.map(card).join('') : '<p class="muted small">No fact in the list yet.</p>';
    const send = $('#ct-send', box);
    send.textContent = draft.facts.length ? `Send ${draft.facts.length} fact${draft.facts.length === 1 ? '' : 's'}` : 'Send';
    send.disabled = !draft.facts.length;
    // source: a paper of the references (completion), or free text kept as a citation
    $$('[data-ct-ref]', box).forEach((inp) => {
      const k = +inp.dataset.ctRef, p = inp.nextElementSibling;
      let hits = [];
      const show = () => {
        hits = searchPapers(inp.value, 6);
        p.innerHTML = hits.map((h, i) => `<div class="opt paper" data-i="${i}"><span><i>${rich(h.r.title)}</i></span><span class="muted">${esc(refShort(h.k))}</span></div>`).join('');
        p.hidden = !hits.length;
      };
      inp.addEventListener('input', () => {
        const s = draft.facts[k].source || {};
        draft.facts[k].source = { ...(s.loc ? { loc: s.loc } : {}), ...(inp.value.trim() ? { citation: inp.value.trim() } : {}) };
        save(); show();
      });
      inp.addEventListener('blur', () => setTimeout(() => { p.hidden = true; }, 150));
      p.addEventListener('mousedown', (e) => {
        const o = e.target.closest('[data-i]');
        if (!o) return;
        e.preventDefault();
        const s = draft.facts[k].source || {};
        draft.facts[k].source = { ref: hits[+o.dataset.i].k, ...(s.loc ? { loc: s.loc } : {}) };
        save(); drawList();
      });
    });
    $$('[data-ct-loc]', box).forEach((inp) => inp.addEventListener('input', () => {
      const k = +inp.dataset.ctLoc;
      const s = { ...(draft.facts[k].source || {}), loc: inp.value.trim() };
      if (!s.loc) delete s.loc;
      draft.facts[k].source = s;
      save();
    }));
    $$('[data-ct-just]', box).forEach((ta) => ta.addEventListener('input', () => { draft.facts[+ta.dataset.ctJust].justification = ta.value; save(); }));
  };
  const addFrom = (text) => {
    const r = factsOfQuery(text.trim() ? qParse(text) : null);
    if (r.error) { err.className = 'small no'; err.textContent = r.error; return false; }
    const have = new Set(draft.facts.map(factKey));
    const fresh = r.facts.filter((f) => !have.has(factKey(f)));
    if (!fresh.length) { err.className = 'small no'; err.textContent = 'Already in the list.'; return false; }
    draft.facts.push(...fresh);
    err.className = 'small muted';
    err.textContent = fresh.some((f) => factState(f) === 'known') ? 'The database already has this fact; a new source or argument is still welcome.'
      : fresh.some((f) => factState(f) === 'contradicts') ? 'This fact contradicts the database: say why in its justification.' : '';
    save(); drawList();
    return true;
  };
  // the fact being typed: completions of query.js; Enter adds it once it is a complete fact
  let hl = 0, rows = [];
  const parsed = () => { const q0 = input.value.trim() ? qParse(input.value) : null; return q0 && !factsOfQuery(q0).error ? factsOfQuery(q0).facts : null; };
  const showC = () => {
    if (!input.value.trim()) { rows = []; pop.hidden = true; return; }
    // completions of the query mode, without the templates that open pages
    rows = complete(qx(), input.value, { search, r: rIdx(), rInMode, inMode, cur: curStmt() }).items
      .filter((it) => !(it.template && /^(Display|Compare|Diagram|Questions)/.test(it.insert.trim()))).slice(0, 8);
    hl = Math.min(hl, Math.max(0, rows.length - 1));
    const fs0 = parsed();
    pop.innerHTML = (fs0 ? `<div class="opt q-answer" data-k="-1"><span class="grow">Add ${fs0.map(resultFact).join(' and ')}</span><span class="q-enter small muted">↵</span></div>` : '')
      + rows.map((it, k) => `<div class="opt ${k === hl ? 'hl' : ''}" data-k="${k}"><span class="q-ins">${it.kind === 'stmt' ? L(it.i) : esc(it.insert.trim())}</span><span class="muted grow">${it.kind === 'stmt' ? esc(S(it.i).name) : ''}</span>${k === hl ? '<span class="q-enter small muted">Tab</span>' : ''}</div>`).join('');
    pop.hidden = !pop.innerHTML;
  };
  const pickC = (k) => {
    const it = rows[k];
    if (!it) return;
    input.value = input.value.slice(0, it.from) + it.insert;
    input.focus(); hl = 0; showC();
  };
  const addTyped = () => { if (addFrom(input.value)) { input.value = ''; showC(); } };
  input.addEventListener('input', () => { hl = 0; err.textContent = ''; showC(); });
  input.addEventListener('focus', showC);
  input.addEventListener('blur', () => setTimeout(() => { pop.hidden = true; }, 150));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && rows.length) { hl = Math.min(hl + 1, rows.length - 1); showC(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && rows.length) { hl = Math.max(hl - 1, 0); showC(); e.preventDefault(); }
    else if (e.key === 'Tab' && rows.length) { pickC(hl); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (parsed() || !rows.length) addTyped(); else pickC(hl); }
  });
  pop.addEventListener('mousedown', (e) => {
    const o = e.target.closest('[data-k]');
    if (!o) return;
    e.preventDefault();
    if (+o.dataset.k === -1) addTyped(); else pickC(+o.dataset.k);
  });
  box.addEventListener('click', (e) => {
    const d = e.target.closest('[data-ct-del]');
    if (d) { draft.facts.splice(+d.dataset.ctDel, 1); save(); drawList(); return; }
    const ins = e.target.closest('[data-ct-insert]');
    if (ins) { input.value = ins.dataset.ctInsert; input.focus(); showC(); }
  });
  $('#ct-send', box).addEventListener('click', async () => {
    const msg = $('#ct-msg', box), btn = $('#ct-send', box);
    const bad = draft.facts.findIndex((f) => !f.source?.ref && !f.source?.citation && !(f.justification || '').trim());
    if (bad >= 0) { msg.textContent = `Fact ${bad + 1}: give a source (a paper and where in it) or a justification.`; return; }
    btn.disabled = true;
    try {
      await C.suggest(draft.facts.map((f) => ({ ...f, justification: (f.justification || '').trim() || undefined })), draft.text || '',
        q ? { type: 'question', id: q.id } : { type: 'general', id: '' });
      const n = draft.facts.length;
      store.set(CONTRIB_DRAFT, null);
      $('.modal-body', box).innerHTML = `<div class="modal-head"><h2>Thank you</h2><button class="btn small" data-close-modal>✕</button></div>
        <div class="verdict yes">${n === 1 ? 'Your fact was' : `Your ${n} facts were`} recorded. ${n === 1 ? 'It' : 'They'} will be checked against the sources on the
          review page; follow ${n === 1 ? 'it' : 'them'} in the Messages section of <a href="#/u/me?tab=messages">your profile</a>.</div>`;
    } catch (e2) { msg.textContent = e2.message; btn.disabled = false; }
  });
  drawList();
  input.focus();
  if (pre.text) { input.setSelectionRange(input.value.length, input.value.length); showC(); }
}
// a modal box over the page (Escape, ✕, a link or a click outside closes it)
function openModal(html) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="modal-body">${html}</div></div>`;
  document.body.appendChild(back);
  back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
  back.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-modal]') || (e.target.closest('a[href^="#"]') && !e.target.closest('.popover'))) closeModal();
  });
  return back;
}
function closeModal() { $$('.modal-back').forEach((m) => m.remove()); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('.modal-back')) closeModal(); });
document.addEventListener('click', async (e) => {
  const sg = e.target.closest('[data-suggest]');
  if (sg) {
    e.preventDefault(); e.stopPropagation();
    // data-suggest: "from|to|over" (an open pair: prefilled as an implication, to edit), "from||" or empty
    const [from, to, over] = sg.dataset.suggest.split('|');
    const a = from ? idx(from) : undefined, b = to ? idx(to) : undefined, r = over ? Z.ridx.get(over) : undefined;
    const text = a !== undefined && b !== undefined ? `${stmtText(qx(), a)} → ${stmtText(qx(), b)}${r !== undefined ? ` over ${redText(Z, r)}` : ''}`
      : a !== undefined ? `${stmtText(qx(), a)} ` : '';
    contributeModal({ text, question: sg.dataset.question });
    return;
  }
  const r = e.target.closest('[data-result]');
  if (r) { e.preventDefault(); e.stopPropagation(); resultPanel(+r.dataset.result); return; }
  const f = e.target.closest('[data-feedback]');
  if (f) { e.preventDefault(); const [kind, type, ...id] = f.dataset.feedback.split('|'); feedbackPanel(kind, type, id.join('|')); return; }
  const ei = e.target.closest('[data-endorse-inline]');
  if (ei) {
    e.preventDefault(); e.stopPropagation();
    const ri = +ei.dataset.endorseInline;
    ei.disabled = true;
    try {
      await C.setEndorsement(Z.raw.results[ri]._key, !C.endorsedByMe(Z.raw.results[ri]._key));
      const li = ei.closest('[data-cited]');
      if (li) li.innerHTML = citedRow(ri);
      refreshMarks();
    } catch (err) { ei.disabled = false; alert(err.message); }
    return;
  }
  const en = e.target.closest('[data-endorse]');
  if (en) {
    const ri = +en.dataset.endorse;
    en.disabled = true;
    try {
      await C.setEndorsement(Z.raw.results[ri]._key, en.dataset.on === '1');
      resultPanel(ri);
      refreshMarks();
    } catch (err) { $('#endorse-msg').textContent = err.message; en.disabled = false; }
  }
}, true);
// update the marks on the page after an endorsement (without re-rendering it)
function refreshMarks() {
  $$('#main .endorse[data-result]').forEach((b) => { b.outerHTML = endorseMark(+b.dataset.result); });
}
// public discussion of a question (comments stored by the server, committed in
// data/endorsements.yaml by the sync): anyone reads, signed-in researchers write
function drawThread(q) {
  const el = $('#q-thread');
  if (!el) return;
  const list = C.questionComments(q.id);
  el.innerHTML = `${list.length ? `<ul class="rv-comments">${list.map((c) => `<li><span class="small">${personLink(c.orcid)} <span class="muted">${esc(c.date)}</span>
      ${C.user?.orcid === c.orcid && C.live ? ` <button class="btn small" data-qdel="${esc(c.id)}">Delete</button>` : ''}</span><div>${esc(c.text)}</div></li>`).join('')}</ul>`
    : '<p class="muted small">No comment yet.</p>'}
    ${!C.live ? liveNote() : !C.user ? signInPrompt('comment on this question')
      : `<form id="q-form" class="fb-form"><textarea rows="3" maxlength="5000" required placeholder="Your comment (public, with your name): a partial answer, a related result, a reference…"></textarea>
        <div class="row"><button class="btn primary" type="submit">Comment</button><span class="small muted">To enter facts that answer it, use <a href="#" data-suggest="" data-question="${esc(q.id)}">Answer with facts</a>.</span><span id="q-msg" class="small"></span></div></form>`}`;
  el.onclick = async (e) => {
    const d = e.target.closest('[data-qdel]');
    if (!d) return;
    d.disabled = true;
    try { await C.deleteQComment(d.dataset.qdel); drawThread(q); } catch (err) { d.disabled = false; alert(err.message); }
  };
  const f = $('#q-form');
  if (f) f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try { await C.addQComment(q.id, f.querySelector('textarea').value); drawThread(q); } catch (err) { $('#q-msg').textContent = err.message; btn.disabled = false; }
  });
}

// ---- watchlist (docs/WATCH.md, site/js/watch.js) ---------------------------------
// filters with the facts they match now; the new ones (not seen) raise the count in the menu
let WATCH = null; // [{id, text, created, seen}]
let watchQX = null;
const watchX = () => (watchQX && watchQX.Z === Z ? watchQX : (watchQX = qx()));
// a filter described in words, with the statements' labels rendered as in the query answers (in the
// framework of the filter's reduction when it names one)
const watchHtml = (q) => describeWatch(watchX(), q, (i) => L(i, q.r?.length === 1 ? q.r[0] : undefined), esc);
const watching = (text) => !!WATCH?.some((f) => f.text.trim().toLowerCase() === text.trim().toLowerCase());
function watchState(f) {
  const q = parseWatch(watchX(), f.text, { search: (t, n) => search(t, n) });
  if (q.error) return { f, error: q.error };
  const items = watchItems(Z, q);
  return { f, q, items, fresh: newKeys(items, f.seen) };
}
function renderWatchCount() {
  const el = $('#watch-count');
  if (!el) return;
  const n = (WATCH || []).reduce((k, f) => k + (watchState(f).fresh?.length || 0), 0);
  el.hidden = !n;
  el.textContent = n > 99 ? '99+' : String(n);
  el.title = `${n} new ${n === 1 ? 'fact' : 'facts'} in your watchlist`;
}
async function loadWatch() {
  try { WATCH = await C.loadWatch(); } catch { WATCH = []; }
  renderWatchCount();
  if (currentRoute() === 'watch') viewWatch();
}
async function saveWatch(list) {
  WATCH = await C.saveWatch(list.filters);
  renderWatchCount();
}
function watchItemHtml(key, it) {
  if (it.type === 'implies' || it.type === 'separated') return factHtml({ t: it.type === 'implies' ? 'I' : 'N', r: it.r, a: it.a, b: it.b });
  if (it.type === 'property') return factHtml({ t: 'P', p: it.p, s: it.s, v: it.v });
  if (it.type === 'result') { const res = Z.raw.results[it.ri]; return `${resultFact(res)} <a class="small" href="${resultHref(res)}">result</a>`; }
  if (it.type === 'paper') return `${refLink({ ref: it.ref })} <span class="small muted">${esc(Z.raw.references[it.ref]?.title || '')}</span>`;
  if (it.type === 'statement') return `${sLink(it.s)} <span class="small muted">${esc(S(it.s).name)}</span>`;
  if (it.type === 'erratum') return `Erratum: ${refLink({ ref: it.ref, loc: it.loc })} <span class="badge">${esc(it.kind || '')}</span>`;
  const q = (Z.raw.questions || []).find((x) => x.id === it.q);
  return `<a href="#/questions/${esc(it.q)}">${q ? rich(qText(q)).slice(0, 2000) : esc(it.q)}</a> <span class="badge">${esc(it.status)}</span>`;
}
const WATCH_EXAMPLES = ['RT22 vs COH over W, c', 'RT22 ≤W SRT22', 'below SADS over W', 'about KPT', 'cone avoidance of any', 'results from cintioli2026b', 'papers by Valenti', 'statements tagged Ramsey theory', 'all questions', 'new papers'];
function viewWatch() {
  const m = main();
  m.className = '';
  const where = C?.watchStored?.() === 'account' ? 'with your ORCID account (private to you)'
    : `in this browser only${C?.live ? ` — <a href="${C.loginUrl()}">sign in with ORCID</a> to keep it with your account` : ''}`;
  const states = (WATCH || []).map(watchState);
  const total = states.reduce((k, x) => k + (x.fresh?.length || 0), 0);
  m.innerHTML = `<h1>Watchlist</h1>
    <p class="muted">Follow principles: each filter below selects facts of the database, and the facts that appeared since you last
      looked are shown as new (here and as a count in the menu). Your watchlist is kept ${where}.</p>
    <form id="w-form" class="card w-form">
      <label for="w-text"><b>Add a filter</b></label>
      <div class="row w-input"><div class="search w-search"><input id="w-text" type="text" autocomplete="off" spellcheck="false" placeholder="RT22 vs COH over W" maxlength="300">
        <div id="w-pop" class="popover" hidden></div></div>
        <button class="btn primary" type="submit">Watch</button></div>
      <div id="w-preview" class="small muted">Start typing for suggestions (Tab completes). Relations: <code>A vs B over W, c</code>, <code>A ≤W B</code>,
        <code>A vs any</code>, <code>below A</code>, <code>above A</code>; <code>properties of A, B</code>, <code>cone avoidance of any</code>;
        <code>results on A</code>, <code>results from</code> a paper; <code>questions on A</code>, <code>all questions</code>;
        <code>papers on A</code>, <code>papers by</code> an author, <code>new papers</code>; <code>statements tagged</code> a category,
        <code>new statements</code>; <code>errata</code>; <code>about A</code> for everything on A.</div>
      <div class="chips w-examples">${WATCH_EXAMPLES.map((t) => `<button type="button" class="chip" data-wex="${esc(t)}">${esc(t)}</button>`).join('')}</div>
    </form>
    ${states.length ? `<div class="row w-head"><span class="grow small muted">${states.length} filter${states.length === 1 ? '' : 's'}, ${total} new fact${total === 1 ? '' : 's'}</span>
      ${total ? '<button class="btn small" data-wseen="*">Mark all as seen</button>' : ''}</div>` : '<p class="muted">No filter yet.</p>'}
    ${states.map((x) => `<article class="card w-card" id="w-${esc(x.f.id)}">
      <div class="row"><span class="w-title">${x.q ? watchHtml(x.q) : esc(x.f.text)}</span><span class="grow"></span>
        ${x.fresh?.length ? `<span class="badge yes">${x.fresh.length} new</span>` : ''}
        <button class="btn small" data-wseen="${esc(x.f.id)}" ${x.fresh?.length ? '' : 'disabled'}>Mark as seen</button>
        <button class="btn small" data-wdel="${esc(x.f.id)}" title="Stop watching">Remove</button></div>
      ${x.error ? `<p class="no small">${esc(x.error)}</p>` : `<p class="small muted"><code class="w-text">${esc(x.f.text)}</code> · ${x.items.size} matching fact${x.items.size === 1 ? '' : 's'} · since ${esc(x.f.created)}</p>
      ${x.fresh.length ? `<ul class="w-new">${x.fresh.slice(0, 100).map((k) => `<li>${watchItemHtml(k, x.items.get(k))}</li>`).join('')}</ul>
        ${x.fresh.length > 100 ? `<p class="small muted">and ${x.fresh.length - 100} more</p>` : ''}` : '<p class="small muted">Nothing new.</p>'}`}
    </article>`).join('')}`;
  const input = $('#w-text'), prev = $('#w-preview'), help = prev.innerHTML;
  const preview = () => {
    const t = input.value.trim();
    if (!t) { prev.innerHTML = help; prev.className = 'small muted'; return; }
    const q = parseWatch(watchX(), t, { search: (u, n) => search(u, n) });
    if (q.error) { prev.textContent = q.error; prev.className = 'small no'; return; }
    prev.innerHTML = `${watchHtml(q)}: ${watchItems(Z, q).size} matching facts now; you will be told of new ones.`;
    prev.className = 'small';
  };
  // completions (site/js/watch.js), shown and picked like those of the search bar's query mode
  const pop = $('#w-pop');
  let comps = [], hl = 0;
  const showComps = () => {
    comps = completeWatch(watchX(), input.value, { search: (u, n) => search(u, n) });
    hl = Math.min(hl, Math.max(0, comps.length - 1));
    if (!comps.length || document.activeElement !== input) { pop.hidden = true; return; }
    const raw = input.value;
    pop.innerHTML = comps.map((it, k) => {
      let main = esc(it.insert.trim()), hint = esc(it.hint || '');
      if (it.kind === 'stmt') { main = L(it.i); hint = esc(S(it.i).name); }
      return `<div class="opt ${k === hl ? 'hl' : ''}" data-k="${k}"><span class="q-prefix muted">${esc(raw.slice(Math.max(0, it.from - 18), it.from).replace(/^\S*\s/, '…'))}</span>
        <span class="q-ins">${main}</span><span class="muted grow">${hint}</span></div>`;
    }).join('') + '<div class="opt-sep small muted q-help">Tab completes · ↵ watches</div>';
    pop.hidden = false;
  };
  const pick = (k) => {
    const it = comps[k];
    if (!it) return;
    input.value = input.value.slice(0, it.from) + it.insert;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    hl = 0;
    preview();
    showComps();
  };
  input.addEventListener('input', () => { hl = 0; preview(); showComps(); });
  input.addEventListener('focus', showComps);
  input.addEventListener('blur', () => setTimeout(() => { pop.hidden = true; }, 150));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && comps.length) { hl = Math.min(hl + 1, comps.length - 1); showComps(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && comps.length) { hl = Math.max(hl - 1, 0); showComps(); e.preventDefault(); }
    else if (e.key === 'Tab' && !e.shiftKey && comps.length && !pop.hidden) { pick(hl); e.preventDefault(); }
    else if (e.key === 'Escape') pop.hidden = true;
    else if (e.key === 'Enter' && !pop.hidden && comps.length && hl > 0) { pick(hl); e.preventDefault(); }
  });
  pop.addEventListener('mousedown', (e) => { const o = e.target.closest('[data-k]'); if (o) { e.preventDefault(); pick(+o.dataset.k); } });
  $('#w-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = input.value.trim();
    const q = parseWatch(watchX(), t, { search: (u, n) => search(u, n) });
    if (q.error) { preview(); return; }
    try { await saveWatch(addFilter({ filters: WATCH || [] }, t, watchItems(Z, q))); viewWatch(); } catch (err) { prev.textContent = err.message; prev.className = 'small no'; }
  });
}
document.addEventListener('click', async (e) => {
  const ex = e.target.closest('[data-wex]'), seen = e.target.closest('[data-wseen]'), del = e.target.closest('[data-wdel]'), w = e.target.closest('[data-watch]');
  if (!ex && !seen && !del && !w) return;
  e.preventDefault();
  try {
    if (ex) { const i = $('#w-text'); i.value = ex.dataset.wex; i.dispatchEvent(new Event('input')); i.focus(); return; }
    let list = { filters: WATCH || [] };
    if (seen) for (const f of list.filters) { if (seen.dataset.wseen === '*' || seen.dataset.wseen === f.id) { const x = watchState(f); if (x.items) list = markSeen(list, f.id, x.items); } }
    if (del) list = removeFilter(list, del.dataset.wdel);
    if (w) {
      const t = w.dataset.watch;
      if (watching(t)) list = { filters: list.filters.filter((f) => f.text.trim().toLowerCase() !== t.toLowerCase()) };
      else { const q = parseWatch(watchX(), t); if (q.error) return; list = addFilter(list, t, watchItems(Z, q)); }
      await saveWatch(list);
      w.textContent = watching(t) ? '★ Watched' : '☆ Watch';
      return;
    }
    await saveWatch(list);
    viewWatch();
  } catch (err) { alert(err.message); }
});

function renderAccount() {
  const a = $('#account');
  if (!C.live) { a.innerHTML = ''; return; }
  const np = C.user && C.uploads ? myMissingPapers().length : 0;
  const threads = C.user ? myThreads() : [];
  const na = threads.reduce((n, t) => n + t.unread, 0);
  const n = np + na;
  const title = [na ? `${na} new ${na === 1 ? 'answer' : 'answers'} of the maintainer to your messages` : '',
    np ? `${np} of your papers ${np === 1 ? 'has' : 'have'} no full text in the zoo: share ${np === 1 ? 'it' : 'them'}, or say that you cannot` : ''].filter(Boolean).join('; ');
  const first = threads.find((t) => t.unread);
  const href = na ? `#/u/${C.user.orcid}?tab=messages${first ? `&thread=${encodeURIComponent(first.id)}` : ''}` : `#/u/${C.user?.orcid}?tab=texts`;
  const bell = n ? `<a class="btn small bell" href="${href}" title="${esc(title)}">
      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"/></svg><span class="bell-count">${n}</span></a> ` : '';
  a.innerHTML = C.user
    ? `${bell}<button class="btn small" data-suggest="" title="Contribute facts to the database, with their sources">+ Facts</button>
      <a class="btn small" href="#/u/${C.user.orcid}" title="Your profile: messages, endorsements, diagrams and full texts"><span class="orcid-dot"></span>${esc(C.user.name)}</a>`
    : `<a class="btn small" id="signin" href="${C.loginUrl()}"><span class="orcid-dot"></span>Sign in</a>`;
}
// the sign-in link returns to the page being viewed
window.addEventListener('hashchange', () => { const s = $('#signin'); if (s) s.href = C.loginUrl(); });

// ============================================================================
// messages to the maintainer as threads (docs/ENDORSEMENTS.md, "Answers"): a message, the
// maintainer's answers and one's replies (comments with replyTo), oldest first. Read state
// per thread in localStorage: the date of the last answer seen.
// ============================================================================
const THREADS_SEEN = 'rmzoo.threadsSeen';
const ANSWERS_SEEN = 'rmzoo.answersSeen'; // former global mark: answers up to it count as seen
const seenThreads = () => { try { return JSON.parse(localStorage.getItem(THREADS_SEEN) || '{}') || {}; } catch { return {}; } };
const seenBefore = () => { try { return localStorage.getItem(ANSWERS_SEEN) || ''; } catch { return ''; } };
function myThreads(msgs = C.myMessages || []) {
  const byId = new Map(msgs.map((m) => [m.id, m]));
  const root = (m) => { let x = m; for (let k = 0; x.replyTo && byId.has(x.replyTo) && k < 100; k++) x = byId.get(x.replyTo); return x; };
  const T = new Map();
  for (const m of msgs) {
    const r = root(m);
    if (!T.has(r.id)) T.set(r.id, { id: r.id, root: r, msgs: [] });
    T.get(r.id).msgs.push(m);
  }
  const seen = seenThreads(), old = seenBefore();
  return [...T.values()].map((t) => {
    const items = t.msgs.flatMap((m) => [{ who: 'me', date: String(m.date), m },
      ...(m.answers || []).map((a) => ({ who: 'maintainer', date: String(a.date), a, m }))]).sort((x, y) => x.date.localeCompare(y.date));
    const last = items[items.length - 1];
    const s = seen[t.id] || old;
    const unread = items.filter((i) => i.who === 'maintainer' && i.date > s).length;
    return { ...t, items, last, lastDate: last.date, answered: items.some((i) => i.who === 'maintainer'), awaiting: last.who === 'me', unread };
  }).sort((a, b) => b.lastDate.localeCompare(a.lastDate));
}
function markThreadSeen(t) {
  const last = t.items.filter((i) => i.who === 'maintainer').pop();
  if (!last) return;
  const s = seenThreads();
  if (s[t.id] === last.date) return;
  s[t.id] = last.date;
  try { localStorage.setItem(THREADS_SEEN, JSON.stringify(s)); } catch { /* private mode */ }
  renderAccount();
}
const msgPlain = (s) => String(s || '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, id, lab) => lab || (idx(id) !== undefined ? plain(S(idx(id)).label) : id))
  .replace(/\$([^$]*)\$/g, (m, x) => plain(x)).replace(/\s+/g, ' ').trim();
const KIND_LABEL = { comment: 'Comment', error: 'Error report', suggestion: 'Facts' };
function fmtWhen(d) {
  // a bare date (YYYY-MM-DD) is a day, not UTC midnight
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(d));
  const t = day ? new Date(`${d}T12:00:00`) : new Date(d);
  if (Number.isNaN(+t)) return esc(String(d).slice(0, 10));
  const now = new Date();
  const sameDay = t.toDateString() === now.toDateString();
  if (day && sameDay) return 'today';
  return esc(sameDay ? t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : t.toLocaleDateString(undefined, { year: t.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' }));
}
const fmtFull = (d) => { const t = new Date(d); return Number.isNaN(+t) ? esc(String(d)) : esc(t.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })); };
const qLinkOf = (id) => { const q = (Z.raw.questions || []).find((x) => x.id === id); return `<a href="#/questions/${esc(id)}">${q ? rich(qText(q)) : esc(id)}</a>`; };
// what a message is about, with links (reading pane) or as a label (thread list)
function msgTarget(tg) {
  if (!tg || tg.type === 'general') return 'the zoo';
  if (tg.type === 'result') { const ri = resultIdx.get(tg.id); return ri !== undefined ? resultFact(Z.raw.results[ri]) : 'a result (since changed)'; }
  if (tg.type === 'statement') return idx(tg.id) !== undefined ? sLink(idx(tg.id)) : esc(tg.id);
  if (tg.type === 'reference') return `<a href="#/refs/${esc(tg.id)}">${esc(refShort(tg.id))}</a>`;
  if (tg.type === 'question') return qLinkOf(tg.id);
  return esc(tg.id);
}
function factRow(f) {
  const ok = [f.from, f.to, f.statement].filter(Boolean).every((id) => idx(id) !== undefined) && (!f.over || Z.ridx.has(f.over)) && (!f.property || Z.pidx.has(f.property));
  const src = f.source || {};
  return `<li>${ok ? `${resultFact(f)} ${factBadge(f)}` : esc(JSON.stringify([f.from ?? f.statement, f.to ?? f.property]))}
    <div class="small muted">${src.ref ? refLink({ ref: src.ref, loc: src.loc }) : src.citation ? esc(`${src.citation}${src.loc ? `, ${src.loc}` : ''}`) : 'no paper'}${f.justification ? ` · ${esc(f.justification.length > 200 ? `${f.justification.slice(0, 200)}…` : f.justification)}` : ''}</div></li>`;
}
function threadSubject(t) {
  const r = t.root;
  if (r.kind === 'suggestion') {
    const fs = r.facts || r.results || [];
    const f = fs[0];
    const ok = f && [f.from, f.to, f.statement].filter(Boolean).every((id) => idx(id) !== undefined);
    return `${ok ? resultFact(f) : `${fs.length} fact${fs.length === 1 ? '' : 's'}`}${fs.length > 1 && ok ? ` <span class="muted">+${fs.length - 1}</span>` : ''}`;
  }
  return !r.target || r.target.type === 'general' ? 'General message' : `On ${msgTarget(r.target)}`;
}

// the mail box: state kept while the page lives
const mailbox = { folder: 'all', kind: '', q: '', open: '' };
function mailHtml() {
  const threads = myThreads();
  const n = { all: threads.length, unread: threads.filter((t) => t.unread).length, awaiting: threads.filter((t) => t.awaiting).length, answered: threads.filter((t) => t.answered && !t.awaiting).length };
  const FOLDERS = [['all', 'All'], ['unread', 'Unread'], ['awaiting', 'Awaiting answer'], ['answered', 'Answered']];
  return `<div class="mail${mailbox.open ? ' has-open' : ''}">
    <div class="mail-list-pane">
      <div class="mail-tools">
        <button class="btn small primary" data-mail-new title="Write to the maintainer">✎ New message</button>
        <button class="btn small" data-suggest="" title="Contribute facts to the database, with their sources">+ Facts</button>
        <input type="search" class="mail-search" placeholder="Search your messages…" value="${esc(mailbox.q)}" aria-label="Search your messages">
      </div>
      <div class="mail-folders" role="tablist">${FOLDERS.map(([f, label]) => `<button class="chip${mailbox.folder === f ? ' on' : ''}" data-folder="${f}">${label} <span class="count">${n[f]}</span></button>`).join('')}
        <select class="mail-kind" aria-label="Kind of message"><option value="">Every kind</option>${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}"${mailbox.kind === k ? ' selected' : ''}>${l === 'Facts' ? 'Contributed facts' : `${l}s`}</option>`).join('')}</select></div>
      <div class="mail-list" role="list">${threads.length ? threads.map((t) => threadRow(t)).join('') : '<p class="muted mail-empty">No message yet. Write to the maintainer with “New message”, or from the comment button of a result, a statement or a paper.</p>'}</div>
      <p class="small muted mail-note">Private: only you and the maintainer read these messages. Answers are drafted by an AI assistant from the papers of the zoo, and read by the maintainer before they are sent.</p>
    </div>
    <div class="mail-read-pane" aria-live="polite">${mailbox.open === 'new' ? composeHtml() : mailbox.open ? threadHtml(threads.find((t) => t.id === mailbox.open)) : '<div class="mail-placeholder muted">Select a conversation, or write a new message.</div>'}</div>
  </div>`;
}
function threadRow(t) {
  const r = t.root;
  const text = msgPlain(t.last.who === 'me' ? t.last.m.text || (t.last.m.facts ? `${t.last.m.facts.length} fact(s)` : '') : t.last.a.text);
  const hay = [r.kind, KIND_LABEL[r.kind], msgPlain(JSON.stringify(r.target || {})), ...t.items.map((i) => msgPlain(i.who === 'me' ? i.m.text : i.a.text)),
    ...(r.facts || []).flatMap((f) => [f.from, f.to, f.statement, f.property].filter(Boolean).map((id) => idx(id) !== undefined ? `${id} ${plain(S(idx(id)).label)} ${S(idx(id)).name}` : id))].join(' ').toLowerCase();
  const status = t.unread ? `<span class="badge q-partial">${t.unread} new</span>` : t.awaiting ? '<span class="badge st-open">awaiting answer</span>' : '<span class="badge st-yes">answered</span>';
  return `<div class="thread-row${t.unread ? ' unread' : ''}${mailbox.open === t.id ? ' on' : ''}" role="listitem" tabindex="0" data-thread="${esc(t.id)}"
      data-folder-unread="${t.unread ? 1 : 0}" data-folder-awaiting="${t.awaiting ? 1 : 0}" data-folder-answered="${t.answered && !t.awaiting ? 1 : 0}" data-kind="${esc(r.kind)}" data-hay="${esc(hay)}">
    <div class="tr-top"><span class="tr-kind kind-${esc(r.kind)}">${KIND_LABEL[r.kind] || esc(r.kind)}</span><span class="tr-date">${fmtWhen(t.lastDate)}</span></div>
    <div class="tr-subject">${threadSubject(t)}</div>
    <div class="tr-snippet"><span class="muted">${t.last.who === 'me' ? 'You: ' : 'Maintainer: '}</span>${esc(text.length > 140 ? `${text.slice(0, 140)}…` : text)}</div>
    <div class="tr-bottom">${status}${t.items.length > 1 ? `<span class="small muted">${t.items.length} messages</span>` : ''}</div>
  </div>`;
}
function threadHtml(t) {
  if (!t) return '<div class="mail-placeholder muted">This conversation is no longer available.</div>';
  const r = t.root;
  const bubble = (i) => i.who === 'me'
    ? `<article class="bubble me"><header><b>You</b>${i.m === r ? ` · ${KIND_LABEL[r.kind] || r.kind}` : ''}<time title="${fmtFull(i.date)}">${fmtWhen(i.date)}</time></header>
        ${i.m.facts?.length ? `<ul class="contrib-facts">${i.m.facts.map(factRow).join('')}</ul>` : ''}
        ${i.m.text ? `<div class="bubble-text">${esc(i.m.text)}</div>` : ''}</article>`
    : `<article class="bubble maintainer"><header><b>Maintainer</b>${i.a.by === 'ai' ? ' <span class="badge ai" title="Written by an AI assistant from the papers of the zoo, read and sent by the maintainer">drafted by AI</span>' : ''}<time title="${fmtFull(i.date)}">${fmtWhen(i.date)}</time></header>
        <div class="bubble-text">${richLinks(i.a.text)}</div></article>`;
  return `<div class="mail-head">
      <button class="btn small mail-back" data-mail-back aria-label="Back to the list">← Back</button>
      <div class="mail-subject">${threadSubject(t)}</div>
      <div class="small muted">${KIND_LABEL[r.kind] || esc(r.kind)} on ${msgTarget(r.target)}${r.target?.type === 'question' && r.kind === 'suggestion' ? ' (answering the question)' : ''} · started ${fmtFull(r.date)}
        ${r.kind === 'suggestion' ? ' · the facts go to the <a href="#/review">review page</a> once the maintainer has synchronized the site' : ''}</div>
    </div>
    <div class="mail-convo">${t.items.map(bubble).join('')}</div>
    <form class="mail-composer" data-reply="${esc(r.id)}" data-type="${esc(r.target?.type || 'general')}" data-id="${esc(r.target?.id || '')}">
      <textarea rows="3" maxlength="10000" required placeholder="${t.awaiting ? 'Add to your message…' : 'Reply to the maintainer…'}"></textarea>
      <div class="row"><span class="small muted">Private, like the rest of this conversation.</span><span class="mail-msg small"></span>
        <button class="btn primary" type="submit">Send</button></div>
    </form>`;
}
function composeHtml() {
  return `<div class="mail-head"><button class="btn small mail-back" data-mail-back aria-label="Back to the list">← Back</button>
      <div class="mail-subject">New message to the maintainer</div>
      <div class="small muted">About the zoo in general. To write about a result, a statement or a paper, use the comment button on its page: the message then carries it.</div></div>
    <form class="mail-composer new" data-new>
      <label class="small">Kind <select name="kind"><option value="comment">Comment or question</option><option value="error">Error report</option></select></label>
      <textarea name="text" rows="8" maxlength="10000" required placeholder="Your message (private: only the maintainer reads it)"></textarea>
      <div class="row"><span class="mail-msg small"></span><button class="btn primary" type="submit">Send</button></div>
    </form>`;
}
// show the rows of the list that match the folder, the kind and the search
function filterMail(root) {
  const q = mailbox.q.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const row of $$('.thread-row', root)) {
    const ok = (mailbox.folder === 'all' || row.dataset[`folder${mailbox.folder[0].toUpperCase()}${mailbox.folder.slice(1)}`] === '1')
      && (!mailbox.kind || row.dataset.kind === mailbox.kind) && q.every((w) => row.dataset.hay.includes(w));
    row.hidden = !ok;
    if (ok) shown++;
  }
  const list = $('.mail-list', root);
  let none = $('.mail-none', root);
  if (!shown && $$('.thread-row', root).length) { if (!none) list.insertAdjacentHTML('beforeend', '<p class="muted mail-none">No conversation matches.</p>'); }
  else none?.remove();
}

// ============================================================================
// the profile page (#/u/<orcid>): sections in a side menu. Anyone's endorsements and public
// comments; one's own profile also has an overview, the messages to the maintainer, the
// saved diagrams and the shared full texts (all private).
// ============================================================================
function viewProfile(orcid, params = new URLSearchParams()) {
  const m = main();
  m.className = 'wide';
  // until the server says who is signed in, one's own profile would show as anyone's
  if (!C.settled) { m.innerHTML = '<p class="muted">Loading…</p>'; C.ready.then(() => { if (location.hash.startsWith(`#/u/${orcid}`)) viewProfile(orcid, params); }); return; }
  if (orcid === 'me') {
    if (C.user) { location.replace(`#/u/${C.user.orcid}${[...params].length ? `?${params}` : ''}`); return; }
    m.className = '';
    m.innerHTML = `<h1>Your profile</h1>${C.live ? signInPrompt('see your endorsements, your messages and the full texts you shared') : liveNote()}`;
    return;
  }
  const own = C.user?.orcid === orcid;
  const ends = (C.byPerson.get(orcid) || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  const list = ends.map((e) => [Z.raw.results[resultIdx.get(e.result)], resultIdx.get(e.result), e.date]).filter(([res]) => res);
  const gone = ends.length - list.length;
  const pub = publicComments(orcid);
  const credits = personCredits(Z.raw.credits, orcid);
  const SECTIONS = (own
    ? [['overview', 'Overview', '◎'], ['messages', 'Messages', '✉'], ['credits', 'Contributions', '★'], ['endorsements', 'Endorsements', '✓'], ['comments', 'Public comments', '❝'], ['diagrams', 'Diagrams', '◇'], ['texts', 'Full texts', '▤']]
    : [['credits', 'Contributions', '★'], ['endorsements', 'Endorsements', '✓'], ['comments', 'Public comments', '❝']])
    .filter(([x]) => x !== 'credits' || credits.length);
  const alias = { contributions: own ? 'messages' : 'comments' };
  let tab = alias[params.get('tab')] || params.get('tab');
  if (!SECTIONS.some(([x]) => x === tab)) tab = SECTIONS[0][0];
  mailbox.open = params.get('thread') || (tab === 'messages' ? mailbox.open : '');
  if (mailbox.open && mailbox.open !== 'new') mailbox.folder = 'all';
  const counts = () => ({
    endorsements: list.length, comments: pub.length, credits: credits.length,
    messages: own && C.myMessages ? (() => { const u = myThreads().reduce((n, t) => n + t.unread, 0); return u ? `<span class="nav-badge">${u}</span>` : myThreads().length; })() : '',
    diagrams: own && C.diagrams ? C.diagrams.length : '',
    texts: own && C.uploads ? (() => { const n = myMissingPapers().length; return n ? `<span class="nav-badge" title="papers without a full text">${n}</span>` : C.uploads.length; })() : '',
  });
  const nav = () => SECTIONS.map(([x, label, ic]) => `<button class="pnav-item${x === tab ? ' on' : ''}" data-tab="${x}" aria-current="${x === tab ? 'page' : 'false'}"><span class="pnav-ic" aria-hidden="true">${ic}</span>${label}<span class="pnav-count">${counts()[x] ?? ''}</span></button>`).join('');
  const panel = (x) => `<section class="tab-panel" data-panel="${x}"${x === tab ? '' : ' hidden'}>`;
  m.innerHTML = `<div class="profile">
    <aside class="profile-side">
      <div class="profile-id"><div class="avatar" aria-hidden="true">${esc(initials(own ? C.user.name : C.name(orcid)))}</div>
        <div><div class="profile-name">${esc(own ? C.user.name : C.name(orcid))}</div>
        <a class="small" href="https://orcid.org/${esc(orcid)}" target="_blank" rel="noopener"><span class="orcid-dot"></span>${esc(orcid)}</a></div></div>
      ${badgesHtml(orcid)}
      <nav class="pnav" aria-label="Sections of the profile">${nav()}</nav>
      ${own ? `<a class="small muted signout" href="${C.logoutUrl()}">Sign out</a>` : ''}
    </aside>
    <div class="profile-main">
      ${own ? `${panel('overview')}<div id="overview-root"></div></section>` : ''}
      ${own ? `${panel('messages')}<div id="mail-root"><p class="muted">Loading…</p></div></section>` : ''}
      ${credits.length ? `${panel('credits')}<h2>Contributions to the database</h2>
        <p class="small muted">What ${own ? 'your messages' : 'the messages of this researcher'} changed in the database: facts entered on ${own ? 'your' : 'their'} suggestion, errors corrected on ${own ? 'your' : 'their'} report, sources added on ${own ? 'your' : 'their'} remark.</p>
        <table class="grid"><thead><tr><th>Contribution</th><th>What changed</th><th>Date</th></tr></thead><tbody>${credits.map((c) => `<tr><td class="nowrap">${esc({ fact: c.count > 1 ? `${c.count} facts entered` : 'Fact entered', fix: 'Error fixed', source: 'Source added' }[c.kind])}</td><td>${esc(c.note)}</td><td class="small muted nowrap">${esc(c.date)}</td></tr>`).join('')}</tbody></table>
      </section>` : ''}
      ${panel('endorsements')}<h2>Endorsements</h2>
        <p class="small muted">Results whose proof ${own ? 'you have' : 'this researcher has'} read and believe${own ? '' : 's'} correct.${own ? ' Open a result to withdraw your endorsement.' : ''}</p>
        ${lazy(list, ([res, ri, date]) => `<tr><td>${resultFact(res)}</td><td>${resultCite(ri)}</td><td class="small muted">${esc(date)}</td></tr>`,
          { size: 50, wrap: 'table', head: '<thead><tr><th>Result</th><th>Source</th><th>Endorsed</th></tr></thead>', noun: 'results',
            empty: `<p class="muted">${own ? 'You have not endorsed any result yet: open a result (its ✓ mark) to endorse it.' : 'No endorsement.'}</p>` })}
        ${gone ? `<p class="small muted">${gone} endorsed result${gone === 1 ? ' has' : 's have'} since been changed in the database.</p>` : ''}
      </section>
      ${panel('comments')}<h2>${own ? 'Your public comments' : 'Public comments'}</h2>
        ${pub.length ? `<div class="pc-list">${pub.map((c) => `<article class="pc-item"><div class="small muted">on ${c.where === 'question' ? `the question ${qLinkOf(c.question)}` : `the review item <a href="#/review/${esc(c.item)}">${esc(c.item)}</a>`} · ${fmtWhen(c.date)}</div>
          <div class="bubble-text">${esc(c.text)}</div></article>`).join('')}</div>`
          : `<p class="muted">${own ? 'You have not commented yet: discuss an open question on its page, or a proposal on the review page.' : 'No public comment.'}</p>`}
      </section>
      ${own ? `${panel('diagrams')}<h2>Saved diagrams</h2><p class="small muted">The diagrams you saved (on the diagram page, “My diagrams”). They are private: share one by its link.</p>
        <div id="diagrams-root" class="dg-grid"><p class="muted">Loading…</p></div></section>` : ''}
      ${own ? `${panel('texts')}<h2>Full texts</h2><div id="uploads-root"><p class="muted">Loading…</p></div></section>` : ''}
    </div></div>`;
  const refreshNav = () => { const n = $('.pnav', m); if (n) n.innerHTML = nav(); };
  const drawOverview = () => { const el = $('#overview-root'); if (el) el.innerHTML = overviewHtml(list.length, pub.length); };
  refreshProfile = () => { if ($('.pnav', m)) { refreshNav(); drawOverview(); } };
  const drawMail = () => {
    const el = $('#mail-root');
    if (!el || !C.myMessages) return;
    const t = myThreads().find((x) => x.id === mailbox.open);
    if (t && tab === 'messages') markThreadSeen(t); // before drawing: the list shows it read
    el.innerHTML = mailHtml();
    filterMail(el);
    refreshNav();
    drawOverview();
  };
  const drawDiagrams = () => {
    const el = $('#diagrams-root');
    if (el) el.innerHTML = diagramRows(C.diagrams || []) || '<p class="muted">No saved diagram yet: open a <a href="#/diagram">diagram</a> and save it under a name.</p>';
    refreshNav();
    drawOverview();
  };
  const setUrl = () => {
    const p = new URLSearchParams();
    if (tab !== SECTIONS[0][0]) p.set('tab', tab);
    if (tab === 'messages' && mailbox.open) p.set('thread', mailbox.open);
    history.replaceState(null, '', `#/u/${orcid}${[...p].length ? `?${p}` : ''}`);
  };
  const go = (x) => {
    tab = x;
    $$('[data-panel]', m).forEach((p) => { p.hidden = p.dataset.panel !== x; });
    refreshNav();
    if (x === 'messages') drawMail();
    setUrl();
  };
  const openThread = (id) => { mailbox.open = id; drawMail(); setUrl(); $('.mail-read-pane textarea')?.focus({ preventScroll: true }); };
  m.onclick = async (e) => {
    const del = e.target.closest('[data-dg-del]');
    if (del) {
      const d = (C.diagrams || []).find((x) => x.id === del.dataset.dgDel);
      if (d && confirm(`Delete your saved diagram “${d.name}”?`)) {
        try { await C.deleteDiagram(d.id); drawDiagrams(); } catch (err) { alert(err.message); }
      }
      return;
    }
    const tb = e.target.closest('[data-tab]');
    if (tb) { e.preventDefault(); go(tb.dataset.tab); return; }
    if (!own) return;
    const row = e.target.closest('.thread-row');
    if (row) { e.preventDefault(); openThread(row.dataset.thread); return; }
    if (e.target.closest('[data-mail-new]')) { openThread('new'); return; }
    if (e.target.closest('[data-mail-back]')) { mailbox.open = ''; drawMail(); setUrl(); return; }
    const fb = e.target.closest('[data-folder]');
    if (fb) { mailbox.folder = fb.dataset.folder; $$('[data-folder]', m).forEach((b) => b.classList.toggle('on', b === fb)); filterMail($('#mail-root')); }
  };
  m.onkeydown = (e) => {
    const row = e.target.closest?.('.thread-row');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openThread(row.dataset.thread); }
  };
  m.oninput = m.onchange = null;
  if (!own) return;
  m.oninput = (e) => { if (e.target.classList.contains('mail-search')) { mailbox.q = e.target.value; filterMail($('#mail-root')); } };
  m.onchange = (e) => { if (e.target.classList.contains('mail-kind')) { mailbox.kind = e.target.value; filterMail($('#mail-root')); } };
  $('#mail-root').addEventListener('submit', async (e) => {
    const f = e.target.closest('.mail-composer');
    if (!f) return;
    e.preventDefault();
    const btn = f.querySelector('button[type=submit]'), out = f.querySelector('.mail-msg');
    btn.disabled = true;
    out.textContent = 'Sending…';
    try {
      let id;
      if (f.dataset.new !== undefined) id = (await C.sendFeedback(f.elements.kind.value, { type: 'general', id: '' }, f.elements.text.value)).id;
      else { await C.sendFeedback('comment', { type: f.dataset.type, id: f.dataset.id }, f.querySelector('textarea').value, f.dataset.reply); id = f.dataset.reply; }
      C.myMessages = await C.mine();
      mailbox.open = id || '';
      drawMail();
      setUrl();
    } catch (err) { out.textContent = err.message; btn.disabled = false; }
  });
  drawOverview();
  C.listDiagrams().then(drawDiagrams).catch((err) => { const el = $('#diagrams-root'); if (el) el.innerHTML = `<p class="no">${esc(err.message)}</p>`; });
  loadUploads(params).then(() => { refreshNav(); drawOverview(); });
  C.mine().then((msgs) => { C.myMessages = msgs; drawMail(); renderAccount(); })
    .catch((err) => { const el = $('#mail-root'); if (el) el.innerHTML = `<p class="no">${esc(err.message)}</p>`; });
}
// redraws the side menu and the overview of the profile page being shown (set by viewProfile)
let refreshProfile = () => {};
const initials = (name) => /^[\d-]+X?$/.test(String(name)) ? '?' : String(name || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
// the overview of one's own profile: what waits, and the numbers of each section
function overviewHtml(nEnd, nPub) {
  const threads = C.myMessages ? myThreads() : null;
  const unread = threads ? threads.filter((t) => t.unread) : [];
  const missing = C.uploads ? myMissingPapers() : null;
  const card = (tab, n, label, extra = '') => `<button class="ov-card" data-tab="${tab}"><span class="ov-n">${n ?? '…'}</span><span class="ov-label">${label}</span>${extra}</button>`;
  const todo = [
    ...unread.map((t) => `<li><a href="#/u/${esc(C.user.orcid)}?tab=messages&thread=${encodeURIComponent(t.id)}"><b>New answer</b></a> to your ${(KIND_LABEL[t.root.kind] || '').toLowerCase()} ${threadSubject(t).replace(/^On /, 'on ')}</li>`),
    ...(missing || []).slice(0, 5).map(([k, r]) => `<li><b>Full text missing</b>: <a href="#/refs/${esc(k)}">${rich(r.title)}</a> <span class="small muted">(${r.year})</span></li>`),
  ];
  return `<h2>Overview</h2>
    <div class="ov-grid">
      ${card('messages', threads ? threads.length : null, 'conversations', unread.length ? `<span class="ov-sub">${unread.length} unread</span>` : threads?.some((t) => t.awaiting) ? `<span class="ov-sub">${threads.filter((t) => t.awaiting).length} awaiting an answer</span>` : '')}
      ${card('endorsements', nEnd, 'endorsements')}
      ${card('comments', nPub, 'public comments')}
      ${card('diagrams', C.diagrams ? C.diagrams.length : null, 'saved diagrams')}
      ${card('texts', C.uploads ? C.uploads.length : null, 'full texts shared', missing?.length ? `<span class="ov-sub">${missing.length} of your papers without a text</span>` : '')}
    </div>
    <h3>To do</h3>
    ${todo.length ? `<ul class="ov-todo">${todo.join('')}</ul>${(missing || []).length > 5 ? `<p class="small"><a href="#/u/${esc(C.user.orcid)}?tab=texts">All your papers without a full text</a></p>` : ''}` : '<p class="muted">Nothing waits for you.</p>'}
    <p class="small muted">Everything here is private except your endorsements and public comments, which appear on your public profile.</p>`;
}
// public comments of a person: on the open questions and on the review page
function publicComments(orcid) {
  const qs = C.qcomments.filter((c) => c.orcid === orcid).map((c) => ({ ...c, where: 'question' }));
  const rv = (C.live ? C.reviewComments : (Z.raw.review?.items || []).flatMap((it) => (it.comments || []).map((c) => ({ ...c, item: it.id }))))
    .filter((c) => c.orcid === orcid).map((c) => ({ ...c, where: 'review' }));
  return [...qs, ...rv].sort((a, b) => b.date.localeCompare(a.date));
}

// ============================================================================
// uploaded full texts (docs/UPLOADS.md): signed-in researchers share the PDFs of
// papers (theirs, or that they may share) with the maintainer, for the analysis of
// their results. The files are private: never published, only read by the maintainer.
// ============================================================================
const fmtSize = (n) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
// a title as plain text: its $…$ parts through plain(), the rest as is
const titleText = (s) => String(s).replace(/\$([^$]*)\$/g, (m, x) => plain(x));
const refLabel = (k) => { const r = Z.raw.references[k]; return r ? `${titleText(r.title)} (${r.authors.map(surname).join(', ')}, ${r.year})` : k; };
// the paper a file name most likely is: the reference whose title words occur most in it
function guessRef(filename) {
  const w = new Set(normWords(filename.replace(/\.pdf$/i, '')));
  if (w.size < 2) return '';
  let best = '', bs = 0;
  for (const [k, r] of Object.entries(Z.raw.references)) {
    const t = normWords(r.title);
    if (t.length < 2) continue;
    // matched words over the longer of the two lists: a short title inside a long file name scores low
    const s = t.filter((x) => w.has(x)).length / Math.max(t.length, w.size) + (w.has(k) ? 1 : 0);
    if (s > bs) { bs = s; best = k; }
  }
  return bs >= 0.5 ? best : '';
}
function normWords(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\$[^$]*\$/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').split(' ').filter((x) => x.length > 2 && !['the', 'and', 'for', 'with', 'from'].includes(x));
}
// the signed-in person's papers in the database without a full text (surname match)
// Is the author `a` (as written in a reference) the signed-in person `me` (their ORCID name)?
// Same surname, and same first initial when both names have one.
// (a name written "Surname, First names", as zbMATH does, is put back in the usual order)
const nameParts = (s) => {
  const [last, first] = String(s).split(',', 2);
  return String(first !== undefined ? `${first} ${last}` : s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
};
function sameAuthor(a, me) {
  const x = nameParts(a), y = nameParts(me);
  if (!x.length || !y.length || x[x.length - 1] !== y[y.length - 1]) return false;
  return x.length < 2 || y.length < 2 || x[0][0] === y[0][0];
}
// the signed-in person's papers of the database whose full text the zoo does not have
// Is the signed-in person an author of r? Yes if one of its zbMATH authors (scripts/zbmath.mjs)
// has their ORCID iD; no if a zbMATH author with their surname has another ORCID iD (someone
// else); otherwise the names of the reference decide (surname and first initial; zbMATH names
// can be misspelled, as "Coskey, Amuel").
function isMine(r) {
  const A = Z.raw.authors || {};
  if (r.zbmathAuthors?.length) {
    if (r.zbmathAuthors.some((c) => A[c]?.orcid === C.user.orcid)) return true;
    const sur = nameParts(C.user.name).pop();
    if (r.zbmathAuthors.some((c) => A[c]?.orcid && nameParts(A[c].name).pop() === sur)) return false;
  }
  return r.authors.some((a) => sameAuthor(a, C.user.name));
}
function myPapersWithoutText() {
  if (!C.user) return [];
  return Object.entries(Z.raw.references).filter(([, r]) => !r.read && isMine(r)).sort((a, b) => b[1].year - a[1].year);
}
// …minus those already uploaded (waiting for the maintainer) and those marked as not one's own
// or not shareable: what the bell counts
function myMissingPapers() {
  const sent = new Set((C.uploads || []).map((u) => u.ref));
  return myPapersWithoutText().filter(([k]) => !sent.has(k) && !C.dismissed[k]);
}
function refPicker(id, value) {
  return `<input class="ref-pick" list="ref-options" data-row="${id}" placeholder="Paper of the database (type a title)…" value="${esc(value ? refLabel(value) : '')}" style="width:100%">`;
}
// the datalist of the papers, built once
function refOptions() {
  if ($('#ref-options')) return '';
  return `<datalist id="ref-options">${Object.keys(Z.raw.references).map((k) => `<option value="${esc(refLabel(k))}"></option>`).join('')}</datalist>`;
}
const refFromLabel = (label) => Object.keys(Z.raw.references).find((k) => refLabel(k) === label) || '';

let uploadsState = { list: null, pending: [], error: '' };
// #/uploads: the "Full texts" section of one's profile
async function viewUploads(params) {
  const m = main();
  m.className = '';
  await C.ready;
  if (C.live && C.user) { location.replace(`#/u/${C.user.orcid}?tab=texts${params.get('ref') ? `&ref=${encodeURIComponent(params.get('ref'))}` : ''}`); return; }
  m.innerHTML = `<h1>Full texts</h1>${C.live ? signInPrompt('share the full texts of your papers') : liveNote()}`;
}
const uploadsRoot = () => $('#uploads-root');
async function loadUploads(params) {
  const pre = params.get('ref');
  if (pre && Z.raw.references[pre] && !uploadsState.pending.some((p) => p.ref === pre && !p.file)) uploadsState.pending.push({ id: Math.random().toString(36).slice(2), ref: pre, file: null });
  try { uploadsState.list = await C.listUploads(); } catch (e) { uploadsState.error = e.message; }
  renderUploads();
}
// the file manager of the Full texts section: one table of one's shared files, of one's
// papers without a full text and of the papers set aside, with filters, a search, sorting
// and a drop target (the whole panel); the files waiting to be sent above it
function fileRows() {
  const S = uploadsState;
  const R = Z.raw.references;
  const WHY = { 'not-author': 'not my paper', 'not-allowed': 'not allowed to share' };
  const paper = (k, citation) => (k && R[k]
    ? { title: R[k].title, sub: `${R[k].authors.map(fullName).join(', ')}, ${R[k].year}`, year: R[k].year, link: `#/refs/${k}` }
    : { title: '', citation: citation || k || '', sub: 'not in the database', year: 0 });
  const rows = [];
  for (const u of S.list || []) {
    const p = paper(u.ref, u.citation);
    const inZoo = u.ref && R[u.ref]?.read;
    rows.push({ kind: 'shared', key: `u:${u.id}`, ...p, u, date: String(u.replaced || u.date || ''),
      status: inZoo ? ['st-yes', 'in the zoo', 'The maintainer has imported its text'] : ['st-open', 'awaiting import', 'Shared with the maintainer, not imported yet'] });
  }
  for (const [k] of myMissingPapers()) rows.push({ kind: 'missing', key: `m:${k}`, ref: k, ...paper(k), date: '', status: ['st-no', 'no full text', 'The zoo does not have its text'] });
  for (const [k, d] of Object.entries(C.dismissed)) if (R[k]) rows.push({ kind: 'aside', key: `a:${k}`, ref: k, ...paper(k), date: String(d.date || ''), status: ['st-na', WHY[d.reason] || d.reason, 'Set aside: it does not appear in the bell'] });
  return rows;
}
function renderUploads() {
  renderAccount(); // the bell's count follows uploads and dismissals
  refreshProfile(); // and so do the side menu and the overview
  const m = uploadsRoot();
  if (!m) return; // the profile page was left
  const S = uploadsState;
  S.view = S.view || { filter: 'all', q: '', sort: 'recent' };
  const V = S.view;
  const rows = fileRows();
  const n = { all: rows.length, shared: rows.filter((r) => r.kind === 'shared').length, missing: rows.filter((r) => r.kind === 'missing').length, aside: rows.filter((r) => r.kind === 'aside').length };
  const bytes = (S.list || []).reduce((s, u) => s + (u.size || 0), 0);
  const FILTERS = [['all', 'All'], ['shared', 'Shared'], ['missing', 'Without a full text'], ['aside', 'Set aside']];
  const sorted = rows.slice().sort(V.sort === 'title' ? (a, b) => titleText(a.title || a.citation).localeCompare(titleText(b.title || b.citation))
    : V.sort === 'year' ? (a, b) => b.year - a.year
      : (a, b) => ({ missing: 0, shared: 1, aside: 2 }[a.kind] - { missing: 0, shared: 1, aside: 2 }[b.kind]) || b.date.localeCompare(a.date) || b.year - a.year);
  const actions = (r) => r.kind === 'shared'
    ? `<label class="btn small" title="Choose a new PDF, or drop it on this row">Replace<input type="file" data-replace="${esc(r.u.id)}" accept="application/pdf,.pdf" hidden></label>
       <button class="btn small" data-remove="${esc(r.u.id)}">Remove</button>`
    : r.kind === 'missing'
      ? `<label class="btn small primary" title="Choose its PDF, or drop it on this row">Upload<input type="file" data-for="${esc(r.ref)}" accept="application/pdf,.pdf" hidden></label>
         <button class="btn small" data-dismiss="${esc(r.ref)}|not-author" title="It is not one of my papers">Not mine</button>
         <button class="btn small" data-dismiss="${esc(r.ref)}|not-allowed" title="I may not share its text">Can't share</button>`
      : `<button class="btn small" data-dismiss="${esc(r.ref)}|" title="Put it back in the list of papers without a full text">Undo</button>`;
  m.innerHTML = `<div class="fm" id="fm">
    <div class="fm-drop-overlay" aria-hidden="true"><div>Drop PDF files to share them</div></div>
    <p class="small muted">Share the PDF of papers you wrote, or that you are allowed to share, so that their results can be analyzed for the zoo.
      <b>The files are private</b>: only the maintainer reads them, and you can remove them at any time.</p>
    ${refOptions()}
    <div class="fm-stats">
      <span><b>${n.shared}</b> shared${bytes ? ` <span class="muted">(${fmtSize(bytes)})</span>` : ''}</span>
      <span><b>${rows.filter((r) => r.kind === 'shared' && r.status[0] === 'st-yes').length}</b> in the zoo</span>
      <span class="${n.missing ? 'warn-text' : ''}"><b>${n.missing}</b> of your papers without a full text</span>
      ${n.aside ? `<span><b>${n.aside}</b> set aside</span>` : ''}
    </div>
    <div class="fm-toolbar">
      <div class="seg" role="tablist">${FILTERS.map(([f, l]) => `<button class="seg-btn${V.filter === f ? ' on' : ''}" data-fm-filter="${f}">${l} <span class="count">${n[f]}</span></button>`).join('')}</div>
      <input type="search" class="fm-search" placeholder="Search titles, authors, files…" value="${esc(V.q)}" aria-label="Search the files">
      <select class="fm-sort" aria-label="Sort">${[['recent', 'To do first'], ['title', 'Title'], ['year', 'Year']].map(([v, l]) => `<option value="${v}"${V.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <label class="btn primary" id="dropzone" tabindex="0" title="Or drop PDF files anywhere on this panel">⇪ Upload PDFs<input type="file" id="pick" accept="application/pdf,.pdf" multiple hidden></label>
    </div>
    ${S.pending.length ? `<div class="card fm-queue"><h3>Ready to send <span class="muted small">${S.pending.length}</span></h3>
      <table class="grid uploads">
      <thead><tr><th>File</th><th>Paper</th><th></th></tr></thead>
      ${S.pending.map((p) => `<tr data-pending="${p.id}">
        <td>${p.file ? `<span class="fm-file"><span class="fm-ic" aria-hidden="true">PDF</span>${esc(p.file.name)}</span><div class="small muted">${fmtSize(p.file.size)}</div>` : `<label class="btn small">choose the PDF<input type="file" data-choose="${p.id}" accept="application/pdf,.pdf" hidden></label>`}</td>
        <td>${refPicker(p.id, p.ref)}
          <details${p.ref ? '' : ' open'}><summary class="small">Not in the database?</summary>
            <textarea data-citation="${p.id}" rows="2" placeholder="Title, authors, year, DOI or arXiv id" style="width:100%">${esc(p.citation || '')}</textarea></details>
          ${p.progress != null ? `<progress max="1" value="${p.progress}"></progress>` : ''}${p.error ? `<div class="small" style="color:var(--no)">${esc(p.error)}</div>` : ''}</td>
        <td style="white-space:nowrap"><button class="btn small primary" data-send="${p.id}"${p.file ? '' : ' disabled'}>Send</button>
          <button class="btn small" data-drop="${p.id}" title="Remove from this list">✕</button></td></tr>`).join('')}
      </table>
      <p><label><input type="checkbox" id="rights"${S.rights ? ' checked' : ''}> I am an author of these papers, or I am otherwise allowed to share these files with the
        maintainer of the zoo for the analysis of their results. They will not be published.</label></p>
      <p><button class="btn primary" id="send-all">Send all</button></p></div>` : ''}
    ${S.error ? `<p class="small" style="color:var(--no)">${esc(S.error)}</p>` : ''}
    ${!S.list ? '<p class="muted">Loading…</p>' : !rows.length ? '<div class="fm-empty muted">No file yet. Drop the PDF of one of your papers here, or use “Upload PDFs”.</div>' : `<table class="grid fm-table">
      <thead><tr><th>Paper</th><th>Status</th><th>File</th><th>Date</th><th></th></tr></thead>
      <tbody>${sorted.map((r) => `<tr class="fm-row drop-target" data-kind="${r.kind}" ${r.kind === 'shared' ? `data-upload="${esc(r.u.id)}"` : `data-ref="${esc(r.ref)}"`}
          data-hay="${esc(`${titleText(r.title || r.citation)} ${r.sub} ${r.u?.filename || ''}`.toLowerCase())}">
        <td class="fm-paper">${r.link ? `<a href="${r.link}">${rich(r.title)}</a>` : `<span>${esc(r.citation)}</span>`}<div class="small muted">${esc(r.sub)}</div></td>
        <td><span class="badge ${r.status[0]}" title="${esc(r.status[2])}">${esc(r.status[1])}</span></td>
        <td${r.u ? '' : ' class="fm-empty-cell"'}>${r.u ? `<span class="fm-file"><span class="fm-ic" aria-hidden="true">PDF</span>${esc(r.u.filename)}</span><div class="small muted">${fmtSize(r.u.size)}</div>` : '<span class="muted">—</span>'}</td>
        <td class="small muted${r.u || r.date ? '' : ' fm-empty-cell'}">${r.u ? `${fmtWhen(r.u.date)}${r.u.replaced ? `<br>replaced ${fmtWhen(r.u.replaced)}` : ''}` : r.date ? fmtWhen(r.date) : ''}</td>
        <td class="fm-actions">${actions(r)}</td></tr>`).join('')}</tbody></table>
      <p class="small muted fm-foot">Drop a PDF on a row to attach it to that paper (or replace its file). Your papers are found by your ORCID iD on
        <a href="https://zbmath.org" target="_blank" rel="noopener">zbMATH Open</a> when the paper and your profile are there, otherwise by your name.</p>`}
  </div>`;
  filterFiles();
  wireUploads();
}
function filterFiles() {
  const V = uploadsState.view;
  const q = V.q.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const tr of $$('.fm-row')) {
    const ok = (V.filter === 'all' || tr.dataset.kind === V.filter) && q.every((w) => tr.dataset.hay.includes(w));
    tr.hidden = !ok;
    if (ok) shown++;
  }
  const tb = $('.fm-table tbody');
  const none = $('.fm-none');
  if (tb && !shown) { if (!none) tb.insertAdjacentHTML('beforeend', '<tr class="fm-none"><td colspan="5" class="muted">No file matches.</td></tr>'); }
  else none?.remove();
}
function addFiles(files, ref) {
  for (const f of files) {
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { uploadsState.error = `${f.name}: only PDF files are accepted.`; continue; }
    uploadsState.pending.push({ id: Math.random().toString(36).slice(2), file: f, ref: ref || guessRef(f.name) });
  }
  renderUploads();
}
async function sendPending(p) {
  const S = uploadsState;
  if (!S.rights) { p.error = 'Please confirm that you may share this file (the box below the list).'; renderUploads(); return false; }
  if (!p.file) return false;
  if (!p.ref && !(p.citation || '').trim()) { p.error = 'Choose the paper, or describe it if it is not in the database.'; renderUploads(); return false; }
  p.error = ''; p.progress = 0; renderUploads();
  try {
    S.list = await C.upload(p.file, p.ref ? { ref: p.ref } : { citation: p.citation.trim() }, (x) => { p.progress = x; const bar = $(`[data-pending="${p.id}"] progress`); if (bar) bar.value = x; });
    S.pending = S.pending.filter((q) => q !== p);
    renderUploads();
    return true;
  } catch (e) { p.error = e.message; p.progress = null; renderUploads(); return false; }
}
async function replaceUpload(id, file) {
  const S = uploadsState;
  const u = S.list.find((x) => x.id === id);
  if (!u) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { S.error = `${file.name}: only PDF files are accepted.`; renderUploads(); return; }
  if (!confirm(`Replace ${u.filename} by ${file.name}?`)) return;
  try { S.error = ''; S.list = await C.upload(file, { ref: u.ref, citation: u.citation, replace: id }); } catch (e) { S.error = e.message; }
  renderUploads();
}
function wireUploads() {
  const S = uploadsState;
  const fm = $('#fm');
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  // the whole panel takes dropped files; a row takes them for its paper
  let depth = 0;
  fm.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; stop(e); depth++; fm.classList.add('over'); });
  fm.addEventListener('dragover', (e) => { if (hasFiles(e)) stop(e); });
  fm.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; stop(e); if (--depth <= 0) { depth = 0; fm.classList.remove('over'); } });
  fm.addEventListener('drop', (e) => {
    stop(e); depth = 0; fm.classList.remove('over');
    const tr = e.target.closest('tr.fm-row');
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (tr?.dataset.upload) replaceUpload(tr.dataset.upload, files[0]);
    else if (tr?.dataset.ref && tr.dataset.kind !== 'aside') addFiles(files.slice(0, 1), tr.dataset.ref);
    else addFiles(files);
  });
  $$('tr.fm-row', fm).forEach((tr) => {
    tr.addEventListener('dragenter', (e) => { if (hasFiles(e)) tr.classList.add('over'); });
    tr.addEventListener('dragleave', () => tr.classList.remove('over'));
    tr.addEventListener('drop', () => tr.classList.remove('over'));
  });
  $('#pick').onchange = (e) => addFiles([...e.target.files]);
  const m = uploadsRoot();
  m.onchange = (e) => {
    const t = e.target;
    if (t.dataset.replace && t.files[0]) replaceUpload(t.dataset.replace, t.files[0]);
    if (t.dataset.for && t.files[0]) addFiles([t.files[0]], t.dataset.for);
    if (t.dataset.choose && t.files[0]) { const p = S.pending.find((q) => q.id === t.dataset.choose); p.file = t.files[0]; renderUploads(); }
    if (t.id === 'rights') S.rights = t.checked;
    if (t.classList.contains('fm-sort')) { S.view.sort = t.value; renderUploads(); }
    if (t.classList.contains('ref-pick')) { const p = S.pending.find((q) => q.id === t.dataset.row); p.ref = refFromLabel(t.value); if (t.value && !p.ref) p.error = 'Choose a paper from the list, or describe it below.'; else p.error = ''; renderUploads(); }
  };
  m.oninput = (e) => {
    const t = e.target;
    if (t.dataset.citation) { const p = S.pending.find((q) => q.id === t.dataset.citation); p.citation = t.value; }
    if (t.classList.contains('fm-search')) { S.view.q = t.value; filterFiles(); }
  };
  m.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.fmFilter) { S.view.filter = b.dataset.fmFilter; $$('[data-fm-filter]', m).forEach((x) => x.classList.toggle('on', x === b)); filterFiles(); return; }
    if (b.dataset.drop) { S.pending = S.pending.filter((q) => q.id !== b.dataset.drop); renderUploads(); }
    if (b.dataset.send) { const p = S.pending.find((q) => q.id === b.dataset.send); if (p) await sendPending(p); }
    if (b.id === 'send-all') for (const p of S.pending.slice()) if (p.file && !(await sendPending(p))) break;
    if (b.dataset.dismiss) {
      const [ref, reason] = b.dataset.dismiss.split('|');
      try { S.error = ''; await C.dismiss(ref, reason || null); } catch (err) { S.error = err.message; }
      renderUploads();
    }
    if (b.dataset.remove) {
      const u = S.list.find((x) => x.id === b.dataset.remove);
      if (!u || !confirm(`Remove ${u.filename}? The maintainer will no longer have it.`)) return;
      try { S.error = ''; S.list = await C.removeUpload(u.id); } catch (err) { S.error = err.message; }
      renderUploads();
    }
  };
}
// on a paper's page: a drop zone for its PDF (signed-in researchers, papers without a text)
function paperUploadPanel(key) {
  const r = Z.raw.references[key];
  if (!C.live || !C.user || r.read) return '';
  return `<div class="dropzone small-zone" id="paper-drop" data-ref="${esc(key)}">
    <p class="small"><b>The zoo does not have the full text of this paper.</b> If you may share it, drop its PDF here
      (or <a href="#/uploads?ref=${esc(key)}">open your full texts</a>): only the maintainer reads it, to analyze its results.</p></div>`;
}
function wirePaperUpload() {
  const dz = $('#paper-drop');
  if (!dz) return;
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { stop(e); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { stop(e); dz.classList.remove('over'); }));
  dz.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files[0];
    if (!f) return;
    uploadsState.pending.push({ id: Math.random().toString(36).slice(2), file: f, ref: dz.dataset.ref });
    location.hash = '#/uploads'; // confirm the right to share there
  });
}

// ============================================================================
// review page (docs/REVIEW.md, site/js/review.js): proposals not in the database
// ============================================================================
// The queue (site/data/review.json) is loaded on demand: by the review page, and
// at boot to add the validated results to the database shown (live, before the
// maintainer commits them).
let Q = null;
const loadQueue = () => (Q ||= fetch('data/review.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { items: [] }))
  .then((j) => { j.byId = new Map(j.items.map((it) => [it.id, it])); return j; }).catch(() => ({ items: [], byId: new Map() })));

// The validated `result` items joined to the database: the zoo is rebuilt with them,
// leaving out any that would contradict it (the maintainer settles those).
let RAW0 = null, merged = [];
async function mergeValidated() {
  // nothing to load when no vote can validate a result (live: the server's votes;
  // static: the count of committed validations, from the build)
  const any = C.byItem ? [...C.byItem.values()].some((x) => x.votes.some((v) => v.verdict === 'valid')) : Z.raw.review?.validated > 0;
  if (!any && !merged.length) return false;
  const q = await loadQueue();
  const known = (r) => [r.from, r.to, r.statement, r.base].filter(Boolean).every((id) => idx(id) !== undefined)
    && (!r.property || Z.pidx.has(r.property)) && [].concat(r.over || []).every((o) => Z.ridx.has(o));
  const want = q.items.filter((it) => (it.kind === 'result' || it.kind === 'proof') && reviewStatus(C.votes(it)) === 'validated')
    .flatMap((it) => itemResults(it).map((r, k) => ({ ...r, _review: it.id, _date: it.date, _key: `review|${it.id}|${k}` })))
    .filter((r) => known(r) && !(RAW0 || Z.raw).results.some((x) => x._key === resultKey(r))); // already in the database
  const ids = want.map((r) => r._review).join(',');
  if (ids === merged.map((r) => r._review).join(',')) return false;
  RAW0 ||= Z.raw;
  const build = (extra) => buildZoo({ ...RAW0, results: [...RAW0.results, ...extra] });
  const base = RAW0.contradictions ?? (RAW0.contradictions = Z.contradictions.length);
  let z = build(want), keep = want;
  if (z.contradictions.length > base) { // add them one by one
    keep = [];
    for (const r of want) { const t = build([...keep, r]); if (t.contradictions.length <= base) { keep.push(r); z = t; } }
    z = build(keep);
  }
  Z = z;
  merged = keep;
  resultIdx.clear();
  Z.raw.results.forEach((r, ri) => resultIdx.set(r._key, ri));
  return true;
}

const ORIGINS = { stated: 'stated in the paper', cited: 'attributed by the paper to another work', 'special-case': 'special case of a result of the paper', deduced: 'deduced from the paper (not stated)', contributed: 'contributed by a researcher' };
const STATUS_CLS = { open: '', validated: 'yes', invalidated: 'no', disputed: 'warn' };
// a proposed result: rendered like a result of the database when its ids are known
function reviewFact(r) {
  const ok = [r.from, r.to, r.statement, r.base].filter(Boolean).every((id) => idx(id) !== undefined)
    && (!r.property || Z.pidx.has(r.property)) && [].concat(r.over || []).every((o) => Z.ridx.has(o)) && (r.type !== 'conservation' || classOf(r.class));
  if (ok) return resultFact(r);
  const id = (x) => `<code>${esc(x)}</code>`;
  const arrow = { implication: '⇒', equivalence: '⇔', separation: '⇏' }[r.type];
  return r.type === 'property' ? `${id(r.statement)} ${r.value ? 'has' : 'fails'} ${id(r.property)}`
    : r.type === 'conservation' ? `${id(r.base)} + ${id(r.statement)} is ${r.value === false ? 'not ' : ''}${id(r.class)}-conservative over ${id(r.base)}`
    : `${id(r.from)} ${arrow} ${id(r.to)} <span class="muted small">over ${esc([].concat(r.over).join(', '))}</span>`;
}
const passage = (t) => `<blockquote class="rv-quote">${esc(t)}</blockquote>`;
function reviewBody(it) {
  const S0 = it.statement;
  switch (it.kind) {
    case 'result': if (it.origin === 'contributed') return `<p class="rv-fact">${reviewFact(it.result)}</p>
      <p class="small">Contributed by ${it.contributor?.orcid ? personLink(it.contributor.orcid) : esc(it.contributor?.name || 'a researcher')}
        ${it.ref ? ` · ${refLink({ ref: it.ref, loc: it.loc })}` : it.citation ? ` · source: ${esc(it.citation)}${it.loc ? `, ${esc(it.loc)}` : ''}` : ' · no paper given'}</p>
      ${it.argument ? `<p class="small"><b>Justification.</b> ${rich(it.argument)}</p>` : ''}
      <p class="small muted">Check the source (or the argument) before validating: a validated fact enters the database${it.ref ? ' with this citation' : ' with the contributor\'s argument'}.</p>`;
      return `<p class="rv-fact">${reviewFact(it.result)}</p>
      <p class="small">${it.ref ? refLink({ ref: it.ref, loc: it.loc }) : ''} · ${esc(ORIGINS[it.origin] || it.origin)}${it.citedFrom ? ` (${esc(it.citedFrom)})` : ''}
        ${it.paperNotation ? ` · paper's notation: ${esc(it.paperNotation)}` : ''}${it.part ? ` · part ${esc(it.part)} of the text` : ''}</p>
      ${it.quote ? passage(it.quote) : ''}
      ${it.argument ? `<p class="small"><b>Argument.</b> ${esc(it.argument)}</p>` : ''}
      ${it.concerns ? `<p class="small"><b>To check.</b> ${esc(it.concerns)}</p>` : ''}
      <p class="small muted">AI reader${it.model ? ` (${esc(it.model)})` : ''}: confidence ${esc(it.confidence)}${it.verifier ? `; verifier${it.verifier.model ? ` (${esc(it.verifier.model)})` : ''}: ${esc(it.verifier.verdict)} (${esc(it.verifier.reason)})` : ''}.
        Not published because: ${esc((it.reasons || []).join('; '))}.</p>`;
    case 'proof': return `<h3 class="rv-title">${proofFmt(it.title)}</h3>
      <ul class="rv-results">${(it.results || []).map((r) => `<li>${reviewFact(r)}</li>`).join('')}</ul>
      <p class="rv-summary">${proofFmt(it.summary)}</p>
      <details class="rv-proof" ${it._open ? 'open' : ''}><summary>Full proof <span class="muted">(${proofSizeText(it.proof)})</span></summary>${proofDoc(it.proof, { open: true })}</details>
      ${it.dependencies ? `<p class="small"><b>Uses.</b> ${proofFmt(it.dependencies)}</p>` : ''}
      ${it.novelty ? `<p class="small"><b>Literature.</b> ${proofFmt(it.novelty)}</p>` : ''}
      ${it.concerns ? `<p class="small"><b>To check first.</b> ${proofFmt(it.concerns)}</p>` : ''}
      <p class="small muted">Proof written by an AI${it.model ? ` (${esc(it.model)})` : ''}, confidence ${esc(it.confidence || '?')}; not refereed by a person.
        Validating it enters these results as AI-derived, with this proof.</p>`;
    case 'statement': return `<p class="rv-fact"><b>${esc(S0.notation)}</b> — ${esc(S0.name)}</p>
      <p class="small">${it.ref ? refLink({ ref: it.ref, loc: S0.loc }) : ''}${it.model ? ` · read by ${esc(it.model)}` : ''}</p>
      <p><b>Definition.</b> ${esc(S0.definition)}</p>
      ${S0.facts ? `<p class="small"><b>Facts in the paper.</b> ${esc(S0.facts)}</p>` : ''}`;
    case 'lead': return `<p class="small">${refLink({ ref: it.ref, loc: it.loc })}${it.over ? ` · about ${esc(it.over)}` : ''}</p>
      ${passage(it.text)}
      <p class="small muted">Open in the database between the statements it names: ${esc((it.open || []).join(', '))}.</p>`;
    case 'question': return `<p class="small">${refLink({ ref: it.ref, loc: it.loc })}${it.statements?.length ? ` · names ${esc(it.statements.join(', '))}` : ''}</p>${passage(it.text)}`;
    case 'answer': {
      const q = (Z.raw.questions || []).find((x) => x.id === it.question);
      return `<p>Does ${refLink({ ref: it.ref })} answer <a href="#/questions/${esc(it.question)}">${q ? rich(qText(q)) : esc(it.question)}</a>?</p>${passage(it.text)}`;
    }
    case 'paper': {
      const p = it.paper;
      return `<p class="rv-fact"><i>${esc(p.title)}</i></p><p class="small">${esc((p.authors || []).map(fullName).join(', '))}. ${esc(p.venue || '')}, ${esc(p.year)}.
        ${p.doi ? `<a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">doi</a>` : ''}
        ${p.arxiv ? `<a href="https://arxiv.org/abs/${esc(p.arxiv)}" target="_blank" rel="noopener">arXiv</a>` : ''}</p>`;
    }
  }
  return '';
}
function reviewCard(it) {
  const votes = C.votes(it), comments = C.comments(it);
  const st = reviewStatus(votes);
  const mine = C.myVote(it);
  const K = KINDS[it.kind];
  const who = (v) => `<span class="${v.verdict === 'valid' ? 'yes' : 'no'}">${v.verdict === 'valid' ? '✓' : '✗'}</span> ${personLink(v.orcid)}`;
  const actions = !C.live ? '' : !C.user ? `<p class="small"><a href="${C.loginUrl()}">Sign in with ORCID</a> to vote or comment.</p>`
    : `<div class="row rv-actions">
        <button class="btn small ${mine === 'valid' ? 'on' : ''}" data-vote="${esc(it.id)}|${mine === 'valid' ? '' : 'valid'}" title="${esc(K.valid)}">${mine === 'valid' ? '✓ Validated · withdraw' : '✓ Validate'}</button>
        <button class="btn small ${mine === 'invalid' ? 'on' : ''}" data-vote="${esc(it.id)}|${mine === 'invalid' ? '' : 'invalid'}" title="${esc(K.invalid)}">${mine === 'invalid' ? '✗ Invalidated · withdraw' : '✗ Invalidate'}</button>
        <button class="btn small" data-rcomment="${esc(it.id)}">Comment</button>
        <span class="small muted grow">Validate: “${esc(K.valid)}”</span></div>
      <div class="rv-msg small"></div>`;
  return `<article class="card rv-card" id="rv-${esc(it.id)}">
    <div class="row small"><span class="badge">${esc(K.one)}</span><span class="badge ${STATUS_CLS[st]}">${esc(STATUS_NAMES[st])}</span>
      <span class="grow"></span><a class="muted" href="#/review/${esc(it.id)}" title="Link to this item">${esc(it.date || '')}</a></div>
    ${reviewBody(it)}
    ${votes.length ? `<p class="small rv-votes">${votes.map(who).join(' · ')}</p>` : ''}
    ${comments.length ? `<ul class="rv-comments">${comments.map((c) => `<li><span class="small">${personLink(c.orcid)} <span class="muted">${esc(c.date)}</span>
      ${C.user?.orcid === c.orcid && C.live ? ` <button class="linkish small" data-delc="${esc(c.id)}|${esc(it.id)}">delete</button>` : ''}</span><div>${esc(c.text)}</div></li>`).join('')}</ul>` : ''}
    ${actions}
  </article>`;
}

async function viewReview(params, id) {
  const m = main();
  m.className = '';
  m.innerHTML = '<h1>Review</h1><p class="muted">Loading…</p>';
  const q = await loadQueue();
  if (currentRoute() !== 'review') return;
  const intro = `<h1>Review</h1>
    <p class="muted">Proposals that are <b>not part of the database</b>: results and missing statements found by the AI reader of the
    full texts, and candidates of the regular consolidation (theorems that may settle open relations, questions to record, passages
    that may answer a recorded question, papers to add). Each stays on this page until it is validated.
    One validation and no invalidation publishes a result at once; the maintainer then commits it to the database, settles disputes,
    and enters the other kinds by hand. Votes and comments are public, with your name and ORCID iD.</p>
    ${C.live ? '' : liveNote()}`;
  if (id) {
    const it = q.byId.get(id);
    m.innerHTML = `${intro}<p><a href="#/review">← all items</a></p>${it ? reviewCard({ ...it, _open: true })
      : '<p class="muted">This item is no longer open for review: it was accepted into the database, rejected, or treated by hand.</p>'}`;
    return;
  }
  const kind = params.get('kind') || '', status = params.get('status') || 'open', paper = params.get('ref') || '';
  const mineOnly = params.get('mine') === '1';
  const withStatus = q.items.map((it) => [it, reviewStatus(C.votes(it))]);
  const count = (k) => withStatus.filter(([it, st]) => (!k || it.kind === k) && (status === 'all' || st === status)).length;
  const list = withStatus.filter(([it, st]) => (!kind || it.kind === kind) && (status === 'all' || st === status) && (!paper || it.ref === paper)
    && (!mineOnly || !C.myVote(it))).map(([it]) => it)
    .sort((a, b) => (C.votes(b).length + C.comments(b).length > 0) - (C.votes(a).length + C.comments(a).length > 0) || (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id));
  const link = (p) => { const u = new URLSearchParams({ ...(kind ? { kind } : {}), ...(status !== 'open' ? { status } : {}), ...(paper ? { ref: paper } : {}), ...(mineOnly ? { mine: '1' } : {}), ...p }); [...u].forEach(([k, v]) => { if (!v) u.delete(k); }); return `#/review${[...u].length ? `?${u}` : ''}`; };
  const papers = [...new Set(q.items.filter((it) => !kind || it.kind === kind).map((it) => it.ref).filter(Boolean))].sort((a, b) => refShort(a).localeCompare(refShort(b)));
  m.innerHTML = `${intro}
    <div class="chips rv-kinds"><a class="chip ${!kind ? 'on' : ''}" href="${link({ kind: '' })}">All <span class="count">${count('')}</span></a>
      ${Object.entries(KINDS).filter(([k]) => q.items.some((it) => it.kind === k)).map(([k, K]) =>
        `<a class="chip ${kind === k ? 'on' : ''}" href="${link({ kind: k })}">${esc(K.name)} <span class="count">${count(k)}</span></a>`).join('')}</div>
    <div class="row rv-filters">
      <label class="small">Status <select id="rv-status">${['open', 'validated', 'invalidated', 'disputed', 'all'].map((s) =>
        `<option value="${s}" ${s === status ? 'selected' : ''}>${s === 'all' ? 'all' : esc(STATUS_NAMES[s])}</option>`).join('')}</select></label>
      <label class="small">Paper <select id="rv-ref"><option value="">all papers</option>${papers.map((k) =>
        `<option value="${esc(k)}" ${k === paper ? 'selected' : ''}>${esc(refShort(k))}</option>`).join('')}</select></label>
      ${C.user ? `<label class="toggle small"><input type="checkbox" id="rv-mine" ${mineOnly ? 'checked' : ''}> not voted by me</label>` : ''}
      <span class="grow"></span><span class="small muted">${list.length} item${list.length === 1 ? '' : 's'}</span></div>
    ${lazy(list, reviewCard, { size: 20, noun: 'items', empty: '<p class="muted">Nothing to review here.</p>' })}`;
  $('#rv-status').addEventListener('change', (e) => { location.hash = link({ status: e.target.value === 'open' ? '' : e.target.value }); });
  $('#rv-ref').addEventListener('change', (e) => { location.hash = link({ ref: e.target.value }); });
  $('#rv-mine')?.addEventListener('change', (e) => { location.hash = link({ mine: e.target.checked ? '1' : '' }); });
}
// votes and comments: the card is redrawn in place; a validated result joins the database
async function afterVote(it) {
  const card = document.getElementById(`rv-${it.id}`);
  if (card) card.outerHTML = reviewCard(it);
  if ((it.kind === 'result' || it.kind === 'proof') && await mergeValidated()) refreshMarks();
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-pf]');
  if (!a) return;
  e.preventDefault();
  const t = document.getElementById(a.dataset.pf);
  if (!t) return;
  for (let d = t.parentElement; d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true;
  t.scrollIntoView({ behavior: 'smooth', block: 'center' });
  t.classList.add('pf-flash');
  setTimeout(() => t.classList.remove('pf-flash'), 1600);
});
document.addEventListener('click', async (e) => {
  const v = e.target.closest('[data-vote]');
  const cm = e.target.closest('[data-rcomment]');
  const del = e.target.closest('[data-delc]');
  if (!v && !cm && !del) return;
  e.preventDefault();
  const q = await loadQueue();
  const card = e.target.closest('.rv-card');
  const msg = (t) => { const el = card?.querySelector('.rv-msg'); if (el) el.textContent = t; };
  try {
    if (v) {
      const [id, verdict] = v.dataset.vote.split('|');
      v.disabled = true;
      await C.setVote(id, verdict || null);
      await afterVote(q.byId.get(id));
    } else if (del) {
      const [cid, id] = del.dataset.delc.split('|');
      await C.deleteComment(cid);
      await afterVote(q.byId.get(id));
    } else {
      const id = cm.dataset.rcomment;
      if (card.querySelector('.rv-form')) return;
      card.insertAdjacentHTML('beforeend', `<form class="rv-form fb-form"><textarea rows="4" maxlength="5000" required
        placeholder="Your comment (public, with your name): what is right or wrong, where the paper says it, which result to enter…"></textarea>
        <div class="row"><button class="btn primary small" type="submit">Post</button><button class="btn small" type="button" data-cancel>Cancel</button></div></form>`);
      const f = card.querySelector('.rv-form');
      f.querySelector('textarea').focus();
      f.querySelector('[data-cancel]').addEventListener('click', () => f.remove());
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        f.querySelector('button[type=submit]').disabled = true;
        try { await C.addComment(id, f.querySelector('textarea').value); await afterVote(q.byId.get(id)); }
        catch (err) { msg(err.message); f.querySelector('button[type=submit]').disabled = false; }
      });
    }
  } catch (err) { msg(err.message); if (v) v.disabled = false; }
});

// ============================================================================
// hover cards: a statement link shows its definition, a paper link the full reference
// ============================================================================
// Only with a mouse (devices that can hover); the card stays open while the pointer
// is on it, so that its links can be clicked.
function peekHtml(a) {
  const h = a.getAttribute('href') || '';
  let m = h.match(/^#\/s\/([^?/]+)/);
  if (m) {
    const i = idx(decodeURIComponent(m[1]));
    if (i === undefined) return '';
    const s = S(i);
    const def = s.conjunction ? `Conjunction of ${s.conjunction.map((c) => L(idx(c))).join(' and ')}.` : rich(s.definition || '');
    return `<div class="peek-head">${L(i)}${s.name ? ` <span class="muted">${esc(s.name)}</span>` : ''} ${kindBadge(s)}</div>
      <div class="peek-body">${def || '<span class="muted">No definition recorded.</span>'}</div>
      ${s.caution ? `<div class="peek-caution small">⚠ ${esc(cautionText(s))}</div>` : ''}
      ${s.kind === 'problem' && s.instance ? `<div class="peek-io small"><b>Instances.</b> ${rich(s.instance)}<br><b>Solutions.</b> ${rich(s.solution)}</div>` : ''}`;
  }
  m = h.match(/^#\/refs\/([^?/]+)/);
  if (m) {
    const key = decodeURIComponent(m[1]);
    return Z.raw.references[key] ? `<div class="peek-body">${refFull(key)}</div>` : '';
  }
  return '';
}
{
  let el = null, showT = 0, hideT = 0, cur = null;
  const hide = () => { clearTimeout(showT); el?.remove(); el = null; cur = null; };
  const place = (a) => {
    const r = a.getBoundingClientRect(), w = Math.min(440, window.innerWidth - 24);
    el.style.width = `${w}px`;
    el.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - w - 12)) + window.scrollX}px`;
    const below = r.bottom + 8, h = el.offsetHeight;
    el.style.top = `${(below + h > window.innerHeight && r.top - h - 8 > 0 ? r.top - h - 8 : below) + window.scrollY}px`;
  };
  if (matchMedia('(hover: hover)').matches) {
    document.addEventListener('mouseover', (e) => {
      if (el && el.contains(e.target)) { clearTimeout(hideT); return; }
      const a = e.target.closest('a[href^="#/s/"], a[href^="#/refs/"]');
      if (!a || a.closest('nav') || a === cur) return;
      clearTimeout(showT);
      showT = setTimeout(() => {
        const html = peekHtml(a);
        if (!html || !a.isConnected) return;
        hide();
        cur = a;
        el = document.createElement('div');
        el.className = 'peek';
        el.innerHTML = html;
        document.body.appendChild(el);
        place(a);
      }, 350);
    });
    document.addEventListener('mouseout', (e) => {
      const a = e.target.closest('a[href^="#/s/"], a[href^="#/refs/"]');
      if (a && !a.contains(e.relatedTarget)) clearTimeout(showT);
      if (el && (a === cur || el.contains(e.target)) && !(el.contains(e.relatedTarget) || cur?.contains(e.relatedTarget))) {
        clearTimeout(hideT);
        hideT = setTimeout(hide, 200);
      }
    });
    window.addEventListener('hashchange', hide);
    window.addEventListener('scroll', () => { if (el && !el.matches(':hover')) hide(); }, { passive: true });
  }
}

// ============================================================================
// router
// ============================================================================
function currentRoute() {
  const path = (location.hash.slice(1) || '/').split('?')[0];
  const p = path.split('/').filter(Boolean);
  // old links "#/?q=…" and "#/?tags=…" pointed to the catalogue
  if (!p.length) return /[?&](q|tags)=/.test(location.hash) ? 'catalogue' : 'home';
  return { catalogue: 'catalogue', questions: 'questions', s: 'statement', diagram: 'diagram', compare: 'compare', results: 'results', result: 'result', refs: 'refs', about: 'about', watch: 'watch', u: 'profile', review: 'review', uploads: 'uploads' }[p[0]] || 'catalogue';
}
function route() {
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(qs || '');
  const p = path.split('/').filter(Boolean);
  const name = currentRoute();
  // ?mode=<framework> (a preset, '' for all) or ?bases=a,b: applied once, later switches must not be undone by the URL
  if (params.has('mode') || params.has('bases')) {
    const v = params.get('mode'), list = params.get('bases');
    if (list) setBasesQuiet(list.split(','));
    else if (v === '' || (Z.raw.modes || []).some((m) => m.id === v)) setBasesQuiet(v ? Z.raw.modes.find((m) => m.id === v).bases : BASES.map((b) => b.id));
    params.delete('mode'); params.delete('bases');
    const rest = params.toString();
    history.replaceState(null, '', `#${path}${rest ? `?${rest}` : ''}`);
  }
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === name || (name === 'statement' && a.dataset.route === 'catalogue') || (name === 'result' && a.dataset.route === 'results')));
  main().style.padding = '';
  closeDrawer();
  if (name === 'statement') viewStatement(p[1], params);
  else if (name === 'diagram') viewDiagram(params);
  else if (name === 'compare') viewCompare(params);
  else if (name === 'results') viewResults(params);
  else if (name === 'result') viewResult(decodeURIComponent(p[1] || ''));
  else if (name === 'refs') viewRefs(p[1]);
  else if (name === 'about') { viewAbout(params); const c = params.get('class'); if (c) setTimeout(() => { const el = document.getElementById('class-' + c); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); } }, 50); }
  else if (name === 'home') viewHome();
  else if (name === 'questions') viewQuestions(params, p[1]);
  else if (name === 'profile') viewProfile(p[1] || 'me', params);
  else if (name === 'review') viewReview(params, p[1] && decodeURIComponent(p[1]));
  else if (name === 'uploads') viewUploads(params);
  else if (name === 'watch') viewWatch();
  else viewCatalogue(params);
  renderTray();
  if (name !== 'diagram' || route.last !== 'diagram') window.scrollTo(0, 0);
  route.last = name;
}
let rerenderPending = false;
function rerender() { // re-run the current view without scrolling (after selection changes)
  if (rerenderPending) return;
  rerenderPending = true;
  requestAnimationFrame(() => {
    rerenderPending = false;
    const y = window.scrollY;
    const name = currentRoute();
    if (name === 'diagram' || name === 'compare') route();
    else { $$('.sel-toggle').forEach((b) => { b.classList.toggle('on', isSel(b.dataset.sel)); b.textContent = isSel(b.dataset.sel) ? '✓ Selected' : '+ Select'; }); }
    window.scrollTo(0, y);
  });
}

// ============================================================================
// boot
// ============================================================================
// The data is downloaded while KaTeX loads, with the progress shown; the browser keeps
// a copy and revalidates it (304 until the next deploy). The inference then runs on the
// main thread, after the message has been painted.
const bootStatus = (html) => { const m = main(); if (m) m.innerHTML = `<div class="loading"><span class="spinner"></span>${html}</div>`; };
// let the browser paint the message; requestAnimationFrame never fires in a background
// tab, so a short timer is the fallback
const paint = () => new Promise((r) => { const t = setTimeout(r, 50); requestAnimationFrame(() => setTimeout(() => { clearTimeout(t); r(); }, 0)); });
async function loadZoo() {
  const res = await fetch('data/zoo.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`data/zoo.json: ${res.status}`);
  if (!res.body?.getReader) return res.json();
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0, shown = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (got - shown > 100e3) { shown = got; bootStatus(`Downloading the zoo… ${(got / 1e6).toFixed(1)} MB`); }
  }
  const all = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return JSON.parse(new TextDecoder().decode(all));
}
// Theme: follow the system (default), or force light or dark. index.html applies the
// saved choice before the first paint; the stylesheet reads data-theme on <html>.
const THEMES = { auto: ['◐', 'Theme: follows the system (click for light)'],
  light: ['☀', 'Theme: light (click for dark)'], dark: ['☾', 'Theme: dark (click to follow the system)'] };
function setupThemeToggle() {
  const btn = $('#theme-toggle');
  if (!btn) return;
  const apply = (t) => {
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
    btn.textContent = THEMES[t][0];
    btn.title = THEMES[t][1];
    btn.setAttribute('aria-label', THEMES[t][1]);
  };
  let theme = store.get('rmzoo.theme', 'auto');
  if (!THEMES[theme]) theme = 'auto';
  apply(theme);
  btn.addEventListener('click', () => {
    theme = { auto: 'light', light: 'dark', dark: 'auto' }[theme];
    store.set('rmzoo.theme', theme);
    apply(theme);
  });
}

async function boot() {
  setupThemeToggle();
  bootStatus('Downloading the zoo…');
  const rawP = loadZoo();
  while (!window.katex) await new Promise((r) => setTimeout(r, 20));
  const raw = await rawP;
  bootStatus(`Deriving the relations between ${raw.statements.length} statements from ${raw.results.length} results…`);
  await paint();
  Z = buildZoo(raw);
  Z.raw.results.forEach((r, ri) => resultIdx.set(r._key, ri));
  BASES = fillBases(Z.raw.bases, Z.raw.reductions);
  {
    // first visit: the main bases, or those of the framework chosen before bases existed
    const legacy = store.get('rmzoo.mode', '');
    if (!Array.isArray(state.bases)) state.bases = legacy ? Z.raw.modes.find((m) => m.id === legacy)?.bases || mainBases() : mainBases();
    state.bases = BASES.map((b) => b.id).filter((id) => state.bases.includes(id)); // bases that no longer exist
    if (!state.bases.length) state.bases = mainBases();
    if (MODE() && !MODE().reductions.includes(state.r)) state.r = MODE().default;
    saveState();
  }
  renderModeSwitch();
  C = createCommunity(Z);
  // the live state (server) may differ from the committed endorsements and votes: redraw
  // once known, with the validated proposals of the review page joined to the database
  C.ready.then(async () => {
    renderAccount();
    if (C.user) C.listUploads().then(renderAccount).catch(() => {}); // the bell
    if (C.user) C.mine().then((msgs) => { C.myMessages = msgs; renderAccount(); }).catch(() => {}); // answers to one's messages
    loadWatch();
    const added = await mergeValidated();
    if (C.live || added) { const y = window.scrollY; route(); window.scrollTo(0, y); }
  });
  if (!Z.ridx.has(state.r)) state.r = 'rca0';
  state.sel = state.sel.filter((id) => idx(id) !== undefined);
  buildHaystack();
  attachSearch($('#global-search'), $('#search-pop'), (i) => { location.hash = `#/s/${S(i).id}`; }, { papers: true, query: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#global-search').focus(); }
    if (e.key === 'Escape') closeDrawer();
  });
  drawer().addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDrawer(); });
  window.addEventListener('hashchange', route);
  window.addEventListener('resize', () => { if (currentRoute() === 'diagram') fit(); });
  route();
}
boot().catch((e) => { main().innerHTML = `<p class="no">Failed to load the zoo: ${esc(e.message)}</p>`; console.error(e); });
