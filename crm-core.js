/* =====================================================================
 * Gapsy CRM · crm-core.js v0.36.1
 * Репо: GapsyStudio/gapsy-crm (приватне, вихідний код) → роздається з публічного GapsyStudio/gapsy-crm-dist через jsDelivr (файли в корені, модулі в modules/).
 * Конфіг: window.CRM_CONFIG у Site Settings → Head (там же CSS станів і теми).
 *
 * Що робить ядро:
 *  - сесія, профіль, ролі, guard сторінок (data-crm-guard), вхід / вихід;
 *  - UI за роллю (data-crm-role) і дані користувача (data-crm-user, data-crm-avatar);
 *  - оболонка: активний пункт меню (data-nav), хлібні крихти (data-crm-crumbs),
 *    модалки (data-modal + data-action="open:<key>" / "close"), таби (data-tabs/data-tab),
 *    тема (data-action="toggle-theme", data-theme-switch), toast-и, пошук Cmd+K,
 *    сповіщення з realtime; v0.16 закріплене (сторінки CRM і посилання) + зірочка «Закріпити сторінку»;
 *    v0.17 роль sales (входить у staff), модуль cases (кейс-бібліотека Sales), CRM.homeRole() — під яку роль будувати Головну;
 *    v0.20 меню: групи згортаються (стан у localStorage 'crm-nav-closed'), «Моя робота» злита з Головною, Онбординг ховається через 30 днів;
 *  - хелпери для модулів: CRM.render, CRM.fill, CRM.badge, CRM.onSubmit, CRM.action,
 *    CRM.dropzone, CRM.upload, CRM.signedUrls, CRM.options, CRM.time.
 *
 * Безпека: це лише UI. Дані захищає RLS у Supabase.
 * ===================================================================== */
(() => {
  const cfg = window.CRM_CONFIG;
  const html = document.documentElement;
  if (!cfg || !window.supabase) {
    html.classList.remove('crm-loading');
    return console.error('[CRM] Missing CRM_CONFIG or supabase-js');
  }

  // Модулі в репо (modules/<name>.js). Новий модуль → додати назву сюди.
  const MODULES = ['dashboard', 'docs', 'doc', 'my-work', 'projects', 'project', 'moodboard', 'references', 'fonts', 'access', 'snippets', 'snippet', 'showcase', 'cases', 'feedback', 'feedback-item', 'reviews', 'leave-balance', 'leave', 'onboarding', 'admin', 'profile'];
  const STAFF = ['designer', 'developer', 'pm', 'sales', 'admin']; // v0.17: + sales
  const TEXT = {
    invalid: 'Incorrect email or password',
    failed: 'Could not sign in. Try again',
    error: 'Something went wrong. Try again',
    saved: 'Saved',
    ...cfg.text,
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey);
  const registry = {};
  const actions = {};
  const forms = {};

  const CRM = (window.CRM = {
    sb, $, $$, TEXT,
    user: null,
    profile: null,
    role: null,
    module(name, init) { registry[name] = init; },
    can(rule) {
      const r = CRM.role;
      if (!r) return false;
      const list = String(rule).split(',').map((s) => s.trim());
      // v0.15: новачок (pending) має доступ лише туди, де правило явно містить 'pending' (онбординг, документи «Старту»)
      if (r === 'pending') return list.includes('pending');
      return list.includes('auth') || list.includes(r) || (list.includes('staff') && STAFF.includes(r));
    },
    param: (k) => new URLSearchParams(location.search).get(k),
    /** v0.17: роль для Головної — art (арт-директор), designer, developer, pm, sales, admin (CEO). */
    homeRole() {
      if (CRM.role === 'designer' && CRM.profile?.is_art_director) return 'art';
      return CRM.role;
    },
  });

  // ===================================================================
  // ХЕЛПЕРИ ДЛЯ МОДУЛІВ
  // ===================================================================

  /** Підставляє дані в елемент: data-field (текст), data-field-src (img), data-field-href (a). */
  CRM.fill = (root, row) => {
    const each = (attr, fn) => {
      if (root.hasAttribute(attr)) fn(root, root.getAttribute(attr));
      root.querySelectorAll(`[${attr}]`).forEach((el) => fn(el, el.getAttribute(attr)));
    };
    each('data-field', (el, k) => { if (k in row) el.textContent = row[k] ?? ''; });
    each('data-field-src', (el, k) => { if (row[k]) el.src = row[k]; else el.removeAttribute('srcset'); });
    each('data-field-href', (el, k) => { if (row[k]) el.href = row[k]; });
    each('data-field-bg', (el, k) => {
      if (!row[k]) return;
      Object.assign(el.style, { backgroundImage: `url("${row[k]}")`, backgroundSize: 'cover', backgroundPosition: 'center' });
    });
  };

  /**
   * Рендер списку за шаблоном [data-template] усередині [data-list="key"].
   * fill(el, row) — додаткове заповнення. Ставить data-state = ready | empty.
   */
  CRM.render = (key, rows, fill) => {
    const list = typeof key === 'string' ? $(`[data-list="${key}"]`) : key;
    if (!list) return [];
    const tpl = list.querySelector(':scope > [data-template]:not([data-template="children"])');
    list.querySelectorAll(':scope > [data-rendered]').forEach((n) => n.remove());
    if (!tpl) return [];
    const anchor = list.querySelector(':scope > [data-empty]');
    const out = rows.map((row) => {
      const el = tpl.cloneNode(true);
      el.removeAttribute('data-template');
      el.setAttribute('data-rendered', '');
      CRM.fill(el, row);
      fill && fill(el, row);
      list.insertBefore(el, anchor);
      return el;
    });
    list.dataset.state = rows.length ? 'ready' : 'empty';
    return out;
  };

  /**
   * Дерево документів у [data-list="docs-tree"]: шаблон посилання [data-template] і контейнер дітей [data-template="children"].
   * rows: [{ id, parent_id, title, icon, sort }]. Розгорнута лише гілка до активного документа.
   */
  CRM.docsTree = (rows, activeId, rootId = null) => {
    const list = $('[data-list="docs-tree"]');
    if (!list) return;
    const linkTpl = list.querySelector(':scope > [data-template]:not([data-template="children"])');
    const kidsTpl = list.querySelector(':scope > [data-template="children"]');
    list.querySelectorAll(':scope > [data-rendered]').forEach((n) => n.remove());
    if (!linkTpl) return;
    const byParent = {};
    rows.forEach((r) => (byParent[r.parent_id || 'root'] ||= []).push(r));
    Object.values(byParent).forEach((a) => a.sort((x, y) => x.sort - y.sort || x.title.localeCompare(y.title)));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    const open = new Set();
    for (let d = byId[activeId]; d; d = byId[d.parent_id]) open.add(d.id);
    const anchor = list.querySelector(':scope > [data-skeleton], :scope > [data-empty]');
    const draw = (parentKey, into, before) => {
      (byParent[parentKey] || []).forEach((d) => {
        const a = linkTpl.cloneNode(true);
        a.removeAttribute('data-template');
        a.setAttribute('data-rendered', '');
        CRM.fill(a, { title: d.title, icon: d.icon || '' });
        a.href = `/doc?id=${d.id}`;
        if (d.id === activeId) { a.classList.add('is-active'); a.setAttribute('aria-current', 'page'); }
        into.insertBefore(a, before);
        if (open.has(d.id) && byParent[d.id] && kidsTpl) {
          const box = kidsTpl.cloneNode(false);
          box.removeAttribute('data-template');
          box.setAttribute('data-rendered', '');
          into.insertBefore(box, before);
          draw(d.id, box, null);
        }
      });
    };
    draw(rootId || 'root', list, anchor);
    list.dataset.state = rows.length ? 'ready' : 'empty';
  };

  /** Бейдж статусу: map = { value: [текст, 'is-blue'] }. */
  const BADGE_COMBOS = ['is-blue', 'is-yellow', 'is-green', 'is-red'];
  CRM.badge = (el, value, map) => {
    if (!el) return;
    const [label, combo] = map[value] || [value, ''];
    el.textContent = label;
    el.classList.remove(...BADGE_COMBOS);
    if (combo) el.classList.add(combo);
  };

  /** Відносний час українською: «5 хв тому», «вчора». */
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  CRM.time = (iso) => {
    if (!iso) return '—';
    const s = (new Date(iso) - Date.now()) / 1000;
    const steps = [[60, 'second'], [3600, 'minute', 60], [86400, 'hour', 3600], [604800, 'day', 86400]];
    if (Math.abs(s) < 60) return 'just now';
    for (const [lim, unit, div] of steps.slice(1)) {
      if (Math.abs(s) < lim) return rtf.format(Math.round(s / div), unit);
    }
    return new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
  };
  // 'YYYY-MM-DD' (колонка date) читаємо як місцеву дату, інакше в США вона з'їжджає на день назад
  CRM.date = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) =>
    iso ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00` : iso).toLocaleDateString('en-US', opts) : '—';
  CRM.name = (p) => (p && (p.full_name || p.email)) || '—';

  // v0.32: порожній документ — назва за замовчуванням і жодного тексту (кнопки «+ Document» / «+ Page» створюють запис одразу)
  const BLANK_DOC_TITLES = ['', 'new page', 'нова сторінка', 'untitled'];
  CRM.isBlankDoc = (d) => {
    if (!d || d.icon) return false;
    if (!BLANK_DOC_TITLES.includes(String(d.title || '').trim().toLowerCase())) return false;
    const blocks = d.content?.blocks || [];
    return blocks.every((b) => b.type === 'paragraph' && !String(b.data?.text || '').replace(/<[^>]*>|&nbsp;/g, '').trim());
  };
  /** Прибирає СВОЇ порожні документи, старші за 10 хв і без вкладених (лишились після закритої вкладки чи збою). Повертає id видалених. */
  CRM.sweepBlankDocs = async () => {
    const me = CRM.user?.id;
    if (!me) return [];
    try {
      const old = new Date(Date.now() - 10 * 60e3).toISOString();
      const { data, error } = await CRM.sb.from('docs').select('id, title, icon, content')
        .in('title', ['New page', 'Нова сторінка', 'Untitled']).lt('updated_at', old)
        .or(`owner_id.eq.${me},updated_by.eq.${me}`);
      if (error) return [];
      const ids = (data || []).filter(CRM.isBlankDoc).map((d) => d.id);
      if (!ids.length) return [];
      const { data: kids } = await CRM.sb.from('docs').select('parent_id').in('parent_id', ids);
      const busy = new Set((kids || []).map((k) => k.parent_id));
      const del = ids.filter((x) => !busy.has(x));
      if (!del.length) return [];
      const { data: gone } = await CRM.sb.from('docs').delete().in('id', del).select('id');
      return (gone || []).map((g) => g.id);
    } catch (e) { console.error(e); return []; }
  };

  // ---------- правки: статус, пріоритет, дедлайн (v0.4) ----------
  CRM.FEEDBACK_STATUS = { new: ['New', 'is-blue'], in_progress: ['In progress', 'is-yellow'], resolved: ['Closed', 'is-green'] };
  /** Етапи проєкту (v0.10). Порядок = порядок у select. */
  CRM.STAGE = {
    brief: ['Brief', ''], design: ['Design', 'is-blue'], review: ['Review', 'is-yellow'], development: ['Development', 'is-blue'],
    qa: ['QA', 'is-yellow'], launch: ['Launch', 'is-green'], support: ['Support', ''],
  };
  /** Ризик активного проєкту за найближчою датою (етап або запуск): null | { text, combo, days, date }. */
  CRM.projectRisk = (p) => {
    if (!p || p.status !== 'active') return null;
    const dates = [p.stage_due, p.deadline].filter(Boolean).sort();
    if (!dates.length) return null;
    const days = Math.round((new Date(`${dates[0]}T00:00:00`) - new Date(new Date().toDateString())) / 864e5);
    if (days < 0) return { text: 'Overdue', combo: 'is-red', days, date: dates[0] };
    if (days <= 3) return { text: days === 0 ? 'Today' : `At risk · ${days} d`, combo: 'is-yellow', days, date: dates[0] };
    return null;
  };
  CRM.PRIORITY = { urgent: ['Urgent', 'is-red'], high: ['High', 'is-yellow'], normal: ['Normal', ''], low: ['Low', ''] };
  const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

  /** Дедлайн (рядок 'YYYY-MM-DD') → { text, combo, overdue } або null. Для закритої правки без кольору. */
  CRM.due = (d, closed = false) => {
    if (!d) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = new Date(`${d}T00:00:00`);
    const diff = Math.round((day - today) / 864e5);
    const text = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday'
      : day.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    if (closed) return { text, combo: '', overdue: false };
    const overdue = diff < 0;
    return { text: overdue ? `Overdue · ${text}` : text, combo: overdue ? 'is-red' : diff <= 1 ? 'is-yellow' : '', overdue };
  };

  /** Порядок правок: пріоритет → найближчий дедлайн (без дедлайну в кінці) → новіші. */
  CRM.feedbackSort = (a, b) =>
    (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2)
    || (a.due_date || '9999').localeCompare(b.due_date || '9999')
    || String(b.created_at || '').localeCompare(String(a.created_at || ''));

  /** Бейджі правки в рядку: [data-field="status|priority|due"]. Звичайний пріоритет і порожній дедлайн ховаються. */
  CRM.feedbackBadges = (el, f) => {
    CRM.badge(el.querySelector('[data-field="status"]'), f.status, CRM.FEEDBACK_STATUS);
    const pr = el.querySelector('[data-field="priority"]');
    if (pr) {
      CRM.badge(pr, f.priority || 'normal', CRM.PRIORITY);
      pr.hidden = !f.priority || f.priority === 'normal';
    }
    const du = el.querySelector('[data-field="due"]');
    if (du) {
      const d = CRM.due(f.due_date, f.status === 'resolved');
      du.hidden = !d;
      if (d) CRM.badge(du, 'x', { x: [d.text, d.combo] });
    }
  };

  /** Toast унизу праворуч. */
  CRM.toast = (text, ms = 3000) => {
    const region = $('[data-toast-region]');
    const tpl = region && region.querySelector('[data-template]');
    if (!tpl) return console.log('[CRM]', text);
    const el = tpl.cloneNode(true);
    el.removeAttribute('data-template');
    el.textContent = text;
    region.appendChild(el);
    setTimeout(() => el.remove(), ms);
  };
  CRM.fail = (err) => {
    console.error('[CRM]', err);
    CRM.toast(TEXT.error);
  };

  /** Кастомна дія: CRM.action('approve', (el, event) => {...}) для data-action="approve". */
  CRM.action = (name, fn) => { actions[name] = fn; };

  /**
   * Форма: CRM.onSubmit('pin', async (data, form) => {...}) для [data-form="pin"].
   * Перехоплює сабміт раніше за Webflow. Кнопка блокується на час запиту.
   */
  CRM.onSubmit = (key, fn) => { forms[key] = fn; };
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    // v0.12.1: форма без обробника (модуль ще не підключений) не повинна йти в Webflow Forms — дані лишаються тільки в CRM
    if (!forms[form.dataset.form]) { e.preventDefault(); e.stopImmediatePropagation(); CRM.toast?.('This action isn\'t available yet'); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    const btn = form.querySelector('[type="submit"]');
    const data = Object.fromEntries(new FormData(form));
    form.querySelectorAll('input[type="checkbox"]').forEach((c) => { if (c.name) data[c.name] = c.checked; });
    if (btn) btn.disabled = true;
    try {
      await forms[form.dataset.form](data, form);
    } catch (err) {
      CRM.fail(err);
    } finally {
      if (btn) btn.disabled = false;
    }
  }, true);

  /** Опції для <select data-options="projects | staff | <статичний список>">. data-default="normal" — значення за замовчуванням.
   *  Статичні списки реєструються в CRM.optionLists (модуль може додати свій: CRM.optionLists['font-license'] = [[v, текст], …]). */
  const optionsCache = {};
  CRM.optionLists = {
    priority: ['low', 'normal', 'high', 'urgent'].map((v) => [v, CRM.PRIORITY[v][0]]),
    stage: Object.entries(CRM.STAGE).map(([v, [label]]) => [v, label]),
  };
  CRM.options = async (kind) => {
    if (CRM.optionLists[kind]) return CRM.optionLists[kind];
    if (!optionsCache[kind]) {
      optionsCache[kind] = (kind === 'projects'
        ? sb.from('projects').select('id, name').neq('status', 'done').order('name')
            .then(({ data }) => (data || []).map((p) => [p.id, p.name]))
        : sb.from('profiles').select('id, full_name, email').in('role', STAFF).order('full_name')
            .then(({ data }) => (data || []).map((p) => [p.id, CRM.name(p)])));
    }
    return optionsCache[kind];
  };
  async function fillOne(sel) {
    const def = sel.dataset.default;
    const have = new Set([...sel.options].map((o) => o.value));
    (await CRM.options(sel.dataset.options)).forEach(([v, t]) => {
      if (!have.has(v)) sel.add(new Option(t, v));
    });
    // значення за замовчуванням переживає form.reset()
    if (def) [...sel.options].forEach((o) => { o.defaultSelected = o.value === def; o.selected = o.value === def; });
    sel.dataset.filled = '1';
  }
  /** Заповнює select[data-options]. Повторний виклик чекає на той самий проміс, тож опції вже на місці. */
  async function fillSelects(root = document) {
    await Promise.all($$('select[data-options]', root).map((sel) => sel._crmFill || (sel._crmFill = fillOne(sel))));
  }
  CRM.fillSelects = fillSelects;

  // ---------- файли ----------
  const IMG = /^image\/(png|jpe?g|webp|gif)$/;
  const MAX = 10 * 1024 * 1024;

  /**
   * Дропзона: клік, перетягування, Cmd+V (поки відкрита модалка з дропзоною).
   * Повертає { files, reset }. Прев'ю — у [data-upload-previews] за шаблоном img[data-template].
   */
  CRM.dropzone = (zone, { multiple = true } = {}) => {
    const state = { files: [] };
    if (!zone) return state;
    const box = zone.parentElement.querySelector('[data-upload-previews]');
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple, hidden: true });
    zone.after(input);
    zone.tabIndex = 0;
    zone.setAttribute('role', 'button');
    zone.style.cursor = 'pointer';

    const add = (list) => {
      const ok = [...list].filter((f) => IMG.test(f.type) && f.size <= MAX);
      if (ok.length < list.length) CRM.toast('Images only, up to 10 MB');
      state.files = multiple ? state.files.concat(ok) : ok.slice(0, 1);
      draw();
    };
    const label = zone.firstElementChild;
    const labelText = label?.textContent;
    const draw = () => {
      if (box) CRM.render(box, state.files, (el, f) => { el.src = URL.createObjectURL(f); });
      else if (label) label.textContent = state.files[0] ? `✓ ${state.files[0].name}` : labelText;
    };
    zone.addEventListener('click', () => input.click());
    zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => { add(input.files); input.value = ''; });
    zone.addEventListener('dragover', (e) => e.preventDefault());
    zone.addEventListener('drop', (e) => { e.preventDefault(); add(e.dataTransfer.files); });
    document.addEventListener('paste', (e) => {
      if (!zone.offsetParent) return; // дропзона прихована (модалка закрита) — вставку не чіпаємо
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) { e.preventDefault(); add(files); }
    });
    state.reset = () => { state.files = []; draw(); };
    return state;
  };

  /** Завантаження у Storage. bucket media — приватний (повертає шлях), avatars — публічний (повертає URL). */
  CRM.upload = async (file, folder, bucket = 'media') => {
    const ext = (file.name.split('.').pop() || 'png').toLowerCase();
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    // avatars: перша папка = id користувача (так вимагає RLS); media: <folder>/<user>/<файл>
    const path = bucket === 'avatars' ? `${CRM.user.id}/${stamp}` : `${folder}/${CRM.user.id}/${stamp}`;
    const { error } = await sb.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return bucket === 'avatars' ? sb.storage.from(bucket).getPublicUrl(path).data.publicUrl : path;
  };

  /** Тимчасові посилання на приватні файли: { path: url }. */
  CRM.signedUrls = async (paths) => {
    const list = [...new Set(paths.filter(Boolean))];
    if (!list.length) return {};
    const { data, error } = await sb.storage.from('media').createSignedUrls(list, 3600);
    if (error) { console.error('[CRM] signedUrls', error); return {}; }
    return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
  };

  /** v0.11: прибрати файли з приватного bucket media. Без помилки, якщо прав немає (файл чужий) — запис у БД важливіший. */
  CRM.removeFiles = async (paths) => {
    const list = [...new Set((paths || []).filter(Boolean))];
    if (!list.length) return;
    try { await sb.storage.from('media').remove(list); } catch (e) { console.warn('[CRM] removeFiles', e); }
  };

  /** v0.11: видалити проєкт (PM/admin). Просить ввести назву — щоб не видалити випадково.
   *  Каскадом зникають команда, нотатки, мудборд, передача, звʼязки зі сніпетами й шрифтами;
   *  правки й Showcase лишаються «без проєкту». Повертає true, якщо видалено. */
  CRM.deleteProject = async (p) => {
    if (!p?.id || !CRM.can('pm,admin')) return false;
    const typed = prompt(`Delete project “${p.name}”?\n\nThe team, notes, moodboard and handoff will be gone. Feedback and Showcase will stay without a project.\n\nTo confirm, type the project name:`);
    if (typed == null) return false;
    if (typed.trim().toLowerCase() !== String(p.name).trim().toLowerCase()) { CRM.toast('Name doesn\'t match — project not deleted'); return false; }
    const { data: mood } = await sb.from('moodboard_items').select('path').eq('project_id', p.id).not('path', 'is', null);
    const { error } = await sb.from('projects').delete().eq('id', p.id);
    if (error) { CRM.fail(error); return false; }
    CRM.removeFiles((mood || []).map((m) => m.path));
    CRM.toast('Project deleted');
    return true;
  };

  // ===================================================================
  // НАВІГАЦІЯ ТА ВХІД
  // ===================================================================
  const go = (path) => { if (location.pathname !== path) location.replace(path); };
  const nextPath = () => {
    const n = CRM.param('next');
    return n && n.startsWith('/') && !n.startsWith('//') ? n : cfg.homePath;
  };

  async function loadProfile() {
    const { data } = await sb.auth.getSession();
    CRM.user = data.session?.user || null;
    if (!CRM.user) return;
    const { data: profile, error } = await sb.from('profiles').select('*').eq('id', CRM.user.id).single();
    if (error) console.error('[CRM] profile:', error.message);
    CRM.profile = profile || null;
    CRM.role = profile?.role || null;
  }

  // v0.26: розділи, прибрані з CRM (сторінки лишаються у Webflow; пункт меню ховаємо, пряме посилання веде на Головну)
  const HIDDEN_PAGES = ['/reviews'];
  // v0.27: пункт меню, злитий з іншим — «Правки» тепер усередині «Огляду проєктів» (сторінки правок лишаються, підсвічується «Проєкти»)
  const NAV_MERGE = { '/feedback': '/projects' };
  // v0.28: «Кейси» — Showcase (найкращі роботи для розсилки клієнтам) · Cases (кейси для sales) одним пунктом меню;
  // на цих сторінках угорі таби між ними. Референси знову окремо (мудборд дизайнерів).
  // Беремо лише ті розділи, що лишились у меню після фільтра ролей (тобто доступні людині).
  const FOR_CASES = [['/showcase', 'Showcase'], ['/cases', 'Cases']];
  const FOR_CASES_LABEL = 'Cases';
  // v0.26: тимчасово вимкнено дзвіночок сповіщень і зірочку «в швидкий доступ» у верхній панелі
  const OFF = { notifications: true, pinStar: true };
  function guard() {
    const rule = $('[data-crm-guard]')?.dataset.crmGuard || 'public';
    if (rule !== 'public' && rule !== 'guest' && CRM.user && HIDDEN_PAGES.includes(location.pathname.replace(/\/$/, ''))) return go(cfg.homePath), false;
    if (rule === 'public') return true;
    if (rule === 'guest') return CRM.can('auth') ? (go(nextPath()), false) : true;
    if (!CRM.user) return go(`${cfg.loginPath}?next=${encodeURIComponent(location.pathname + location.search)}`), false;
    if (!CRM.can('auth') && !CRM.can(rule)) return go(cfg.pendingPath), false;
    if (!CRM.can(rule)) return go(CRM.role === 'pending' ? cfg.pendingPath : cfg.homePath), false;
    return true;
  }

  CRM.bindUser = () => {
    $$('[data-crm-user]').forEach((el) => {
      const key = el.dataset.crmUser;
      const val = key === 'email' ? CRM.user?.email : CRM.profile?.[key];
      // Запам'ятовуємо текст із Designer («колего»), щоб повернути його, якщо значення стерли
      if (el.tagName !== 'IMG' && el.dataset.crmFallback == null) el.dataset.crmFallback = el.textContent;
      if (val == null || val === '') {
        if (el.tagName !== 'IMG') el.textContent = el.dataset.crmFallback;
        return;
      }
      if (el.tagName === 'IMG') el.src = val;
      else el.textContent = val;
    });
    const avatar = CRM.profile?.avatar_url || CRM.user?.user_metadata?.avatar_url;
    if (avatar) $$('[data-crm-avatar]').forEach((el) => {
      el.style.backgroundImage = `url("${avatar}")`;
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
    });
  };

  // v0.36 (пін): у блоці користувача показуємо ім'я замість обрізаного email; вихід ховаємо в меню,
  // що відкривається по кліку на аватар (Profile + Log out). Меню — fixed у body, щоб не обрізалось вузьким сайдбаром.
  function enhanceUser() {
    const nameEl = $('.app_user-name[data-crm-user]');
    if (nameEl && nameEl.dataset.crmUser === 'email') {
      nameEl.dataset.crmUser = 'full_name';
      nameEl.dataset.crmFallback = CRM.user?.email || nameEl.textContent; // нема імені — лишаємо email
    }
    const link = $('.app_user-link');
    if (!link || link.dataset.menuReady) return;
    link.dataset.menuReady = '1';
    link.href = '#';
    link.setAttribute('role', 'button');
    link.setAttribute('aria-haspopup', 'true');
    link.setAttribute('aria-expanded', 'false');
    const oldLogout = $('.app_logout[data-element="auth-logout"]');
    if (oldLogout) oldLogout.hidden = true; // стару кнопку ховаємо — обробник виходу спрацює на пункт меню

    const menu = document.createElement('div');
    menu.className = 'app_user-menu';
    menu.hidden = true;
    const item = (label, attrs) => {
      const el = document.createElement('a');
      el.className = 'app_user-menu-item';
      el.textContent = label;
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      menu.append(el);
    };
    item('Profile', { href: '/profile' });
    item('Log out', { href: '#', 'data-element': 'auth-logout' }); // ловить глобальний обробник виходу
    document.body.append(menu);

    const close = () => {
      menu.hidden = true;
      link.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
    };
    const onDoc = (e) => { if (!menu.contains(e.target) && !link.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { close(); link.focus(); } };
    link.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation(); // щоб не закривало мобільне меню (обробник на .app_user a)
      if (!menu.hidden) return close();
      menu.hidden = false; // показуємо, щоб заміряти розмір
      const r = link.getBoundingClientRect();
      const mw = menu.offsetWidth, mh = menu.offsetHeight, pad = 8;
      // над блоком; не влазить угору — під блоком; тримаємо в межах екрана (мобільний overlay теж)
      const left = Math.min(Math.max(r.left, pad), window.innerWidth - mw - pad);
      let top = r.top - 6 - mh;           // над блоком
      if (top < pad) top = r.bottom + 6;  // не влазить угорі — під блоком
      top = Math.max(pad, Math.min(top, window.innerHeight - mh - pad)); // завжди в межах екрана
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
      menu.style.bottom = 'auto';
      link.setAttribute('aria-expanded', 'true');
      setTimeout(() => {
        document.addEventListener('click', onDoc, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('scroll', close, true);
      });
    });
  }

  // Webflow ставить у нові форми англійські заглушки («Submit», «Please wait...», «Example text»).
  // Замінюємо їх тут, щоб не правити кожну форму в Designer. Свої тексти з Designer не чіпаємо.
  const SUBMIT = { pin: 'Pin', project: 'Create project', 'feedback-new': 'Create feedback', comment: 'Send',
    'showcase-item': 'Save', 'leave-new': 'Send request', holiday: 'Add', 'showcase-cat': 'Add', 'quiz-q': 'Save', user: 'Save', profile: 'Save', 'ref-new': 'Add',
    review: 'Send for review', 'access-request': 'Request access' };
  const PLACEHOLDER = {
    title: 'Name', name: 'Name', client: 'Client', summary: 'A few sentences: what the project is and who it\'s for',
    url: 'https://', live_url: 'https://', staging_url: 'https://…webflow.io', figma_url: 'https://figma.com/…',
    webflow_url: 'https://webflow.com/design/…', github_url: 'https://github.com/…', clickup_url: 'https://app.clickup.com/…',
    drive_url: 'https://drive.google.com/…', source_url: 'https://', description: 'What exactly, where and how it should be',
    code: 'Paste code', foundry: 'e.g. Pangram Pangram', pageviews_limit: 'e.g. 10000', notes: 'Notes',
    comment: 'Comment (optional)', clickup_email: 'Only if the ClickUp email is different', leave_vacation_hours: 'Empty = from ClickUp',
    leave_sick_hours: 'Empty = from ClickUp', label: 'Category name', question: 'Question text', options: 'First line is the correct answer, then the other options', explanation: 'What to explain after a wrong answer (optional)', hours: '8', login: 'Login or email', password: 'Password', extra: '2FA, codes, hints',
    full_name: 'First and last name', reason: 'Why access is needed (optional)', price: 'e.g. 15', q: 'Search…', tags: 'e.g. hero, scroll, typography', note: 'What exactly you liked',
  };
  function localizeForms() {
    $$('input[type="submit"]').forEach((b) => {
      if (b.value === 'Submit') b.value = SUBMIT[b.closest('form')?.dataset.form] || 'Save';
      if (b.dataset.wait === 'Please wait...') b.dataset.wait = 'Saving…';
    });
    // Webflow підставляє «Example text», а поля з WHTML лишаються взагалі без підказки — заповнюємо обидва випадки з мапи
    $$('input[name], textarea[name]').forEach((i) => {
      if (i.placeholder === 'Example text' || (!i.getAttribute('placeholder') && PLACEHOLDER[i.name])) i.placeholder = PLACEHOLDER[i.name] || '';
    });
    // v0.12.1 a11y: Webflow ставить у label for="<name>", а не id поля — скрінрідер і клік по підпису не працюють.
    // Звʼязуємо підпис із полем у тому ж .form_field (поле без id отримує стабільний id з імені форми й поля).
    $$('.form_field').forEach((f) => {
      const l = f.querySelector('label');
      const c = f.querySelector('input:not([type="hidden"]):not([type="checkbox"]), select, textarea');
      if (!l || !c || (c.labels && c.labels.length)) return;
      if (!c.id) c.id = `f-${c.closest('form')?.dataset.form || 'x'}-${c.name || Math.random().toString(36).slice(2, 7)}`;
      l.htmlFor = c.id;
    });
  }

  // v0.29: разовий переклад статичного тексту Designer на англійську (EN-only). Працює, поки body прихований (crm-loading).
  const CRM_I18N = {"Пошук":"Search","Головна":"Home","Моя робота":"My work","Онбординг":"Onboarding","Робота":"Work","Проєкти":"Projects","Правки":"Feedback","Погодження":"Review","Знання":"Knowledge","База знань":"Knowledge base","Сніпети":"Snippets","Референси":"References","Шрифти":"Fonts","Кейси":"Cases","Команда":"Team","Відпустки":"Leave","Доступи":"Access","Налаштування":"Settings","Адмінка":"Admin","Вийти":"Log out","Сповіщення":"Notifications","Прочитано все":"All read","Текст сповіщення":"Notification text","5 хв тому":"5 min ago","Нових сповіщень немає":"No new notifications","Шукати документи, кейси, правки…":"Search documents, cases, feedback…","Документ":"Document","Назва":"Name","Нічого не знайдено":"Nothing found","Повідомлення":"Message","Привіт,":"Hi,","колего":"colleague","Сьогодні":"Today","Пульс агенції":"Agency pulse","Під ризиком":"At risk","Прострочено":"Overdue","Передачі чекають > 2 дн.":"Handoffs waiting > 2 d","Активних проєктів":"Active projects","Дизайн на погодженні":"Design in review","Проєкти під ризиком":"Projects at risk","Усі":"All","Проєкт":"Project","Етап":"Stage","1 лют.":"Feb 1","Усе за планом":"All on track","Завантаженість команди":"Team workload","Ім'я":"Name","Роль":"Role","0 проєктів":"0 projects","0 правок":"0 feedback","Немає даних":"No data","Скоро продовження підписок":"Subscriptions renewing soon","Сервіс":"Service","15 USD / міс":"15 USD / mo","12 лист.":"Nov 12","Мій баланс":"My balance","Відпустка":"Leave","днів залишилось":"days left","Лікарняні":"Sick days","Очікують погодження":"Awaiting approval","запитів на відпустку":"leave requests","Мої правки":"My feedback","Назва правки":"Feedback title","Відкритих правок немає":"No open feedback","Нещодавні документи":"Recent documents","Назва документа":"Document title","вчора":"yesterday","Документів ще немає":"No documents yet","Закріплене":"Pinned","+ Закріпити":"+ Pin","Тут буде твій швидкий доступ":"Your quick access will be here","Закріплюй кейси, документи чи будь-які посилання":"Pin cases, documents or any links","Закріпити посилання":"Pin a link","Посилання":"Link","Скасувати":"Cancel","Меню":"Menu","Головна навігація":"Main navigation","Змінити тему":"Switch theme","Закрити":"Close","Збираю, що чекає на тебе…":"Gathering what's waiting on you…","Правки на мені":"Feedback on me","Усі правки":"All feedback","Терміново":"Urgent","Завтра":"Tomorrow","Завантаження…":"Loading…","На тобі немає відкритих правок":"You have no open feedback","Нові правки, призначені тобі, зʼявляться тут.":"New feedback assigned to you will appear here.","Хендоффи, що чекають":"Handoffs waiting","Передано":"Handed over","Чекає на твоє рішення":"Awaiting your decision","Жоден хендофф не чекає на тебе":"No handoff is waiting on you","Тут будуть макети на прийняття або повернені на допрацювання.":"Mockups to accept or returned for rework will be here.","Створені мною":"Created by me","Виконавець":"Assignee","Відкритих правок від тебе немає":"You have no open feedback","Правки, які ти створюєш для інших, будуть тут, доки їх не закриють.":"Feedback you create for others stays here until it's closed.","Мої проєкти":"My projects","Усі проєкти":"All projects","Клієнт":"Client","розробка":"development","3 відкриті правки":"3 open feedback items","Тебе ще не додали до команди проєкту":"You haven't been added to a project team yet","PM додає учасників у картці проєкту.":"The PM adds members in the project card.","До проєктів прив'язуються правки й роботи в Showcase":"Feedback and Showcase works are linked to projects","Новий проєкт":"New project","Активні":"Active","Пауза":"Paused","Завершені":"Completed","Назва проєкту":"Project name","Дизайн":"Design","Активний":"Active","Проєктів ще немає":"No projects yet","PM або admin створює перший проєкт":"A PM or admin creates the first project","Етап до":"Stage due","Запуск":"Launch","Статус":"Status","Завершений":"Completed","Видалити проєкт":"Delete project","← Усі проєкти":"← All projects","Дати не задані":"No dates set","Редагувати":"Edit","Огляд":"Overview","Хендофф":"Handoff","Мудборд і Showcase":"Moodboard and Showcase","Про проєкт":"About the project","Короткий опис: що за проєкт, особливості, на що звернути увагу.":"Short description: what the project is, specifics, what to watch for.","Хендофф дизайн → розробка":"Handoff: design → development","Чернетка":"Draft","Дизайнер відмічає чекліст і передає макет. Розробник приймає або повертає з питаннями.":"The designer checks off the list and hands over the mockup. The developer accepts it or returns it with questions.","Пункт чекліста":"Checklist item","Дизайнер":"Designer","Розробник":"Developer","Dev-ready макет (Figma)":"Dev-ready mockup (Figma)","Що важливо знати розробнику":"What the developer should know","Коментар розробника":"Developer comment","Передати в розробку":"Hand to development","Прийняти":"Accept","Повернути з питаннями":"Return with questions","Нотатки та рішення":"Notes and decisions","Автор":"Author","щойно":"just now","Закріпити":"Pin","Видалити":"Delete","Рішення: використовуємо Lenis + GSAP ScrollTrigger, префікс cv-.":"Decision: we use Lenis + GSAP ScrollTrigger, prefix cv-.","Нотаток ще немає. Записуй рішення, щоб команда не питала двічі.":"No notes yet. Record decisions so the team doesn't ask twice.","Відкриті правки":"Open feedback","Усі правки →":"All feedback →","Робіт ще немає":"No works yet","Мудборд":"Moodboard","+ Посилання":"+ Link","Перетягни картинки, клікни або натисни ⌘V":"Drag images, click or press ⌘V","PNG, JPG, WEBP, GIF до 10 МБ. Референси з Awwwards, Dribbble чи сайтів додавай кнопкою «+ Посилання».":"PNG, JPG, WEBP, GIF up to 10 MB. Add references from Awwwards, Dribbble or websites with the “+ Link” button.","Підпис":"Caption","Прибрати":"Remove","Референсів ще немає.":"No references yet.","Посилання в мудборд":"Link to the moodboard","Префікс":"Prefix","Стек":"Stack","Не вказано":"Not specified","Посилань немає":"No links","роль":"role","Команду не призначено":"No team assigned","+ Додати в команду":"+ Add to team","Сніпети в проєкті":"Snippets in the project","Сніпет":"Snippet","Поки жодного":"None yet","Шрифти проєкту":"Project fonts","Шрифт":"Font","Комерційна":"Commercial","Немає web-ліцензії":"No web license","Шрифти не привʼязані. Зроби це в":"Fonts aren't linked. Do it in","реєстрі шрифтів":"the font registry","Редагувати проєкт":"Edit project","Префікс класів":"Class prefix","Стек (через кому)":"Stack (comma-separated)","Drive / ассети":"Drive / assets","Додати в команду":"Add to team","Людина":"Person","Роль у проєкті":"Role in the project","Анімації, нестандартні стани, ліцензії шрифтів…":"Animations, custom states, font licenses…","Що незрозуміло або чого бракує":"What's unclear or missing","Зберегти":"Save","Рішення, домовленість, нюанс…":"A decision, agreement, detail…","Нотатка":"Note","Додати":"Add","дизайн, розробка, PM":"design, development, PM","Зауваження до макетів і сайтів у одному місці":"Notes on mockups and sites in one place","Нова правка":"New feedback","Відкриті":"Open","Прострочені":"Overdue","Мої":"Mine","Закриті":"Closed","Правок немає":"No feedback","Створи першу: встав скрін і опиши, що змінити":"Create the first one: paste a screenshot and describe what to change","Що змінити":"What to change","Оберіть проєкт":"Choose a project","Не призначено":"Unassigned","Пріоритет":"Priority","Дедлайн":"Deadline","Сторінка або макет":"Page or mockup","Опис":"Description","Встав скрін (⌘V) або перетягни файли":"Paste a screenshot (⌘V) or drag files","PNG, JPG, WEBP до 10 МБ":"PNG, JPG, WEBP up to 10 MB","Коротко, одним реченням":"Briefly, in one sentence","Прев'ю скріну":"Screenshot preview","← Усі правки":"← All feedback","Нова":"New","В роботі":"In progress","Закрита":"Closed","Скріни":"Screenshots","Скрінів немає":"No screenshots","Позначки на скрінах":"Marks on screenshots","Збільшити відступ над кнопкою до 24px":"Increase the spacing above the button to 24px","Скрін 1":"Screenshot 1","Позначок ще немає. Відкрий скрін і клікни в потрібне місце.":"No marks yet. Open a screenshot and click where needed.","Опис правки":"Feedback description","Коментарі":"Comments","Текст коментаря":"Comment text","Коментарів ще немає":"No comments yet","Низький":"Low","Звичайний":"Normal","Високий":"High","Сторінка":"Page","Відкрити":"Open","Створено":"Created","Видалити правку":"Delete feedback","Клікни по скріну, щоб поставити позначку":"Click the screenshot to place a mark","Видалити скрін":"Delete screenshot","Скріншот":"Screenshot","Відкриті позначки":"Open marks","Показати на скріні":"Show on the screenshot","Видалити коментар":"Delete comment","Написати коментар…":"Write a comment…","Коментар":"Comment","Що змінити в цьому місці?":"What to change here?","Що змінити в цьому місці":"What to change here","Додати позначку":"Add a mark","Макети на погодженні в арт-директора. Надішли посилання на Figma — отримаєш «Погоджено» або коментарі.":"Mockups are reviewed by the art director. Send a Figma link — you'll get “Approved” or comments.","Новий запит":"New request","Арт-директора ще не призначено. Постав позначку «Арт-директор» в Адмінці, інакше запити погоджує лише admin.":"No art director assigned yet. Set the “Art director” mark in Admin, otherwise only admin approves requests.","На погодженні":"In review","Повернуті":"Returned","Погоджені":"Approved","Макет":"Mockup","Проєкт · v2 · автор":"Project · v2 · author","Тут порожньо":"Empty here","Надішли макет на погодження кнопкою «Новий запит».":"Send a mockup for review with the “New request” button.","Новий запит на погодження":"New review request","Що погоджуємо":"What we're reviewing","Посилання на макет (Figma)":"Mockup link (Figma)","Без проєкту":"No project","Коментар для арт-директора":"Comment for the art director","Проєкт · v1 · автор":"Project · v1 · author","Відкрити макет ↗":"Open mockup ↗","Коментар автора":"Author's comment","Рішення":"Decision","Попередні версії":"Previous versions","дата":"date","Коментар (обовʼязково, якщо повертаєш)":"Comment (required if returning)","Погодити":"Approve","Повернути з коментарем":"Return with a comment","Надіслати нову версію":"Send a new version","Запит на погодження":"Review request","Надіслати на погодження":"Send for review","Погодження дизайну":"Design review","Найкращі роботи студії: для шерингу й орієнтиру якості":"The studio's best work: for sharing and a quality benchmark","Категорії":"Categories","Нова робота":"New work","Запропонувати роботу":"Propose work","Запропоновані":"Proposed","Сайт":"Website","На розгляді":"Under review","Опублікувати":"Publish","Відхилити":"Decline","Найкращі":"Best","Назва роботи":"Work title","Усі роботи":"All works","Змінити":"Edit","Робіт у цій категорії ще немає":"No works in this category yet","PM або admin можуть додати першу":"A PM or admin can add the first one","Робота в Showcase":"Work in Showcase","Категорія":"Category","Презентація":"Presentation","Обкладинка":"Cover","Встав зображення (⌘V) або перетягни файл, 16:10":"Paste an image (⌘V) or drag a file, 16:10","Найкращий кейс у категорії":"Best case in the category","Категорії Showcase":"Showcase categories","0 робіт":"0 works","Перейменувати":"Rename","Колір":"Color","Категорій ще немає":"No categories yet","Якщо видалити категорію, її роботи перейдуть у першу зі списку.":"If you delete a category, its works move to the first one in the list.","Готово":"Done","Копіювати посилання":"Copy link","Стандарти, процеси й довідка команди":"Team standards, processes and reference","Розділи":"Sections","Розділ":"Section","Усі сторінки →":"All pages →","+ Сторінка":"+ Page","Нещодавно змінені":"Recently edited","Ілля · вчора":"Ilya · yesterday","Після імпорту з Notion тут з'явиться вся база знань":"After the import from Notion, the whole knowledge base will appear here","Пошук у базі знань…":"Search the knowledge base…","Пошук у базі знань":"Search the knowledge base","На цій сторінці":"On this page","Група":"Group","Оновив — · —":"Updated — · —","+ Вкладена сторінка":"+ Nested page","Вкладені сторінки":"Nested pages","Вкладена сторінка":"Nested page","Документ не знайдено":"Document not found","До бази знань":"To the knowledge base","Дерево документів":"Document tree","Посилання на сайти, шоти й кейси, якими надихаємось. Скопіюй посилання і натисни ⌘V на сторінці.":"Links to sites, shots and cases we're inspired by. Copy a link and press ⌘V on the page.","Новий референс":"New reference","тег":"tag","сайт":"site","#тег":"#tag","Копіювати":"Copy","Референсів ще немає":"No references yet","Додай перше посилання: Awwwards, Dribbble, Behance чи будь-який сайт.":"Add the first link: Awwwards, Dribbble, Behance or any site.","Теги (через кому)":"Tags (comma-separated)","Чим цікавий":"Why it's interesting","Пошук за назвою, нотаткою чи тегом":"Search by name, note or tag","Перевірені рішення з наших проєктів: код, атрибути для Designer і куди вставити.":"Proven solutions from our projects: code, attributes for Designer and where to paste.","Новий сніпет":"New snippet","Blur reveal на скролі":"Blur reveal on scroll","Поява тексту з розмиттям, GSAP + ScrollTrigger, адаптив і reduced motion.":"Text appearing with blur, GSAP + ScrollTrigger, responsive and reduced motion.","Оновлено щойно":"Updated just now","Сніпетів не знайдено":"No snippets found","Зміни фільтр або додай перший сніпет.":"Change the filter or add the first snippet.","Мова":"Language","Що робить":"What it does","Код":"Code","Що додати в Designer":"What to add in Designer","Куди вставити":"Where to paste","Демо":"Demo","Пошук за назвою чи описом…":"Search by name or description…","Пошук сніпетів":"Search snippets","data-blur-reveal на заголовок, клас …":"data-blur-reveal on the heading, class …","← Усі сніпети":"← All snippets","Назва сніпета":"Snippet name","Що робить цей сніпет":"What this snippet does","Копіювати код":"Copy code","// код зʼявиться тут":"// code will appear here","Теги":"Tags","Відкрити ↗":"Open ↗","Оновлено":"Updated","Де використано":"Where it's used","Ще ніде":"Nowhere yet","Додати проєкт…":"Add a project…","Видалити сніпет":"Delete snippet","Ліцензії, файли для Webflow і де який шрифт стоїть.":"Licenses, files for Webflow and where each font is used.","Завантажити файли":"Upload files","Новий шрифт":"New font","Потребують уваги":"Need attention","ґудзик їжака · Aa Бб 0123":"The quick brown fox · Aa Bb 0123","Назва шрифту":"Font name","Фаундрі":"Foundry","Ліцензія агенції":"Agency license","Файли":"Files","Шрифтів ще немає":"No fonts yet","Додай перший: назва, ліцензія, де дозволено, а потім woff2-файли.":"Add the first one: name, license, where allowed, then woff2 files.","Ліцензія":"License","Чия":"Whose","Де дозволено":"Where allowed","Ліміт переглядів / міс":"Pageview limit / mo","Де куплено / джерело":"Where bought / source","Нотатки":"Notes","Проєктів ще немає.":"No projects yet.","Файли для Webflow":"Files for Webflow","+ Файли (woff2)":"+ Files (woff2)","Завантажити":"Upload","Файлів ще немає. Вага й курсив визначаться з назви файлу.":"No files yet. Weight and italic are detected from the file name.","Прикріпити файл ліцензії":"Attach license file","Відкрити ліцензію":"Open license","Видалити шрифт":"Delete font","Або перетягни файли .woff2, .woff, .ttf, .otf на сторінку":"Or drag .woff2, .woff, .ttf, .otf files onto the page","Назва, фаундрі або проєкт":"Name, foundry or project","Пошук шрифтів":"Search fonts","Баланс з ClickUp, запити та історія":"Balance from ClickUp, requests and history","Дані з ClickUp":"Data from ClickUp","Оновити з ClickUp":"Update from ClickUp","Хто":"Who","Період":"Period","Тип":"Type","Днів":"Days","1–5 листопада":"November 1–5","Нових запитів немає":"No new requests","Внести в ClickUp":"Log in ClickUp","5 дн":"5 d","Відкрити задачу":"Open task","Внесено":"Logged","Усе внесено в ClickUp":"Everything logged in ClickUp","Мої запити":"My requests","Очікує":"Pending","Запитів ще не було":"No requests yet","Баланс команди":"Team balance","Відпустка, дн:":"Leave, d:","15 з 15":"15 of 15","Лікарняні, дн:":"Sick days, d:","5 з 5":"5 of 5","Свята компанії":"Company holidays","У ці дні відпустка й лікарняний не рахуються.":"Leave and sick days aren't counted on these days.","Свято":"Holiday","Свят ще не додано":"No holidays added yet","Запит на відпустку":"Leave request","Відгул":"Day off","За свій рахунок":"Unpaid","Від":"From","До":"To","Годин у цей день":"Hours on this day","Обери дати":"Choose dates","Попередження":"Warning","Суботи, неділі й свята не рахуються. 1 день = 8 год. Запит піде на погодження.":"Saturdays, Sundays and holidays aren't counted. 1 day = 8 h. The request will go for approval.","Сервіси й курси, на які в агенції є підписка. Логін і пароль дає PM.":"Services and courses the agency subscribes to. The PM gives the login and password.","Новий доступ":"New access","Сервіси":"Services","Курси та платформи":"Courses and platforms","Підписки ≈ $0 / міс":"Subscriptions ≈ $0 / mo","Запити доступу":"Access requests","Навіщо":"Why","час":"time","1 год":"1 h","24 год":"24 h","7 днів":"7 days","Назва сервісу":"Service name","Без доступу":"No access","Нотатка: на кого акаунт, що входить":"Note: whose account, what's included","Продовження 12 лист.":"Renews Nov 12","Доступ до 14:30":"Access until 14:30","Попросити доступ":"Request access","Показати доступ":"Show access","Задати доступ":"Set access","Тут ще порожньо":"Empty here for now","Додай сервіс чи курс, щоб команда бачила, що в нас є.":"Add a service or course so the team sees what we have.","Новий сервіс":"New service","Ціна підписки":"Subscription price","Валюта":"Currency","Без підписки":"No subscription","Наступне продовження":"Next renewal","Не пиши сюди паролі: нотатку бачить уся команда. Доступ задає PM окремо, він шифрується.":"Don't write passwords here: the whole team sees the note. The PM sets the access separately, and it's encrypted.","Доступ:":"Access:","сервіс":"service","Логін і пароль шифруються.":"Login and password are encrypted.","Логін / email":"Login / email","Пароль":"Password","Додатково (2FA, де код)":"Extra (2FA, where the code is)","Прибрати доступ":"Remove access","Логін":"Login","Додатково":"Extra","Сховається через 60 с":"Hides in 60 s","Перегляд записано в журнал.":"The view has been logged.","PM або admin отримає запит і відкриє доступ на 1 год, 24 год або 7 днів. Кожен перегляд записується в журнал.":"A PM or admin receives the request and grants access for 1 h, 24 h or 7 days. Every view is logged.","Навіщо потрібен доступ":"Why access is needed","Назва або нотатка":"Name or note","Пошук доступів":"Search access","Доступ":"Access","Зберегти доступ":"Save access","Користувачі, ролі та прив'язка до ClickUp":"Users, roles and ClickUp linking","Запити на роль":"Role requests","новачок":"newcomer","CRM 10/10 · роль 11/12":"CRM 10/10 · role 11/12","Видати роль":"Assign role","Запитів немає":"No requests","Очікують ролі":"Awaiting a role","Призначити роль":"Assign a role","Усі користувачі мають ролі":"All users have roles","Усі користувачі":"All users","Користувач":"User","Останній вхід":"Last sign-in","Арт-директор":"Art director","Питання квізів":"Quiz questions","Нове питання":"New question","Питання":"Question","✓ варіанти":"✓ options","Вимкнути":"Disable","Питань ще немає":"No questions yet","pending — без доступу":"pending — no access","ClickUp task ID (картка відпусток)":"ClickUp task ID (leave card)","Арт-директор: погоджує дизайн":"Art director: approves design","Працює з":"Works since","Пошта в ClickUp":"ClickUp email","Відпустка, год на рік":"Leave, h per year","Лікарняні, год на рік":"Sick days, h per year","Порожньо — ліміт береться з ClickUp (Time estimate на задачах «GPS | Vacation» і «GPS | Sick Days»). Заповнюй, лише якщо треба перекрити ClickUp.":"Empty — the limit is taken from ClickUp (Time estimate on the “GPS | Vacation” and “GPS | Sick Days” tasks). Fill in only if you need to override ClickUp.","Погоджує відпустки":"Approves leave","Питання квізу":"Quiz question","Квіз":"Quiz","Варіанти (кожен з нового рядка, перший — правильний)":"Options (each on a new line, the first is correct)","Пояснення після помилки":"Explanation after a wrong answer","Документ з відповіддю":"Document with the answer","На екрані питання й варіанти перемішуються. Прохідний бал — 80%.":"On screen, questions and options are shuffled. Pass mark — 80%.","Профіль":"Profile","Ім'я, фото і налаштування інтерфейсу":"Name, photo and interface settings","Змінити фото":"Change photo","Тема інтерфейсу":"Interface theme","Як у системі":"System default","Світла":"Light","Темна":"Dark","Тема":"Theme","Прочитай документи, пройди квізи і надішли запит на роль. Зараз ти:":"Read the documents, take the quizzes and send a role request. Right now you're:","1. Обери позицію":"1. Choose a position","UI/UX, брендинг, макети в Figma":"UI/UX, branding, mockups in Figma","Webflow, Shopify, код":"Webflow, Shopify, code","Клієнти, команда, дедлайни":"Clients, team, deadlines","2. Прочитай і пройди квіз":"2. Read and take the quiz","Не пройдено":"Not completed","Підказка":"Hint","Почати квіз":"Start quiz","Спершу обери позицію вище":"First choose a position above","3. Запит на роль":"3. Role request","Надіслати запит на роль":"Send a role request","Скасувати запит":"Cancel request","1 з 10":"1 of 10","Варіант":"Option","0 з 10":"0 of 10","Результат":"Result","Пояснення":"Explanation","Перечитати":"Re-read","Без помилок!":"No mistakes!","Назад":"Back","Спробувати ще":"Try again","Далі":"Next","Акаунт очікує підтвердження":"Account awaiting confirmation","Адміністратор має призначити вам роль. Після цього натисніть «Оновити».":"An administrator needs to assign your role. After that, click “Refresh”.","Оновити":"Refresh","Увійдіть, щоб продовжити":"Sign in to continue","Увійти через Google":"Sign in with Google","або":"or","Помилка входу":"Sign-in error","Увійти":"Sign in","Вхід…":"Signing in…"};
  function i18nStatic(root) {
    const M = CRM_I18N, body = root.body || root;
    if (!body) return;
    const tw = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode(nd) {
        const p = nd.parentNode;
        if (p && /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA)$/.test(p.nodeName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    for (let n = tw.nextNode(); n; n = tw.nextNode()) nodes.push(n);
    for (const node of nodes) {
      const raw = node.nodeValue; if (!raw) continue;
      const key = raw.replace(/\s+/g, ' ').trim();
      if (key && M[key] != null) node.nodeValue = raw.match(/^\s*/)[0] + M[key] + raw.match(/\s*$/)[0];
    }
    const ATTR = ['placeholder', 'aria-label', 'title', 'alt', 'data-wait'];
    body.querySelectorAll('[placeholder],[aria-label],[title],[alt],[data-wait]').forEach((el) => {
      for (const a of ATTR) { if (el.hasAttribute(a)) { const k = (el.getAttribute(a) || '').replace(/\s+/g, ' ').trim(); if (k && M[k] != null) el.setAttribute(a, M[k]); } }
    });
    body.querySelectorAll('input[type="submit"],input[type="button"]').forEach((el) => {
      const k = (el.value || '').replace(/\s+/g, ' ').trim(); if (k && M[k] != null) el.value = M[k];
    });
  }

  function bindUI() {
    localizeForms();
    $$('[data-crm-role]').forEach((el) => { if (!CRM.can(el.dataset.crmRole)) el.remove(); });
    // v0.15: новачку в меню лишаємо тільки дозволене (Онбординг) — інші пункти без data-crm-role все одно перекинуть на онбординг
    if (CRM.role === 'pending') {
      $$('.app_nav [data-nav]:not([data-crm-role])').forEach((el) => el.remove());
      $$('.app_nav-group').forEach((g) => { g.hidden = true; });
    }
    enhanceUser(); // v0.36: перемикає ім'я й будує меню до bindUser (той читає data-crm-user)
    CRM.bindUser();
    tidyNav();
    // активний пункт меню
    const path = location.pathname.replace(/\/$/, '') || '/';
    $$('[data-nav]').forEach((a) => {
      const on = a.dataset.nav.split(',').map((s) => s.trim()).includes(path);
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    // v0.15.2: меню скролиться окремо — показуємо активний пункт, якщо він нижче видимої частини
    const act = $('.app_nav [data-nav].is-active');
    if (act) requestAnimationFrame(() => act.scrollIntoView({ block: 'nearest' }));
    // хлібні крихти = заголовок сторінки (модуль може перевизначити через CRM.crumbs)
    const h1 = $('[data-page-content] h1');
    if (h1) CRM.crumbs(h1.textContent.trim());
    // v0.28.2: Showcase — підрозділ «Кейсів»: Кейси / Showcase
    if (path === '/showcase' && $('.app_nav [data-nav*="/cases"]')) CRM.crumbs([[FOR_CASES_LABEL, '/showcase'], ['Showcase']]);
  }
  /**
   * v0.20 Меню коротше:
   *  - «Моя робота» прибрано (її зміст — на Головній: «Сьогодні», «Мої проєкти», «Мої правки»); сторінка /my-work лишається за посиланням;
   *  - Онбординг ховається для команди, що зареєструвалась понад 30 днів тому (новачкам і поточній сторінці — видно);
   *  - заголовки груп (.app_nav-group) згортають свої пункти; група з активною сторінкою завжди відкрита;
   *    за замовчуванням відкриті «Робота» й активна група; вибір людини пам'ятаємо в localStorage 'crm-nav-closed'.
   */
  function forCases(path) {
    const links = FOR_CASES.map(([href, label]) => [href, label, $(`.app_nav [data-nav][href="${href}"]`)]).filter((x) => x[2]);
    if (!links.length) return;
    const [first, ...rest] = links;
    first[2].dataset.nav = links.map((x) => x[2].dataset.nav).join(',');
    const span = first[2].querySelector('span');
    if (span) span.textContent = FOR_CASES_LABEL;
    rest.forEach((x) => x[2].remove());
    if (links.length < 2 || !links.some(([href]) => href === path) || $('.fc_tabs')) return;
    const bar = document.createElement('nav');
    bar.className = 'tabs_menu fc_tabs';
    bar.setAttribute('aria-label', FOR_CASES_LABEL);
    links.forEach(([href, label]) => {
      const t = document.createElement('a');
      t.className = `tabs_link${href === path ? ' is-active' : ''}`;
      t.href = href;
      t.textContent = label;
      if (href === path) t.setAttribute('aria-current', 'page');
      bar.append(t);
    });
    const head = $('.app_main .page_header') || $('[data-page-content] .page_header');
    if (head) head.before(bar); else ($('.app_main') || document.body).prepend(bar);
  }

  function tidyNav() {
    const nav = $('.app_nav');
    if (!nav) return;
    const path = location.pathname.replace(/\/$/, '') || '/';
    const onPath = (a) => a.dataset.nav.split(',').map((x) => x.trim()).includes(path);
    Object.entries(NAV_MERGE).forEach(([from, to]) => {
      const a = $(`.app_nav [data-nav][href="${from}"]`);
      const b = $(`.app_nav [data-nav][href="${to}"]`);
      if (a && b) { b.dataset.nav = `${b.dataset.nav},${a.dataset.nav}`; a.remove(); }
    });
    forCases(path);
    $$('.app_nav [data-nav]').forEach((a) => {
      const href = a.getAttribute('href');
      if (HIDDEN_PAGES.includes(href)) return a.remove();
      a.title = a.textContent.trim(); // підказка, коли меню згорнуте до іконок
      if (href === '/my-work' && !onPath(a)) a.remove();
      // v0.36 (пін): онбординг зникає з меню одразу після проходження (роль призначено), лишається лише поки сам на ньому
      if (href === '/onboarding' && CRM.role !== 'pending' && !onPath(a)) a.remove();
    });
    if (CRM.role === 'pending') return;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('crm-nav-closed') || 'null'); } catch (e) {}
    const groups = $$('.app_nav-group').filter((g) => !g.hidden);
    groups.forEach((g, i) => {
      const links = [];
      for (let n = g.nextElementSibling; n && !n.classList.contains('app_nav-group'); n = n.nextElementSibling) if (n.matches('[data-nav]')) links.push(n);
      if (!links.length) { g.hidden = true; return; }
      // v0.33 (пін Ксенії): стрілки-згортання лише для груп із 3+ пунктами
      if (links.length < 3) {
        if (links.length <= 1) { g.hidden = true; return; } // 1 пункт — ховаємо заголовок, лишаємо сам пункт
        g.classList.remove('is-collapsible'); // 2 пункти — статичний заголовок без стрілки
        links.forEach((l) => { l.hidden = false; });
        return;
      }
      const name = g.textContent.trim();
      const active = links.some(onPath);
      const closed = !active && (saved ? saved.includes(name) : i > 0);
      g.setAttribute('role', 'button');
      g.tabIndex = 0;
      g.classList.add('is-collapsible');
      const apply = (shut) => {
        g.setAttribute('aria-expanded', String(!shut));
        g.classList.toggle('is-closed', shut);
        links.forEach((l) => { l.hidden = shut; });
      };
      apply(closed);
      const toggle = () => {
        const shut = g.getAttribute('aria-expanded') === 'true';
        apply(shut);
        const list = groups.filter((x) => x.classList.contains('is-closed')).map((x) => x.textContent.trim());
        try { localStorage.setItem('crm-nav-closed', JSON.stringify(list)); } catch (e) {}
      };
      g.addEventListener('click', toggle);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
  }

  /** Хлібні крихти: рядок або масив [[текст, href], …, [поточна]] — тоді попередні рівні клікабельні. */
  CRM.crumbs = (items) => {
    const c = $('[data-crm-crumbs]');
    if (!c) return;
    if (!Array.isArray(items)) { c.textContent = items; return; }
    c.replaceChildren();
    items.forEach(([text, href], i) => {
      if (i) {
        const sep = document.createElement('span');
        sep.className = 'crumbs_sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '/';
        c.appendChild(sep);
      }
      const last = i === items.length - 1;
      const node = document.createElement(last || !href ? 'span' : 'a');
      node.className = last ? 'crumbs_current' : 'crumbs_link';
      node.textContent = text;
      if (node.tagName === 'A') node.href = href;
      if (last) node.setAttribute('aria-current', 'page');
      c.appendChild(node);
    });
  };

  // вхід email + пароль (capture: раніше за Webflow)
  const errorEl = () => $('[data-element="auth-error"]');
  function showError(msg) {
    const el = errorEl();
    if (!el) return CRM.toast(msg);
    el.textContent = msg;
    el.style.display = 'block';
  }
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-element="auth-login"]');
    if (!form) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const fd = new FormData(form);
    const btn = form.querySelector('[type="submit"]');
    if (btn) btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({
      email: String(fd.get('email') || '').trim(),
      password: String(fd.get('password') || ''),
    });
    if (btn) btn.disabled = false;
    if (error) return showError(error.status === 400 ? TEXT.invalid : TEXT.failed);
    location.replace(nextPath());
  }, true);
  document.addEventListener('input', (e) => {
    if (e.target.closest('[data-element="auth-login"]') && errorEl()) errorEl().style.display = 'none';
  });

  sb.auth.onAuthStateChange((event) => {
    const rule = $('[data-crm-guard]')?.dataset.crmGuard;
    if (event === 'SIGNED_OUT' && rule && rule !== 'public' && rule !== 'guest') location.replace(cfg.loginPath);
  });

  // ===================================================================
  // МОДАЛКИ
  // ===================================================================
  let lastFocus = null;
  CRM.modal = {
    open(key) {
      const m = $(`[data-modal="${key}"]`);
      if (!m) return null;
      lastFocus = document.activeElement;
      m.classList.add('is-open');
      html.classList.add('crm-modal-open');
      fillSelects(m);
      setTimeout(() => m.querySelector('input:not([type="hidden"]), textarea, select')?.focus(), 30);
      m.dispatchEvent(new CustomEvent('crm:open', { bubbles: true }));
      return m;
    },
    close(m) {
      m = m || $('[data-modal].is-open');
      if (!m) return;
      m.classList.remove('is-open');
      if (!$('[data-modal].is-open')) html.classList.remove('crm-modal-open');
      lastFocus?.focus?.();
    },
  };

  // ===================================================================
  // ТЕМА
  // ===================================================================
  const media = matchMedia('(prefers-color-scheme: dark)');
  // v0.26: за замовчуванням темна; «Як у системі» тепер зберігається явно ('system')
  CRM.theme = (value) => {
    try { if (value) localStorage.setItem('crm-theme', value); } catch (e) {}
    let saved = null;
    try { saved = localStorage.getItem('crm-theme'); } catch (e) {}
    const pref = saved || 'dark';
    html.setAttribute('data-theme', pref === 'system' ? (media.matches ? 'dark' : 'light') : pref);
    $$('[data-theme-switch] [data-theme-value]').forEach((o) => o.classList.toggle('is-active', o.dataset.themeValue === pref));
  };
  media.addEventListener?.('change', () => CRM.theme());

  // ===================================================================
  // ТАБИ З ПАНЕЛЯМИ
  // [data-tabs="g"] > [data-tab="v"] + будь-де на сторінці [data-tab-panel="g:v"] (кілька панелей на один таб — ок).
  // Хеш #v відкриває таб v; хеш #id відкриває таб, у панелі якого є елемент з цим id (напр. /project?id=…#handoff).
  // ===================================================================
  function showTabPanels(group, value, remember) {
    const panels = $$(`[data-tab-panel^="${group}:"]`);
    if (!panels.length) return;
    panels.forEach((p) => { p.hidden = p.dataset.tabPanel !== `${group}:${value}`; });
    if (remember) history.replaceState(null, '', `${location.pathname}${location.search}#${value}`);
  }
  CRM.showTab = (group, value) => {
    const g = $(`[data-tabs="${group}"]`);
    const tab = g && $(`[data-tab="${value}"]`, g);
    if (!tab) return;
    $$('[data-tab]', g).forEach((t) => { t.classList.toggle('is-active', t === tab); t.setAttribute('aria-selected', t === tab); });
    showTabPanels(group, value, false);
  };
  function initTabPanels() {
    const hash = decodeURIComponent(location.hash.slice(1));
    $$('[data-tabs]').forEach((g) => {
      const group = g.dataset.tabs;
      if (!$(`[data-tab-panel^="${group}:"]`)) return;
      let value = hash && $(`[data-tab="${CSS.escape(hash)}"]`, g) ? hash : null;
      if (!value && hash) {
        const target = document.getElementById(hash)?.closest(`[data-tab-panel^="${group}:"]`);
        if (target) value = target.dataset.tabPanel.split(':')[1];
      }
      value ||= ($('[data-tab].is-active', g) || $('[data-tab]', g))?.dataset.tab;
      if (value) CRM.showTab(group, value);
    });
  }

  // ===================================================================
  // МОБІЛЬНЕ МЕНЮ: data-action="toggle-nav" перемикає html.crm-nav-open (вигляд — у Head сайту)
  // ===================================================================
  function setNav(open) {
    html.classList.toggle('crm-nav-open', open);
    $$('[data-action="toggle-nav"]').forEach((b) => b.setAttribute('aria-expanded', String(open)));
  }
  matchMedia('(min-width: 768px)').addEventListener?.('change', (e) => { if (e.matches) setNav(false); });

  // ===================================================================
  // ПОШУК Cmd+K
  // ===================================================================
  const KIND = { project: 'Project', snippet: 'Snippet', feedback: 'Feedback', font: 'Font', access: 'Access', showcase: 'Showcase', doc: 'Document', ref: 'Reference' };
  let searchInput = null;
  let searchTimer = null;
  function openSearch() {
    const m = CRM.modal.open('search');
    if (!m) return;
    if (!searchInput) {
      const slot = m.querySelector('[data-search-field]');
      searchInput = Object.assign(document.createElement('input'), {
        type: 'search', className: slot.className, placeholder: slot.textContent.trim(), autocomplete: 'off',
      });
      searchInput.setAttribute('aria-label', 'Search');
      searchInput.style.border = '0';
      searchInput.style.outline = 'none';
      slot.replaceWith(searchInput);
      searchInput.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, 200);
      });
    }
    searchInput.value = '';
    showQuick('');
    setTimeout(() => searchInput.focus(), 30);
  }
  // Порожній запит: нещодавно відкриті сторінки + розділи меню (лише доступні ролі — решту bindUI вже прибрав)
  const RECENT_KEY = 'crm-recent';
  const recentPages = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
  CRM.rememberPage = () => {
    if (['/login', '/pending', '/', '/app'].includes(location.pathname)) return;
    const url = location.pathname + location.search;
    const title = document.title.replace(/\s*\|\s*Gapsy CRM$/, '').trim();
    if (!title) return;
    const list = [{ title, url }, ...recentPages().filter((r) => r.url !== url)].slice(0, 6);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch {}
  };
  const navPages = () => $$('[data-nav]').map((a) => ({ title: a.textContent.trim(), url: a.getAttribute('href') }));
  function quickRows(q) {
    const low = q.toLowerCase();
    const match = (r) => !low || r.title.toLowerCase().includes(low);
    const here = location.pathname + location.search;
    return [
      ...(pinsCache || []).filter((r) => r.url !== here && match(r)).slice(0, low ? 3 : 6).map((r) => ({ ...r, type: 'Pinned' })),
      ...recentPages().filter((r) => r.url !== here && match(r)).slice(0, low ? 3 : 5).map((r) => ({ ...r, type: 'Recent' })),
      ...navPages().filter(match).slice(0, low ? 3 : 12).map((r) => ({ ...r, type: 'Section' })),
    ];
  }
  function showQuick(q) {
    const items = CRM.render('search', quickRows(q), (el, r) => {
      el.href = r.url;
      if (/^https?:/i.test(r.url)) { el.target = '_blank'; el.rel = 'noopener'; } // закріплене зовнішнє посилання
    });
    items[0]?.classList.add('is-active');
  }
  async function runSearch() {
    const q = searchInput.value.trim();
    if (q.length < 2) return showQuick(q);
    const { data, error } = await sb.rpc('search_all', { q });
    if (error) return CRM.fail(error);
    if (searchInput.value.trim() !== q) return; // поки чекали відповідь, запит змінився
    const rows = [...data.map((r) => ({ ...r, type: KIND[r.kind] || r.kind })), ...quickRows(q).filter((r) => r.type === 'Section')];
    const items = CRM.render('search', rows, (el, r) => {
      el.href = r.url;
      if (r.kind === 'showcase' || r.kind === 'ref') { el.target = '_blank'; el.rel = 'noopener'; }
    });
    items[0]?.classList.add('is-active');
  }
  /** v0.16: пошук сторінок CRM для вибору (закріплене): q < 2 — розділи меню й нещодавнє, інакше search_all + розділи.
   *  Повертає [{ title, url, type }]. */
  CRM.searchPages = async (q) => {
    q = String(q || '').trim();
    const low = q.toLowerCase();
    const match = (r) => !low || r.title.toLowerCase().includes(low);
    const nav = navPages().filter(match).map((r) => ({ ...r, type: 'Section' }));
    const recent = recentPages().filter(match).map((r) => ({ ...r, type: 'Recent' }));
    if (q.length < 2) return [...nav, ...recent];
    const { data, error } = await sb.rpc('search_all', { q });
    if (error) { console.error('[CRM] search', error); return nav; }
    const found = data.filter((r) => /^\//.test(r.url || '')).map((r) => ({ title: r.title, url: r.url, type: KIND[r.kind] || r.kind }));
    const seen = new Set();
    return [...found, ...nav, ...recent].filter((r) => !seen.has(r.url) && seen.add(r.url));
  };

  function searchKeys(e) {
    const m = $('[data-modal="search"].is-open');
    if (!m) return;
    const items = $$('[data-list="search"] > [data-rendered]');
    if (!items.length) return;
    let i = items.findIndex((x) => x.classList.contains('is-active'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[i]?.classList.remove('is-active');
      i = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[i].classList.add('is-active');
      items[i].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && items[i]) {
      e.preventDefault();
      items[i].click();
    }
  }

  // ===================================================================
  // v0.16 ЗАКРІПЛЕНЕ (швидкий доступ): будь-яка сторінка CRM або зовнішнє посилання.
  // Таблиця pins (title, url): url — або шлях сайту (/project?id=…, /doc?id=…, /leave), або http(s)://…
  // Зірочка у верхній панелі [data-action="pin-page"]: ядро саме додає її перед перемикачем теми
  // (клас як у перемикача), стан — клас is-pinned + aria-pressed. Подія crm:pins — список змінився.
  // ===================================================================
  const PIN_KIND = [[/^\/project\?/, 'Project'], [/^\/doc\?/, 'Document'], [/^\/feedback-item\?/, 'Feedback'], [/^\/snippet\?/, 'Snippet'],
    [/^\/fonts\?id=/, 'Font'], [/^\/access\?id=/, 'Access'], [/^\/reviews\?id=/, 'Review']];
  /** Підпис під закріпленим: тип сторінки CRM або домен зовнішнього посилання. */
  CRM.pinLabel = (url) => {
    if (/^\//.test(url)) return PIN_KIND.find(([re]) => re.test(url))?.[1] || 'CRM section';
    try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
  };
  /** Нормалізує адресу: посилання на цей сайт → шлях (/project?id=…), зовнішнє — лише http(s). Інакше null. */
  CRM.pinUrl = (u) => {
    u = String(u || '').trim();
    if (!u) return null;
    try {
      const x = new URL(u, location.origin);
      if (x.origin === location.origin) return x.pathname + x.search + x.hash;
      if (/^https?:$/.test(x.protocol) && /^https?:\/\//i.test(u)) return x.href;
    } catch {}
    return null;
  };
  let pinsCache = null;
  const herePath = () => location.pathname + location.search;
  const pageTitle = () => document.title.replace(/\s*\|\s*Gapsy CRM$/, '').trim() || $('[data-page-content] h1')?.textContent.trim() || 'Page';
  /** Мої закріплені (кеш; force — перечитати з бази). */
  CRM.pins = async (force) => {
    if (pinsCache && !force) return pinsCache;
    const { data, error } = await sb.from('pins').select('id, title, url').order('sort').order('created_at');
    if (error) { console.error('[CRM] pins', error); return pinsCache || []; }
    pinsCache = data;
    syncPinButton();
    document.dispatchEvent(new CustomEvent('crm:pins', { detail: data }));
    return data;
  };
  CRM.pin = async (title, url) => {
    const u = CRM.pinUrl(url);
    if (!u) throw new Error('The link must start with https:// or point to a CRM page');
    if ((await CRM.pins()).some((p) => p.url === u)) return CRM.toast('Already in quick access');
    const { error } = await sb.from('pins').insert({ title: String(title || '').trim().slice(0, 120) || u, url: u });
    if (error) throw error;
    await CRM.pins(true);
    CRM.toast('Added to quick access');
  };
  CRM.unpin = async (id) => {
    const { error } = await sb.from('pins').delete().eq('id', id);
    if (error) return CRM.fail(error);
    await CRM.pins(true);
    CRM.toast('Removed from quick access');
  };
  function syncPinButton() {
    const on = (pinsCache || []).some((p) => p.url === herePath());
    $$('[data-action="pin-page"]').forEach((b) => {
      const t = on ? 'Remove from quick access' : 'Add to quick access';
      b.classList.toggle('is-pinned', on);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', t);
      b.title = t;
    });
  }
  async function togglePinPage() {
    const p = (await CRM.pins()).find((x) => x.url === herePath());
    if (p) return CRM.unpin(p.id);
    try { await CRM.pin(pageTitle(), herePath()); } catch (err) { CRM.fail(err); }
  }
  const STAR = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z"/></svg>';
  function addPinButton() {
    if (['/app', '/login', '/pending', '/onboarding', '/'].includes(location.pathname)) return;
    if (!$('[data-action="pin-page"]')) {
      const theme = $('[data-action="toggle-theme"]');
      if (!theme) return;
      const b = document.createElement('a');
      b.href = '#';
      b.className = theme.className;
      b.dataset.action = 'pin-page';
      b.setAttribute('role', 'button');
      b.innerHTML = STAR;
      const size = theme.querySelector('svg')?.getAttribute('width');
      if (size) b.querySelector('svg').setAttribute('width', size), b.querySelector('svg').setAttribute('height', size);
      theme.before(b);
    }
    syncPinButton();
  }

  // ===================================================================
  // СПОВІЩЕННЯ
  // ===================================================================
  async function loadNotifications() {
    if (!CRM.can('auth')) return;
    const { data, error } = await sb.from('notifications')
      .select('id, title, url, read_at, created_at').order('created_at', { ascending: false }).limit(20);
    if (error) return console.error('[CRM] notifications', error);
    CRM.render('notifications', data.map((n) => ({ ...n, time: CRM.time(n.created_at) })), (el, n) => {
      el.href = n.url || '#';
      el.classList.toggle('is-unread', !n.read_at);
      el.dataset.id = n.id;
    });
    const unread = data.filter((n) => !n.read_at).length;
    $$('[data-notif-count]').forEach((b) => {
      b.textContent = unread > 9 ? '9+' : unread;
      b.style.display = unread ? '' : 'none';
    });
  }
  function watchNotifications() {
    sb.channel('crm-notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${CRM.user.id}` },
        (p) => { loadNotifications(); CRM.toast(p.new.title); })
      .subscribe();
  }
  async function readNotifications(id) {
    let q = sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null);
    if (id) q = q.eq('id', id);
    await q;
    loadNotifications();
  }
  // v0.11: очистити всі свої сповіщення (кнопка data-action="notifications-clear" у панелі)
  async function clearNotifications() {
    if (!confirm('Clear all notifications?')) return;
    const { error } = await sb.from('notifications').delete().eq('user_id', CRM.user.id);
    if (error) return CRM.fail(error);
    loadNotifications();
  }

  // ===================================================================
  // ДЕЛЕГОВАНІ ПОДІЇ
  // ===================================================================
  document.addEventListener('click', async (e) => {
    // клік по фону модалки
    if (e.target.matches('[data-modal]')) return CRM.modal.close(e.target);

    const panel = $('[data-notif-panel]');
    if (panel && panel.classList.contains('is-open') && !e.target.closest('[data-notif-panel], [data-action="toggle:notifications"]')) {
      panel.classList.remove('is-open');
    }

    // сповіщення: позначити прочитаним при переході
    const notif = e.target.closest('[data-list="notifications"] > [data-rendered]');
    if (notif?.classList.contains('is-unread')) readNotifications(notif.dataset.id);

    // таби
    const tab = e.target.closest('[data-tabs] [data-tab]');
    if (tab) {
      e.preventDefault();
      const group = tab.closest('[data-tabs]');
      $$('[data-tab]', group).forEach((t) => {
        t.classList.toggle('is-active', t === tab);
        t.setAttribute('aria-selected', t === tab);
      });
      showTabPanels(group.dataset.tabs, tab.dataset.tab, true);
      group.dispatchEvent(new CustomEvent('crm:tab', { bubbles: true, detail: { group: group.dataset.tabs, value: tab.dataset.tab } }));
      return;
    }

    // тема в профілі
    const themeOpt = e.target.closest('[data-theme-switch] [data-theme-value]');
    if (themeOpt) { e.preventDefault(); return CRM.theme(themeOpt.dataset.themeValue); }

    // вхід через Google / вихід
    if (e.target.closest('[data-element="auth-google"]')) {
      e.preventDefault();
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + nextPath() } });
      if (error) showError(TEXT.failed);
      return;
    }
    if (e.target.closest('[data-element="auth-logout"]')) {
      e.preventDefault();
      await sb.auth.signOut();
      return location.replace(cfg.loginPath);
    }

    if (html.classList.contains('crm-nav-open') && e.target.closest('.app_nav a, .app_user a')) setNav(false);
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'open:search') { e.preventDefault(); return openSearch(); }
    if (a.startsWith('open:')) { e.preventDefault(); return CRM.modal.open(a.slice(5)); }
    if (a === 'close') { e.preventDefault(); return CRM.modal.close(el.closest('[data-modal]')); }
    if (a === 'toggle:notifications') { e.preventDefault(); return panel?.classList.toggle('is-open'); }
    if (a === 'notifications-read-all') { e.preventDefault(); return readNotifications(); }
    if (a === 'notifications-clear') { e.preventDefault(); return clearNotifications(); }
    if (a === 'pin-page') { e.preventDefault(); return togglePinPage(); }
    if (a === 'toggle-nav') { e.preventDefault(); return setNav(!html.classList.contains('crm-nav-open')); }
    if (a === 'toggle-mini') { e.preventDefault(); return toggleMini(); }
    if (a === 'toggle-theme') {
      e.preventDefault();
      return CRM.theme(html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    }
    if (actions[a]) { e.preventDefault(); actions[a](el, e); }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && $('[data-modal="search"]')) {
      e.preventDefault();
      return openSearch();
    }
    if (e.key === 'Escape') {
      setNav(false);
      $('[data-notif-panel]')?.classList.remove('is-open');
      return CRM.modal.close();
    }
    searchKeys(e);
  });

  // ===================================================================
  // v0.26 БУРГЕР: на десктопі меню згортається до іконок (html.crm-nav-mini, памʼятаємо в localStorage 'crm-nav-mini').
  // Клас ставить ще інлайн-скрипт у Head (без стрибка); на телефоні лишається старий ☰ (toggle-nav).
  // ===================================================================
  // v0.32.1: стрілка-шеврон замість ☰ для згортання меню (пін «лучше тогда стрелочку»); напрям перемикає syncMini
  const BURGER = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="transition:transform .18s ease"><path d="M15 6l-6 6l6 6"/></svg>';
  function addMiniToggle() {
    // v0.36 (пін): згортання живе в самому сайдбарі (у топбарі читалось як кнопка «назад»)
    const side = $('.app_sidebar');
    if (!side || $('[data-action="toggle-mini"]')) return;
    const b = document.createElement('a');
    b.href = '#';
    b.className = 'icon_button app_mini-toggle';
    b.dataset.action = 'toggle-mini';
    b.setAttribute('role', 'button');
    b.innerHTML = BURGER;
    side.prepend(b);
    syncMini();
  }
  function syncMini() {
    const on = html.classList.contains('crm-nav-mini');
    $$('[data-action="toggle-mini"]').forEach((b) => {
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Expand menu' : 'Collapse menu');
      b.title = on ? 'Expand menu' : 'Collapse menu';
      const svg = b.querySelector('svg'); if (svg) svg.style.transform = on ? 'rotate(180deg)' : ''; // v0.32.1: шеврон вправо, коли меню згорнуте
    });
  }
  function toggleMini() {
    const on = !html.classList.contains('crm-nav-mini');
    html.classList.toggle('crm-nav-mini', on);
    try { localStorage.setItem('crm-nav-mini', on ? '1' : '0'); } catch (e) {}
    syncMini();
  }

  // v0.26 ПЛАВНІ ПЕРЕХОДИ: контент сторінки згасає перед переходом за внутрішнім посиланням (поява — CSS, блок 21).
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || reduceMotion.matches) return;
    const a = e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download') || a.dataset.action) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) return;
    let url;
    try { url = new URL(href, location.href); } catch { return; }
    if (url.origin !== location.origin || (url.pathname === location.pathname && url.search === location.search)) return;
    e.preventDefault();
    html.classList.add('crm-leaving');
    setTimeout(() => { location.href = url.href; }, 140);
  });
  // повернення «Назад» з bfcache — прибираємо згасання
  window.addEventListener('pageshow', () => html.classList.remove('crm-leaving'));

  // ===================================================================
  // МОДУЛІ
  // ===================================================================
  function loadModules() {
    MODULES.forEach((name) => {
      const els = $$(`[data-element="${name}"]`);
      if (!els.length) return;
      const s = document.createElement('script');
      s.src = `${cfg.modulesBase}${name}.js`;
      s.onload = () => els.forEach((el) => {
        try { registry[name]?.(el, CRM); } catch (err) { console.error(`[CRM] ${name}:`, err); }
      });
      s.onerror = () => console.error(`[CRM] Module failed to load ${name}`);
      document.head.appendChild(s);
    });
  }

  // ===================================================================
  // СТАРТ
  // ===================================================================
  const domReady = new Promise((r) =>
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', r, { once: true }) : r());

  Promise.all([loadProfile(), domReady])
    .then(() => {
      if (!guard()) return;
      i18nStatic(document);
      CRM.theme();
      bindUI();
      initTabPanels();
      html.classList.remove('crm-loading');
      if (!OFF.notifications && CRM.can('auth') && $('[data-notif-panel]')) { loadNotifications(); watchNotifications(); }
      if (CRM.can('staff')) { if (!OFF.pinStar) addPinButton(); CRM.pins(); } // v0.16 швидкий доступ
      addMiniToggle();
      loadModules();
      setTimeout(() => CRM.rememberPage(), 2000);
      document.dispatchEvent(new CustomEvent('crm:ready', { detail: CRM }));
    })
    .catch((err) => {
      console.error('[CRM] init:', err);
      html.classList.remove('crm-loading');
    });
})();
