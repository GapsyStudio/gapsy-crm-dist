/* Gapsy CRM · modules/projects.js — Проєкти (/projects)
 * Розмітка: [data-element="projects"], таби data-tabs="status", список data-list="projects", форма data-form="project".
 * Рядок (v0.10): поля stage (бейдж етапу), due (найближча дата), risk (бейдж «Під ризиком» / «Прострочено», ховається, якщо ризику немає).
 * Форма: + поля stage (select data-options="stage"), stage_due, deadline (type=date). Активні проєкти під ризиком — угорі списку.
 * Клік по проєкту → картка проєкту (/project?id=). Shift+клік (PM/admin) → редагування.
 * v0.11: у модалці кнопка data-action="project-delete" (видна лише при редагуванні).
 * v0.18 (PM/admin): перемикач «Список / Огляд» [data-view-switch]. Огляд — таблиця .pm_table: проєкт і клієнт, етап, етап до,
 *   запуск, правки (відкриті / прострочені), хендофф, «чекаємо від клієнта» (кількість і найдовше), команда. Рядок веде в проєкт. */
/* v0.27: «Огляд проєктів» — групи проєктів з відкритими правками (див. load/draw); «Список / Огляд» прибрано.
 * v0.25: етапи, дати й ризики прибрано (планування — у ClickUp); проєкт — папка для правок. Колонки в базі лишаються. */
CRM.module('projects', (root, { sb, render, onSubmit, modal, toast, badge, can, date, action }) => {
  const STATUS = { active: ['Active', 'is-blue'], paused: ['Paused', 'is-yellow'], done: ['Completed', 'is-green'] };
  const plural = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'feedback item' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'feedback items' : 'feedback items'}`;
  let all = [];
  let tab = 'active';
  let editId = null;
  const FIELDS = ['name', 'client', 'status', 'staging_url', 'figma_url'];

  // v0.27 «Огляд проєктів» (пін 4): проєкт — заголовок групи, під ним його відкриті правки. Таби: Активні · Пауза · History (завершені).
  // Закриті правки не показуємо тут — посилання «Усі правки · N» веде на /feedback?project=. Sales бачить лише проєкти (правки їй RLS не віддає).
  let fb = [];
  const listEl = root.querySelector('[data-list="projects"]');
  async function load() {
    const [pr, fr] = await Promise.all([
      sb.from('projects').select('id, name, client, status, staging_url, figma_url, feedback(count)').order('name'),
      can('sales') ? { data: [] } : sb.from('feedback')
        .select('id, title, status, priority, due_date, created_at, project_id, assignee:profiles!feedback_assignee_id_fkey(full_name, email), marks:feedback_marks(done)')
        .neq('status', 'resolved').limit(500)
        // v0.32: піни для прогресу; якщо вкладений запит не пройде — без них
        .then((r) => (r.error ? sb.from('feedback').select('id, title, status, priority, due_date, created_at, project_id, assignee:profiles!feedback_assignee_id_fkey(full_name, email)').neq('status', 'resolved').limit(500) : r)),
    ]);
    if (pr.error) return CRM.fail(pr.error);
    if (fr.error) console.error(fr.error);
    all = pr.data;
    fb = fr.data || [];
    draw();
  }

  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function draw() {
    if (!listEl) return;
    // v0.32.1: таб Paused прибрано — paused-проєкти показуємо в Active, щоб не зникали (пін «этот тег не требуется»)
    const rows = all.filter((p) => (tab === 'active' ? (p.status === 'active' || p.status === 'paused') : p.status === tab));
    listEl.querySelectorAll(':scope > .po_group, :scope > .po_empty').forEach((n) => n.remove());
    listEl.dataset.state = 'ready';
    if (!rows.length) {
      const e = h('div', 'empty_state po_empty');
      e.append(h('div', 'text-size-small', tab === 'done' ? 'No completed projects yet' : 'No projects in this tab'));
      listEl.append(e);
      return;
    }
    rows.forEach((p) => {
      const g = h('section', 'po_group');
      g.dataset.project = p.id;
      const head = h('div', 'po_head');
      const title = h('a', 'po_title', p.name);
      title.href = `/project?id=${p.id}`;
      head.append(title);
      if (p.client) head.append(h('span', 'list_meta', p.client));
      // v0.32.1: бейдж статусу прибрано з шапки картки (пін «теги я бы тоже убрала»)
      const acts = h('div', 'po_actions');
      // v0.32.1: кнопку «+ Feedback» прибрано — правку створюють зі сторінки проєкту (пін «тут не нужна кнопка»)
      if (can('admin,pm')) {
        const ed = h('button', 'button is-text is-small', 'Edit');
        ed.type = 'button';
        ed.addEventListener('click', () => openEdit(p));
        acts.append(ed);
      }
      head.append(acts);
      g.append(head);
      if (!can('sales')) {
        const open = fb.filter((f) => f.project_id === p.id).sort(CRM.feedbackSort);
        const list = h('div', 'po_rows');
        open.forEach((f) => {
          const a = h('a', 'list_row po_row');
          a.href = `/feedback-item?id=${f.id}`;
          ['status', 'priority', 'due'].forEach((k) => { const b = h('span', 'badge'); b.dataset.field = k; a.append(b); });
          a.insertBefore(h('span', 'list_title', f.title), a.children[1]);
          // v0.32: прогрес пінів; усі Done — зелена позначка, щоб PM бачив: правку можна закривати
          const pins = f.marks || [];
          if (pins.length) {
            const d = pins.filter((m) => m.done).length;
            const pm = h('span', `list_meta po_pins${d === pins.length ? ' is-done' : ''}`, d === pins.length ? `✓ All ${pins.length} pins done` : `${d}/${pins.length} pins`);
            a.append(pm);
          }
          a.append(h('span', 'list_meta', f.assignee ? CRM.name(f.assignee) : 'Unassigned'));
          CRM.feedbackBadges(a, f);
          list.append(a);
        });
        if (!open.length) list.append(h('div', 'list_meta po_none', 'No open feedback'));
        g.append(list);
        const total = p.feedback?.[0]?.count || 0;
        if (total > open.length) {
          const more = h('a', 'po_more', `All feedback · ${total} (closed — ${total - open.length})`);
          more.href = `/feedback?project=${p.id}`;
          g.append(more);
        }
      }
      listEl.append(g);
    });
  }

  function openEdit(p) {
    editId = p?.id || null;
    const m = modal.open('project');
    const form = m.querySelector('[data-form="project"]');
    form.reset();
    CRM.fillSelects(m).then(() => {
      if (p) FIELDS.forEach((k) => { if (form.elements[k]) form.elements[k].value = p[k] || ''; });
    });
    const del = m.querySelector('[data-action="project-delete"]');
    if (del) del.hidden = !p;
    // v0.15.2: заголовок модалки залежить від режиму
    const title = m.querySelector('.modal_header .card_title');
    if (title) title.textContent = p ? 'Edit project' : 'New project';
  }
  // v0.11: видалення з модалки (лише в режимі редагування)
  action('project-delete', async () => {
    const p = all.find((x) => x.id === editId);
    if (await CRM.deleteProject(p)) { modal.close(); editId = null; load(); }
  });
  // кнопка «Новий проєкт» відкриває модалку через data-action="open:project" — скидаємо режим редагування
  root.querySelector('[data-action="open:project"]')?.addEventListener('click', () => {
    editId = null;
    const del = document.querySelector('[data-modal="project"] [data-action="project-delete"]');
    if (del) del.hidden = true;
  });

  onSubmit('project', async (d, form) => {
    const row = {
      name: d.name.trim(), client: d.client.trim() || null, status: d.status,
      staging_url: (d.staging_url || '').trim() || null, figma_url: (d.figma_url || '').trim() || null,
    };
    const { error } = editId
      ? await sb.from('projects').update(row).eq('id', editId)
      : await sb.from('projects').insert(row);
    if (error) throw error;
    form.reset();
    modal.close();
    toast(editId ? 'Project updated' : 'Project created');
    editId = null;
    load();
  });

  root.addEventListener('crm:tab', (e) => { tab = e.detail.value === 'all' ? 'active' : e.detail.value; draw(); });
  // v0.27: назва сторінки й таби — «Огляд проєктів», «History» замість «Завершені», без «Усі»
  const h1 = root.querySelector('h1'); if (h1) h1.textContent = 'Projects overview';
  const sub = root.querySelector('.page_header .text-color-secondary'); if (sub) sub.textContent = 'Projects and their open feedback. Completed projects are in History.';
  root.querySelectorAll('[data-tabs="status"] [data-tab="all"]').forEach((t) => t.remove());
  root.querySelectorAll('[data-tabs="status"] [data-tab="paused"]').forEach((t) => t.remove()); // v0.32.1: таб Paused прибрано
  root.querySelectorAll('[data-tabs="status"] [data-tab="done"]').forEach((t) => { const l = t.querySelector('span:not([data-count])') || t; if (!t.querySelector('[data-count]')) t.textContent = 'History'; else l.textContent = 'History'; });
  load();
});
