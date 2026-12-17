/* Gapsy CRM · modules/doc.js — Документ бази знань (/doc?id=<id>)
 * Розмітка: [data-element="doc"]
 *   дерево:   data-list="docs-tree" (CRM.docsTree) — лише поточна група; шапка групи [data-doc-group] (поля icon, title)
 *   зміст:    [data-doc-toc-wrap] + data-list="doc-toc" (поле title) — «На цій сторінці», якщо заголовків ≥ 3
 *   шапка:    [data-doc="icon|title|meta"]
 *   контент:  [data-doc-editor] — сюди JS малює блоки (читання) або вмикає Editor.js (редагування)
 *   діти:     [data-doc-children-section] + data-list="doc-children"
 *   немає:    [data-doc-notfound]
 *   дії:      pin, doc-edit, doc-save, doc-cancel, doc-delete, doc-create-child (редагування — PM/admin; приватний документ — лише автор, v0.28;
 *             кнопки в Designer мають data-crm-role="staff", зайві модуль прибирає сам)
 * Контент — блоки Editor.js. Картинки й файли лежать у Storage (bucket media) і мають path; посилання storage:<path>
 * перетворюються на тимчасові signed URL. Editor.js вантажиться лише в режимі редагування. */
CRM.module('doc', async (root, { sb, user, render, action, toast, time, date, name, crumbs, param, can, signedUrls, upload }) => {
  const id = param('id');
  const $ = (s) => root.querySelector(s);
  const holder = $('[data-doc-editor]');
  const titleEl = $('[data-doc="title"]');
  const iconEl = $('[data-doc="icon"]');
  // перший символ-емодзі (з урахуванням складених, напр. 🧑‍💻)
  const firstEmoji = (s) => {
    const seg = [...new Intl.Segmenter('uk', { granularity: 'grapheme' }).segment(String(s || '').trim())][0];
    return seg && /\p{Extended_Pictographic}/u.test(seg.segment) ? seg.segment : null;
  };
  const btn = (a) => root.querySelector(`[data-action="${a}"]`);
  const show = (el, on) => { if (el) el.hidden = !on; };

  const notFound = () => {
    root.querySelector('article')?.querySelectorAll(':scope > :not([data-doc-notfound])').forEach((el) => { el.hidden = true; });
    show($('[data-doc-notfound]'), true);
  };
  if (!id) return location.replace('/docs'); // v0.32: без id — до Бази знань, а не порожня заглушка

  const [{ data: all, error: e1 }, { data: doc, error: e2 }] = await Promise.all([
    // v0.27: roles — якщо міграція 028 ще не запущена, читаємо без колонки
    sb.from('docs').select('id, parent_id, title, icon, sort, roles').order('sort')
      .then((r) => (r.error ? sb.from('docs').select('id, parent_id, title, icon, sort').order('sort') : r)),
    sb.from('docs').select('*, editor:profiles!docs_updated_by_fkey(full_name, email)').eq('id', id).maybeSingle(),
  ]);
  if (e1 || e2) return CRM.fail(e1 || e2);
  const byId = Object.fromEntries(all.map((d) => [d.id, d]));
  // група = предок верхнього рівня; дерево показує лише її
  const groupOf = (docId) => { let d = byId[docId]; while (d?.parent_id && byId[d.parent_id]) d = byId[d.parent_id]; return d; };
  const group = groupOf(id);
  const drawTree = () => {
    CRM.docsTree(all, id, group?.id || null);
    const head = $('[data-doc-group]');
    if (head) head.hidden = !group;
    if (head && group) {
      CRM.fill(head, { icon: group.icon || '', title: group.title });
      head.href = `/doc?id=${group.id}`;
      head.classList.toggle('is-active', group.id === id);
    }
  };
  drawTree();
  if (!doc) return notFound();
  // v0.28 (пін 17): приватний документ редагує лише автор (бачить теж лише він — RLS); спільні — PM/admin
  const canEdit = doc.is_private ? doc.owner_id === user.id : can('pm,admin');
  if (canEdit) root.dataset.canEdit = '';
  else ['doc-edit', 'doc-save', 'doc-cancel', 'doc-delete', 'doc-create-child'].forEach((a) => document.querySelectorAll(`[data-action="${a}"]`).forEach((b) => b.remove()));

  // =================================================================
  // ЧИТАННЯ: блоки → HTML
  // =================================================================
  const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'A', 'CODE', 'BR', 'MARK']);
  // v0.31 (пін 6): кольори як у Notion — текст і фон (стилі — блок 24 у Head)
  const TEXT_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'];
  const BG_COLORS = ['bg-gray', 'bg-red', 'bg-yellow', 'bg-green', 'bg-blue', 'bg-purple'];
  const COLORS = [...TEXT_COLORS, ...BG_COLORS];
  // чистимо inline-HTML: лише прості теги, лише безпечні посилання
  function clean(html, urls) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html || '');
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) return;
        if (n.nodeType !== 1 || !ALLOWED.has(n.tagName)) { n.replaceWith(...(n.nodeType === 1 ? n.childNodes : [])); return walk(node); }
        // v0.31: колір тексту / фону — <mark data-c="red|…|bg-yellow…"> з білого списку
        [...n.attributes].forEach((a) => { if (!(n.tagName === 'A' && a.name === 'href') && !(n.tagName === 'MARK' && a.name === 'data-c' && COLORS.includes(a.value))) n.removeAttribute(a.name); });
        if (n.tagName === 'A') {
          let href = n.getAttribute('href') || '';
          if (href.startsWith('storage:')) href = urls[href.slice(8)] || '';
          if (!/^(https?:|mailto:|\/)/i.test(href)) n.removeAttribute('href');
          else {
            n.setAttribute('href', href);
            if (!href.startsWith('/')) { n.target = '_blank'; n.rel = 'noopener'; }
          }
        }
        walk(n);
      });
    };
    walk(tpl.content);
    return tpl.innerHTML;
  }
  const el = (tag, html, cls) => {
    const n = document.createElement(tag);
    if (html != null) n.innerHTML = html;
    if (cls) n.className = cls;
    return n;
  };
  const kb = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

  // усі шляхи Storage у документі (картинки, файли, посилання storage:)
  function storagePaths(blocks) {
    const out = [];
    const json = JSON.stringify(blocks);
    for (const m of json.matchAll(/storage:([^"\\]+)/g)) out.push(m[1]);
    blocks.forEach((b) => { if (b.data?.file?.path) out.push(b.data.file.path); });
    return out;
  }

  function listEl(style, items, start, urls) {
    const l = document.createElement(style === 'ordered' ? 'ol' : 'ul');
    if (start && start !== 1) l.start = start;
    (items || []).forEach((it) => {
      const li = el('li', clean(typeof it === 'string' ? it : it.content, urls));
      if (it.items?.length) li.appendChild(listEl(style, it.items, 1, urls));
      l.appendChild(li);
    });
    return l;
  }

  // Абзац, де є лише одне посилання (і, можливо, емодзі перед ним) — як сторінка-посилання в Notion
  const LEAD = /^[\s\p{Extended_Pictographic}\u200d\ufe0f]*$/u;
  function pageLink(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const nodes = [...tpl.content.childNodes].filter((n) => !(n.nodeType === 3 && !n.textContent.trim()));
    const a = nodes[nodes.length - 1];
    if (!a || a.tagName !== 'A' || !a.getAttribute('href')) return null;
    const lead = nodes.slice(0, -1);
    if (lead.some((n) => n.nodeType !== 3) || !LEAD.test(lead.map((n) => n.textContent).join(''))) return null;
    const href = a.getAttribute('href');
    const docId = (href.match(/^\/doc\?id=([0-9a-f-]{36})/) || [])[1];
    const icon = lead.map((n) => n.textContent).join('').trim() || (docId ? byId[docId]?.icon || '' : '🔗');
    const row = el('a', null, 'doc_link');
    row.href = href;
    if (!href.startsWith('/')) { row.target = '_blank'; row.rel = 'noopener'; }
    row.append(el('span', null, 'doc_link-icon'), el('span', null, 'doc_link-title'));
    row.firstChild.textContent = icon;
    row.lastChild.textContent = (docId && byId[docId]?.title) || a.textContent.trim() || href;
    if (!href.startsWith('/')) row.lastChild.textContent += ' ↗';
    return row;
  }

  // текст клітинки без HTML
  const text = (html) => { const t = document.createElement('template'); t.innerHTML = String(html || ''); return t.content.textContent.replace(/\s+/g, ' ').trim(); };

  // Таблиця людей (є колонки E-mail і телефон/посада) → картки за відділами.
  // Рядок, де заповнена лише перша клітинка, — назва відділу; порожні рядки пропускаємо.
  function peopleCards(rows) {
    const head = (rows[0] || []).map((h) => text(h).toLowerCase());
    const col = (re) => head.findIndex((h) => re.test(h));
    const iEmail = col(/e-?mail|пошта/);
    const iPhone = col(/^cell|phone|телефон|моб/);
    const iRole = col(/position|посада|role|роль/);
    if (iEmail < 1 || (iPhone < 1 && iRole < 1)) return null;
    const box = el('div', null, 'doc_people');
    let grid = null;
    const group = (title) => {
      if (title) box.appendChild(el('div', null, 'doc_people-group')).textContent = title;
      grid = box.appendChild(el('div', null, 'doc_people-grid'));
    };
    rows.slice(1).forEach((row) => {
      const cells = row.map(text);
      if (!cells.some(Boolean)) return;
      if (cells[0] && cells.slice(1).every((c) => !c)) return group(cells[0]);
      if (!grid) group('');
      const [name, email, phone, role] = [cells[0], cells[iEmail], iPhone > 0 ? cells[iPhone] : '', iRole > 0 ? cells[iRole] : ''];
      const card = grid.appendChild(el('div', null, 'doc_person'));
      const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      card.appendChild(el('span', null, 'doc_person-avatar')).textContent = initials || '·';
      const info = card.appendChild(el('div', null, 'doc_person-info'));
      info.appendChild(el('div', null, 'doc_person-name')).textContent = name || 'Untitled';
      if (role) info.appendChild(el('div', null, 'doc_person-role')).textContent = role.split(/\s*\|\s*/).filter(Boolean).join(' · ');
      const contact = (href, label) => {
        const a = info.appendChild(el('a', null, 'doc_person-contact'));
        a.href = href;
        a.textContent = label;
      };
      if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) contact(`mailto:${email}`, email);
      if (phone && /\d{6,}/.test(phone.replace(/\D/g, ''))) contact(`tel:${phone.replace(/[^\d+]/g, '')}`, phone);
    });
    return box.querySelector('.doc_person') ? box : null;
  }

  async function renderBlocks(blocks) {
    const urls = await signedUrls(storagePaths(blocks));
    const frag = document.createDocumentFragment();
    for (const b of blocks) {
      const d = b.data || {};
      switch (b.type) {
        case 'header': frag.appendChild(el(`h${Math.min(Math.max(d.level || 2, 2), 4)}`, clean(d.text, urls))); break;
        case 'paragraph': {
          const row = pageLink(clean(d.text, urls));
          if (!row) { frag.appendChild(el('p', clean(d.text, urls))); break; }
          let box = frag.lastChild;
          if (!box || !box.classList?.contains('doc_links')) box = frag.appendChild(el('div', null, 'doc_links'));
          box.appendChild(row);
          break;
        }
        case 'list': {
          // v0.20.1: імпорт з Notion рве нумерований список абзацами («1. 1. 1.») — продовжуємо нумерацію,
          // якщо попередній OL стоїть за 1–2 абзаци вище (без заголовка між ними)
          let start = d.meta?.start;
          if (d.style === 'ordered' && !start) {
            let prev = frag.lastChild;
            for (let k = 0; k < 2 && prev && prev.tagName === 'P'; k++) prev = prev.previousSibling;
            if (prev && prev.tagName === 'OL') start = (prev.start || 1) + prev.children.length;
          }
          frag.appendChild(listEl(d.style, d.items, start, urls));
          break;
        }
        case 'checklist': {
          const ul = el('ul', null, 'doc_checklist');
          (d.items || []).forEach((it) => {
            const li = el('li');
            li.appendChild(el('span', '✓', `check_box${it.checked ? ' is-done' : ''}`));
            li.appendChild(el('span', clean(it.text, urls)));
            ul.appendChild(li);
          });
          frag.appendChild(ul);
          break;
        }
        case 'quote': frag.appendChild(el('blockquote', clean(d.text, urls))); break;
        case 'code': { const pre = el('pre'); pre.appendChild(el('code')).textContent = d.code || ''; frag.appendChild(pre); break; }
        case 'delimiter': frag.appendChild(el('hr')); break;
        case 'table': {
          const people = d.withHeadings && peopleCards(d.content || []);
          if (people) { frag.appendChild(people); break; }
          const wrap = el('div', null, 'doc_table');
          const t = wrap.appendChild(el('table'));
          (d.content || []).forEach((row, i) => {
            if (i > 0 && row.every((cell) => !text(cell))) return; // порожні рядки з Notion не показуємо
            const tr = (i === 0 && d.withHeadings ? t.createTHead() : t.tBodies[0] || t.createTBody()).insertRow();
            row.forEach((cell) => tr.appendChild(el(i === 0 && d.withHeadings ? 'th' : 'td', clean(cell, urls))));
          });
          frag.appendChild(wrap);
          break;
        }
        case 'image': {
          const src = d.file?.path ? urls[d.file.path] : d.file?.url;
          if (!src || !/^(https?:|data:image\/)/i.test(src)) break;
          const fig = el('figure');
          const a = fig.appendChild(el('a'));
          Object.assign(a, { href: src, target: '_blank', rel: 'noopener' });
          const img = a.appendChild(el('img'));
          Object.assign(img, { src, loading: 'lazy', alt: (d.caption || '').replace(/<[^>]+>/g, '') });
          if (d.caption) fig.appendChild(el('figcaption', clean(d.caption, urls)));
          frag.appendChild(fig);
          break;
        }
        case 'attaches': {
          const url = d.file?.path ? urls[d.file.path] : d.file?.url;
          if (!url) break;
          const a = el('a', null, 'doc_file');
          Object.assign(a, { href: url, target: '_blank', rel: 'noopener' });
          a.textContent = `📎 ${d.title || d.file?.name || 'File'}${d.file?.size ? ` · ${kb(d.file.size)}` : ''}`;
          frag.appendChild(a);
          break;
        }
        default: if (d.text) frag.appendChild(el('p', clean(d.text, urls)));
      }
    }
    holder.replaceChildren(frag);
    if (!blocks.length) holder.replaceChildren(el('p', 'Empty document.', 'text-color-secondary'));
  }

  // =================================================================
  // ШАПКА, ХЛІБНІ КРИХТИ, ДІТИ
  // =================================================================
  function drawHead() {
    const icon = $('[data-doc="icon"]');
    if (icon) icon.textContent = doc.icon || '';
    titleEl.textContent = doc.title;
    document.title = `${doc.title} | Gapsy CRM`;
    CRM.rememberPage?.();
    const meta = $('[data-doc="meta"]');
    if (meta) meta.textContent = doc.editor ? `Updated by ${name(doc.editor)} · ${date(doc.updated_at)}` : `Imported from Notion · ${date(doc.updated_at)}`;
    const path = [];
    for (let d = byId[doc.parent_id]; d; d = byId[d.parent_id]) path.unshift([d.title, `/doc?id=${d.id}`]);
    crumbs([doc.is_private ? ['🔒 My folder', '/docs#private'] : ['Knowledge base', '/docs'], ...path, [doc.title]]);
    drawRoles(meta);
  }

  // v0.27 (пін 11): для яких ролей документ. Порожньо = усім (або як у батьківської сторінки — діти успадковують).
  // PM/admin бачать усі документи й перемикають ролі чипами; решта бачить підпис, якщо документ лише для їхньої ролі.
  const ROLE_LABEL = { designer: 'Designers', developer: 'Developers', pm: 'PM', sales: 'Sales' };
  function drawRoles(meta) {
    if (!meta || !('roles' in doc)) return; // колонки ще немає (міграція 028 не запущена)
    let box = $('[data-doc-roles]');
    if (!box) { box = document.createElement('div'); box.className = 'doc_roles'; box.dataset.docRoles = ''; meta.after(box); }
    box.replaceChildren();
    if (doc.is_private) {
      const p = document.createElement('span');
      p.className = 'list_meta'; p.textContent = '🔒 Private document — only you can see it';
      return box.append(p);
    }
    const own = doc.roles || [];
    let inherited = null;
    if (!own.length) for (let d = byId[doc.parent_id]; d; d = byId[d.parent_id]) if (d.roles?.length) { inherited = d; break; }
    const label = document.createElement('span');
    label.className = 'list_meta';
    if (!can('pm,admin')) {
      const r = own.length ? own : inherited?.roles;
      if (!r?.length) return box.remove();
      label.textContent = `For: ${r.map((x) => ROLE_LABEL[x] || x).join(', ')}`;
      return box.append(label);
    }
    label.textContent = own.length ? 'Visible to roles:' : inherited ? `Visible as in “${inherited.title}»:` : 'Visible to everyone. Restrict:';
    box.append(label);
    Object.entries(ROLE_LABEL).forEach(([k, t]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tag_chip doc_role'; b.textContent = t;
      const on = own.includes(k) || (!own.length && inherited?.roles?.includes(k));
      b.classList.toggle('is-active', !!on);
      b.classList.toggle('is-inherited', !own.length && !!on);
      b.setAttribute('aria-pressed', String(!!on));
      b.addEventListener('click', async () => {
        const next = own.includes(k) ? own.filter((x) => x !== k) : [...own, k];
        const { error } = await sb.from('docs').update({ roles: next.length ? next : null }).eq('id', id);
        if (error) return CRM.fail(error);
        doc.roles = next.length ? next : null;
        if (byId[id]) byId[id].roles = doc.roles;
        drawRoles(meta);
        toast(next.length ? `Now visible to: ${next.map((x) => ROLE_LABEL[x]).join(', ')}` : 'The document is now visible to everyone');
      });
      box.append(b);
    });
  }
  function drawChildren() {
    const linked = new Set([...JSON.stringify(doc.content || {}).matchAll(/\/doc\?id=([0-9a-f-]{36})/g)].map((m) => m[1]));
    const kids = all.filter((d) => d.parent_id === id && !linked.has(d.id))
      .sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title));
    render('doc-children', kids.map((d) => ({ ...d, icon: d.icon || '' })), (row, d) => { row.href = `/doc?id=${d.id}`; });
    show($('[data-doc-children-section]'), kids.length > 0);
  }
  // «На цій сторінці»: заголовки h2/h3 отримують id, список — у data-list="doc-toc"
  const tocWrap = $('[data-doc-toc-wrap]') || document.querySelector('[data-doc-toc-wrap]');
  let tocObserver;
  function drawToc() {
    tocObserver?.disconnect();
    const heads = [...holder.querySelectorAll('h2, h3')];
    const used = new Set();
    heads.forEach((h, i) => {
      let slug = h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || `h-${i}`;
      while (used.has(slug)) slug += `-${i}`;
      used.add(slug);
      h.id = slug;
    });
    const on = heads.length >= 3;
    if (tocWrap) tocWrap.hidden = !on;
    if (!on) return;
    render('doc-toc', heads.map((h) => ({ id: h.id, title: h.textContent.trim(), level: h.tagName })), (a, d) => {
      a.href = `#${d.id}`;
      a.classList.toggle('is-sub', d.level === 'H3');
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        document.getElementById(d.id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        history.replaceState(null, '', `#${d.id}`);
      });
    });
    // підсвічуємо розділ, який зараз читають
    const links = new Map([...document.querySelectorAll('[data-list="doc-toc"] > [data-rendered]')]
      .map((a) => [a.getAttribute('href').slice(1), a]));
    tocObserver = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        links.forEach((a) => a.classList.remove('is-active'));
        links.get(en.target.id)?.classList.add('is-active');
      });
    }, { rootMargin: '0px 0px -70% 0px' });
    heads.forEach((h) => tocObserver.observe(h));
  }

  drawHead();
  drawChildren();
  await renderBlocks(doc.content?.blocks || []);
  drawToc();
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();

  // =================================================================
  // ЗАКРІПИТИ (на Головній)
  // =================================================================
  action('pin', async (el) => {
    const { error } = await sb.from('pins').insert({ title: doc.title, url: `/doc?id=${id}` });
    if (error) return CRM.fail(error);
    toast('Pinned on Home');
    // v0.33 (пін Ксенії): кнопка відображає стан «закріплено»
    if (el) { el.classList.add('is-active'); el.setAttribute('aria-pressed', 'true'); el.setAttribute('disabled', ''); }
  });

  if (!canEdit) return;

  // =================================================================
  // РЕДАГУВАННЯ (PM/admin): Editor.js з CDN, лише коли треба
  // =================================================================
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const LIBS = [
    '@editorjs/editorjs@2.31.7/dist/editorjs.umd.js', '@editorjs/header@2.8.9/dist/header.umd.js',
    '@editorjs/list@2.0.9/dist/editorjs-list.umd.js', '@editorjs/checklist@1.6.0/dist/checklist.umd.js',
    '@editorjs/quote@2.7.6/dist/quote.umd.js', '@editorjs/code@2.9.4/dist/code.umd.js',
    '@editorjs/delimiter@1.4.2/dist/delimiter.umd.js', '@editorjs/table@2.4.6/dist/table.umd.js',
    '@editorjs/image@2.10.3/dist/image.umd.js', '@editorjs/inline-code@1.5.2/dist/inline-code.umd.js',
    '@editorjs/underline@1.2.1/dist/underline.umd.js',
  ];
  let libsReady;
  const loadLibs = () => (libsReady ||= LIBS.reduce((p, src) => p.then(() => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = (window.CRM_CONFIG.editorCdn || CDN) + src;
    s.onload = ok;
    s.onerror = () => fail(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  })), Promise.resolve()));

  // файли (pdf, xlsx) у редакторі не змінюються: показуємо й зберігаємо як є
  class AttachesKeep {
    constructor({ data }) { this.data = data; }
    render() {
      const n = el('div', null, 'doc_file');
      n.textContent = `📎 ${this.data.title || this.data.file?.name || 'File'}`;
      return n;
    }
    save() { return this.data; }
  }

  // v0.31 (пін 6): інлайн-інструмент «Color» — колір тексту або фону виділеного, як у Notion.
  // Палітра — власний поповер (не залежить від версії API Editor.js); результат — <mark data-c="…">.
  class TextColor {
    static get isInline() { return true; }
    static get title() { return 'Color'; }
    static get sanitize() { return { mark: { 'data-c': true } }; }
    constructor({ api }) { this.api = api; this.range = null; this.pop = null; }
    render() {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = this.api.styles.inlineToolButton;
      b.innerHTML = '<span class="dc_tool">A</span>';
      b.title = 'Color';
      this.button = b;
      return b;
    }
    surround(range) {
      if (!range) return;
      this.range = range.cloneRange();
      this.open();
    }
    open() {
      this.close();
      const pop = document.createElement('div');
      pop.className = 'dc_pop';
      const group = (label, list) => {
        pop.append(Object.assign(document.createElement('div'), { className: 'dc_label', textContent: label }));
        const row = document.createElement('div');
        row.className = 'dc_row';
        list.forEach((c) => {
          const s = document.createElement('button');
          s.type = 'button'; s.className = 'dc_swatch'; s.dataset.c = c || 'none';
          s.title = c ? c.replace('bg-', '').replace(/^./, (x) => x.toUpperCase()) + (c.startsWith('bg-') ? ' background' : '') : 'Default';
          s.textContent = c && !c.startsWith('bg-') ? 'A' : c ? '' : '⦸';
          s.addEventListener('mousedown', (e) => { e.preventDefault(); this.apply(c); });
          row.append(s);
        });
        pop.append(row);
      };
      group('Text', [null, ...TEXT_COLORS]);
      group('Background', BG_COLORS);
      document.body.append(pop);
      const r = this.range.getBoundingClientRect();
      pop.style.top = `${Math.round(r.bottom + window.scrollY + 8)}px`;
      pop.style.left = `${Math.round(Math.max(8, Math.min(r.left + window.scrollX, window.innerWidth - pop.offsetWidth - 8)))}px`;
      this.pop = pop;
      this.off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop.contains(e.target)) this.close(); };
      setTimeout(() => { document.addEventListener('mousedown', this.off, true); document.addEventListener('keydown', this.off, true); });
    }
    close() {
      this.pop?.remove(); this.pop = null;
      if (this.off) { document.removeEventListener('mousedown', this.off, true); document.removeEventListener('keydown', this.off, true); this.off = null; }
    }
    apply(c) {
      const range = this.range;
      this.close();
      if (!range || range.collapsed) return;
      // знімаємо попередні кольори всередині виділення, потім обгортаємо заново
      const frag = range.extractContents();
      frag.querySelectorAll('mark[data-c]').forEach((m) => m.replaceWith(...m.childNodes));
      const anc = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
      const outer = anc?.closest('mark[data-c]');
      if (!c) {
        range.insertNode(frag);
        if (outer && outer.textContent === frag.textContent) outer.replaceWith(...outer.childNodes);
      } else {
        const m = document.createElement('mark');
        m.dataset.c = c;
        m.append(frag);
        range.insertNode(m);
        const sel = window.getSelection();
        sel.removeAllRanges();
        const nr = document.createRange(); nr.selectNodeContents(m); sel.addRange(nr);
      }
      this.api.inlineToolbar?.close?.();
    }
    checkState() {
      const m = this.api.selection.findParentTag('MARK');
      this.button?.classList.toggle(this.api.styles.inlineToolButtonActive, !!(m && m.dataset.c));
      return !!m;
    }
  }

  // =================================================================
  // v0.35 РЕДАГУВАННЯ ІНЛАЙН + АВТОЗБЕРЕЖЕННЯ (як у Notion):
  //   немає режимів «перегляд/редагування» і кнопок Edit/Save/Cancel —
  //   клік у контент вмикає редактор, зміни зберігаються самі, статус показує пігулка.
  //   Структурні дії (Нова підсторінка, Видалити) згорнуті в меню «...».
  // =================================================================
  let editor = null;
  let editorReady = null;

  // статус автозбереження — пігулка поряд із підписом
  const metaEl = $('[data-doc="meta"]');
  let saveEl = root.querySelector('[data-doc-save]');
  if (!saveEl && metaEl) { saveEl = document.createElement('span'); saveEl.className = 'doc_save'; saveEl.dataset.docSave = ''; metaEl.after(saveEl); }
  const SAVE_TXT = { saving: 'Saving...', saved: 'Saved', error: 'Couldn\u2019t save \u2014 retrying' };
  const setSave = (s) => { if (saveEl) { saveEl.textContent = SAVE_TXT[s] || ''; saveEl.className = 'doc_save' + (s ? ' is-' + s : ''); } };

  // назва й іконка редагуються завжди; контент — по кліку
  titleEl.contentEditable = 'plaintext-only';
  titleEl.classList.add('is-editable');
  if (iconEl) { iconEl.contentEditable = 'plaintext-only'; iconEl.classList.add('is-editable'); iconEl.title = 'Emoji icon (Mac: Ctrl+Cmd+Space)'; }
  holder.classList.add('is-clickable');
  Object.assign(holder, { role: 'button', tabIndex: 0 });
  holder.setAttribute('aria-label', 'Click to edit');

  // v0.32: порожній новий документ (?new=1) не лишається — прибирається при закритті/без змін
  const isNew = param('new') === '1';
  let touched = false;
  let token = null;
  let saving = false;
  let dirty = false;
  let saveTimer = null;
  const blankNow = () => isNew && !touched && CRM.isBlankDoc(doc) && !all.some((d) => d.parent_id === id);
  const warn = (e) => { if (!dirty && !saving) return; e.preventDefault(); e.returnValue = ''; };

  function schedule() { touched = true; dirty = true; setSave('saving'); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 1000); }
  async function saveNow() {
    clearTimeout(saveTimer);
    if (saving) { dirty = true; return; } // дочекаємось поточного і збережемо знову
    const title = (titleEl.textContent || '').trim().slice(0, 200) || 'Untitled';
    const icon = firstEmoji(iconEl?.textContent); // без емодзі — без іконки, як у Notion
    let content = doc.content;
    if (editor) {
      try { await editor.isReady; content = await editor.save(); } catch { return; }
      content.blocks.forEach((b) => { if (b.type === 'image' && b.data.file?.path) delete b.data.file.url; });
    }
    // новий документ без назви й змісту не зберігаємо — прибираємо
    if (isNew && !icon && CRM.isBlankDoc({ title, content }) && !all.some((d) => d.parent_id === id)) { dirty = false; setSave(''); return; }
    saving = true; dirty = false; setSave('saving');
    const { data, error } = await sb.from('docs').update({ title, icon, content }).eq('id', id)
      .select('*, editor:profiles!docs_updated_by_fkey(full_name, email)').single();
    saving = false;
    if (error) { dirty = true; setSave('error'); clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 4000); return; }
    Object.assign(doc, data);
    if (byId[id]) { byId[id].title = data.title; byId[id].icon = data.icon; }
    drawTree(); drawChildren();
    // шапку не перемальовуємо повністю (щоб не збити каретку в назві) — лише службове
    document.title = `${doc.title} | Gapsy CRM`;
    if (metaEl) metaEl.textContent = doc.editor ? `Updated by ${name(doc.editor)} \u00b7 ${date(doc.updated_at)}` : `Imported from Notion \u00b7 ${date(doc.updated_at)}`;
    setSave('saved');
    if (dirty) schedule();
    else setTimeout(() => { if (!dirty && !saving) setSave(''); }, 2500);
  }

  titleEl.addEventListener('input', schedule);
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); startEdit().then(() => editor?.focus?.()); } });
  iconEl?.addEventListener('input', schedule);
  iconEl?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); iconEl.blur(); } });
  iconEl?.addEventListener('blur', () => { const em = firstEmoji(iconEl.textContent) || ''; if (iconEl.textContent !== em) iconEl.textContent = em; });

  // зберегти при переході зі сторінки / сховали вкладку
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && (dirty || saving)) saveNow(); });
  window.addEventListener('pagehide', () => {
    if (!blankNow() || !token) return; // keepalive-DELETE порожнього нового документа (RLS: автор/PM/admin)
    const cfg = window.CRM_CONFIG;
    try { fetch(`${cfg.url}/rest/v1/docs?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true, headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}` } }); } catch (e) {}
  });
  window.addEventListener('beforeunload', warn);

  // контент редагується по кліку: один раз піднімаємо Editor.js на місці блоків
  async function startEdit() {
    if (editorReady) return editorReady;
    editorReady = (async () => {
      try { await loadLibs(); } catch (err) { editorReady = null; return CRM.fail(err); }
      const blocks = structuredClone(doc.content?.blocks || []);
      const urls = await signedUrls(storagePaths(blocks));
      blocks.forEach((b) => { if (b.type === 'image' && b.data.file?.path) b.data.file.url = urls[b.data.file.path] || ''; });
      holder.replaceChildren();
      tocObserver?.disconnect();
      if (tocWrap) tocWrap.hidden = true;
      holder.classList.remove('is-clickable');
      holder.classList.add('is-editing');
      ['role', 'tabindex', 'aria-label'].forEach((a) => holder.removeAttribute(a));
      holder.removeEventListener('click', editOnClick);
      editor = new window.EditorJS({
        holder,
        data: { blocks },
        placeholder: 'Type or press Tab to add a block',
        tools: {
          header: { class: window.Header, inlineToolbar: true, config: { levels: [2, 3, 4], defaultLevel: 2 } },
          list: { class: window.EditorjsList, inlineToolbar: true },
          checklist: { class: window.Checklist, inlineToolbar: true },
          quote: { class: window.Quote, inlineToolbar: true },
          code: window.CodeTool,
          delimiter: window.Delimiter,
          table: { class: window.Table, inlineToolbar: true },
          inlineCode: window.InlineCode,
          underline: window.Underline,
          color: TextColor, // v0.31: колір тексту й фону
          attaches: AttachesKeep,
          image: {
            class: window.ImageTool,
            config: {
              uploader: {
                async uploadByFile(file) {
                  const path = await upload(file, 'docs');
                  const signed = await signedUrls([path]);
                  return { success: 1, file: { url: signed[path], path } };
                },
                async uploadByUrl(url) { return { success: 1, file: { url } }; },
              },
            },
          },
        },
        i18n: { messages: { ui: { blockTunes: { toggler: { 'Click to tune': 'Settings' } }, toolbar: { toolbox: { Add: 'Add' } } } } },
        onChange: schedule,
      });
      try { await editor.isReady; } catch (e) {}
      if (isNew) sb.auth.getSession().then(({ data }) => { token = data?.session?.access_token || null; });
    })();
    return editorReady;
  }
  const editOnClick = (e) => { if (e.target.closest('a, button, [data-action]')) return; startEdit().then(() => editor?.focus?.()); };
  holder.addEventListener('click', editOnClick);
  holder.addEventListener('keydown', (e) => { if (!editor && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); startEdit().then(() => editor?.focus?.()); } });

  // =================================================================
  // v0.35 Структурні дії — меню «...» замість п'яти кнопок (Edit/Save/Cancel прибрали автозбереження)
  // =================================================================
  async function createChild() {
    const { data, error } = await sb.from('docs')
      .insert({ title: 'New page', parent_id: id, sort: all.filter((d) => d.parent_id === id).length,
        ...(doc.is_private ? { is_private: true, owner_id: user.id } : {}) })
      .select('id').single();
    if (error) return CRM.fail(error);
    window.removeEventListener('beforeunload', warn);
    location.href = `/doc?id=${data.id}&new=1`;
  }
  async function deleteDoc() {
    const kids = all.filter((d) => d.parent_id === id).length;
    if (!confirm(kids ? `Delete the document along with its nested ones (${kids})?` : 'Delete the document?')) return;
    const { error } = await sb.from('docs').delete().eq('id', id);
    if (error) return CRM.fail(error);
    window.removeEventListener('beforeunload', warn);
    location.replace(doc.parent_id ? `/doc?id=${doc.parent_id}` : '/docs');
  }

  // прибираємо старі кнопки й ставимо одне меню поряд із ними
  const actionsBar = (btn('doc-create-child') || btn('doc-delete') || btn('doc-edit') || btn('pin'))
    ?.closest('.page_actions, .doc_actions, .card_header, .page_header') || titleEl.parentElement;
  ['doc-edit', 'doc-save', 'doc-cancel', 'doc-create-child', 'doc-delete'].forEach((a) => btn(a)?.remove());
  if (actionsBar) {
    const menu = document.createElement('div');
    menu.className = 'doc_menu';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'button is-text is-small doc_menu-btn';
    trigger.setAttribute('aria-haspopup', 'true');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', 'Document actions');
    trigger.innerHTML = '<span aria-hidden="true">\u22ef</span>';
    const pop = document.createElement('div');
    pop.className = 'doc_menu-pop';
    pop.hidden = true;
    const closeMenu = () => { pop.hidden = true; trigger.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', onDoc, true); document.removeEventListener('keydown', onKey, true); };
    const onDoc = (e) => { if (!menu.contains(e.target)) closeMenu(); };
    const onKey = (e) => { if (e.key === 'Escape') { closeMenu(); trigger.focus(); } };
    const item = (label, fn, danger) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'doc_menu-item' + (danger ? ' is-danger' : '');
      b.textContent = label;
      b.addEventListener('click', () => { closeMenu(); fn(); });
      pop.append(b);
    };
    item('Add sub-page', createChild);
    item('Delete', deleteDoc, true);
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = pop.hidden;
      pop.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) setTimeout(() => { document.addEventListener('click', onDoc, true); document.addEventListener('keydown', onKey, true); });
      else closeMenu();
    });
    menu.append(trigger, pop);
    actionsBar.append(menu);
  }

  // v0.31.1: новий документ одразу в редагуванні. Параметр саме «new», не «edit»:
  // ?edit у адресі Webflow перехоплює і веде на webflow.com/login.
  if (isNew) {
    startEdit().then(() => editor?.focus?.());
    try { const u = new URL(location.href); u.searchParams.delete('new'); history.replaceState(null, '', u.pathname + u.search + u.hash); } catch (e) {}
  }
});
