/* Gapsy CRM · modules/dashboard.js — Головна (/app)
 * v0.25: прибрано нагадування, етапи / дати / ризики проєктів, «Проєкти під ризиком» і «Завантаженість команди» (планування — у ClickUp).
 * Розмітка: [data-element="dashboard"], [data-today], списки my-feedback / recent-docs / pins, форма data-form="pin".
 * v0.10 «Пульс агенції» (лише PM/admin, обгортка [data-pulse] з data-crm-role="pm,admin"):
 *   лічильники [data-pulse-count="risk|overdue|handoffs|active"],
 *   data-list="pulse-risk" — проєкти під ризиком (поля name, stage, due; бейдж risk), посилання на картку;
 *   data-list="workload" — люди (поля name, role, projects, open, overdue), найзавантаженіші вгорі.
 * v0.12 (PM/admin): data-list="renewals" — підписки з продовженням у найближчі 30 днів (поля name, price, when; is-red ≤ 7 днів),
 *   обгортка [data-renewals] ховається, якщо нічого немає. Лічильник [data-pulse-count="reviews"] — дизайн на погодженні.
 * v0.17 Головна під роль (CRM.homeRole(): designer, art, developer, pm, sales, admin).
 *   Модуль сам додає картки (класи з Designer: card, card_header, card_title, list, list_row, badge, list_title, list_meta):
 *     [data-home="today"]    «Сьогодні» для всіх: нагадування, правки з терміном, хендоффи, погодження, відпустки, ліди, ClickUp;
 *                            форма data-form="reminder" (title, due_on), дії reminder-done, open-reminder;
 *     [data-home="tasks"]    «Мої задачі в ClickUp» — v0.24: вимкнено (немає в ORDER), код лишається на випадок повернення;
 *     [data-home="projects"] «Мої проєкти» (designer, art, developer);
 *     [data-home="reviews"]  «Чекають погодження» (art, admin);
 *     [data-home="leads"]    Sales: «Мої ліди» + модалка data-modal="lead" (форма data-form="lead"); PM/admin: «Ліди від Sales» (дії lead-take, lead-decline);
 *     [data-home="links"]    Sales: швидкі розділи з меню.
 *   v0.18: ліди Sales — етап і запуск проєкту, «Кейси (N)» → /cases?lead=, «Нагадати» (нагадування на завтра);
 *          PM/admin: у «Пульсі» картка [data-home="waits"] «Чекаємо від клієнта» (client_waits), у «Сьогодні» — очікування ≥ 3 дн.,
 *          у «Завантаженості» — відпустки найближчих 14 днів (RPC team_absences).
 *   Порядок блоків — ORDER нижче. Наявні блоки (пульс, баланс, правки й документи, закріплене) лише переставляються. */
CRM.module('dashboard', (root, { sb, user, render, onSubmit, modal, toast, badge, crumbs, time, date, name, can, action }) => {
  crumbs('Home');
  const STATUS = CRM.FEEDBACK_STATUS;
  const ROLE_HOME = CRM.homeRole();
  const todayStr = () => new Date().toLocaleDateString('sv'); // YYYY-MM-DD за місцевим часом
  const daysFrom = (d) => Math.round((new Date(`${String(d).slice(0, 10)}T00:00:00`) - new Date(new Date().toDateString())) / 864e5);
  const short = (d) => date(d, { day: 'numeric', month: 'short' });
  const whenText = (d) => {
    const n = daysFrom(d);
    if (n < 0) return { text: `overdue ${-n} d`, red: true };
    if (n === 0) return { text: 'today', red: false };
    if (n === 1) return { text: 'tomorrow', red: false };
    return { text: short(d), red: false };
  };

  const today = root.querySelector('[data-today]');
  if (today) {
    const t = new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
    today.textContent = t.charAt(0).toUpperCase() + t.slice(1);
  }

  // ---------- конструктор карток (ті самі класи, що в Designer) ----------
  const h = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
  function card(key, title, { link, linkText = 'View all', empty = 'Empty', row = 'a', fields = ['title', 'meta'] } = {}) {
    const box = h('section', 'card');
    box.dataset.home = key;
    const head = h('div', 'card_header');
    head.append(h('div', 'card_title', title));
    const tools = h('div', 'home_tools');
    if (link) { const a = h('a', 'button is-text is-small', linkText); a.href = link; tools.append(a); }
    head.append(tools);
    const list = h('div', 'list');
    list.dataset.list = `home-${key}`;
    const tpl = h(row, 'list_row');
    tpl.dataset.template = '';
    if (row === 'a') tpl.href = '#';
    fields.forEach((f) => {
      const el = h('span', f === 'title' ? 'list_title' : f === 'meta' ? 'list_meta' : 'badge');
      el.dataset.field = f;
      tpl.append(el);
    });
    const sk = h('div', 'list_row'); sk.dataset.skeleton = ''; sk.append(h('div', 'skeleton'));
    const em = h('div', 'empty_state'); em.dataset.empty = ''; em.append(h('div', 'text-size-small', empty));
    list.append(tpl, sk, em);
    box.append(head, list);
    return box;
  }
  const blocks = {
    pulse: root.querySelector('[data-pulse]'),
    balance: root.querySelector('[data-element="leave-balance"]')?.closest('section'),
    work: root.querySelector('[data-list="my-feedback"]')?.closest('.grid-2col'),
    pins: root.querySelector('[data-list="pins"]')?.closest('section'),
  };

  // Порядок блоків на Головній під роль. Блоки, яких немає в списку ролі, ховаються.
  // v0.24: задачі з ClickUp на Головній вимкнено (не дублюємо ClickUp) — блоку 'tasks' немає в жодній ролі,
  // тож Edge Function my-tasks не викликається і в «Сьогодні» немає рядків ClickUp. Баланс відпусток з ClickUp — без змін.
  const ORDER = {
    designer:  ['today', 'projects', 'work', 'pins', 'balance'],
    art:       ['today', 'projects', 'work', 'pins', 'balance'],
    developer: ['today', 'projects', 'work', 'pins', 'balance'],
    pm:        ['today', 'leads', 'pulse', 'work', 'pins', 'balance'],
    sales:     ['today', 'leads', 'pins', 'links', 'balance'],
    admin:     ['today', 'pulse', 'leads', 'pins', 'work', 'balance'],
  };
  const order = ORDER[ROLE_HOME] || (can('staff') ? ORDER.designer : ['work', 'pins']);
  const make = {
    today: () => card('today', 'Today', { empty: 'All clear for today', fields: ['kind', 'title', 'meta'] }),
    tasks: () => card('tasks', 'My ClickUp tasks', { empty: 'You have no open tasks', fields: ['status', 'title', 'list', 'meta'] }),
    projects: () => card('projects', 'My projects', { link: '/projects', empty: 'You haven\'t been added to any active project yet', fields: ['title', 'meta'] }),
    reviews: () => card('reviews', 'Awaiting review', { link: '/reviews', empty: 'Everything approved', fields: ['title', 'project', 'meta'] }),
    leads: () => card('leads', ROLE_HOME === 'sales' ? 'My leads' : 'Leads from Sales', {
      empty: ROLE_HOME === 'sales' ? 'Hand your first client to a PM — you\'ll see here who took it' : 'No new leads',
      fields: ['status', 'title', 'meta'], row: ROLE_HOME === 'sales' ? 'a' : 'div',
    }),
    links: () => card('links', 'Quick sections', { empty: '—', fields: ['title', 'meta'] }),
  };
  const anchor = root.querySelector(':scope > [data-modal]');
  const header = root.querySelector('.page_header');
  Object.entries(blocks).forEach(([k, el]) => { if (el && !order.includes(k)) el.hidden = true; });
  let prev = header;
  order.forEach((k) => {
    let el = blocks[k];
    if (!el && make[k] && can('staff')) el = blocks[k] = make[k]();
    if (!el) return;
    if (k === 'pulse' && !can('pm,admin')) return;
    if (prev && prev.parentNode === root) prev.after(el); else root.insertBefore(el, anchor);
    prev = el;
  });
  root.dataset.homeRole = ROLE_HOME || '';

  // ---------- Сьогодні ----------
  // Кожне джерело повертає рядки { kind: [текст, колір], title, meta, red, href, rid, sort }; помилка одного не ламає інші.
  const todayRows = {};
  function drawToday() {
    const list = root.querySelector('[data-list="home-today"]');
    if (!list) return;
    const rows = Object.values(todayRows).flat().sort((a, b) => a.sort - b.sort);
    render(list, rows.slice(0, 12).map((r) => ({ ...r, pair: r.kind, kind: r.kind[0] })), (el, r) => {
      badge(el.querySelector('[data-field="kind"]'), 'k', { k: r.pair });
      el.querySelector('[data-field="meta"]')?.classList.toggle('is-red', !!r.red);
      if (r.href) {
        el.href = r.href;
        if (/^https?:/i.test(r.href)) { el.target = '_blank'; el.rel = 'noopener'; }
      } else el.removeAttribute('href');
    });
    const more = rows.length - 12;
    const tail = root.querySelector('[data-home="today"] [data-today-more]');
    if (tail) tail.textContent = more > 0 ? `+ ${more}` : '';
  }
  const put = (key, rows) => { todayRows[key] = rows; drawToday(); };
  const sortKey = (d) => (d ? daysFrom(d) : 99);

  // v0.25: особисті нагадування прибрано (не дублюємо ClickUp). Таблиця reminders у базі лишається, CRM її не читає.
  const todayBox = root.querySelector('[data-home="today"]');
  if (todayBox) {
    const more = h('span', 'list_meta', '');
    more.dataset.todayMore = '';
    todayBox.querySelector('.home_tools').append(more);
  }

  async function loadTodayWork() {
    const to = new Date(Date.now() + 2 * 864e5).toLocaleDateString('sv');
    // правки на мені з терміном до післязавтра
    const fb = sb.from('feedback').select('id, title, due_date, project:projects(name)')
      .neq('status', 'resolved').eq('assignee_id', user.id).not('due_date', 'is', null).lte('due_date', to).limit(10)
      .then(({ data, error }) => {
        if (error) return console.error(error);
        put('feedback', data.map((f) => {
          const w = whenText(f.due_date);
          return { kind: ['Feedback', 'is-blue'], title: f.title, meta: [f.project?.name, w.text].filter(Boolean).join(' · '), red: w.red, href: `/feedback-item?id=${f.id}`, sort: sortKey(f.due_date) };
        }));
      });
    // хендоффи: розробнику — передані йому; дизайнеру — повернуті
    const ho = sb.from('handoffs').select('id, status, project_id, designer_id, developer_id, project:projects(name)')
      .or(`and(status.eq.submitted,developer_id.eq.${user.id}),and(status.eq.returned,designer_id.eq.${user.id})`)
      .then(({ data, error }) => {
        if (error) return console.error(error);
        put('handoffs', data.map((x) => ({
          kind: ['Handoff', x.status === 'returned' ? 'is-red' : 'is-green'],
          title: x.status === 'returned' ? `Returned with questions: ${x.project?.name || ''}` : `Approve mockup: ${x.project?.name || ''}`,
          meta: '', href: `/project?id=${x.project_id}#handoff`, sort: 0,
        })));
      });
    // мої проєкти (v0.25: без етапів і дат — проєкт тут лише папка для правок)
    const st = sb.from('project_members').select('project:projects(id, name, client, status)').eq('user_id', user.id)
      .then(({ data, error }) => {
        if (error) return console.error(error);
        drawProjects((data || []).map((m) => m.project).filter(Boolean));
      });
    // погодження дизайну — арт-директору й admin (лише лічильник)
    // v0.26: розділ «Погодження» прибрано — рядка в «Сьогодні» теж немає
    const rv = false
      ? sb.from('design_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending').then(({ count }) => {
        put('reviews', count ? [{ kind: ['Review', 'is-yellow'], title: `Design awaiting review: ${count}`, meta: '', href: '/reviews', sort: 1 }] : []);
      }) : null;
    // відпустки — тому, хто погоджує
    const lv = CRM.profile?.is_leave_approver || can('admin')
      ? sb.from('leave_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending').neq('user_id', user.id).then(({ count }) => {
        put('leave', count ? [{ kind: ['Leave', 'is-green'], title: `Leave requests: ${count}`, meta: '', href: '/leave#approvals', sort: 1 }] : []);
      }) : null;
    // v0.32: PM/admin бачать, хто чекає на роль і на доступ (дзвіночок вимкнено — інакше людина й запит висять)
    const mgr = can('admin,pm');
    const rl = mgr
      ? sb.from('profiles').select('id, full_name, email', { count: 'exact' }).eq('role', 'pending').order('created_at').limit(3)
        .then(({ data, count, error }) => {
          if (error) return console.error(error);
          const n = count ?? data.length;
          put('roles', n ? [{
            kind: ['Team', 'is-yellow'],
            title: n === 1 ? `Waiting for a role: ${name(data[0])}` : `${n} people waiting for a role`,
            meta: n > 1 ? data.map(name).join(', ') + (n > data.length ? '…' : '') : 'Assign it in Admin',
            href: '/admin', sort: -1,
          }] : []);
        }) : null;
    const ar = mgr
      ? sb.from('access_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending')
        .then(({ count, error }) => {
          if (error) return console.error(error);
          put('access', count ? [{ kind: ['Access', 'is-yellow'], title: `Access requests: ${count}`, meta: 'Waiting for approval', href: '/access#requests', sort: -1 }] : []);
        }) : null;
    await Promise.all([fb, ho, st, rv, lv, rl, ar]);
  }

  // ---------- Мої проєкти ----------
  function drawProjects(mine) {
    const list = root.querySelector('[data-list="home-projects"]');
    if (!list) return;
    const rows = mine.filter((p) => p.status === 'active').sort((a, b) => a.name.localeCompare(b.name));
    render(list, rows.slice(0, 6).map((p) => ({ ...p, title: p.name, meta: p.client || '' })), (el, p) => {
      el.href = `/project?id=${p.id}`;
    });
  }

  // ---------- Чекають погодження ----------
  async function loadReviews() {
    const list = root.querySelector('[data-list="home-reviews"]');
    if (!list) return;
    const { data, error } = await sb.from('design_reviews').select('id, title, version, created_at, project:projects(name)')
      .eq('status', 'pending').order('created_at').limit(6);
    if (error) return console.error(error);
    render(list, data.map((r) => ({
      ...r, title: r.version > 1 ? `${r.title} · v${r.version}` : r.title, project: r.project?.name || '', meta: time(r.created_at),
    })), (el, r) => {
      el.href = `/reviews?id=${r.id}`;
      el.querySelector('[data-field="project"]').className = 'list_meta';
    });
  }

  // ---------- Мої задачі в ClickUp ----------
  async function loadTasks() {
    const box = root.querySelector('[data-home="tasks"]');
    if (!box) return;
    const list = box.querySelector('[data-list="home-tasks"]');
    const empty = list.querySelector('[data-empty] .text-size-small');
    let res;
    try {
      res = await sb.functions.invoke('my-tasks', { body: {} });
    } catch (e) { res = { error: e }; }
    if (res.error || !res.data) {
      console.warn('[CRM] my-tasks', res.error);
      empty.textContent = 'Couldn\'t fetch tasks from ClickUp. Try later.';
      return render(list, []);
    }
    if (!res.data.matched) {
      empty.textContent = 'Couldn\'t find you in ClickUp by email. Ask an admin to set your ClickUp email in your profile.';
      return render(list, []);
    }
    const tasks = res.data.tasks.map((t) => ({ ...t, url: /^https:\/\/app\.clickup\.com\//.test(t.url || '') ? t.url : 'https://app.clickup.com/' })).sort((a, b) => (a.due ? daysFrom(a.due) : 999) - (b.due ? daysFrom(b.due) : 999));
    render(list, tasks.slice(0, 8).map((t) => {
      const w = t.due ? whenText(t.due) : null;
      return { ...t, title: t.name, list: t.list, meta: w ? w.text : '', red: w?.red };
    }), (el, t) => {
      el.href = /^https:\/\/app\.clickup\.com\//.test(t.url || '') ? t.url : '#';
      el.target = '_blank'; el.rel = 'noopener';
      el.querySelector('[data-field="list"]').className = 'list_meta';
      el.querySelector('[data-field="meta"]')?.classList.toggle('is-red', !!t.red);
    });
    const more = h('a', 'button is-text is-small', 'Open ClickUp');
    more.href = 'https://app.clickup.com/'; more.target = '_blank'; more.rel = 'noopener';
    const tools = box.querySelector('.home_tools');
    if (!tools.children.length) tools.append(more);
    // задачі з терміном сьогодні/прострочені — ще й у «Сьогодні»
    put('clickup', tasks.filter((t) => t.due && daysFrom(t.due) <= 0).slice(0, 5).map((t) => {
      const w = whenText(t.due);
      return { kind: ['ClickUp', ''], title: t.name, meta: w.text, red: w.red, href: t.url, sort: daysFrom(t.due) };
    }));
  }

  // ---------- Ліди (Sales ↔ PM) ----------
  const LEAD = { new: ['New', 'is-blue'], taken: ['In progress', 'is-green'], done: ['Launched', 'is-green'], declined: ['Declined', ''] };
  function leadModal() {
    if (document.querySelector('[data-modal="lead"]')) return;
    const w = h('div', 'modal_wrapper');
    w.dataset.modal = 'lead';
    w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-label', 'Hand lead to PM');
    w.innerHTML = '<div class="modal"><form class="modal_form" data-form="lead">'
      + '<div class="modal_header"><div class="card_title">Hand lead to PM</div><a href="#" class="icon_button" data-action="close" aria-label="Close">×</a></div>'
      + '<div class="modal_body">'
      + '<div class="form_field"><label class="field-label" for="lead-title">What we do</label><input class="form-input" id="lead-title" name="title" maxlength="160" required placeholder="Webflow site for a yoga studio"></div>'
      + '<div class="form_field"><label class="field-label" for="lead-client">Client</label><input class="form-input" id="lead-client" name="client" maxlength="160" placeholder="Company, contact person"></div>'
      + '<div class="form_field"><label class="field-label" for="lead-brief">Brief</label><textarea class="form-input" id="lead-brief" name="brief" rows="4" maxlength="5000" placeholder="What the client wants, scope, references, notes"></textarea></div>'
      + '<div class="grid-2col"><div class="form_field"><label class="field-label" for="lead-budget">Budget</label><input class="form-input" id="lead-budget" name="budget" maxlength="120" placeholder="$5–7k"></div>'
      + '<div class="form_field"><label class="field-label" for="lead-deadline">Target launch</label><input class="form-input" id="lead-deadline" name="deadline" type="date"></div></div>'
      + '<div class="form_field"><label class="field-label" for="lead-links">Links</label><input class="form-input" id="lead-links" name="links" maxlength="2000" placeholder="Pipedrive, correspondence, brief in Google Docs"></div>'
      + '</div><div class="modal_footer"><a href="#" class="button is-text is-small" data-action="close">Cancel</a><button class="button is-small" type="submit">Hand over</button></div>'
      + '</form></div>';
    root.append(w);
  }
  async function loadLeads() {
    const box = root.querySelector('[data-home="leads"]');
    const isSales = ROLE_HOME === 'sales';
    if (isSales && box && !box.querySelector('[data-action="open:lead"]')) {
      leadModal();
      const add = h('a', 'button is-small', '+ Hand to PM');
      add.href = '#'; add.dataset.action = 'open:lead';
      box.querySelector('.home_tools').append(add);
    }
    let q = sb.from('leads').select('id, title, client, budget, brief, status, project_id, note, case_ids, created_at, project:projects(status)').order('created_at', { ascending: false });
    q = isSales ? q.eq('created_by', user.id).limit(8) : q.eq('status', 'new').limit(10);
    const { data, error } = await q;
    if (error) return console.error(error);
    if (!isSales) {
      put('leads', data.length ? [{ kind: ['Lead', 'is-blue'], title: `New leads from Sales: ${data.length}`, meta: '', href: '#leads', sort: 1 }] : []);
      if (box) box.hidden = !data.length;
    }
    if (!box) return;
    box.id = 'leads';
    // воронка для Sales: новий → у роботі → запущено (v0.25: без етапу й дати запуску проєкту)
    const funnel = (l) => (l.status === 'taken' && l.project?.status === 'done' ? ['done', ''] : null);
    render(box.querySelector('[data-list="home-leads"]'), data.map((l) => {
      const f = isSales ? funnel(l) : null;
      const cases = !isSales && l.case_ids?.length ? `cases in selection: ${l.case_ids.length}` : '';
      return {
        ...l, status: f?.[0] === 'done' ? 'done' : l.status,
        meta: [l.client, f?.[1], l.budget, isSales ? (l.status === 'new' ? time(l.created_at) : l.note) : (l.brief || '').slice(0, 90), cases].filter(Boolean).join(' · '),
      };
    }), (el, l) => {
      badge(el.querySelector('[data-field="status"]'), l.status, LEAD);
      el.dataset.id = l.id;
      if (isSales) {
        if (l.project_id) el.href = `/project?id=${l.project_id}`; else el.removeAttribute('href');
        const acts = h('span', 'home_row-actions');
        if (l.status === 'new') {
          const c = h('a', 'button is-text is-small', l.case_ids?.length ? `Cases (${l.case_ids.length})` : 'Pick cases');
          c.href = `/cases?lead=${l.id}#cases`;
          c.addEventListener('click', (e) => e.stopPropagation());
          acts.append(c);
        }
        if (acts.children.length) el.append(acts);
        return;
      }
      const take = h('button', 'button is-small', 'Take'); take.type = 'button'; take.dataset.action = 'lead-take';
      const no = h('button', 'button is-text is-small', 'Decline'); no.type = 'button'; no.dataset.action = 'lead-decline';
      const acts = h('span', 'home_row-actions'); acts.append(no, take);
      el.append(acts);
    });
    if (location.hash === '#leads' && !box.hidden) requestAnimationFrame(() => box.scrollIntoView({ block: 'start' }));
  }
  onSubmit('lead', async (d, form) => {
    const title = (d.title || '').trim();
    if (!title) return toast('Enter what we do');
    const t = (k) => (d[k] || '').trim() || null;
    const { error } = await sb.from('leads').insert({
      title, client: t('client'), brief: t('brief'), budget: t('budget'), links: t('links'),
      deadline: /^\d{4}-\d{2}-\d{2}$/.test(d.deadline || '') ? d.deadline : null,
    });
    if (error) throw error;
    form.reset();
    modal.close();
    toast('Handed to PM');
    loadLeads();
  });
  async function decideLead(el, take) {
    const id = el.closest('[data-id]')?.dataset.id;
    if (!id) return;
    let reason = null;
    if (!take) {
      reason = prompt('Why are we declining? Sales will see the comment.');
      if (reason === null) return;
    }
    el.disabled = true;
    const { data, error } = await sb.rpc('lead_decide', { lead: id, take, reason });
    if (error) { el.disabled = false; return CRM.fail(error); }
    if (take && data) location.href = `/project?id=${data}`;
    else { toast('Lead declined'); loadLeads(); }
  }
  action('lead-take', (el) => decideLead(el, true));
  action('lead-decline', (el) => decideLead(el, false));

  // ---------- Швидкі розділи (Sales) ----------
  function drawLinks() {
    const list = root.querySelector('[data-list="home-links"]');
    if (!list) return;
    const HINT = { '/projects': 'projects from your leads', '/cases': 'cases by format and domain', '/showcase': 'the studio\'s latest work', '/access': 'services and passwords', '/docs': 'templates, replies, processes', '/leave': 'leave and sick days' };
    const rows = [...document.querySelectorAll('[data-nav]')]
      .map((a) => ({ title: a.textContent.trim(), url: a.getAttribute('href') }))
      .filter((r) => r.url && r.url !== '/app' && HINT[r.url]);
    render(list, rows.map((r) => ({ ...r, meta: HINT[r.url] })), (el, r) => { el.href = r.url; });
  }

  // Мої відкриті правки: я автор або виконавець
  async function loadFeedback() {
    const { data, error } = await sb.from('feedback')
      .select('id, title, status, project:projects(name)')
      .neq('status', 'resolved')
      .or(`author_id.eq.${user.id},assignee_id.eq.${user.id}`)
      .order('created_at', { ascending: false })
      .limit(5);
    if (error) return console.error(error);
    render('my-feedback', data.map((f) => ({ ...f, project: f.project?.name || '' })), (el, f) => {
      el.href = `/feedback-item?id=${f.id}`;
      badge(el.querySelector('[data-field="status"]'), f.status, STATUS);
    });
  }

  // Нещодавно змінені документи бази знань
  // v0.32: спершу прибираємо свої порожні документи; поле дати в шаблоні — updated (раніше передавали meta, і лишалось «yesterday»)
  (CRM.sweepBlankDocs ? CRM.sweepBlankDocs() : Promise.resolve())
    .then(() => sb.from('docs').select('id, title, icon, updated_at, notion_id').order('updated_at', { ascending: false }).limit(9))
    .then(({ data, error }) => {
      if (error) return console.error(error);
      data = data.filter((d) => !String(d.notion_id || '').startsWith('group:')).slice(0, 5); // групи — не документи
      render('recent-docs', data.map((d) => ({ ...d, icon: d.icon || '', updated: time(d.updated_at), meta: time(d.updated_at) })),
        (el, d) => { el.href = `/doc?id=${d.id}`; });
    });

  // ---------- Швидкий доступ (v0.16) ----------
  // Закріплене — сторінки CRM (проєкт, документ, правка, розділ…) або зовнішні посилання. Дані й кеш — у ядрі (CRM.pins).
  // Картка: підпис = тип сторінки або домен; × у кутку прибирає (раніше — лише ПКМ).
  function renderPins(data) {
    render('pins', data.map((p) => ({ ...p, host: CRM.pinLabel(p.url) })), (el, p) => {
      el.href = p.url;
      el.dataset.id = p.id;
      if (/^https?:/i.test(p.url)) { el.target = '_blank'; el.rel = 'noopener'; }
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'pin_remove';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove “${p.title}” from quick access`);
      x.title = 'Remove';
      x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); CRM.unpin(p.id); });
      el.append(x);
    });
  }
  document.addEventListener('crm:pins', (e) => renderPins(e.detail));
  const loadPins = () => CRM.pins().then(renderPins);

  // Модалка «Закріпити»: пошук по сторінках CRM угорі; вибір підставляє назву й адресу. Можна й просто вставити посилання.
  const pinForm = document.querySelector('[data-form="pin"]');
  if (pinForm && !pinForm.querySelector('[data-pin-search]')) {
    const body = pinForm.querySelector('.modal_body') || pinForm;
    const titleIn = pinForm.querySelector('[name="title"]');
    const urlIn = pinForm.querySelector('[name="url"]');
    if (urlIn) { urlIn.type = 'text'; urlIn.placeholder = 'https://… or a CRM page'; urlIn.autocomplete = 'off'; }
    const head = pinForm.closest('[data-modal]')?.querySelector('.card_title');
    if (head) head.textContent = 'Add to quick access';
    const field = document.createElement('div');
    field.className = 'form_field';
    field.innerHTML = '<label class="field-label" for="pin-search">CRM page</label>'
      + '<input class="form-input" id="pin-search" type="search" autocomplete="off" data-pin-search placeholder="Project, document, feedback, section…">'
      + '<div class="pin_results" data-pin-results role="listbox" aria-label="CRM pages"></div>'
      + '<div class="pin_or">or paste a link</div>';
    body.prepend(field);
    const search = field.querySelector('[data-pin-search]');
    const box = field.querySelector('[data-pin-results]');
    let auto = '';      // назва, яку підставили ми (якщо людина її не правила — замінюємо при новому виборі)
    let timer = null;
    let token = 0;
    const choose = (r) => {
      if (titleIn && (!titleIn.value.trim() || titleIn.value === auto)) titleIn.value = auto = r.title;
      if (urlIn) urlIn.value = r.url;
      box.querySelectorAll('.pin_option').forEach((o) => o.classList.toggle('is-active', o.dataset.url === r.url));
    };
    const show = async () => {
      const my = ++token;
      const pinned = new Set((await CRM.pins()).map((p) => p.url));
      const rows = (await CRM.searchPages(search.value)).filter((r) => !pinned.has(r.url)).slice(0, 7);
      if (my !== token) return; // поки чекали, запит змінився
      box.replaceChildren(...rows.map((r) => {
        const o = document.createElement('button');
        o.type = 'button';
        o.className = 'pin_option';
        o.dataset.url = r.url;
        o.setAttribute('role', 'option');
        o.innerHTML = '<span class="pin_option-title"></span><span class="pin_option-type"></span>';
        o.firstChild.textContent = r.title;
        o.lastChild.textContent = r.type;
        o.addEventListener('click', () => choose(r));
        return o;
      }));
      if (!rows.length) box.innerHTML = '<div class="pin_option-empty">Nothing found — paste a link below</div>';
    };
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(show, 200); });
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault(); // Enter у пошуку — вибрати перший варіант, а не надіслати форму
      box.querySelector('.pin_option')?.click();
    });
    // відкрили модалку — свіжий список розділів, фокус у пошуку
    document.addEventListener('click', (e) => {
      if (!e.target.closest('[data-action="open:pin"]')) return;
      search.value = ''; auto = '';
      show();
      setTimeout(() => search.focus(), 50);
    });
  }

  onSubmit('pin', async (data, form) => {
    await CRM.pin(data.title, data.url);
    form.reset();
    form.querySelectorAll('.pin_option.is-active').forEach((o) => o.classList.remove('is-active'));
    modal.close();
  });

  // ---------- Пульс агенції (PM/admin) ----------
  async function loadPulse() {
    if (!can('pm,admin') || !root.querySelector('[data-pulse]')) return;
    // v0.25: «Під ризиком», «Проєкти під ризиком» і «Завантаженість команди» прибрано (планування — у ClickUp)
    const [pr, fb, ho] = await Promise.all([
      sb.from('projects').select('id, name, status').eq('status', 'active'),
      sb.from('feedback').select('id, due_date').neq('status', 'resolved'),
      sb.from('handoffs').select('id, status, submitted_at').eq('status', 'submitted'),
    ]);
    const err = [pr, fb, ho].find((r) => r.error);
    if (err) return console.error(err.error);
    const active = pr.data;
    const overdue = fb.data.filter((f) => f.due_date && f.due_date < todayStr());
    const stuck = ho.data.filter((h) => h.submitted_at && Date.now() - new Date(h.submitted_at) > 2 * 864e5);
    const counts = { overdue: overdue.length, handoffs: stuck.length, active: active.length };
    root.querySelectorAll('[data-pulse-count]').forEach((el) => { el.textContent = counts[el.dataset.pulseCount] ?? '0'; });
    loadRenewals();
    loadWaits(active);
  }

  // ---------- Чекаємо від клієнта (PM/admin) ----------
  async function loadWaits(active) {
    const pulse = root.querySelector('[data-pulse]');
    if (!pulse) return;
    const { data, error } = await sb.from('client_waits').select('id, what, since, project_id, project:projects(name, status)')
      .is('resolved_at', null).order('since');
    if (error) return console.warn('[CRM] client_waits', error.message);
    const rows = data.filter((w) => w.project?.status !== 'done').map((w) => ({ ...w, days: -daysFrom(w.since) }));
    let box = pulse.querySelector('[data-home="waits"]');
    if (!box) {
      box = card('waits', 'Waiting on the client', { empty: 'Nothing to wait for — it\'s all on us', fields: ['title', 'project', 'meta'] });
      (pulse.querySelector('[data-renewals]') || null) ? pulse.querySelector('[data-renewals]').before(box) : pulse.append(box);
    }
    render(box.querySelector('[data-list="home-waits"]'), rows.slice(0, 8).map((w) => ({
      ...w, title: w.what, project: w.project?.name || '', meta: w.days > 0 ? `${w.days} d` : 'since today',
    })), (el, w) => {
      el.href = `/project?id=${w.project_id}#waits`;
      el.querySelector('[data-field="project"]').className = 'list_meta';
      el.querySelector('[data-field="meta"]').classList.toggle('is-red', w.days >= 5);
    });
    const long = rows.filter((w) => w.days >= 3);
    put('waits', long.length ? [{ kind: ['Client', 'is-yellow'], title: `Waiting on the client ≥ 3 d: ${long.length}`, meta: `longest ${long[0].days} d`, href: '#waits-card', sort: 1 }] : []);
    box.id = 'waits-card';
  }

  // ---------- Скоро продовження підписок (PM/admin) ----------
  async function loadRenewals() {
    const box = root.querySelector('[data-renewals]');
    if (!box) return;
    const from = new Date().toLocaleDateString('sv');
    const to = new Date(Date.now() + 30 * 864e5).toLocaleDateString('sv');
    const { data, error } = await sb.from('access_items').select('id, name, price, currency, period, renews_on')
      .gte('renews_on', from).lte('renews_on', to).order('renews_on');
    if (error) return console.error(error);
    box.hidden = !data.length;
    const PER = { month: ' / mo', year: ' / yr' };
    render('renewals', data.map((i) => ({
      ...i,
      price: i.price != null ? `${Number(i.price).toLocaleString('en-US')} ${i.currency}${PER[i.period] || ''}` : '',
      when: date(i.renews_on, { day: 'numeric', month: 'short' }),
    })), (el, i) => {
      if (el.tagName === 'A') el.href = `/access?id=${i.id}`;
      const days = Math.ceil((new Date(`${i.renews_on}T00:00:00`) - new Date(new Date().toDateString())) / 864e5);
      el.querySelector('[data-field="when"]')?.classList.toggle('is-red', days <= 7);
    });
  }

  loadFeedback();
  loadPins();
  loadPulse();
  if (can('staff')) {
    loadTodayWork();
    if (root.querySelector('[data-home="reviews"]')) loadReviews();
    if (root.querySelector('[data-home="leads"]') || can('pm,admin')) loadLeads();
    if (root.querySelector('[data-home="tasks"]')) loadTasks();
    drawLinks();
  }
});
