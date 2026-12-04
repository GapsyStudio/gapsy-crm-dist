/* Gapsy CRM · modules/access.js — Доступи (/access, /access?id=<id>)
 * Сервіси з підписками й курси / навчальні платформи. Список бачить уся команда;
 * логін і пароль — лише PM/admin (Supabase Vault, функції access_reveal / access_set_secret / access_clear_secret).
 * Розмітка: [data-element="access"]
 *   таби data-tabs="access" (service | course), пошук [data-access-search] у формі data-form="access-search",
 *   список data-list="access" (поля name, host, notes, secret; дії access-edit, access-reveal, access-secret),
 *   лічильники [data-count="service|course"], кнопка data-action="access-new".
 *   Модалки: data-modal="access-item" (форма data-form="access-item": kind, name, url, notes; дія access-delete),
 *            data-modal="access-secret" (форма data-form="access-secret": login, password, extra; дія access-clear),
 *            data-modal="access-reveal" (поля [data-reveal="login|password|extra"], дії access-copy з data-copy, таймер [data-reveal-timer]).
 *   Кнопки лише для PM/admin позначені data-crm-role="pm,admin" (ядро прибирає їх для інших ролей).
 * Секрети ніколи не пишемо в консоль, тости чи DOM поза модалкою показу; модалка очищається при закритті й через 60 с.
 * v0.12:
 *   підписки — у формі access-item поля price, currency (select data-options="currency"), period (data-options="period"), renews_on;
 *     у картці поля price («15 USD / міс»), renews («Продовження 12 лист.», [data-field="renews"] отримує is-red, якщо ≤ 7 днів);
 *     підсумок [data-subs-total] («Підписки ≈ $45/міс»).
 *   тимчасовий доступ — у картці кнопки data-action="access-request" (попросити; для всіх, крім PM/admin)
 *     і data-action="access-reveal" з атрибутом data-access-grant (показати, поки діє схвалений запит; без data-crm-role);
 *     поле [data-field="grant"] («Доступ до 14:30» / «Запит надіслано»).
 *     Модалка data-modal="access-request" (форма data-form="access-request": reason).
 *     PM/admin: секція [data-access-requests] зі списком data-list="access-requests" (поля who, item, reason, time;
 *     кнопки data-action="areq-approve" data-hours="1|24|168" і data-action="areq-decline").
 * v0.17: спільні доступи (is_shared) — пароль бачить уся команда без запиту, кожен перегляд у журналі.
 *   Позначку ставить PM/admin чекбоксом «Спільний» у формі access-item (модуль додає його сам; RPC access_set_shared).
 *   У картці: бейдж [data-field="secret"] = «Спільний», кнопка показу з data-access-grant доступна всім, «Попросити» ховається.
 * v0.31 (пін 9): «Кому видно» — як канали Slack / приватні списки ClickUp. У формі access-item автор запису (або admin)
 *   обирає «Everyone in the team» або «Only selected people» + список людей. Приватний запис бачать лише автор, вибрані й admin;
 *   решта не знає, що він існує (RLS, міграція 030: access_items.restricted, access_item_members). Елементи створює модуль. */
CRM.module('access', async (root, CRM) => {
  const { sb, render, onSubmit, modal, toast, action, param, can, time } = CRM;
  const KIND = { service: 'Service', course: 'Course / platform' };
  CRM.optionLists['access-kind'] = Object.entries(KIND);
  const safeUrl = (u) => (u && /^https?:\/\//i.test(u) ? u : null);
  const host = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return ''; } };
  const isManager = can('pm,admin');
  CRM.optionLists.currency = [['USD', 'USD'], ['EUR', 'EUR'], ['UAH', 'UAH']];
  CRM.optionLists.period = [['month', 'Monthly'], ['year', 'Yearly'], ['once', 'One-time']];
  const PERIOD_SHORT = { month: 'mo', year: 'yr' };
  const SIGN = { USD: '$', EUR: '€', UAH: '₴' };
  const money = (v, c) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${c || 'USD'}`;
  const daysTo = (d) => Math.ceil((new Date(`${d}T00:00:00`) - new Date(new Date().toDateString())) / 864e5);
  let mine = [];       // мої запити (для не-PM): pending або чинні approved
  let requests = [];   // запити, що чекають (для PM/admin)

  let items = [];
  let tab = 'service'; // v0.26: таби прибрано — показуємо всі записи; tab лишився лише як тип нового запису
  let query = '';
  let current = null; // запис у модалці

  let people = [];       // v0.31: люди команди для «Кому видно»
  let members = {};      // item_id → [user_id] (RLS віддає лише записи, якими людина керує, або себе)
  let hasVis = true;     // міграцію 030 запущено
  async function load() {
    const COLS = 'id, kind, name, url, notes, secret_id, secret_set_at, updated_at, price, currency, period, renews_on, is_shared';
    let { data, error } = await sb.from('access_items').select(`${COLS}, restricted, created_by`).order('name');
    if (error && /restricted/.test(error.message || '')) { hasVis = false; ({ data, error } = await sb.from('access_items').select(COLS).order('name')); }
    if (error) return CRM.fail(error);
    items = data || [];
    if (hasVis) {
      const { data: ms } = await sb.from('access_item_members').select('item_id, user_id');
      members = {};
      (ms || []).forEach((r) => { (members[r.item_id] ||= []).push(r.user_id); });
    }
    // запити доступу: свої (RLS віддає лише свої) або всі, що чекають (PM/admin)
    const { data: reqs } = await sb.from('access_requests')
      .select('id, item_id, requester, reason, status, expires_at, created_at, who:profiles!access_requests_requester_fkey(full_name, email)')
      .or(`status.eq.pending,expires_at.gt."${new Date().toISOString()}"`).order('created_at', { ascending: false });
    const me = CRM.user?.id;
    mine = (reqs || []).filter((r) => r.requester === me);
    requests = isManager ? (reqs || []).filter((r) => r.status === 'pending') : [];
    draw();
    drawRequests();
  }

  function draw() {
    const q = query.toLowerCase();
    const rows = items.filter((i) => (!q || i.name.toLowerCase().includes(q) || (i.notes || '').toLowerCase().includes(q) || (i.url || '').toLowerCase().includes(q)));
    render('access', rows.map((i) => ({
      ...i,
      host: host(i.url),
      notes: i.notes || '',
      secret: i.secret_id ? (i.is_shared ? 'Shared' : 'Has access') : 'No access',
      updated: i.secret_set_at ? `Password changed ${time(i.secret_set_at)}` : '',
      price: '', // v0.26: ціни не показуємо
      renews: i.renews_on ? `Renews ${CRM.date(i.renews_on, { day: 'numeric', month: 'short' })}` : '',
      grant: grantText(i),
    })), (el, i) => {
      el.dataset.id = i.id;
      drawLogo(el, i);
      drawPrivate(el, i);
      const link = el.querySelector('[data-access-link]');
      if (link) {
        const url = safeUrl(i.url);
        link.hidden = !url;
        if (url) { link.href = url; link.target = '_blank'; link.rel = 'noopener'; }
      }
      const badge = el.querySelector('[data-field="secret"]');
      if (badge) { badge.classList.toggle('is-green', !!i.secret_id); }
      const notes = el.querySelector('[data-field="notes"]');
      if (notes) notes.hidden = !i.notes;
      // «Показати» — лише якщо доступ уже збережено (PM/admin); для інших — лише з чинним схваленим запитом
      const g = grantOf(i);
      const open = g.active || !!i.is_shared; // спільний — як чинний дозвіл для всієї команди
      el.querySelectorAll('[data-action="access-reveal"]').forEach((b) => {
        b.toggleAttribute('hidden', !i.secret_id || (b.hasAttribute('data-access-grant') ? isManager || !open : false));
      });
      el.querySelector('[data-action="access-request"]')?.toggleAttribute('hidden', isManager || !i.secret_id || open || g.pending);
      ['price', 'renews', 'grant'].forEach((k) => {
        const f = el.querySelector(`[data-field="${k}"]`);
        if (f) f.hidden = !f.textContent;
      });
      const ren = el.querySelector('[data-field="renews"]');
      if (ren) ren.classList.toggle('is-red', !!i.renews_on && daysTo(i.renews_on) <= 7);
    });
    drawTotal();
    ['service', 'course'].forEach((k) => root.querySelectorAll(`[data-count="${k}"]`)
      .forEach((c) => { c.textContent = items.filter((i) => i.kind === k).length; }));
  }

  // v0.28 (пін 9): логотип сервісу — іконка сайту за адресою (Google favicons); без адреси або якщо іконки немає — перша літера.
  // v0.28.1: без адреси шукаємо домен за назвою (відомі програми); «drive.google.com» у курсах — це не логотип сервісу, теж за назвою.
  const KNOWN = [
    [/after effects|illustrator|photoshop|premiere|indesign|lightroom|adobe/i, 'adobe.com'], [/figma/i, 'figma.com'], [/webflow/i, 'webflow.com'],
    [/cinema ?4d|maxon/i, 'maxon.net'], [/blender/i, 'blender.org'], [/framer/i, 'framer.com'], [/notion/i, 'notion.so'], [/slack/i, 'slack.com'],
    [/clickup/i, 'clickup.com'], [/hubstaff/i, 'hubstaff.com'], [/gsap/i, 'gsap.com'], [/spline/i, 'spline.design'], [/midjourney/i, 'midjourney.com'],
    [/chatgpt|openai/i, 'openai.com'], [/claude|anthropic/i, 'claude.ai'], [/canva/i, 'canva.com'], [/envato/i, 'envato.com'], [/shutterstock/i, 'shutterstock.com'],
    [/miro/i, 'miro.com'], [/github/i, 'github.com'], [/shopify/i, 'shopify.com'], [/gmail|e-?mail|пошта/i, 'gmail.com'], [/google/i, 'google.com'],
  ];
  const logoHost = (i) => {
    const h = host(i.url);
    if (h && !/^(drive|docs)\.google\.com$/.test(h)) return h;
    const k = KNOWN.find(([re]) => re.test(i.name || ''));
    return k ? k[1] : h;
  };
  function drawLogo(card, i) {
    const headBox = card.querySelector('.card_header') || card;
    let logo = headBox.querySelector(':scope > .access_logo');
    if (!logo) { logo = document.createElement('span'); logo.className = 'access_logo'; logo.setAttribute('aria-hidden', 'true'); headBox.prepend(logo); }
    logo.textContent = (i.name || '?').trim().charAt(0).toUpperCase();
    logo.querySelector('img')?.remove();
    const h = logoHost(i);
    if (!h) return;
    const img = new Image(); // без loading=lazy: картинка ще не в DOM, «ліниву» браузер не вантажить
    img.alt = ''; img.decoding = 'async';
    img.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(h)}&sz=64`;
    // Google віддає сіру «кулю» 16×16, коли іконки немає — тоді лишаємо літеру
    img.onload = () => { if (img.naturalWidth > 16) { logo.textContent = ''; logo.append(img); } };
  }

  // v0.31: позначка приватного запису на картці
  function drawPrivate(card, i) {
    const meta = card.querySelector('.mood_meta') || card.querySelector('.card_header') || card;
    let b = meta.querySelector(':scope > .access_private');
    if (!i.restricted) { b?.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'access_private list_meta'; meta.append(b); }
    const n = (members[i.id] || []).length;
    b.textContent = i.created_by === CRM.user?.id || can('admin') ? `🔒 Private · ${n + 1} ${n ? 'people' : 'person'}` : '🔒 Private';
    b.title = 'Only selected people see this access';
  }
  const canManageVis = (i) => hasVis && (!i || i.created_by === CRM.user?.id || can('admin'));
  async function loadPeople() {
    if (people.length) return people;
    const { data } = await sb.from('profiles').select('id, full_name, email, role').neq('role', 'pending').order('full_name');
    people = (data || []).filter((p) => p.id !== CRM.user?.id && p.role !== 'pending');
    return people;
  }
  // секція «Who can see» у формі запису
  async function drawVisibility(f, i) {
    f.querySelector('.access_vis')?.remove();
    if (!canManageVis(i)) return;
    await loadPeople();
    const wrap = document.createElement('fieldset');
    wrap.className = 'access_vis';
    const chosen = new Set(i ? members[i.id] || [] : []);
    wrap.innerHTML = '<legend class="form_label">Who can see</legend>'
      + '<label class="check_field"><input type="radio" name="vis" value="all"> <span>Everyone in the team</span></label>'
      + '<label class="check_field"><input type="radio" name="vis" value="some"> <span>Only selected people — others won\'t know it exists</span></label>'
      + '<div class="access_vis-people" hidden></div>';
    const list = wrap.querySelector('.access_vis-people');
    people.forEach((p) => {
      const row = document.createElement('label');
      row.className = 'check_field';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.name = 'vis_user'; cb.value = p.id; cb.checked = chosen.has(p.id);
      const t = document.createElement('span');
      t.textContent = `${p.full_name || p.email} · ${p.role}`;
      row.append(cb, ' ', t);
      list.append(row);
    });
    const note = document.createElement('div');
    note.className = 'list_meta';
    note.textContent = 'You and admins always see it.';
    list.append(note);
    const restricted = !!i?.restricted;
    wrap.querySelector(`[value="${restricted ? 'some' : 'all'}"]`).checked = true;
    list.hidden = !restricted;
    wrap.addEventListener('change', (e) => { if (e.target.name === 'vis') list.hidden = e.target.value !== 'some'; });
    (f.querySelector('.modal_body') || f).append(wrap);
  }
  async function saveVisibility(f, id, prev) {
    const vis = f.querySelector('.access_vis');
    if (!vis) return;
    const restricted = vis.querySelector('[name="vis"]:checked')?.value === 'some';
    const want = restricted ? [...vis.querySelectorAll('[name="vis_user"]:checked')].map((c) => c.value) : [];
    const had = new Set(prev ? members[prev.id] || [] : []);
    const add = want.filter((u) => !had.has(u));
    const del = [...had].filter((u) => !want.includes(u));
    // спершу люди, потім прапорець — щоб вибрані не «зникли» ні на мить
    if (add.length) { const { error } = await sb.from('access_item_members').insert(add.map((user_id) => ({ item_id: id, user_id }))); if (error) throw error; }
    if (del.length) { const { error } = await sb.from('access_item_members').delete().eq('item_id', id).in('user_id', del); if (error) throw error; }
    if (!!prev?.restricted !== restricted) { const { error } = await sb.from('access_items').update({ restricted }).eq('id', id); if (error) throw error; }
  }

  function grantOf(i) {
    const rs = mine.filter((r) => r.item_id === i.id);
    const ok = rs.find((r) => r.status === 'approved' && new Date(r.expires_at) > new Date());
    return { active: !!ok, until: ok?.expires_at, pending: rs.some((r) => r.status === 'pending') };
  }
  function grantText(i) {
    if (isManager || i.is_shared) return '';
    const g = grantOf(i);
    if (g.active) return `Access to ${new Date(g.until).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    return g.pending ? 'Request sent' : '';
  }
  // підсумок підписок за місяць (річні ділимо на 12, разові не рахуємо), по валютах
  function drawTotal() {
    const el = root.querySelector('[data-subs-total]');
    if (!el) return;
    if (true) { el.hidden = true; return; } // v0.26: підсумок цін прибрано
    const sum = {};
    items.forEach((i) => {
      if (i.price == null || !['month', 'year'].includes(i.period)) return;
      sum[i.currency] = (sum[i.currency] || 0) + (i.period === 'year' ? i.price / 12 : Number(i.price));
    });
    const parts = Object.entries(sum).map(([c, v]) => `${SIGN[c] || ''}${Math.round(v).toLocaleString('en-US')}${SIGN[c] ? '' : ` ${c}`}`);
    const soon = items.filter((i) => i.renews_on && daysTo(i.renews_on) >= 0 && daysTo(i.renews_on) <= 7).length;
    el.textContent = parts.length ? `Subscriptions ≈ ${parts.join(' + ')} / mo${soon ? ` · renewals this week: ${soon}` : ''}` : '';
    el.hidden = !parts.length;
  }
  function drawRequests() {
    const box = root.querySelector('[data-access-requests]');
    if (box) box.hidden = !requests.length;
    render('access-requests', requests.map((r) => ({
      ...r, who: CRM.name(r.who), item: items.find((i) => i.id === r.item_id)?.name || '—', reason: r.reason || '', time: time(r.created_at),
    })), (el, r) => {
      el.dataset.reqId = r.id;
      const rs = el.querySelector('[data-field="reason"]');
      if (rs) rs.hidden = !r.reason;
    });
  }

  // ---------- тимчасовий доступ ----------
  let requestFor = null;
  action('access-request', (el) => {
    requestFor = byEl(el);
    if (!requestFor) return;
    const m = modal.open('access-request');
    m?.querySelector('form')?.reset();
    titleIn(m, requestFor.name);
  });
  onSubmit('access-request', async (d) => {
    if (!requestFor) return;
    const { error } = await sb.from('access_requests').insert({ item_id: requestFor.id, reason: (d.reason || '').trim() || null });
    if (error) throw error;
    modal.close();
    toast('Request sent to the PM');
    load();
  });
  async function decide(el, approve) {
    const id = el.closest('[data-req-id]')?.dataset.reqId;
    if (!id) return;
    const hours = Number(el.dataset.hours) || 24;
    const { error } = await sb.rpc('access_request_decide', { request: id, approve, grant_hours: approve ? hours : null });
    if (error) return CRM.fail(error);
    toast(approve ? `Access granted for ${hours === 1 ? '1 h' : hours === 24 ? '24 h' : '7 days'}` : 'Request declined');
    load();
  }
  action('areq-approve', (el) => decide(el, true));
  action('areq-decline', (el) => decide(el, false));

  root.addEventListener('crm:tab', (e) => { if (e.detail.group === 'access') { tab = e.detail.value; draw(); } });
  const search = root.querySelector('[data-access-search]');
  search?.addEventListener('input', () => { query = search.value.trim(); draw(); });
  onSubmit('access-search', async () => {}); // Enter не відправляє форму у Webflow

  const byEl = (el) => items.find((i) => i.id === el.closest('[data-id]')?.dataset.id);
  const titleIn = (m, text) => m?.querySelectorAll('[data-access-title]').forEach((t) => { t.textContent = text; });

  // ---------- сервіс: створити / редагувати ----------
  async function openItem(i) {
    current = i || null;
    const m = modal.open('access-item');
    if (!m) return;
    await CRM.fillSelects(m);
    const f = m.querySelector('[data-form="access-item"]');
    f.reset();
    if (f.elements.kind) f.elements.kind.value = i?.kind || tab;
    if (f.elements.name) f.elements.name.value = i?.name || '';
    if (f.elements.url) f.elements.url.value = i?.url || '';
    if (f.elements.notes) f.elements.notes.value = i?.notes || '';
    if (f.elements.price) f.elements.price.value = i?.price ?? '';
    if (f.elements.currency) f.elements.currency.value = i?.currency || 'USD';
    if (f.elements.period) f.elements.period.value = i?.period || '';
    if (f.elements.renews_on) f.elements.renews_on.value = i?.renews_on || '';
    // v0.17: «Спільний» — лише для PM/admin; чекбокс додаємо самі, якщо в Designer його немає
    if (isManager && !f.elements.is_shared) {
      const row = document.createElement('label');
      row.className = 'check_field';
      row.innerHTML = '<input type="checkbox" name="is_shared"> <span>Shared account — the whole team can see the password without a request</span>';
      (f.querySelector('.modal_body') || f).append(row);
    }
    if (f.elements.is_shared) f.elements.is_shared.checked = !!i?.is_shared;
    titleIn(m, i ? i.name : 'New access');
    m.querySelector('[data-action="access-delete"]')?.toggleAttribute('hidden', !i);
    await drawVisibility(f, i); // v0.31
  }
  action('access-new', () => openItem(null));
  action('access-edit', (el) => openItem(byEl(el)));

  onSubmit('access-item', async (d) => {
    const name = (d.name || '').trim();
    const url = (d.url || '').trim();
    if (!name) return toast('Enter a name');
    if (url && !safeUrl(url)) return toast('The link must start with https://');
    const price = String(d.price ?? '').replace(',', '.').trim();
    if (price && !(Number(price) >= 0)) return toast('Price must be a number, e.g. 15 or 9.99');
    const row = {
      kind: d.kind === 'course' ? 'course' : 'service', name, url: url || null, notes: (d.notes || '').trim() || null,
      price: price ? Number(price) : null,
      currency: ['USD', 'EUR', 'UAH'].includes(d.currency) ? d.currency : 'USD',
      period: ['month', 'year', 'once'].includes(d.period) ? d.period : null,
      renews_on: /^\d{4}-\d{2}-\d{2}$/.test(d.renews_on || '') ? d.renews_on : null,
    };
    let id = current?.id;
    if (id) {
      const { error } = await sb.from('access_items').update(row).eq('id', id);
      if (error) throw error;
    } else {
      // v0.31: приватний одразу при створенні — щоб запис ні на мить не був видний усім
      const fv = document.querySelector('[data-form="access-item"] .access_vis [name="vis"]:checked');
      if (hasVis && fv?.value === 'some') row.restricted = true;
      const { data, error } = await sb.from('access_items').insert(row).select('id').single();
      if (error) throw error;
      id = data.id;
    }
    const wasNew = !current;
    await saveVisibility(document.querySelector('[data-form="access-item"]'), id, current || { id, restricted: !!row.restricted }); // v0.31
    if (isManager && 'is_shared' in d && !!d.is_shared !== !!current?.is_shared) {
      const { error } = await sb.rpc('access_set_shared', { item: id, flag: !!d.is_shared });
      if (error) throw error;
    }
    modal.close();
    tab = row.kind;
    syncTab();
    await load();
    // новий запис: PM/admin одразу пропонуємо ввести доступ
    if (wasNew && isManager) openSecret(items.find((i) => i.id === id) || { id, ...row, secret_id: null });
    else toast(wasNew ? 'Added' : 'Saved');
  });

  action('access-delete', async () => {
    if (!current || !confirm(`Delete “${current.name}” along with its access?`)) return;
    const { error } = await sb.from('access_items').delete().eq('id', current.id);
    if (error) return CRM.fail(error);
    modal.close();
    toast('Deleted');
    load();
  });

  // ---------- доступ: записати (PM/admin) ----------
  function openSecret(i) {
    if (!i) return;
    current = i;
    const m = modal.open('access-secret');
    if (!m) return;
    const f = m.querySelector('[data-form="access-secret"]');
    f.reset();
    titleIn(m, i.name);
    const hint = m.querySelector('[data-secret-hint]');
    if (hint) hint.textContent = i.secret_id
      ? 'Access is already saved. Empty fields keep the old values.'
      : 'Login and password are encrypted in the Vault. Only PM and admin can view them.';
    m.querySelector('[data-action="access-clear"]')?.toggleAttribute('hidden', !i.secret_id);
  }
  action('access-secret', (el) => openSecret(byEl(el)));

  onSubmit('access-secret', async (d, form) => {
    if (!current) return;
    const login = (d.login || '').trim();
    const password = d.password || '';
    const extra = (d.extra || '').trim();
    if (!current.secret_id && (!login || !password)) return toast('Enter a login and password');
    if (!login && !password && !extra) return toast('Nothing changed');
    const { error } = await sb.rpc('access_set_secret', { item: current.id, login, password, extra: extra || null });
    form.reset(); // пароль не лишаємо в полі
    if (error) throw error;
    modal.close();
    toast('Access saved');
    load();
  });

  action('access-clear', async () => {
    if (!current?.secret_id || !confirm(`Remove the saved access to “${current.name}»?`)) return;
    const { error } = await sb.rpc('access_clear_secret', { item: current.id });
    if (error) return CRM.fail(error);
    modal.close();
    toast('Access removed');
    load();
  });

  // ---------- доступ: показати (PM/admin, логується) ----------
  const revealModal = document.querySelector('[data-modal="access-reveal"]');
  const revealed = {};
  let revealTimer = null;
  const clearReveal = () => {
    clearInterval(revealTimer);
    revealTimer = null;
    Object.keys(revealed).forEach((k) => { delete revealed[k]; });
    revealModal?.querySelectorAll('[data-reveal]').forEach((el) => { el.textContent = '—'; });
  };
  if (revealModal) new MutationObserver(() => {
    if (!revealModal.classList.contains('is-open')) clearReveal();
  }).observe(revealModal, { attributes: true, attributeFilter: ['class'] });

  action('access-reveal', async (el) => {
    const i = byEl(el);
    if (!i) return;
    const { data, error } = await sb.rpc('access_reveal', { item: i.id });
    if (error) return CRM.fail(error);
    const s = Array.isArray(data) ? data[0] : data;
    if (!s) return toast('Access not saved');
    clearReveal();
    Object.assign(revealed, { login: s.login || '', password: s.password || '', extra: s.extra || '' });
    const m = modal.open('access-reveal');
    titleIn(m, i.name);
    m.querySelectorAll('[data-reveal]').forEach((r) => {
      const k = r.dataset.reveal;
      r.textContent = revealed[k] || '—';
      r.closest('[data-reveal-row]')?.toggleAttribute('hidden', k === 'extra' && !revealed.extra);
    });
    // автоприховування через 60 с
    let left = 60;
    const timer = m.querySelector('[data-reveal-timer]');
    const tick = () => { if (timer) timer.textContent = `Hides in ${left} s`; };
    tick();
    revealTimer = setInterval(() => {
      left -= 1;
      tick();
      if (left <= 0) modal.close(m);
    }, 1000);
  });

  action('access-copy', async (el) => {
    const value = revealed[el.dataset.copy];
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast(el.dataset.copy === 'password' ? 'Password copied' : 'Copied');
    } catch (err) {
      // запасний варіант: виділити текст, щоб скопіювати вручну
      const node = revealModal?.querySelector(`[data-reveal="${el.dataset.copy}"]`);
      if (node) { const r = document.createRange(); r.selectNodeContents(node); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
      toast('Press ⌘C to copy');
    }
  });

  // ---------- старт ----------
  function syncTab() {
    root.querySelectorAll('[data-tabs="access"] [data-tab]').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === tab);
      t.setAttribute('aria-selected', t.dataset.tab === tab);
    });
  }
  await load();
  if (location.hash === '#requests') root.querySelector('[data-access-requests]')?.scrollIntoView({ block: 'start' });
  const openId = param('id');
  const target = openId && items.find((i) => i.id === openId);
  if (target) {
    tab = target.kind;
    syncTab();
    draw();
    root.querySelector(`[data-list="access"] > [data-id="${target.id}"]`)?.scrollIntoView({ block: 'center' });
  }
});
