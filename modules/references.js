/* Gapsy CRM · modules/references.js — Референси (/references): бібліотека посилань для дизайнерів.
 * У картці: прев'ю-скрін сайту (mShots, генерується на льоту — без завантаження), іконка сайту, назва, нотатка, теги.
 * Бачать і додають designer, pm, admin (RLS у 010). Редагує/видаляє автор або PM/admin.
 * Розмітка: [data-element="references"]
 *   пошук [data-refs-search] у формі data-form="refs-search"; теги data-list="ref-tags" (поле tag, клас is-active для обраного)
 *   картки data-list="refs" (поля title, host, note, author; [data-ref-icon] — іконка сайту фоном; [data-ref-link] — уся картка-посилання;
 *          data-tags — чипи тегів; .ref_actions — сюди JS кладе меню «⋯»: Open · Copy · Edit · Delete)
 *   модалка data-modal="ref-new" з формою data-form="ref-new" (url, title, tags через кому, note) — і для додавання, і для редагування (v0.37) */
CRM.module('references', async (root, { sb, user, render, onSubmit, modal, toast, action, can, name }) => {
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return ''; } };
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
  const tagsOf = (s) => [...new Set(String(s || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
  const shot = (u) => `https://s.wordpress.com/mshots/v1/${encodeURIComponent(u)}?w=640&h=360`; // v0.37: скрін сайту без завантаження
  let all = [];
  let tag = null;
  let query = '';
  let editId = null; // v0.37: id референса, який редагуємо (null = додаємо новий)

  async function load() {
    const { data, error } = await sb.from('inspo_links')
      .select('id, url, title, note, tags, created_by, created_at, author:profiles!inspo_links_created_by_fkey(full_name, email)')
      .order('created_at', { ascending: false });
    if (error) return CRM.fail(error);
    all = data || [];
    draw();
  }

  // v0.37: меню «⋯» для картки — fixed-поповер, тримається в межах екрана
  function attachMenu(trigger, items) {
    const menu = document.createElement('div');
    menu.className = 'ref_menu-pop';
    menu.hidden = true;
    items.forEach(([label, fn, danger]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ref_menu-item' + (danger ? ' is-danger' : '');
      b.textContent = label;
      b.addEventListener('click', () => { close(); fn(); });
      menu.append(b);
    });
    document.body.append(menu);
    const close = () => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
    };
    const onDoc = (e) => { if (!menu.contains(e.target) && !trigger.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { close(); trigger.focus(); } };
    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation(); // не викликати клік по картці
      if (!menu.hidden) return close();
      menu.hidden = false;
      const r = trigger.getBoundingClientRect();
      const mw = menu.offsetWidth, mh = menu.offsetHeight, pad = 8;
      const left = Math.min(Math.max(r.right - mw, pad), window.innerWidth - mw - pad);
      let top = r.bottom + 6;
      if (top + mh > window.innerHeight - pad) top = r.top - 6 - mh;
      top = Math.max(pad, Math.min(top, window.innerHeight - mh - pad));
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
      trigger.setAttribute('aria-expanded', 'true');
      setTimeout(() => {
        document.addEventListener('click', onDoc, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('scroll', close, true);
      });
    });
  }

  function draw() {
    const q = query.toLowerCase();
    const rows = all.filter((r) => (!tag || r.tags.includes(tag))
      && (!q || [r.title, r.note, r.url, ...r.tags].some((v) => String(v || '').toLowerCase().includes(q))));
    render('refs', rows.map((r) => ({
      ...r, title: r.title || host(r.url), host: host(r.url), note: r.note || '', author: name(r.author),
    })), (el, r) => {
      el.dataset.id = r.id;
      const u = safeUrl(r.url);
      const link = el.matches('a') ? el : el.querySelector('[data-ref-link]');
      if (link) { link.href = u || '#'; link.target = '_blank'; link.rel = 'noopener'; }
      const icon = el.querySelector('[data-ref-icon]');
      if (icon && host(r.url)) icon.style.backgroundImage = `url("https://www.google.com/s2/favicons?domain=${encodeURIComponent(host(r.url))}&sz=64")`;
      el.querySelector('[data-field="note"]')?.toggleAttribute('hidden', !r.note);
      const tags = el.querySelector('[data-tags]');
      if (tags) {
        const tpl = tags.querySelector('[data-template]') || tags.firstElementChild;
        tags.querySelectorAll(':scope > :not([data-template])').forEach((n) => n.remove());
        r.tags.forEach((t) => {
          const chip = tpl ? tpl.cloneNode(true) : document.createElement('span');
          chip.removeAttribute('data-template');
          chip.textContent = `#${t}`;
          tags.appendChild(chip);
        });
      }

      // v0.37 (пін): прев'ю-скрін сайту вгорі картки — легше аналізувати візуально
      if (u && !el.querySelector('.ref_preview')) {
        const prev = document.createElement('div');
        prev.className = 'ref_preview';
        const img = document.createElement('img');
        img.loading = 'lazy'; img.alt = '';
        img.src = shot(u);
        img.addEventListener('error', () => prev.classList.add('is-empty'));
        prev.appendChild(img);
        el.prepend(prev); // клік по прев'ю теж відкриває сайт (обробник картки нижче)
      }

      // v0.37 (пін): дії картки — у меню «⋯» (текстова кнопка): Open · Copy · Edit · Delete
      const acts = el.querySelector('.ref_actions');
      if (acts) {
        acts.replaceChildren();
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'button is-text is-small ref_menu-btn';
        trigger.setAttribute('aria-haspopup', 'true');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-label', 'Reference actions');
        trigger.innerHTML = '<span aria-hidden="true">\u22ef</span>';
        acts.appendChild(trigger);
        const items = [
          ['Open link \u2197', () => { if (u) window.open(u, '_blank', 'noopener'); }],
          ['Copy link', async () => { try { await navigator.clipboard.writeText(r.url); toast('Link copied'); } catch (e) { toast(r.url); } }],
        ];
        if (r.created_by === user.id || can('pm,admin')) {
          items.push(['Edit', () => openEdit(r.id)]);
          items.push(['Delete', () => removeRef(r.id), true]);
        }
        attachMenu(trigger, items);
      }

      // v0.33: уся картка клікабельна — відкриває сайт (окрім кліків по тегах/діях/посиланнях/меню)
      if (!el.matches('a')) {
        el.style.cursor = 'pointer';
        el.addEventListener('click', (e) => {
          if (e.target.closest('a, button, [data-action], [data-tags], .ref_menu-pop')) return;
          if (u) window.open(u, '_blank', 'noopener');
        });
      }
    });
    // теги-фільтри
    const counts = {};
    all.forEach((r) => r.tags.forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
    const list = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 16);
    render('ref-tags', [{ tag: 'All', value: null }, ...list.map(([t]) => ({ tag: `#${t}`, value: t }))], (el, t) => {
      el.classList.toggle('is-active', t.value === tag);
      el.addEventListener('click', (e) => { e.preventDefault(); tag = t.value; draw(); });
    });
  }

  const search = root.querySelector('[data-refs-search]');
  search?.addEventListener('input', () => { query = search.value.trim(); draw(); });
  onSubmit('refs-search', async () => {}); // Enter не відправляє форму у Webflow

  // v0.37: відкрити модалку для редагування наявного референса (поля з наявного запису)
  function openEdit(id) {
    const r = all.find((x) => x.id === id);
    if (!r) return;
    editId = id;
    const m = modal.open('ref-new');
    const f = m?.querySelector('[data-form="ref-new"]');
    if (f) {
      if (f.elements.url) f.elements.url.value = r.url || '';
      if (f.elements.title) f.elements.title.value = r.title || '';
      if (f.elements.tags) f.elements.tags.value = (r.tags || []).join(', ');
      if (f.elements.note) f.elements.note.value = r.note || '';
      const sub = f.querySelector('input[type="submit"]'); if (sub) sub.value = 'Save';
    }
  }
  // скидаємо режим редагування, коли відкривають модалку для НОВОГО референса
  function resetNew() {
    editId = null;
    const sub = root.querySelector('[data-form="ref-new"] input[type="submit"]'); if (sub) sub.value = 'Add';
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-action="open:ref-new"]')) resetNew(); }, true);

  onSubmit('ref-new', async (d, form) => {
    const url = (d.url || '').trim();
    if (!safeUrl(url)) return toast('The link must start with https://');
    if (all.some((r) => r.url === url && r.id !== editId)) return toast('This link already exists');
    const payload = { url, title: (d.title || '').trim() || null, note: (d.note || '').trim() || null, tags: tagsOf(d.tags) };
    const was = editId;
    const { error } = was
      ? await sb.from('inspo_links').update(payload).eq('id', was)
      : await sb.from('inspo_links').insert(payload);
    if (error) throw error;
    form.reset();
    resetNew();
    modal.close();
    toast(was ? 'Saved' : 'Added');
    load();
  });

  // вставили посилання в буфер і натиснули ⌘V на сторінці — одразу відкриваємо форму з ним (як новий)
  document.addEventListener('paste', (e) => {
    if (e.target.closest('input, textarea, [contenteditable="true"]') || document.querySelector('.modal_wrapper.is-open')) return;
    const text = (e.clipboardData?.getData('text') || '').trim();
    if (!safeUrl(text)) return;
    resetNew();
    const m = modal.open('ref-new');
    const f = m?.querySelector('[data-form="ref-new"]');
    if (f?.elements.url) { f.elements.url.value = text; f.elements.title?.focus(); }
  });

  async function removeRef(id) {
    if (!id || !confirm('Remove the reference?')) return;
    const { error } = await sb.from('inspo_links').delete().eq('id', id);
    if (error) return CRM.fail(error);
    toast('Removed');
    load();
  }

  await load();
});
