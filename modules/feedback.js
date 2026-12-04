/* Gapsy CRM · modules/feedback.js — Правки (/feedback, /feedback?project=<id>)
 * Розмітка: [data-element="feedback"], таби data-tabs="status" (open | overdue | resolved | mine), список data-list="feedback",
 * у шаблоні [data-field="status|priority|due|title|project|assignee|files|time"],
 * форма data-form="feedback-new" (+ поля priority, due_date) з дропзоною data-dropzone="feedback" і прев'ю [data-upload-previews].
 * v0.4: пріоритет і дедлайн; відкриті правки сортуються: пріоритет → дедлайн → новіші. */
CRM.module('feedback', (root, { sb, user, render, onSubmit, modal, toast, time, dropzone, upload, param, name, crumbs, due, feedbackSort, feedbackBadges }) => {
  const projectId = param('project');
  // v0.27 (пін 4–5): окремого розділу «Правки» немає — правки живуть в «Огляді проєктів». Без ?project= ведемо туди.
  if (!projectId) { location.replace('/projects'); return; }
  let rows = [];
  let tab = 'all'; // таби прибрано: відкриті вгорі (за пріоритетом і дедлайном), закриті нижче
  const shots = dropzone(root.querySelector('[data-dropzone="feedback"]'));

  async function load() {
    let q = sb.from('feedback')
      .select(`id, title, status, priority, due_date, created_at, author_id, assignee_id,
        project:projects(id, name),
        assignee:profiles!feedback_assignee_id_fkey(full_name, email),
        feedback_files(count)`)
      .order('created_at', { ascending: false })
      .limit(200); // simplified: без пагінації; додати, коли правок стане > 200
    if (projectId) q = q.eq('project_id', projectId);
    const { data, error } = await q;
    if (error) return CRM.fail(error);
    rows = data;
    // v0.28.2: Проєкти / <проєкт> / Правки — і коли правок ще немає (назву беремо з проєкту)
    if (projectId) {
      let pr = data[0]?.project;
      if (!pr) ({ data: pr } = await sb.from('projects').select('id, name').eq('id', projectId).maybeSingle());
      if (pr) crumbs([['Projects', '/projects'], [pr.name, `/project?id=${pr.id}`], ['Feedback']]);
    }
    draw();
    // «+ Правка» з «Огляду проєктів» (?new=1) — одразу відкриваємо форму з підставленим проєктом
    if (param('new') && !opened) { opened = true; root.querySelector('[data-action="open:feedback-new"]')?.click(); }
  }

  let opened = false;
  const isOpen = (f) => f.status !== 'resolved';
  const FILTERS = {
    open: isOpen,
    overdue: (f) => isOpen(f) && due(f.due_date)?.overdue,
    mine: (f) => f.author_id === user.id || f.assignee_id === user.id,
  };

  function draw() {
    const list = tab === 'all'
      ? [...rows.filter(isOpen).sort(feedbackSort), ...rows.filter((f) => !isOpen(f))]
      : rows.filter(FILTERS[tab] || ((f) => f.status === tab));
    if (tab !== 'all' && tab !== 'resolved') list.sort(feedbackSort);
    render('feedback', list.map((f) => ({
      ...f,
      project: f.project?.name || '—',
      assignee: f.assignee ? name(f.assignee) : 'Unassigned',
      files: `📎 ${f.feedback_files?.[0]?.count || 0}`,
      time: time(f.created_at),
    })), (el, f) => {
      el.href = `/feedback-item?id=${f.id}`;
      feedbackBadges(el, f);
    });
    // лічильник на табі «Прострочені»
    const n = rows.filter(FILTERS.overdue).length;
    root.querySelectorAll('[data-count="overdue"]').forEach((c) => { c.textContent = n; c.hidden = !n; });
  }

  // Нова правка: якщо відкрито з фільтром проєкту — підставляємо його
  root.addEventListener('crm:open', async () => {
    if (!projectId) return;
    await CRM.options('projects');
    setTimeout(() => {
      const sel = root.querySelector('[data-form="feedback-new"] [name="project_id"]');
      if (sel) sel.value = projectId;
    }, 0);
  });

  onSubmit('feedback-new', async (d, form) => {
    const { data: item, error } = await sb.from('feedback').insert({
      title: d.title.trim(),
      project_id: d.project_id || null,
      assignee_id: d.assignee_id || null,
      page_url: (d.page_url || '').trim() || null,
      description: (d.description || '').trim() || null,
      priority: d.priority || 'normal',
      due_date: d.due_date || null,
    }).select('id').single();
    if (error) throw error;
    if (shots.files.length) {
      const paths = await Promise.all(shots.files.map((f) => upload(f, `feedback/${item.id}`)));
      const { error: e2 } = await sb.from('feedback_files').insert(paths.map((path) => ({ feedback_id: item.id, path })));
      if (e2) throw e2;
    }
    form.reset();
    shots.reset();
    modal.close();
    toast('Feedback created');
    load();
  });

  root.addEventListener('crm:tab', (e) => { tab = e.detail.value; draw(); });
  load();
});
