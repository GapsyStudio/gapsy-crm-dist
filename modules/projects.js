/* Gapsy CRM · modules/projects.js — Проєкти (/projects)
 * Розмітка: [data-element="projects"], таби data-tabs="status", список data-list="projects", форма data-form="project".
 * v0.34 (пін Ксенії): замість карток — КОМПАКТНА ТАБЛИЦЯ з групуванням за проєктами (як у ClickUp): однакові колонки
 *   (Feedback · Status · Priority · Assignee · Pins) вирівняні через усі групи, легше порівнювати. Тулбар: пошук +
 *   фільтри статус / виконавець / «Mine». Тег проєкту (напр. DEMO) виноситься в окремий бейдж, назва — чисто.
 * Клік по рядку правки → /feedback-item?id=. Заголовок групи веде на проєкт; Edit (PM/admin) — модалка. */
CRM.module('projects', (root, { sb, onSubmit, modal, toast, badge, can, action }) => {
  const FIELDS = ['name', 'client', 'status', 'staging_url', 'figma_url'];
  let all = [];
  let fb = [];
  let tab = 'active';
  let editId = null;
  // фільтри
  let q = '';
  let fStatus = '';
  let fAssignee = '';
  let fMine = false;

  const listEl = root.querySelector('[data-list="projects"]');
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // Тег проєкту: провідний короткий токен до роздільника (·—–-) — у бейдж, решта — чиста назва (пін «тег і назва — окремі поля»)
  function splitName(name) {
    const m = (name || '').match(/^([\p{Lu}0-9][\p{Lu}0-9 ]{0,11}?)\s*[·—–-]\s*(.+)$/u);
    return m ? { tag: m[1].trim(), name: m[2].trim() } : { tag: '', name: name || '' };
  }

  async function load() {
    const [pr, fr] = await Promise.all([
      sb.from('projects').select('id, name, client, status, staging_url, figma_url, feedback(count)').order('name'),
      can('sales') ? { data: [] } : sb.from('feedback')
        .select('id, title, status, priority, due_date, created_at, project_id, assignee_id, assignee:profiles!feedback_assignee_id_fkey(id, full_name, email), marks:feedback_marks(done)')
        .neq('status', 'resolved').limit(500)
        .then((r) => (r.error ? sb.from('feedback').select('id, title, status, priority, due_date, created_at, project_id, assignee_id, assignee:profiles!feedback_assignee_id_fkey(id, full_name, email)').neq('status', 'resolved').limit(500) : r)),
    ]);
    if (pr.error) return CRM.fail(pr.error);
    if (fr.error) console.error(fr.error);
    all = pr.data;
    fb = fr.data || [];
    fillAssignees();
    draw();
  }

  // ---------- тулбар (пошук + фільтри) ----------
  let toolbar = null;
  let assigneeSel = null;
  function buildToolbar() {
    if (can('sales') || toolbar) return; // Sales бачить лише проєкти, без правок — тулбар не потрібен
    toolbar = h('div', 'pt_toolbar');

    const search = h('input', 'form-input pt_search');
    search.type = 'search';
    search.placeholder = 'Search feedback, project or assignee…';
    search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); draw(); });

    const status = h('select', 'form-input pt_filter');
    status.append(new Option('All statuses', ''));
    Object.entries(CRM.FEEDBACK_STATUS).filter(([k]) => k !== 'resolved').forEach(([k, v]) => status.append(new Option(v[0], k)));
    status.addEventListener('change', () => { fStatus = status.value; draw(); });

    assigneeSel = h('select', 'form-input pt_filter');
    assigneeSel.addEventListener('change', () => { fAssignee = assigneeSel.value; draw(); });

    const mine = h('label', 'pt_mine');
    const cb = h('input'); cb.type = 'checkbox';
    cb.addEventListener('change', () => { fMine = cb.checked; draw(); });
    mine.append(cb, h('span', null, 'Mine'));

    toolbar.append(search, status, assigneeSel, mine);
    listEl.parentNode.insertBefore(toolbar, listEl);
  }
  function fillAssignees() {
    if (!assigneeSel) return;
    const cur = assigneeSel.value;
    const map = new Map();
    fb.forEach((f) => { if (f.assignee && f.assignee.id) map.set(f.assignee.id, CRM.name(f.assignee)); });
    assigneeSel.textContent = '';
    assigneeSel.append(new Option('All assignees', ''));
    [...map.entries()].sort((a, b) => a[1].localeCompare(b[1])).forEach(([id, nm]) => assigneeSel.append(new Option(nm, id)));
    assigneeSel.value = [...map.keys()].includes(cur) ? cur : '';
    fAssignee = assigneeSel.value;
  }

  const COLS = 'Feedback · Status · Priority · Assignee · Pins';
  function matchFeedback(f, pname) {
    if (fStatus && f.status !== fStatus) return false;
    if (fAssignee && f.assignee_id !== fAssignee) return false;
    if (fMine && f.assignee_id !== (CRM.user && CRM.user.id)) return false;
    if (q) {
      const hay = `${f.title} ${pname} ${f.assignee ? CRM.name(f.assignee) : ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function draw() {
    if (!listEl) return;
    listEl.querySelectorAll(':scope > .pt_table, :scope > .po_empty').forEach((n) => n.remove());
    listEl.dataset.state = 'ready';
    const filtering = !!(q || fStatus || fAssignee || fMine);
    const projects = all.filter((p) => (tab === 'active' ? (p.status === 'active' || p.status === 'paused') : p.status === tab));

    const table = h('div', 'pt_table');
    // шапка колонок (один раз угорі)
    if (!can('sales')) {
      const head = h('div', 'pt_row is-head');
      ['Feedback', 'Status', 'Priority', 'Assignee', 'Pins'].forEach((t) => head.append(h('span', null, t)));
      table.append(head);
    }

    let shown = 0;
    projects.forEach((p) => {
      const open = can('sales') ? [] : fb.filter((f) => f.project_id === p.id).sort(CRM.feedbackSort);
      const rows = open.filter((f) => matchFeedback(f, p.name));
      if (filtering && !rows.length) return; // при активному фільтрі ховаємо порожні групи
      shown++;

      const gh = h('div', 'pt_grouphead');
      const sp = splitName(p.name);
      const title = h('a', 'pt_pname', sp.name);
      title.href = `/project?id=${p.id}`;
      if (sp.tag) gh.append(h('span', 'badge pt_tag', sp.tag));
      gh.append(title);
      if (p.client) gh.append(h('span', 'list_meta pt_client', p.client));
      const total = p.feedback?.[0]?.count || 0;
      gh.append(h('span', 'list_meta pt_count', `${rows.length}${total > rows.length ? ` / ${total}` : ''}`));
      const acts = h('span', 'pt_acts');
      if (!can('sales') && total) {
        const more = h('a', 'button is-text is-small', 'All feedback');
        more.href = `/feedback?project=${p.id}`;
        acts.append(more);
      }
      if (can('admin,pm')) {
        const ed = h('button', 'button is-text is-small', 'Edit'); ed.type = 'button';
        ed.addEventListener('click', () => openEdit(p));
        acts.append(ed);
      }
      gh.append(acts);
      table.append(gh);

      if (!can('sales')) {
        rows.forEach((f) => {
          const a = h('a', 'pt_row');
          a.href = `/feedback-item?id=${f.id}`;
          a.append(h('span', 'pt_title', f.title));
          const st = h('span', 'badge'); badge(st, f.status, CRM.FEEDBACK_STATUS); a.append(st);
          const pr = h('span', 'badge'); badge(pr, f.priority, CRM.PRIORITY); a.append(pr);
          a.append(h('span', 'pt_assignee', f.assignee ? CRM.name(f.assignee) : 'Unassigned'));
          const pins = f.marks || [];
          const d = pins.filter((m) => m.done).length;
          a.append(h('span', `pt_pins${pins.length && d === pins.length ? ' is-done' : ''}`, pins.length ? (d === pins.length ? `✓ ${pins.length}` : `${d}/${pins.length}`) : '—'));
          table.append(a);
        });
        if (!rows.length) table.append(h('div', 'pt_none', filtering ? 'No matches' : 'No open feedback'));
      }
    });

    if (!shown) {
      const e = h('div', 'empty_state po_empty');
      e.append(h('div', 'text-size-small', filtering ? 'Nothing matches the filters' : (tab === 'done' ? 'No completed projects yet' : 'No projects in this tab')));
      listEl.append(e);
      return;
    }
    listEl.append(table);
  }

  // ---------- створення / редагування проєкту ----------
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
    const title = m.querySelector('.modal_header .card_title');
    if (title) title.textContent = p ? 'Edit project' : 'New project';
  }
  action('project-delete', async () => {
    const p = all.find((x) => x.id === editId);
    if (await CRM.deleteProject(p)) { modal.close(); editId = null; load(); }
  });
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
  const h1 = root.querySelector('h1'); if (h1) h1.textContent = 'Projects overview';
  const sub = root.querySelector('.page_header .text-color-secondary'); if (sub) sub.textContent = 'Projects and their open feedback, grouped as a table. Completed projects are in History.';
  root.querySelectorAll('[data-tabs="status"] [data-tab="all"]').forEach((t) => t.remove());
  root.querySelectorAll('[data-tabs="status"] [data-tab="paused"]').forEach((t) => t.remove());
  root.querySelectorAll('[data-tabs="status"] [data-tab="done"]').forEach((t) => { const l = t.querySelector('span:not([data-count])') || t; if (!t.querySelector('[data-count]')) t.textContent = 'History'; else l.textContent = 'History'; });
  buildToolbar();
  load();
});
