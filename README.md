# gapsy-crm-dist

Публічна збірка Gapsy CRM для сайту (jsDelivr). Тут лише код, який і так завантажує браузер.
Вихідний код, SQL, тести й нотатки — у приватному репо `GapsyStudio/gapsy-crm`.

Підключення (Webflow → Site Settings → Custom Code):
- Head: `https://cdn.jsdelivr.net/gh/GapsyStudio/gapsy-crm-dist@<tag>/crm-core.js`, модулі — `@<tag>/modules/`
- Footer сайтів для рев'ю: `https://cdn.jsdelivr.net/gh/GapsyStudio/gapsy-crm-dist@<tag>/review-bridge.js`

Секретів тут немає й бути не повинно: захист даних — права доступу (RLS) у Supabase.
