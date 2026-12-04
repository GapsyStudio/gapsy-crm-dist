/* Gapsy CRM · modules/docs.js — База знань (/docs)
 * Розмітка: [data-element="docs"]
 *   (з v0.7 дерева на /docs немає — воно живе лише на /doc і показує поточну групу)
 *   список:  data-list="docs-recent" (поля icon, title, meta), заголовок секції [data-docs-recent-title]
 *   пошук:   input [data-docs-search] у формі data-form="docs-search"
 *   групи:   data-list="docs-sections" — картка на кожну групу верхнього рівня (Старт, Як ми працюємо…):
 *            [data-section-link] (поля icon, title), рядки розділів [data-section-item] (поля icon, title, meta = к-сть сторінок)
 *            у [data-section-items], [data-section-more] «Усі розділи»;
 *            обгортка [data-docs-sections-wrap] ховається під час пошуку
 *   дія:     doc-create (PM/admin) → новий документ одразу в режимі редагування; кнопка всередині картки групи
 *            ([data-section-add data-action="doc-create"]) створює сторінку в цій групі */
CRM.module('docs', async (root, { sb, user, render, onSubmit, action, toast, time, crumbs }) => {
  crumbs('Knowledge base');
  const title = root.querySelector('[data-docs-recent-title]');
  const input = root.querySelector('[data-docs-search]');

  // v0.32: спершу прибираємо свої порожні «New page» (лишились після закритої вкладки)
  await CRM.sweepBlankDocs?.();
  // v0.28 (пін 17): приватні документи (is_private, owner_id — міграція 029). Чужих RLS не віддає взагалі.
  let { data: rows, error } = await sb.from('docs').select('id, parent_id, title, icon, sort, updated_at, notion_id, is_private, owner_id').order('sort');
  if (error && /is_private|owner_id/.test(error.message)) ({ data: rows, error } = await sb.from('docs').select('id, parent_id, title, icon, sort, updated_at, notion_id').order('sort'));
  if (error) return CRM.fail(error);
  const all = rows.filter((d) => !d.is_private); // спільна База знань
  const mine = rows.filter((d) => d.is_private); // моя приватна папка
  const privateOn = rows.length === 0 || 'is_private' in rows[0];
  CRM.docsTree(all, null); // якщо дерево ще лишилось у розмітці

  // групи → розділи (як головна в Notion)
  const SHOW = 8;
  const kidsOf = (pid) => all.filter((d) => d.parent_id === pid).sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title));
  const countAll = (pid) => kidsOf(pid).reduce((n, k) => n + 1 + countAll(k.id), 0);
  const pages = (n) => (n % 10 === 1 && n % 100 !== 11 ? `${n} page` : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? `${n} pages` : `${n} pages`);
  render('docs-sections', kidsOf(null).map((d) => ({ ...d, icon: d.icon || '' })), (card, d) => {
    card.dataset.docId = d.id; // для «+ Сторінка» в картці групи
    const head = card.querySelector('[data-section-link]');
    if (head) head.href = `/doc?id=${d.id}`;
    const box = card.querySelector('[data-section-items]');
    const tpl = box?.querySelector('[data-section-item]');
    const kids = kidsOf(d.id);
    if (box && tpl) {
      tpl.remove();
      kids.slice(0, SHOW).forEach((k) => {
        const row = tpl.cloneNode(true);
        const n = countAll(k.id);
        CRM.fill(row, { title: k.title, icon: k.icon || '', meta: n ? pages(n) : '' });
        row.href = `/doc?id=${k.id}`;
        box.appendChild(row);
      });
      box.hidden = !kids.length;
    }
    const more = card.querySelector('[data-section-more]');
    if (more) {
      more.hidden = kids.length <= SHOW;
      more.href = `/doc?id=${d.id}`;
      more.textContent = `All sections (${kids.length}) →`;
    }
  });
  const sectionsWrap = root.querySelector('[data-docs-sections-wrap]');

  // v0.28 (пін 17): «Моя папка» — документи, які бачиш лише ти (навіть admin не бачить). Створювати може будь-хто з команди.
  if (privateOn && CRM.can('staff')) {
    const mk = (t, c, text) => { const e = document.createElement(t); if (c) e.className = c; if (text != null) e.textContent = text; return e; };
    const card = mk('section', 'card docs_private');
    card.id = 'private';
    const head = mk('div', 'card_header');
    const ht = mk('div');
    ht.append(mk('div', 'card_title', '🔒 My folder'), mk('div', 'list_meta', 'Only you can see these — not even admin can'));
    const add = mk('button', 'button is-text is-small', '+ Document');
    add.type = 'button'; add.dataset.action = 'doc-create-private';
    head.append(ht, add);
    card.append(head);
    const top = mine.filter((d) => !d.parent_id || !mine.some((m) => m.id === d.parent_id))
      .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
    const list = mk('div', 'list docs_private-list');
    top.forEach((d) => {
      const row = mk('a', 'list_row');
      row.href = `/doc?id=${d.id}`;
      const n = mine.filter((m) => m.parent_id === d.id).length;
      row.append(mk('span', 'list_title', `${d.icon ? `${d.icon} ` : ''}${d.title}`), mk('span', 'list_meta', n ? `+${n} · ${time(d.updated_at)}` : time(d.updated_at)));
      list.append(row);
    });
    if (!top.length) list.append(mk('div', 'list_meta docs_private-empty', 'Empty for now. Notes, drafts, tables — just for you.'));
    card.append(list);
    (sectionsWrap || root.querySelector('[data-list="docs-sections"]') || root).before(card);
  }

  // нещодавно змінені
  const recent = () => {
    if (title) title.textContent = 'Recently edited';
    const rows = all.filter((d) => !String(d.notion_id || '').startsWith('group:')) // групи — не документи
      .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)).slice(0, 8);
    render('docs-recent', rows.map((d) => ({ ...d, icon: d.icon || '', meta: time(d.updated_at) })),
      (el, d) => { el.href = `/doc?id=${d.id}`; });
  };
  recent();

  // пошук: назва миттєво на клієнті + текст документів запитом до бази
  let timer;
  input?.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (sectionsWrap) sectionsWrap.hidden = q.length >= 2;
    if (q.length < 2) return recent();
    timer = setTimeout(async () => {
      const safe = q.replace(/[,()%*\\]/g, ' ').trim();
      const { data, error: err } = await sb.from('docs').select('id, title, icon, updated_at')
        .or(`title.ilike.%${safe}%,search_text.ilike.%${safe}%`).order('updated_at', { ascending: false }).limit(20);
      if (err) return CRM.fail(err);
      if (input.value.trim() !== q) return; // поки чекали, запит змінився
      if (title) title.textContent = `Found: ${data.length}`;
      const lower = q.toLowerCase();
      data.sort((a, b) => b.title.toLowerCase().includes(lower) - a.title.toLowerCase().includes(lower));
      render('docs-recent', data.map((d) => ({ ...d, icon: d.icon || '', meta: time(d.updated_at) })),
        (el, d) => { el.href = `/doc?id=${d.id}`; });
    }, 250);
  });
  onSubmit('docs-search', async () => {}); // Enter не відправляє форму у Webflow

  // v0.27 (пін 12): кнопка «Новий документ» у шапці (PM/admin) — обираєш групу, документ одразу відкривається на редагування
  if (CRM.can('pm,admin')) {
    const headBox = root.querySelector('.page_header');
    if (headBox && !headBox.querySelector('[data-docs-new]')) {
      const wrap = document.createElement('div');
      wrap.className = 'docs_new';
      wrap.dataset.docsNew = '';
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'button'; btn.textContent = 'New document';
      btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
      const menu = document.createElement('div');
      menu.className = 'docs_new-menu'; menu.hidden = true; menu.setAttribute('role', 'menu');
      const hint = document.createElement('div'); hint.className = 'list_meta'; hint.textContent = 'Which group?';
      menu.append(hint);
      // групи — документи верхнього рівня з notion_id 'group:…' (008_docs_groups); якщо таких немає — усі верхнього рівня
      const groups = kidsOf(null).filter((g) => String(g.notion_id || '').startsWith('group:'));
      (groups.length ? groups : kidsOf(null)).forEach((g) => {
        const it = document.createElement('button');
        it.type = 'button'; it.className = 'docs_new-item'; it.setAttribute('role', 'menuitem');
        it.dataset.action = 'doc-create'; it.dataset.parent = g.id;
        it.textContent = `${g.icon ? `${g.icon} ` : ''}${g.title}`;
        menu.append(it);
      });
      const toggle = (on) => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
      btn.addEventListener('click', () => toggle(menu.hidden));
      document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) toggle(false); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
      wrap.append(btn, menu);
      headBox.append(wrap);
    }
  }

  action('doc-create-private', async () => {
    const { data, error: err } = await sb.from('docs')
      .insert({ title: 'New page', parent_id: null, is_private: true, owner_id: user.id, sort: mine.length * 10 + 10 })
      .select('id').single();
    if (err) return CRM.fail(err);
    location.href = `/doc?id=${data.id}&new=1`;
  });

  // «+ Сторінка» в картці групи → нова сторінка в цій групі; кнопка без картки → верхній рівень
  action('doc-create', async (el) => {
    const parent = el?.dataset.parent || el?.closest('[data-doc-id]')?.dataset.docId || null;
    const { data, error: err } = await sb.from('docs')
      .insert({ title: 'New page', parent_id: parent, sort: all.filter((d) => d.parent_id === parent).length * 10 + 10 })
      .select('id').single();
    if (err) return CRM.fail(err);
    toast('Document created');
    location.href = `/doc?id=${data.id}&new=1`;
  });
});
