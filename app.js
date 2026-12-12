const $ = (selector) => document.querySelector(selector);
const state = { db: null, notes: [], activeId: null, images: [], imageUrls: [], saveTimer: null, pendingImports: new Map(), importBusy: false, reminders: [], usage: [], selectedCalendarDate: '', calendarMonth: null, reminderTimer: null, workspaceObserver: null };
const DB_NAME = 'laonote-v1';
const STORE_NOTES = 'notes';
const STORE_IMAGES = 'images';
const APP_STATE_ID = '__note_for_life_local_preferences__';

function uid() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function currentLanguage() { try { return localStorage.getItem('note-language') === 'en' ? 'en' : 'th'; } catch { return 'th'; } }
function formatDate(value) { return new Intl.DateTimeFormat(currentLanguage() === 'en' ? 'en-US' : 'th-TH', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)); }
function formatDateTime(value) { const date = new Date(value); return `${formatDate(date)} · ${new Intl.DateTimeFormat(currentLanguage() === 'en' ? 'en-US' : 'th-TH', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)}`; }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function dateKey(date = new Date()) { const year = date.getFullYear(), month = String(date.getMonth() + 1).padStart(2, '0'), day = String(date.getDate()).padStart(2, '0'); return `${year}-${month}-${day}`; }
function dateFromKey(key) { const [year, month, day] = String(key).split('-').map(Number); return new Date(year, month - 1, day, 12); }
function formatDateKey(key, options = { day: 'numeric', month: 'long', year: 'numeric' }) { return new Intl.DateTimeFormat(currentLanguage() === 'en' ? 'en-US' : 'th-TH', options).format(dateFromKey(key)); }
function formatClock(value) { return new Intl.DateTimeFormat(currentLanguage() === 'en' ? 'en-US' : 'th-TH', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)); }
function savePersonalState() {
  if (!state.db) return Promise.resolve();
  const record = { id: APP_STATE_ID, _appState: true, reminders: state.reminders, usage: state.usage.slice(-80), updated: Date.now() };
  return putNote(record);
}
async function loadPersonalState() {
  const saved = await getAppState();
  state.reminders = Array.isArray(saved?.reminders) ? saved.reminders.filter(item => item && typeof item.id === 'string' && Number.isFinite(Number(item.dueAt))) : [];
  state.usage = Array.isArray(saved?.usage) ? saved.usage.filter(item => item && typeof item.action === 'string' && Number.isFinite(Number(item.at))).slice(-80) : [];
  const keepSince = Date.now() - 180 * 86400000;
  state.reminders = state.reminders.filter(item => !item.done || Number(item.createdAt) > keepSince);
}
async function recordUsageEvent(action) {
  state.usage.push({ action, at: Date.now() });
  state.usage = state.usage.slice(-80);
  try { await savePersonalState(); } catch (error) { console.warn('Could not save local usage preference', error); }
  renderPersonalizedShortcut();
}
function localUsageRecommendation() {
  const weights = new Map(), cutoff = Date.now() - 90 * 86400000;
  for (const event of state.usage) {
    if (event.at < cutoff) continue;
    const ageDays = (Date.now() - event.at) / 86400000;
    weights.set(event.action, (weights.get(event.action) || 0) + Math.pow(0.5, ageDays / 21));
  }
  const ranked = [...weights].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][1] < 2.4 || (ranked[1] && ranked[0][1] < ranked[1][1] * 1.18)) return 'daily-note';
  return ranked[0][0];
}
function renderPersonalizedShortcut() {
  const button = $('#smartShortcut'), hint = $('#personalizationHint'); if (!button || !hint) return;
  const en = currentLanguage() === 'en', action = localUsageRecommendation();
  const text = {
    'daily-note': en ? '＋ Write a note' : '＋ เขียนบันทึก',
    reminder: en ? '◷ Add a reminder' : '◷ เพิ่มการเตือน',
    'file-import': en ? '＋ Add a file' : '＋ เพิ่มไฟล์',
    summary: en ? '✦ View summary' : '✦ ดูสรุป'
  };
  button.textContent = text[action] || text['daily-note']; button.dataset.action = action;
  hint.textContent = en
    ? 'Your notes and reminders stay in this browser.'
    : 'โน้ตและรายการเตือนเก็บไว้ในเบราว์เซอร์นี้';
}
function preferredReminderTime() {
  const cutoff = Date.now() - 180 * 86400000, buckets = new Map();
  for (const reminder of state.reminders) {
    if (Number(reminder.createdAt) < cutoff || !Number.isFinite(Number(reminder.dueAt))) continue;
    const due = new Date(Number(reminder.dueAt)), minute = Math.round((due.getHours() * 60 + due.getMinutes()) / 30) * 30 % 1440;
    const ageDays = (Date.now() - Number(reminder.createdAt)) / 86400000;
    const entry = buckets.get(minute) || { score: 0, count: 0, newest: 0 };
    entry.score += Math.pow(0.5, ageDays / 45); entry.count += 1; entry.newest = Math.max(entry.newest, Number(reminder.createdAt)); buckets.set(minute, entry);
  }
  const best = [...buckets].sort((a, b) => b[1].score - a[1].score || b[1].newest - a[1].newest)[0];
  const minute = best?.[1].count >= 2 ? best[0] : 9 * 60;
  return { value: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, learned: Boolean(best?.[1].count >= 2), count: best?.[1].count || 0 };
}
function renderDailyHub() {
  const monthLabel = $('#calendarMonthLabel'), daysGrid = $('#calendarDays'), weekdays = $('#calendarWeekdays');
  if (!monthLabel || !daysGrid || !state.calendarMonth || !state.selectedCalendarDate) return;
  const en = currentLanguage() === 'en', locale = en ? 'en-US' : 'th-TH';
  const dateButtonLabel = $('#dailyDateLabel');
  if (dateButtonLabel) dateButtonLabel.textContent = state.selectedCalendarDate === dateKey() ? (en ? 'Today' : 'วันนี้') : formatDateKey(state.selectedCalendarDate);
  monthLabel.textContent = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(state.calendarMonth);
  const monday = new Date(2024, 0, 1); // 1 Jan 2024 was a Monday; use it to build localized weekday labels.
  weekdays.innerHTML = Array.from({ length: 7 }, (_, index) => { const day = new Date(monday); day.setDate(monday.getDate() + index); return `<span>${escapeHtml(new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(day))}</span>`; }).join('');
  const first = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth(), 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first); start.setDate(first.getDate() - offset);
  const today = dateKey(), reminderDates = new Set(state.reminders.filter(item => !item.done).map(item => dateKey(new Date(Number(item.dueAt)))));
  daysGrid.innerHTML = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start); day.setDate(start.getDate() + index);
    const key = dateKey(day), inMonth = day.getMonth() === state.calendarMonth.getMonth();
    const hasReminder = reminderDates.has(key);
    const classes = ['calendar-day', inMonth ? '' : 'outside-month', key === state.selectedCalendarDate ? 'selected' : '', key === today ? 'today' : '', hasReminder ? 'has-reminder' : ''].filter(Boolean).join(' ');
    return `<button class="${classes}" type="button" role="gridcell" data-calendar-date="${key}" aria-pressed="${key === state.selectedCalendarDate}" aria-label="${escapeHtml(formatDateKey(key))}"><span>${day.getDate()}</span>${hasReminder ? '<i aria-hidden="true"></i>' : ''}</button>`;
  }).join('');
  $('#selectedDateLabel').textContent = en ? `Reminders for ${formatDateKey(state.selectedCalendarDate)}` : `รายการเตือน · ${formatDateKey(state.selectedCalendarDate)}`;
  const list = $('#reminderList');
  const selectedReminders = state.reminders.filter(item => dateKey(new Date(Number(item.dueAt))) === state.selectedCalendarDate).sort((a, b) => Number(a.dueAt) - Number(b.dueAt));
  list.innerHTML = selectedReminders.length ? selectedReminders.map(item => {
    const overdue = !item.done && Number(item.dueAt) < Date.now();
    const doneLabel = en ? (item.done ? 'Mark as not done' : 'Mark as done') : (item.done ? 'ทำเครื่องหมายว่ายังไม่เสร็จ' : 'ทำเครื่องหมายว่าเสร็จแล้ว');
    const deleteLabel = en ? 'Delete reminder' : 'ลบการเตือน';
    return `<div class="reminder-item ${item.done ? 'is-done' : ''} ${overdue ? 'is-overdue' : ''}"><button class="reminder-check" type="button" data-reminder-done="${escapeHtml(item.id)}" aria-label="${doneLabel}">${item.done ? '✓' : '○'}</button><time>${escapeHtml(formatClock(Number(item.dueAt)))}</time><span>${escapeHtml(item.title)}</span>${overdue ? `<small>${en ? 'Overdue' : 'เลยเวลา'}</small>` : ''}<button class="reminder-delete" type="button" data-reminder-delete="${escapeHtml(item.id)}" aria-label="${deleteLabel}">×</button></div>`;
  }).join('') : `<p class="reminder-empty">${en ? 'Nothing planned for this day' : 'วันนี้ยังไม่มีรายการเตือน'}</p>`;
  const preferred = preferredReminderTime(), timeInput = $('#reminderTime');
  $('#adaptiveHint').textContent = en
    ? (preferred.learned ? `Suggested time ${preferred.value}, based on your recent reminders. This preference stays on this device.` : 'Default time 09:00. The app will learn from reminder times you choose, on this device only.')
    : (preferred.learned ? `แนะนำ ${preferred.value} จากเวลาที่คุณตั้งเตือนบ่อย · เรียนรู้ในเครื่องนี้เท่านั้น` : 'ตั้งต้นเวลา 09:00 · ระบบจะจำเวลาที่คุณเลือกไว้ในเครื่องนี้');
  if (!state.reminderTimeSuggested) { timeInput.value = preferred.value; state.reminderTimeSuggested = true; }
  renderNotificationControls(); renderPersonalizedShortcut();
}
function renderNotificationControls() {
  const button = $('#notificationButton'), status = $('#notificationStatus'); if (!button || !status) return;
  const en = currentLanguage() === 'en';
  if (!('Notification' in window)) { button.textContent = en ? 'In-app reminders only' : 'เตือนในเว็บนี้'; status.textContent = en ? 'Browser notifications are not available here' : 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน'; button.disabled = true; return; }
  button.disabled = Notification.permission === 'denied';
  button.textContent = Notification.permission === 'granted' ? (en ? 'Notifications on' : 'เปิดแจ้งเตือนแล้ว') : (en ? 'Enable notifications' : 'เปิดการแจ้งเตือน');
  status.textContent = Notification.permission === 'granted'
    ? (en ? 'Alerts appear while this page is allowed to run' : 'จะแจ้งเตือนเมื่อเบราว์เซอร์อนุญาตให้เว็บทำงาน')
    : Notification.permission === 'denied'
      ? (en ? 'Allow notifications in your browser settings' : 'อนุญาตการแจ้งเตือนในการตั้งค่าเบราว์เซอร์')
      : (en ? 'Reminders appear while this page is open' : 'เตือนให้เมื่อเปิดเว็บนี้อยู่');
}
function applyNoteMode(note) {
  const daily = note?.kind === 'daily', en = currentLanguage() === 'en';
  $('#sourceHeading').textContent = daily ? (en ? 'My daily note' : 'บันทึกของฉัน') : languageText[currentLanguage()].source;
  $('.source-section .section-head p').textContent = daily ? (en ? 'Write freely · saved automatically' : 'จดได้ตามสบาย · บันทึกอัตโนมัติ') : languageText[currentLanguage()].sourceSub;
  $('#bodyInput').placeholder = daily ? (en ? 'Write anything you want to remember…' : 'จดเรื่องที่อยากจำได้เลย...') : (en ? 'Type or paste text here, or add a PDF above...' : 'พิมพ์หรือวางข้อความที่นี่ หรือเพิ่ม PDF ด้านบน...');
}
async function saveDailyNote() {
  const text = $('#dailyNoteText').value.trim();
  if (!text) { $('#dailyNoteText').focus(); return toast(currentLanguage() === 'en' ? 'Write a note first' : 'เขียนข้อความก่อนบันทึก'); }
  clearTimeout(bindEvents.draftTimer);
  await flushSave();
  const key = state.selectedCalendarDate || dateKey(), time = $('#dailyNoteTime').value || formatClock(Date.now()), entryAt = new Date(`${key}T${time}:00`).getTime(), now = Date.now(), en = currentLanguage() === 'en';
  let note = state.notes.find(item => item.kind === 'daily' && item.dateKey === key);
  const entry = `${formatClock(entryAt)} · ${text}`;
  if (note) { note.body = `${note.body.trim()}${note.body.trim() ? '\n\n' : ''}${entry}`; note.updated = now; }
  else { note = newBlankNote({ kind: 'daily', dateKey: key, title: `${en ? 'Daily note' : 'บันทึกประจำวัน'} · ${formatDateKey(key)}`, body: entry, created: entryAt }); state.notes.unshift(note); }
  await putNote(note);
  $('#dailyNoteText').value = '';
  try { localStorage.removeItem('note-daily-draft'); localStorage.removeItem('note-daily-draft-date'); localStorage.removeItem('note-daily-draft-time'); } catch {}
  $('#dailyNoteStatus').textContent = en ? 'Saved in your daily notes' : 'เก็บไว้ในบันทึกประจำวันแล้ว';
  await recordUsageEvent('daily-note');
  await selectNote(note.id);
  toast(en ? 'Daily note saved' : 'บันทึกโน้ตประจำวันแล้ว');
}
async function addCalendarReminder() {
  const title = $('#reminderText').value.trim(), time = $('#reminderTime').value;
  if (!title) { $('#reminderText').focus(); return toast(currentLanguage() === 'en' ? 'Add a reminder title' : 'พิมพ์เรื่องที่ต้องการเตือนก่อน'); }
  if (!time) return toast(currentLanguage() === 'en' ? 'Choose a time' : 'เลือกเวลาก่อน');
  const dueAt = new Date(`${state.selectedCalendarDate}T${time}:00`).getTime();
  if (!Number.isFinite(dueAt) || dueAt <= Date.now()) return toast(currentLanguage() === 'en' ? 'Choose a future date and time' : 'เลือกวันและเวลาที่ยังมาไม่ถึง');
  state.reminders.push({ id: uid(), title: title.slice(0, 180), dueAt, done: false, createdAt: Date.now(), notifiedAt: 0 });
  $('#reminderText').value = '';
  await savePersonalState(); await recordUsageEvent('reminder'); renderDailyHub();
  toast(currentLanguage() === 'en' ? 'Reminder saved' : 'บันทึกการเตือนแล้ว');
}
async function checkDueReminders() {
  const now = Date.now(), staleCutoff = now - 86400000;
  const due = state.reminders.filter(item => !item.done && !Number(item.notifiedAt) && Number(item.dueAt) <= now && Number(item.dueAt) > staleCutoff).slice(0, 3);
  if (!due.length) return;
  const en = currentLanguage() === 'en';
  for (const item of due) {
    item.notifiedAt = now;
    const body = `${formatClock(Number(item.dueAt))} · ${item.title}`;
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(en ? 'Note-for-life reminder' : 'ถึงเวลาเตือนจาก Note-for-life', { body }); else toast(`${en ? 'Reminder' : 'เตือน'} · ${body}`); }
    catch { toast(`${en ? 'Reminder' : 'เตือน'} · ${body}`); }
  }
  await savePersonalState(); renderDailyHub();
}
async function enableReminderNotifications() {
  if (!('Notification' in window)) return toast(currentLanguage() === 'en' ? 'Browser notifications are not supported' : 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน');
  try {
    const permission = await Notification.requestPermission(); renderNotificationControls();
    if (permission === 'granted') { toast(currentLanguage() === 'en' ? 'Notifications enabled' : 'เปิดการแจ้งเตือนแล้ว'); await checkDueReminders(); }
    else toast(currentLanguage() === 'en' ? 'Notifications were not enabled' : 'ยังไม่ได้เปิดการแจ้งเตือน');
  } catch { toast(currentLanguage() === 'en' ? 'Could not enable notifications in this browser' : 'เปิดการแจ้งเตือนในเบราว์เซอร์นี้ไม่ได้'); }
}
function fileName(title, ext) { return `${(title || 'โน้ต').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 70)}.${ext}`; }
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 3000); }
function setSidebar(open) { $('#sidebar').classList.toggle('open', open); $('#sidebarOverlay').hidden = !open; $('#menuButton').setAttribute('aria-expanded', String(open)); }
function setSaveStatus(message) { $('#saveStatus').textContent = message; }
function setUploadStatus(message, kind = 'working') {
  $('#uploadStatus').textContent = message;
  $('#uploadStatus').dataset.kind = kind;
}
function looksCorruptThai(text) {
  const sample = String(text || '').slice(0, 12000);
  if (sample.includes('\uFFFD') || /(?:Ã.|Â.|à¸|à¹|Ð.|Ñ.)/.test(sample)) return true;
  const thai = (sample.match(/[\u0E00-\u0E7F]/g) || []).length;
  const letters = (sample.match(/[A-Za-z\u0E00-\u0E7F]/g) || []).length;
  return letters > 180 && thai < 3 && /[ก-ฮ]/.test(sample) === false && /[\u0E00-\u0E7F]/.test(sample) === false;
}
function applyTheme(theme) {
  const allowed = ['cream', 'white', 'dark'];
  const selected = allowed.includes(theme) ? theme : 'cream';
  document.body.dataset.theme = selected;
  const select = $('#themeSelect'); if (select) select.value = selected;
  try { localStorage.setItem('note-theme', selected); } catch {}
  document.querySelectorAll('[data-theme-choice]').forEach(button => button.classList.toggle('selected', button.dataset.themeChoice === selected));
}
function initTheme() { let theme = 'cream'; try { theme = localStorage.getItem('note-theme') || theme; } catch {} applyTheme(theme); }
const languageText = {
  th: { brand: 'Note-for-life', tagline: 'พื้นที่อ่านและสรุปของคุณ', search: 'ค้นหาโน้ต', newNote: '+ สร้างโน้ตใหม่', notes: 'โน้ตของฉัน', delete: 'ลบโน้ตปัจจุบัน', saved: 'บันทึกในเบราว์เซอร์นี้', theme: 'ธีม', preview: 'ดูตัวอย่าง', export: '↧ ส่งออก', hero: 'จดบันทึกได้ทุกวัน อ่านไฟล์ก็เข้าใจง่ายขึ้น', heroSub: 'เขียนเรื่องที่อยากจำ ตั้งเตือนตามวัน หรือเพิ่ม PDF กับข้อความเพื่ออ่านสรุปในที่เดียว', addFile: '＋ เพิ่มไฟล์', seeSummary: 'ดูสรุป', writeBoard: 'เขียนไวท์บอร์ด', import: 'วาง PDF หรือโน้ต', importSub: 'เว็บจะเพิ่มข้อความและทำสรุปให้ทันที', summary: 'สรุปของคุณ', summarySub: 'แก้ไขได้และดาวน์โหลดได้ทันที', summarize: '✦ สรุปใหม่', source: 'ข้อความต้นฉบับ', sourceSub: 'แก้ไขข้อความได้ แล้วกดสรุปใหม่', images: 'รูปประกอบ', board: 'ไวท์บอร์ดของฉัน', pen: 'ปากกา', eraser: 'ยางลบ', clear: 'ล้างกระดาน', fullscreen: 'เต็มจอ', close: 'กลับไปที่โน้ต' },
  en: { brand: 'Note-for-life', tagline: 'Read, think, and keep your notes', search: 'Search notes', newNote: '+ New note', notes: 'My notes', delete: 'Delete current note', saved: 'Saved in this browser', theme: 'Theme', preview: 'Preview', export: '↧ Export', hero: 'Write every day. Make sense of your files.', heroSub: 'Write down what matters, set a reminder, or add a PDF and get a clear summary.', addFile: '＋ Add a file', seeSummary: 'View summary', writeBoard: 'Open whiteboard', import: 'Drop a PDF or note', importSub: 'Text is added and a summary is made for you', summary: 'Your summary', summarySub: 'Edit it or download it anytime', summarize: '✦ Summarize again', source: 'Original text', sourceSub: 'Edit the text, then summarize again', images: 'Images', board: 'My whiteboard', pen: 'Pen', eraser: 'Eraser', clear: 'Clear board', fullscreen: 'Full screen', close: 'Back to note' }
};
function applyLanguage(language) {
  const lang = language === 'en' ? 'en' : 'th', t = languageText[lang];
  document.documentElement.lang = lang === 'en' ? 'en' : 'th';
  const set = (selector, value) => { const el = document.querySelector(selector); if (el) el.textContent = value; };
  set('.brand strong', t.brand); set('.brand small', t.tagline); set('.search-wrap input', '');
  const search = $('.search-wrap input'); if (search) { search.placeholder = t.search; search.setAttribute('aria-label', t.search); }
  set('#newNote', t.newNote); const sectionLabel = document.querySelector('.section-label'); if (sectionLabel?.firstChild) sectionLabel.firstChild.nodeValue = `${t.notes} `; set('#deleteButton', t.delete); set('.sidebar-bottom', `● ${t.saved}`);
  set('.language-picker span', lang === 'en' ? 'Language' : 'ภาษา'); set('.theme-picker span', t.theme); set('#themeButton', t.preview); set('#exportButton', t.export); const noteMeta = document.querySelector('.note-meta'); if (noteMeta?.firstChild) noteMeta.firstChild.nodeValue = `${lang === 'en' ? 'Last edited' : 'แก้ไขล่าสุด'} · `;
  const themeNames = lang === 'en' ? ['Warm cream', 'Clean white', 'Midnight blue'] : ['ครีมทอง', 'ขาวสะอาด', 'มืดน้ำเงิน'];
  document.querySelectorAll('#themeSelect option').forEach((option, index) => { option.textContent = themeNames[index] || option.textContent; });
  const modalNames = lang === 'en' ? [['Warm cream', 'A warm notebook feel'], ['Clean white', 'Simple and spacious'], ['Midnight blue', 'Easy on the eyes at night']] : [['ครีมทอง', 'อบอุ่น เหมือนสมุดจดส่วนตัว'], ['ขาวสะอาด', 'เรียบ โล่ง อ่านง่าย'], ['มืดน้ำเงิน', 'สบายตาเมื่ออ่านตอนกลางคืน']];
  document.querySelectorAll('[data-theme-choice]').forEach((button, index) => { const strong = button.querySelector('strong'), small = button.querySelector('small'); if (strong) strong.textContent = modalNames[index][0]; if (small) small.textContent = modalNames[index][1]; });
  set('.hero h1', t.hero); set('.hero p', t.heroSub);
  const en = lang === 'en';
  $('#workspaceTabs')?.setAttribute('aria-label', lang === 'en' ? 'Note tools' : 'เครื่องมือในโน้ต');
  const tabLabels = en ? ['Write', 'Files', 'Summary', 'Source', 'Mind map', 'Images', 'Whiteboard'] : ['จดบันทึก', 'ไฟล์', 'สรุป', 'ต้นฉบับ', 'แผนผัง', 'รูปภาพ', 'ไวท์บอร์ด'];
  document.querySelectorAll('.workspace-tab').forEach((tab, index) => { tab.textContent = tabLabels[index] || tab.textContent; });
  set('#summaryToBoard', en ? 'Write summary on whiteboard' : 'เขียนสรุปบนไวท์บอร์ด');
  set('#mindmapToNote', en ? 'Add topics to note' : 'ใส่หัวข้อในโน้ต');
  set('#mindmapToBoard', en ? 'Write on whiteboard' : 'เขียนลงไวท์บอร์ด');
  set('#embedWhiteboard', en ? 'Attach whiteboard to note' : 'เพิ่มไวท์บอร์ดในโน้ต');
  set('#importHeading', t.import); set('.import-section .section-head p', t.importSub); set('#summaryHeading', t.summary); set('.summary-section .section-head p', t.summarySub); set('#summaryButton', t.summarize);
  set('#sourceHeading', t.source); set('.source-section .section-head p', t.sourceSub); set('.images-section h2', t.images); set('#whiteboardHeading', t.board); set('.mindmap-title strong', lang === 'en' ? 'Mind map' : 'แผนผังความคิด'); set('.mindmap-title span', lang === 'en' ? 'Built from this note · drag nodes to arrange' : 'สร้างจากสรุปของโน้ตนี้ · ลากก้อนเพื่อจัดวางเองได้'); set('#mindmapAdd', lang === 'en' ? '+ Add node' : '＋ เพิ่มก้อน'); set('#mindmapReset', lang === 'en' ? 'Reset layout' : 'จัดใหม่'); set('#mindmapFullscreen', lang === 'en' ? 'Full screen' : 'เต็มจอ');
  set('#penTool', t.pen); set('#eraserTool', t.eraser); set('#clearBoard', t.clear); set('#boardFullscreen', t.fullscreen); set('#boardClose', t.close);
  set('.hero-actions a:nth-of-type(1)', t.addFile); set('.hero-actions a:nth-of-type(2)', t.seeSummary);
  set('#dailyHubHeading', en ? "Today's note" : 'จดบันทึกของวันนี้');
  set('#dailyHubIntro', en ? 'A quiet space for thoughts, plans, and things to remember.' : 'พื้นที่เขียนเรื่องราว แผนในแต่ละวัน และสิ่งที่อยากจำ');
  set('#dailyNoteLabel', en ? 'Write a note' : 'เขียนบันทึก');
  const dailyNoteText = $('#dailyNoteText'); if (dailyNoteText) dailyNoteText.placeholder = en ? 'Start writing. What would you like to remember today?' : 'เริ่มเขียนได้เลย วันนี้มีเรื่องอะไรที่อยากจำบ้าง...';
  set('#dailyNoteStatus', en ? 'Draft saves as you type' : 'บันทึกฉบับร่างให้อัตโนมัติ');
  set('#saveDailyNote', en ? 'Save note' : 'บันทึกโน้ต');
  set('#dailyNoteTimeLabel', en ? 'Time' : 'เวลา'); set('#calendarPickerTitle', en ? 'Choose a date' : 'เลือกวันที่'); set('#calendarPopoverClose', en ? 'Done' : 'เสร็จ');
  set('#personalizationHint', en ? 'Your notes and reminders stay in this browser.' : 'โน้ตและรายการเตือนเก็บไว้ในเบราว์เซอร์นี้');
  set('#reminderLabel', en ? 'What should I remind you about?' : 'เตือนเรื่องอะไร');
  const reminderText = $('#reminderText'); if (reminderText) reminderText.placeholder = en ? 'e.g. Call Mum' : 'เช่น โทรหาคุณแม่';
  set('#reminderTimeLabel', en ? 'Reminder time' : 'เวลาเตือน'); set('#addReminder', en ? '＋ Add reminder' : '＋ เพิ่มเตือน');
  $('#calendarPrev')?.setAttribute('aria-label', en ? 'Previous month' : 'เดือนก่อนหน้า'); $('#calendarNext')?.setAttribute('aria-label', en ? 'Next month' : 'เดือนถัดไป');
  set('#notificationStatus', en ? 'Reminders appear while this page is open' : 'เตือนให้เมื่อเปิดเว็บนี้อยู่');
  set('.hero-steps span:nth-child(1)', en ? '01 Write or add a file' : '01 จดหรือเพิ่มไฟล์'); set('.hero-steps span:nth-child(2)', en ? '02 Pick a date and time' : '02 เลือกวันและเวลา'); set('.hero-steps span:nth-child(3)', en ? '03 Come back anytime' : '03 กลับมาอ่านได้');
  set('.file-drop strong', en ? 'Drop a file here or click to choose' : 'วางไฟล์ที่นี่ หรือคลิกเพื่อเลือก'); set('.file-drop small', en ? 'TXT · MD · PDF · Images | up to 25 MB each' : 'TXT · MD · PDF · รูปภาพ | สูงสุด 25 MB ต่อไฟล์'); set('#uploadStatus', en ? 'Choose a file and the summary will appear below' : 'เลือกไฟล์แล้วรอสักครู่ สรุปจะปรากฏด้านล่าง');
  set('.summary-head strong', en ? 'Key points' : 'ใจความสำคัญ'); set('#copySummary', en ? 'Copy' : 'คัดลอก'); set('#downloadSummary', en ? 'Download summary' : 'ดาวน์โหลดสรุป'); set('#localAiButton', en ? '✨ Improve with local AI' : '✨ ปรับสรุปด้วย AI ในเครื่อง'); const styleLabel = document.querySelector('.ai-style-picker'), deviceLabel = document.querySelector('.ai-device-picker'); if (styleLabel?.firstChild) styleLabel.firstChild.nodeValue = en ? 'Style ' : 'รูปแบบ '; if (deviceLabel?.firstChild) deviceLabel.firstChild.nodeValue = en ? 'Run on ' : 'ใช้เครื่อง ';
  const styles = en ? ['Easy study notes', 'Work summary', 'Explain like a friend'] : ['อ่านสอบเข้าใจง่าย', 'สรุปงานเป็นข้อ ๆ', 'อธิบายเหมือนเพื่อนเล่า']; document.querySelectorAll('#aiStyle option').forEach((option, index) => { option.textContent = styles[index]; });
  const devices = en ? ['Automatic', 'Graphics card (WebGPU)', 'CPU on this device'] : ['อัตโนมัติ', 'การ์ดจอ (WebGPU)', 'CPU ในเครื่อง']; document.querySelectorAll('#aiDeviceMode option').forEach((option, index) => { option.textContent = devices[index]; });
  const shapes = en ? ['Card', 'Cloud', 'Diamond', 'Pill'] : ['การ์ด', 'ก้อนเมฆ', 'เพชร', 'วงรี']; document.querySelectorAll('#mindmapShape option').forEach((option, index) => { option.textContent = shapes[index]; });
  set('#insightHeading', en ? 'Make it easier to remember' : 'อ่านให้จำง่าย'); set('.insight-section .section-head p', en ? 'Key points and relationships from your text' : 'ระบบแยกประเด็นสำคัญและจัดความสัมพันธ์จากข้อความ'); set('#refreshInsights', en ? 'Refresh' : 'จัดใหม่'); set('.highlight-tag', en ? 'Key point' : 'ประเด็นสำคัญ');
  set('.dropzone', en ? 'Drop an image here, or click the text area and press Ctrl+V' : 'ลากรูปมาวาง หรือคลิกช่องเนื้อหาแล้วกด Ctrl+V'); set('.source-section .editor-foot', en ? 'The original stays intact · Auto-saved' : 'ต้นฉบับเก็บไว้ครบ · บันทึกอัตโนมัติ'); set('.whiteboard-section .section-head p', en ? 'Use Apple Pencil or a mouse. Finger touches are ignored.' : 'ใช้ Apple Pencil หรือเมาส์วาดได้ ฝ่ามือจะไม่ถูกนับเป็นเส้น'); set('.whiteboard-section .editor-foot', en ? 'Auto-saved · Landscape iPad opens the full writing space' : 'บันทึกอัตโนมัติ · iPad แนวนอนจะเปิดพื้นที่เขียนเต็มจอ');
  set('.images-section .section-head p', en ? 'Images from your clipboard or files' : 'รูปจากคลิปบอร์ดหรือไฟล์ของคุณ'); const colorLabel = document.querySelector('.color-picker'); if (colorLabel?.firstChild) colorLabel.firstChild.nodeValue = en ? 'Color ' : 'สี '; const colorInput = $('#boardColor'); if (colorInput) colorInput.setAttribute('aria-label', en ? 'Pen color' : 'สีปากกา');
  set('#exportTitle', en ? 'Export note' : 'ส่งออกโน้ต'); set('#exportModal > section > p', en ? 'Choose a file format' : 'เลือกไฟล์ที่ต้องการ');
  const exports = en ? [['Summary Markdown (.md)', 'Easy to read and edit'], ['Text summary (.txt)', 'Works with any program'], ['Summary PDF', 'Open print view and save as PDF'], ['Note and images (.zip)', 'Markdown with your images'], ['Web note (.html)', 'Open and read offline'], ['Backup (.json)', 'Restore notes and images'], ['Import backup (.json)', 'Restore as a new note'], ['Print note / PDF', 'Original and summary together']] : [['สรุป Markdown (.md)', 'อ่านง่าย แก้ไขต่อได้'], ['สรุปข้อความ (.txt)', 'ใช้ได้กับทุกโปรแกรม'], ['สรุป PDF', 'เปิดหน้าพิมพ์แล้วเลือกบันทึกเป็น PDF'], ['โน้ตและรูป (.zip)', 'ไฟล์ Markdown พร้อมรูปประกอบ'], ['โน้ตหน้าเว็บ (.html)', 'เปิดอ่านออฟไลน์ได้'], ['สำรองข้อมูล (.json)', 'ใช้กู้คืนโน้ตและรูป'], ['นำเข้าไฟล์สำรอง (.json)', 'กู้คืนเป็นโน้ตใหม่'], ['พิมพ์โน้ต / PDF', 'ต้นฉบับและสรุปในหน้าเดียว']];
  document.querySelectorAll('#exportModal .modal-options > button, #exportModal .modal-options > label').forEach((item, index) => { const strong = item.querySelector('strong'), small = item.querySelector('small'); if (exports[index]) { if (strong) strong.textContent = exports[index][0]; if (small) small.textContent = exports[index][1]; } });
  const titleInput = $('#titleInput'), summaryInput = $('#summaryInput'), bodyInput = $('#bodyInput'); if (titleInput) { titleInput.placeholder = en ? 'Name this note, e.g. Chapter 1: Information systems' : 'ตั้งชื่อโน้ต เช่น บทที่ 1 ระบบสารสนเทศ'; titleInput.setAttribute('aria-label', en ? 'Note title' : 'ชื่อโน้ต'); } if (summaryInput) summaryInput.placeholder = en ? 'Drop a PDF above and the summary will appear here' : 'วาง PDF ด้านบน แล้วสรุปจะปรากฏที่นี่'; if (bodyInput) { bodyInput.placeholder = en ? 'Type or paste text here, or add a PDF above...' : 'พิมพ์หรือวางข้อความที่นี่ หรือเพิ่ม PDF ด้านบน...'; bodyInput.setAttribute('aria-label', en ? 'Note content' : 'เนื้อหาโน้ต'); }
  set('#summaryMethod', en ? 'Waiting for a file or text' : 'รอไฟล์หรือข้อความ'); set('#localAiStatus', en ? 'AI summaries follow this language · no API key' : 'สรุปด้วย AI ตามภาษาที่เลือก · ไม่ต้องใช้ API key');
  set('#themeTitle', en ? 'Choose your note atmosphere' : 'เลือกบรรยากาศของโน้ต'); set('#themeModal > section > p', en ? 'Themes change the background, cards, text, buttons, and writing areas.' : 'ธีมจะเปลี่ยนทั้งพื้นหลัง การ์ด ตัวอักษร ปุ่ม และช่องเขียน');
  try { localStorage.setItem('note-language', lang); } catch {}
  const currentNote = state.notes?.find(note => note.id === state.activeId);
  if (currentNote && $('#dateLabel')) $('#dateLabel').textContent = formatDateTime(currentNote.updated || currentNote.created);
  const select = $('#languageSelect'); if (select) select.value = lang;
  if (state.notes?.length) { renderList(); renderInsights(); renderImages(); }
  applyNoteMode(activeNote()); renderDailyHub();
}
function initLanguage() { let language = ''; try { language = localStorage.getItem('note-language') || ''; } catch {} if (!language) language = navigator.language?.toLowerCase().startsWith('th') ? 'th' : 'en'; applyLanguage(language); }

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NOTES)) db.createObjectStore(STORE_NOTES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_IMAGES)) db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function dbAction(store, mode, callback) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(store, mode);
    const request = callback(tx.objectStore(store));
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
  });
}
const getAllNotes = async () => (await dbAction(STORE_NOTES, 'readonly', s => s.getAll())).filter(note => !note?._appState);
const putNote = note => dbAction(STORE_NOTES, 'readwrite', s => s.put(note));
const getAppState = () => dbAction(STORE_NOTES, 'readonly', s => s.get(APP_STATE_ID));
const deleteNoteDb = id => dbAction(STORE_NOTES, 'readwrite', s => s.delete(id));
const getImage = id => dbAction(STORE_IMAGES, 'readonly', s => s.get(id));
const putImage = image => dbAction(STORE_IMAGES, 'readwrite', s => s.put(image));
const deleteImageDb = id => dbAction(STORE_IMAGES, 'readwrite', s => s.delete(id));
const activeNote = () => state.notes.find(note => note.id === state.activeId);

function newBlankNote(fields = {}) { return { id: uid(), title: '', body: '', summary: '', imageIds: [], whiteboard: '', created: Date.now(), updated: Date.now(), ...fields }; }
async function createNote() {
  await flushSave();
  const note = newBlankNote();
  await putNote(note);
  state.notes.unshift(note);
  selectNote(note.id);
  $('#titleInput').focus();
  setSidebar(false);
}
function renderList() {
  const term = $('#searchInput').value.trim().toLocaleLowerCase();
  const filtered = [...state.notes].sort((a, b) => b.updated - a.updated).filter(note => `${note.title} ${note.body} ${note.summary}`.toLocaleLowerCase().includes(term));
  $('#noteCount').textContent = state.notes.length;
  const en = currentLanguage() === 'en';
  $('#noteList').innerHTML = filtered.length ? filtered.map(note => `<div class="note-item ${note.id === state.activeId ? 'active' : ''}" role="listitem" data-id="${escapeHtml(note.id)}" tabindex="0"><strong>${escapeHtml(note.title || (en ? 'Untitled note' : 'โน้ตไม่มีชื่อ'))}</strong><span class="excerpt">${escapeHtml(note.body.trim().replace(/\s+/g, ' ').slice(0, 95) || (en ? 'Start writing...' : 'เริ่มเขียนเนื้อหา...'))}</span><span class="date">${formatDate(note.updated)}</span></div>`).join('') : `<div class="note-list-empty">${en ? 'No notes found' : 'ยังไม่พบโน้ต'}</div>`;
}
async function selectNote(id) {
  if (state.activeId !== id) await flushSave();
  const note = state.notes.find(item => item.id === id);
  if (!note) return;
  state.activeId = id;
  $('#titleInput').value = note.title;
  $('#bodyInput').value = note.body;
  $('#summaryInput').value = note.summary;
  $('#summaryInput').hidden = false;
  applyNoteMode(note);
  $('#breadcrumbTitle').textContent = note.title || (currentLanguage() === 'en' ? 'New note' : 'โน้ตใหม่');
  $('#dateLabel').textContent = formatDateTime(note.updated || note.created);
  $('#summaryMethod').textContent = note.summary ? (currentLanguage() === 'en' ? 'Saved · editable' : 'บันทึกแล้ว · แก้ไขได้') : (currentLanguage() === 'en' ? 'Ready to create' : 'พร้อมสร้าง');
  updateCount();
  renderList();
  renderImportReview();
  renderInsights();
  await renderImages();
  renderWhiteboard();
  refreshWorkspaceTabs();
  setSidebar(false);
}
function goToWorkspaceSection(id, { focus = false } = {}) {
  const target = document.getElementById(id);
  if (!target || target.hidden) return false;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  if (focus) target.querySelector('textarea, input, button, [contenteditable="true"]')?.focus({ preventScroll: true });
  return true;
}
function refreshWorkspaceTabs() {
  const nav = $('#workspaceTabs'); if (!nav) return;
  const tabs = [...nav.querySelectorAll('[data-workspace-target]')];
  for (const tab of tabs) {
    const target = document.getElementById(tab.dataset.workspaceTarget), disabled = !target || target.hidden;
    tab.classList.toggle('is-disabled', disabled);
    tab.setAttribute('aria-disabled', String(disabled));
    if (disabled) tab.removeAttribute('aria-current');
  }
  if (state.workspaceObserver) state.workspaceObserver.disconnect();
  if ('IntersectionObserver' in window) {
    state.workspaceObserver = new IntersectionObserver(entries => {
      const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      tabs.forEach(tab => {
        const active = tab.dataset.workspaceTarget === visible.target.id;
        tab.classList.toggle('active', active);
        if (active) tab.setAttribute('aria-current', 'location'); else tab.removeAttribute('aria-current');
      });
    }, { root: null, rootMargin: '-150px 0px -58% 0px', threshold: [0, .15, .4, .7] });
    tabs.forEach(tab => { const target = document.getElementById(tab.dataset.workspaceTarget); if (target && !target.hidden) state.workspaceObserver.observe(target); });
  }
}
function setupWorkspaceTabs() {
  const nav = $('#workspaceTabs'); if (!nav || nav.dataset.bound) return;
  nav.dataset.bound = '1';
  nav.addEventListener('click', event => {
    const tab = event.target.closest('[data-workspace-target]'); if (!tab) return;
    event.preventDefault();
    if (tab.getAttribute('aria-disabled') === 'true') {
      toast(currentLanguage() === 'en' ? 'Add or write some text first to create a mind map' : 'เพิ่มข้อความหรือสรุปก่อน แล้วแผนผังจะพร้อมใช้งาน');
      return;
    }
    const id = tab.dataset.workspaceTarget;
    if (goToWorkspaceSection(id)) history.replaceState(null, '', `#${id}`);
  });
  refreshWorkspaceTabs();
}
function updateCount() { $('#wordCount').textContent = `${$('#bodyInput').value.length.toLocaleString('th-TH')} ตัวอักษร`; }
function queueSave() { setSaveStatus('กำลังบันทึก...'); clearTimeout(state.saveTimer); state.saveTimer = setTimeout(flushSave, 450); updateCount(); }
async function flushSave() {
  clearTimeout(state.saveTimer); state.saveTimer = null;
  const note = activeNote();
  if (!note) return;
  const title = $('#titleInput').value;
  const body = $('#bodyInput').value;
  const summary = $('#summaryInput').value;
  if (title === note.title && body === note.body && summary === note.summary) { setSaveStatus('บันทึกแล้ว'); return; }
  const next = { ...note, title, body, summary, updated: Date.now() };
  try { await putNote(next); Object.assign(note, next); $('#dateLabel').textContent = formatDateTime(next.updated); setSaveStatus(currentLanguage() === 'en' ? 'Saved' : 'บันทึกแล้ว'); renderList(); $('#breadcrumbTitle').textContent = title || (currentLanguage() === 'en' ? 'New note' : 'โน้ตใหม่'); }
  catch (error) { setSaveStatus('บันทึกไม่สำเร็จ'); toast('บันทึกไม่สำเร็จ: พื้นที่จัดเก็บอาจเต็ม'); console.error(error); }
}
async function renderImages() {
  state.imageUrls.forEach(URL.revokeObjectURL);
  state.imageUrls = [];
  const note = activeNote();
  const assets = note ? await Promise.all(note.imageIds.map(getImage)) : [];
  state.images = assets.filter(Boolean);
  $('#imageCount').textContent = currentLanguage() === 'en' ? `${state.images.length} image${state.images.length === 1 ? '' : 's'}` : `${state.images.length} รูป`;
  $('#dropzone').hidden = false;
  $('#imageGrid').innerHTML = state.images.map(asset => {
    const url = URL.createObjectURL(asset.blob); state.imageUrls.push(url);
    return `<div class="image-card"><img src="${url}" alt="${escapeHtml(asset.name)}"><button data-remove-image="${escapeHtml(asset.id)}" aria-label="ลบรูป ${escapeHtml(asset.name)}">×</button></div>`;
  }).join('');
}
async function addImages(files) {
  const note = activeNote(); if (!note) return;
  const images = [...files].filter(file => file.type.startsWith('image/'));
  if (!images.length) return;
  for (const file of images) {
    const id = uid();
    await putImage({ id, name: file.name || `รูป-${note.imageIds.length + 1}.png`, type: file.type, blob: file });
    note.imageIds.push(id);
  }
  note.updated = Date.now(); await putNote(note); await renderImages(); renderList(); toast(`เพิ่มรูปแล้ว ${images.length} รูป`);
}
async function removeImage(id) {
  const note = activeNote(); if (!note) return;
  note.imageIds = note.imageIds.filter(item => item !== id);
  if (note.whiteboardImageId === id) note.whiteboardImageId = '';
  await putNote(note); await deleteImageDb(id); await renderImages(); toast('ลบรูปแล้ว');
}
function insertAtCursor(text) {
  const area = $('#bodyInput'), start = area.selectionStart, end = area.selectionEnd;
  area.setRangeText(text, start, end, 'end'); area.focus(); queueSave();
}
function handlePaste(event) {
  const items = [...(event.clipboardData?.items || [])];
  const imageFiles = items.filter(item => item.type.startsWith('image/')).map(item => item.getAsFile()).filter(Boolean);
  if (!imageFiles.length) return; // Let the browser insert PDF text exactly as copied.
  event.preventDefault();
  const text = event.clipboardData.getData('text/plain');
  if (text && event.target === $('#bodyInput')) insertAtCursor(text);
  addImages(imageFiles).catch(error => { console.error(error); toast('เพิ่มรูปไม่สำเร็จ'); });
}
function compareImportedText(noteBody, entries) {
  let compact = noteBody.toLocaleLowerCase().replace(/\s+/g, '');
  let total = 0, repeated = 0, added = 0;
  const reviewed = entries.map(entry => {
    const newLines = [];
    let fileTotal = 0, fileRepeated = 0;
    let pageMarker = '', insertedPage = '';
    for (const original of entry.text.split(/\r\n?|\n/)) {
      const line = original.trim();
      if (!line) continue;
      if (/^--- หน้า \d+ ---$/.test(line)) { pageMarker = line; continue; }
      const normalized = line.toLocaleLowerCase().replace(/\s+/g, '');
      fileTotal++; total++;
      if (normalized && compact.includes(normalized)) { fileRepeated++; repeated++; }
      else {
        if (pageMarker && pageMarker !== insertedPage) { newLines.push(pageMarker); insertedPage = pageMarker; }
        newLines.push(original); added++; compact += normalized;
      }
    }
    return { ...entry, newText: newLines.join('\n').trim(), total: fileTotal, repeated: fileRepeated };
  });
  return { entries: reviewed, total, repeated, added };
}
function pendingForActiveNote() { return state.pendingImports.get(state.activeId); }
function renderImportReview() {
  const pending = pendingForActiveNote(), panel = $('#importReview');
  if (!pending || !pending.requiresReview) { panel.hidden = true; return; }
  panel.hidden = false;
  const comparison = compareImportedText($('#bodyInput').value, pending.entries);
  $('#importReviewTitle').textContent = `${pending.entries.length} ไฟล์พร้อมตรวจ`;
  $('#importStatus').textContent = pending.status || 'กรุณาตรวจข้อความที่อ่านได้ก่อนเพิ่ม';
  $('#importFileList').innerHTML = comparison.entries.map(entry => `<div class="import-file"><span>${escapeHtml(entry.name)}</span><span>${entry.kind === 'pdf' ? `PDF · ${entry.pages} หน้า` : 'ข้อความ'} · ใหม่ ${entry.total - entry.repeated}/${entry.total} บรรทัด</span></div>`).join('');
  $('#importComparison').innerHTML = `<div class="import-stat"><strong>${comparison.total}</strong><small>บรรทัดที่อ่านได้</small></div><div class="import-stat"><strong>${comparison.added}</strong><small>ข้อมูลใหม่</small></div><div class="import-stat"><strong>${comparison.repeated}</strong><small>ซ้ำกับโน้ต</small></div>`;
  $('#importPreview').value = comparison.entries.map(entry => `--- ${entry.name} ---\n${entry.text}`).join('\n\n');
  $('#textEncoding').parentElement.hidden = !pending.entries.some(entry => entry.kind === 'text');
  $('#addAllImport').disabled = state.importBusy;
}
async function stageFiles(fileList) {
  if (state.importBusy) return toast('กำลังอ่านไฟล์ก่อนหน้า กรุณารอสักครู่');
  const files = [...fileList]; if (!files.length) return;
  const imageFiles = files.filter(file => file.type.startsWith('image/'));
  if (imageFiles.length) { await addImages(imageFiles); setUploadStatus(`เพิ่มรูปแล้ว ${imageFiles.length} รูป`, 'done'); }
  const documentFiles = files.filter(file => /\.(txt|md|pdf)$/i.test(file.name));
  if (!documentFiles.length) { if (!imageFiles.length) toast('รองรับไฟล์ TXT, MD, PDF และรูปภาพ'); return; }
  const noteId = state.activeId;
  const pending = state.pendingImports.get(noteId) || { noteId, entries: [], status: '', requiresReview: false };
  state.pendingImports.set(noteId, pending);
  state.importBusy = true;
  let failed = 0;
  try {
    for (const file of documentFiles) {
      pending.status = `กำลังอ่าน ${file.name}...`;
      setUploadStatus(pending.status);
      renderImportReview();
      try {
        if (file.size > 25 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 25 MB');
        let text, pages = 0, kind = /\.pdf$/i.test(file.name) ? 'pdf' : 'text';
        if (kind === 'pdf') {
          const { extractPdfText } = await import('./pdf-reader.mjs');
          const result = await extractPdfText(file, (current, total) => { pending.status = `อ่าน PDF: ${file.name} หน้า ${current}/${total}`; setUploadStatus(pending.status); });
          text = result.text; pages = result.pages;
          if (looksCorruptThai(text)) throw new Error('ไฟล์นี้มีตัวอักษรไทยเพี้ยนจากฟอนต์ใน PDF จึงยังไม่สรุปให้ เพื่อไม่ให้ข้อมูลผิด');
        } else {
          const { readTextFile } = await import('./text-reader.mjs');
          const decoded = await readTextFile(file);
          text = decoded.text;
          if (!text.trim()) throw new Error('ไม่พบข้อความในไฟล์');
          pending.entries.push({ name: file.name, kind, pages, text, bytes: decoded.bytes, encoding: decoded.encoding });
          continue;
        }
        if (!text.trim()) throw new Error('ไม่พบข้อความในไฟล์');
        pending.entries.push({ name: file.name, kind, pages, text });
        if (text.includes('\uFFFD')) pending.requiresReview = true;
      } catch (error) {
        console.error(error);
        failed++;
        pending.status = `อ่าน ${file.name} ไม่สำเร็จ: ${error.message}${location.protocol === 'file:' && /pdf/i.test(file.name) ? ' · ลองเปิดแอปผ่าน start.cmd' : ''}`;
        setUploadStatus(pending.status, 'error');
        toast(pending.status);
      }
    }
    if (pending.entries.length) {
      pending.status = pending.requiresReview ? 'พบอักขระที่อ่านไม่ชัด โปรดตรวจข้อความก่อนเพิ่ม' : 'อ่านไฟล์เสร็จแล้ว กำลังสร้างสรุป...';
      renderImportReview();
    } else if (!pending.entries.length) state.pendingImports.delete(noteId);
  } finally { state.importBusy = false; renderImportReview(); }
  if (!pending.entries.length) return;
  if (pending.requiresReview) {
    setUploadStatus(pending.status, 'error');
    $('#importReview').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (state.activeId !== noteId) return;
  if (!$('#titleInput').value.trim()) {
    $('#titleInput').value = documentFiles[0].name.replace(/\.(pdf|txt|md)$/i, '');
    queueSave();
  }
  const added = await applyImported({ auto: true });
  if (!added) return;
  await generateSummary({ trackUsage: false });
  setUploadStatus(`อ่านและสรุปแล้ว ${pending.entries.length} ไฟล์${failed ? ` · มี ${failed} ไฟล์ที่อ่านไม่สำเร็จ` : ''}`, failed ? 'error' : 'done');
  // Keep import processing sequential so overlapping files do not overwrite one another.
}
async function applyImported({ auto = false } = {}) {
  const pending = pendingForActiveNote(); if (!pending || state.importBusy) return;
  await flushSave();
  const additions = pending.entries.map(entry => entry.text
    ? `--- นำเข้าจาก: ${entry.name} ---\n${entry.text}` : '').filter(Boolean);
  if (!additions.length) { toast('ไม่มีข้อมูลใหม่ให้เพิ่ม'); return false; }
  const area = $('#bodyInput');
  area.value += `${area.value.trim() ? '\n\n' : ''}${additions.join('\n\n')}\n`;
  queueSave(); await flushSave();
  state.pendingImports.delete(state.activeId); renderImportReview(); updateCount();
  await recordUsageEvent('file-import');
  if (!auto) { setUploadStatus('เพิ่มข้อมูลแล้ว กำลังสร้างสรุป...', 'working'); await generateSummary(); setUploadStatus('อ่านและสรุปแล้ว', 'done'); }
  return true;
}
function extractPoints(text, max = 5) {
  const lines = text.split(/\n+/).map(line => line.trim()).filter(line => line && !/^--- (?:หน้า \d+|นำเข้าจาก:)/.test(line));
  const candidates = lines.flatMap(line => line.length > 220 ? line.split(/(?<=[.!?。！？])\s+/) : [line]);
  const seen = new Set();
  return candidates.filter(line => { const key = line.toLocaleLowerCase().slice(0, 80); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, max).map(line => line.slice(0, 190));
}
function localSummary(text) {
  const clean = text.replace(/[�□◻]+/g, ' ').split(/\r\n?|\n/).map(line => line.replace(/^[•●▪◦\-]+\s*/, '').trim())
    .filter(line => line.length > 15 && !/^--- (?:หน้า \d+|นำเข้าจาก:)/.test(line));
  const candidates = clean.flatMap(line => line.length > 380
    ? (line.match(/.{1,380}/gu) || []) : [line]).slice(0, 4000);
  if (!candidates.length) return extractPoints(text, 6).map(point => `• ${point}`).join('\n');
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
  const words = value => segmenter
    ? [...segmenter.segment(value.toLocaleLowerCase())].filter(part => part.isWordLike && part.segment.length > 1).map(part => part.segment)
    : (value.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []);
  const frequency = new Map();
  for (const line of candidates) for (const word of new Set(words(line)))
    frequency.set(word, (frequency.get(word) || 0) + 1);
  const ranked = candidates.map((line, index) => {
    const tokens = words(line);
    const score = tokens.reduce((sum, word) => sum + Math.log1p(frequency.get(word) || 0), 0) /
      Math.sqrt(Math.max(tokens.length, 1));
    return { line, index, score: score + (index < 5 ? .7 : 0) };
  }).sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const item of ranked) {
    const key = item.line.replace(/\s+/g, '').toLocaleLowerCase();
    if (chosen.some(other => other.line.replace(/\s+/g, '').toLocaleLowerCase().includes(key.slice(0, 45)))) continue;
    chosen.push(item);
    if (chosen.length === Math.min(8, Math.max(4, Math.ceil(candidates.length / 12)))) break;
  }
  return chosen.sort((a, b) => a.index - b.index).map(item => item.line.replace(/\s{2,}/g, ' ')).join('\n\n');
}
function insightPoints() {
  const note = activeNote();
  const summaryPoints = extractPoints(note?.summary?.trim() || '', 6);
  const sourcePoints = extractPoints(note?.body?.trim() || '', 6);
  const merged = [...summaryPoints];
  for (const point of sourcePoints) {
    const key = point.replace(/\s+/g, '').slice(0, 48);
    if (key && !merged.some(item => item.replace(/\s+/g, '').includes(key))) merged.push(point);
    if (merged.length >= 6) break;
  }
  return merged.filter(Boolean).slice(0, 6);
}
function renderInsights() {
  const points = insightPoints(), grid = $('#highlightGrid'), map = $('#mindmap'), section = $('#insightSection');
  if (!grid || !map) return;
  if (!points.length) { if (section) section.hidden = true; grid.innerHTML = '<div class="insight-empty">เพิ่ม PDF หรือข้อความ แล้วระบบจะทำไฮไลต์กับแผนผังให้อัตโนมัติ</div>'; map.innerHTML = '<div class="mindmap-empty">ยังไม่มีข้อมูลสำหรับทำแผนผัง</div>'; refreshWorkspaceTabs(); return; }
  if (section) section.hidden = false;
  const colors = ['yellow', 'mint', 'lavender', 'peach', 'blue', 'rose'];
  grid.innerHTML = points.slice(0, 6).map((point, index) => `<article class="highlight-card ${colors[index % colors.length]}"><span class="highlight-number">${String(index + 1).padStart(2, '0')}</span><p>${escapeHtml(point.replace(/^•\s*/, ''))}</p><span class="highlight-tag">ประเด็นสำคัญ</span></article>`).join('');
  const note = activeNote(), title = note?.title?.trim() || 'โน้ตนี้', center = { x: 550, y: 350 }, defaultPos = [{ x: 80, y: 90 }, { x: 850, y: 90 }, { x: 80, y: 510 }, { x: 850, y: 510 }, { x: 410, y: 35 }, { x: 410, y: 610 }];
  const saved = Array.isArray(note?.mindmap?.nodes) ? note.mindmap.nodes : points.slice(0, 6).map((point, index) => ({ id: uid(), text: point.replace(/^•\s*/, '').slice(0, 180), type: 'card', x: defaultPos[index].x, y: defaultPos[index].y }));
  if (note && !note.mindmap) { note.mindmap = { nodes: saved }; putNote(note).catch(() => {}); }
  const normalized = saved.map(node => ({ ...node, x: Math.max(20, Math.min(880, Number(node.x) || 0)), y: Math.max(20, Math.min(660, Number(node.y) || 0)) }));
  const nodes = normalized.map((node, index) => `<div class="mindmap-node shape-${escapeHtml(node.type || 'card')}" data-map-id="${escapeHtml(node.id)}" data-x="${node.x}" data-y="${node.y}"><span>${index + 1}</span><div class="map-edit" contenteditable="true" spellcheck="true">${escapeHtml(node.text || '')}</div><button class="map-delete" data-map-delete="${escapeHtml(node.id)}" aria-label="ลบหัวข้อนี้">×</button></div>`).join('');
  clearMindmapNodePositions();
  map.innerHTML = `<div class="mindmap-canvas"><svg class="mindmap-lines" aria-hidden="true"></svg><div class="mindmap-center">${escapeHtml(title.slice(0, 44))}</div>${nodes}</div>`;
  normalized.forEach(node => setMindmapNodePosition(map.querySelector(`[data-map-id="${node.id}"]`), node.x, node.y));
  requestAnimationFrame(() => updateMindmapLines(map));
  if (!map.dataset.editorBound) setupMindmapEditor(map);
  refreshWorkspaceTabs();
}
function mindmapStylesheet() { return [...document.styleSheets].find(sheet => { try { return [...(sheet.cssRules || [])].some(rule => rule.selectorText?.includes('.mindmap-node')); } catch { return false; } }); }
function setMindmapNodePosition(node, x, y) { if (!node) return; const left = Math.max(20, Math.min(880, Number(x) || 0)), top = Math.max(20, Math.min(660, Number(y) || 0)); node.dataset.x = String(left); node.dataset.y = String(top); node.style.left = `${left / 11}%`; node.style.top = `${top / 7.6}%`; }
function clearMindmapNodePositions() { const sheet = mindmapStylesheet(); if (!sheet) return; try { for (let i = sheet.cssRules.length - 1; i >= 0; i -= 1) if (sheet.cssRules[i].selectorText?.startsWith('.mindmap-node[data-map-id=')) sheet.deleteRule(i); } catch {} }
function saveMindmap() { const note = activeNote(), map = $('#mindmap'); if (!note || !map) return; note.mindmap = { nodes: [...map.querySelectorAll('[data-map-id]')].map(el => ({ id: el.dataset.mapId, text: el.querySelector('.map-edit')?.textContent.trim() || '', type: [...el.classList].find(item => item.startsWith('shape-'))?.slice(6) || 'card', x: parseFloat(el.dataset.x) || 0, y: parseFloat(el.dataset.y) || 0 })) }; note.updated = Date.now(); putNote(note).then(renderList).catch(console.error); }
function setupMindmapEditor(map) {
  map.dataset.editorBound = '1'; let drag = null, pan = null;
  if (typeof ResizeObserver !== 'undefined') { map.lineObserver = new ResizeObserver(() => updateMindmapLines(map)); map.lineObserver.observe(map); }
  window.addEventListener('resize', () => updateMindmapLines(map), { passive: true });
  map.addEventListener('pointerdown', event => { const node = event.target.closest('[data-map-id]'); if (node && !event.target.closest('.map-edit,.map-delete')) { drag = { node, x: event.clientX, y: event.clientY, left: parseFloat(node.dataset.x) || 0, top: parseFloat(node.dataset.y) || 0 }; node.setPointerCapture(event.pointerId); event.preventDefault(); } else if (!node) { pan = { x: event.clientX, y: event.clientY, left: map.scrollLeft, top: map.scrollTop }; map.setPointerCapture(event.pointerId); event.preventDefault(); } });
  map.addEventListener('pointermove', event => { if (drag) { const canvas = map.querySelector('.mindmap-canvas'), sx = 1100 / Math.max(canvas?.clientWidth || 1, 1), sy = 760 / Math.max(canvas?.clientHeight || 1, 1); setMindmapNodePosition(drag.node, drag.left + (event.clientX - drag.x) * sx, drag.top + (event.clientY - drag.y) * sy); updateMindmapLines(map); event.preventDefault(); } else if (pan) { map.scrollLeft = pan.left - (event.clientX - pan.x); map.scrollTop = pan.top - (event.clientY - pan.y); event.preventDefault(); } });
  const stop = () => { if (drag) saveMindmap(); drag = null; pan = null; map.classList.remove('is-panning'); }; map.addEventListener('pointerup', stop); map.addEventListener('pointercancel', stop); map.addEventListener('lostpointercapture', stop);
  map.addEventListener('input', event => { if (event.target.closest('.map-edit')) { requestAnimationFrame(() => updateMindmapLines(map)); clearTimeout(map.saveTimer); map.saveTimer = setTimeout(saveMindmap, 350); } });
  map.addEventListener('click', event => { const button = event.target.closest('[data-map-delete]'); if (!button) return; button.closest('[data-map-id]')?.remove(); updateMindmapLines(map); saveMindmap(); });
}
function updateMindmapLines(map) {
  const canvas = map?.querySelector('.mindmap-canvas'), svg = map?.querySelector('.mindmap-lines'), centerNode = map?.querySelector('.mindmap-center');
  if (!canvas || !svg || !centerNode) return;
  const canvasRect = canvas.getBoundingClientRect(), centerRect = centerNode.getBoundingClientRect();
  const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
  const start = { x: centerRect.left + centerRect.width / 2 - canvasRect.left, y: centerRect.top + centerRect.height / 2 - canvasRect.top };
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('width', String(width)); svg.setAttribute('height', String(height));
  svg.innerHTML = [...map.querySelectorAll('[data-map-id]')].map(node => {
    const rect = node.getBoundingClientRect();
    const target = { x: rect.left + rect.width / 2 - canvasRect.left, y: rect.top + rect.height / 2 - canvasRect.top };
    const dx = target.x - start.x, dy = target.y - start.y;
    if (!dx && !dy) return '';
    const scale = Math.min((rect.width / 2) / Math.max(Math.abs(dx), 0.001), (rect.height / 2) / Math.max(Math.abs(dy), 0.001));
    const endX = target.x - dx * scale, endY = target.y - dy * scale;
    return `<line x1="${start.x}" y1="${start.y}" x2="${endX}" y2="${endY}" />`;
  }).join('');
}
function centerMindmapView(map) { if (!map) return; requestAnimationFrame(() => map.scrollTo({ left: Math.max(0, (map.scrollWidth - map.clientWidth) / 2), top: Math.max(0, (map.scrollHeight - map.clientHeight) / 2), behavior: 'auto' })); }
async function toggleMindmapFullscreen() { const wrap = $('.mindmap-wrap'), button = $('#mindmapFullscreen'); if (!wrap) return; try { if (document.fullscreenElement === wrap) await document.exitFullscreen(); else if (wrap.requestFullscreen) await wrap.requestFullscreen(); else wrap.classList.toggle('mindmap-fullscreen'); } catch { wrap.classList.toggle('mindmap-fullscreen'); } const active = document.fullscreenElement === wrap || wrap.classList.contains('mindmap-fullscreen'); if (button) button.textContent = active ? (currentLanguage() === 'en' ? 'Exit full screen' : 'ออกจากเต็มจอ') : (currentLanguage() === 'en' ? 'Full screen' : 'เต็มจอ'); centerMindmapView($('#mindmap')); }
function boardContext() {
  const canvas = $('#whiteboard');
  return canvas ? canvas.getContext('2d') : null;
}
function renderWhiteboard({ preserve = false } = {}) {
  const canvas = $('#whiteboard'); if (!canvas) return;
  const box = canvas.getBoundingClientRect(), ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const width = Math.max(300, Math.floor(box.width || canvas.parentElement.clientWidth || 600));
  const height = Math.max(240, Math.floor(box.height || 300));
  const old = preserve && canvas.dataset.ready === '1' ? canvas.toDataURL('image/png') : activeNote()?.whiteboard;
  const renderId = String((Number(canvas.dataset.renderId) || 0) + 1);
  canvas.dataset.renderId = renderId;
  canvas.dataset.rendering = old ? '1' : '0';
  canvas.width = width * ratio; canvas.height = height * ratio;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#fffdf8'; ctx.fillRect(0, 0, width, height);
  if (old) {
    const image = new Image();
    image.onload = () => {
      if (canvas.dataset.renderId !== renderId) return;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(image, 0, 0, width, height);
      canvas.dataset.rendering = '0';
    };
    image.onerror = () => { if (canvas.dataset.renderId === renderId) canvas.dataset.rendering = '0'; };
    image.src = old;
  }
  canvas.dataset.logicalWidth = String(width); canvas.dataset.logicalHeight = String(height); canvas.dataset.ready = '1';
}
function saveWhiteboard() { const note = activeNote(), canvas = $('#whiteboard'); if (!note || !canvas?.dataset.ready) return; note.whiteboard = canvas.toDataURL('image/png'); note.updated = Date.now(); putNote(note).then(() => renderList()).catch(error => console.error(error)); }
function drawTextCardOnWhiteboard(title, text) {
  const canvas = $('#whiteboard'), ctx = boardContext(), note = activeNote();
  if (!canvas || !ctx || !note || canvas.dataset.rendering === '1') return false;
  const width = Number(canvas.dataset.logicalWidth) || canvas.clientWidth, height = Number(canvas.dataset.logicalHeight) || canvas.clientHeight;
  if (width < 40 || height < 80) return false;
  const scale = canvas.width / width;
  const padding = 18, cardWidth = Math.min(width - 32, 560), textWidth = cardWidth - padding * 2;
  const lines = [], raw = String(text || '').replace(/\r/g, '').split('\n');
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `${Math.max(12, Math.round(14 * scale))}px "Plex Thai", "IBM Plex Sans Thai", sans-serif`;
  for (const paragraph of raw) {
    if (!paragraph.trim()) { lines.push(''); continue; }
    const segments = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter(currentLanguage() === 'en' ? 'en' : 'th', { granularity: 'word' }).segment(paragraph)].map(part => part.segment) : [...paragraph];
    let line = '';
    for (const segment of segments) {
      const candidate = line + segment;
      if (line && ctx.measureText(candidate).width > textWidth * scale) { lines.push(line.trimEnd()); line = segment.trimStart(); }
      else line = candidate;
    }
    if (line) lines.push(line);
  }
  const lineHeight = Math.round(21 * scale), titleHeight = Math.round(27 * scale), maxLines = Math.max(1, Math.floor((height - padding * 2 - titleHeight - 22 * scale) / lineHeight));
  const visible = lines.slice(0, maxLines); if (lines.length > maxLines) visible[visible.length - 1] = `${visible.at(-1).replace(/\s+$/, '').slice(0, 70)}…`;
  const cardHeight = Math.min(height - 20, padding * 2 + titleHeight + visible.length * lineHeight);
  const x = 16, y = 16;
  ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = '#fffdf8'; ctx.strokeStyle = '#d9deee'; ctx.lineWidth = Math.max(1, scale);
  if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x * scale, y * scale, cardWidth * scale, cardHeight * scale, 12 * scale); ctx.fill(); ctx.stroke(); }
  else { ctx.fillRect(x * scale, y * scale, cardWidth * scale, cardHeight * scale); ctx.strokeRect(x * scale, y * scale, cardWidth * scale, cardHeight * scale); }
  ctx.fillStyle = '#253450'; ctx.font = `600 ${Math.round(16 * scale)}px "Plex Thai", "IBM Plex Sans Thai", sans-serif`; ctx.fillText(String(title).slice(0, 70), (x + padding) * scale, (y + padding + 15) * scale, textWidth * scale);
  ctx.fillStyle = '#34435a'; ctx.font = `${Math.max(12, Math.round(14 * scale))}px "Plex Thai", "IBM Plex Sans Thai", sans-serif`;
  visible.forEach((line, index) => ctx.fillText(line, (x + padding) * scale, (y + padding + titleHeight + (index + 1) * lineHeight - 5 * scale) * scale, textWidth * scale));
  ctx.restore(); saveWhiteboard(); return true;
}
function whiteboardText(title, text) {
  if (!text.trim()) { toast(currentLanguage() === 'en' ? 'There is nothing to add yet' : 'ยังไม่มีข้อความให้เพิ่ม'); return; }
  const canvas = $('#whiteboard');
  if (!canvas?.dataset.ready || canvas.dataset.rendering === '1') {
    renderWhiteboard({ preserve: true });
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!drawTextCardOnWhiteboard(title, text)) toast(currentLanguage() === 'en' ? 'Whiteboard is still getting ready' : 'ไวท์บอร์ดยังเตรียมพื้นที่ไม่เสร็จ ลองอีกครั้ง'); }));
  } else if (!drawTextCardOnWhiteboard(title, text)) return toast(currentLanguage() === 'en' ? 'Could not add this to the whiteboard' : 'เพิ่มข้อความลงไวท์บอร์ดไม่สำเร็จ');
  goToWorkspaceSection('whiteboardSection');
  toast(currentLanguage() === 'en' ? 'Added as a note card on the whiteboard' : 'เพิ่มเป็นการ์ดข้อความบนไวท์บอร์ดแล้ว');
}
async function attachWhiteboardToNote() {
  const note = activeNote(), canvas = $('#whiteboard'); if (!note || !canvas?.dataset.ready || canvas.dataset.rendering === '1') return toast(currentLanguage() === 'en' ? 'Whiteboard is still getting ready' : 'ไวท์บอร์ดยังเตรียมพื้นที่ไม่เสร็จ');
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return toast(currentLanguage() === 'en' ? 'Could not save the whiteboard image' : 'สร้างภาพไวท์บอร์ดไม่สำเร็จ');
  note.imageIds = Array.isArray(note.imageIds) ? note.imageIds : [];
  const id = note.whiteboardImageId || uid();
  note.whiteboardImageId = id;
  if (!note.imageIds.includes(id)) note.imageIds.push(id);
  await putImage({ id, name: `${note.title || (currentLanguage() === 'en' ? 'Note' : 'โน้ต')}-whiteboard.png`, type: 'image/png', blob });
  note.whiteboard = canvas.toDataURL('image/png'); note.updated = Date.now(); await putNote(note);
  await renderImages(); renderList();
  toast(currentLanguage() === 'en' ? 'Whiteboard snapshot added to this note' : 'เพิ่มภาพไวท์บอร์ดไว้ในโน้ตแล้ว');
}
function clearWhiteboard() { const canvas = $('#whiteboard'), ctx = boardContext(); if (!canvas || !ctx) return; ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#fffdf8'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.restore(); saveWhiteboard(); }
function setBoardTool(tool) {
  const canvas = $('#whiteboard'); if (!canvas) return;
  canvas.dataset.tool = tool === 'eraser' ? 'eraser' : 'pen';
  $('#penTool').classList.toggle('active', canvas.dataset.tool === 'pen');
  $('#eraserTool').classList.toggle('active', canvas.dataset.tool === 'eraser');
}
function setBoardFullscreen(enabled, { automatic = false } = {}) {
  if (automatic) document.body.dataset.autoBoard = enabled ? '1' : '';
  else delete document.body.dataset.autoBoard;
  document.body.classList.toggle('board-landscape', Boolean(enabled));
  $('#boardClose').hidden = !enabled;
  $('#boardFullscreen').hidden = Boolean(enabled);
  requestAnimationFrame(() => renderWhiteboard({ preserve: true }));
}
function syncBoardOrientation() {
  const landscapeTouch = matchMedia('(orientation: landscape) and (pointer: coarse)').matches;
  if (landscapeTouch) setBoardFullscreen(true, { automatic: true });
  else if (document.body.dataset.autoBoard === '1') setBoardFullscreen(false, { automatic: true });
}
function setupWhiteboard() {
  const canvas = $('#whiteboard'); if (!canvas) return;
  let drawing = false, lastPoint = null;
  // The drawing context is scaled for Retina displays, so pointer coordinates must stay in logical CSS pixels.
  const point = event => { const rect = canvas.getBoundingClientRect(); const width = Number(canvas.dataset.logicalWidth) || rect.width; const height = Number(canvas.dataset.logicalHeight) || rect.height; return { x: Math.max(0, Math.min(width, (event.clientX - rect.left) * width / rect.width)), y: Math.max(0, Math.min(height, (event.clientY - rect.top) * height / rect.height)) }; };
  const finish = () => { if (!drawing) return; drawing = false; lastPoint = null; saveWhiteboard(); };
  canvas.addEventListener('pointerdown', event => {
    // Ignore finger/palm contacts. Apple Pencil reports pointerType=pen; mouse remains supported on desktop.
    if (event.pointerType === 'touch') { event.preventDefault(); return; }
    if (canvas.dataset.rendering === '1') return;
    event.preventDefault();
    drawing = true; lastPoint = point(event); canvas.setPointerCapture(event.pointerId);
    const ctx = boardContext();
    ctx.strokeStyle = $('#boardColor').value;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = canvas.dataset.tool === 'eraser' ? 'destination-out' : 'source-over';
  });
  canvas.addEventListener('pointermove', event => {
    if (!drawing) return;
    const ctx = boardContext();
    const samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [event];
    for (const sample of samples) {
      const p = point(sample); if (!lastPoint) { lastPoint = p; continue; }
      ctx.beginPath(); ctx.moveTo(lastPoint.x, lastPoint.y); ctx.lineTo(p.x, p.y);
      const pressure = sample.pointerType === 'pen' && sample.pressure > 0 ? sample.pressure : 0.5;
      ctx.lineWidth = canvas.dataset.tool === 'eraser' ? 24 : (sample.pointerType === 'pen' ? 2.5 + pressure * 3.5 : 4);
      ctx.stroke(); lastPoint = p;
    }
    event.preventDefault();
  });
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('lostpointercapture', finish);
  // Safari can still begin a native pan before pointer events are promoted.
  canvas.addEventListener('touchstart', event => event.preventDefault(), { passive: false });
  canvas.addEventListener('touchmove', event => event.preventDefault(), { passive: false });
  setBoardTool('pen');
}
async function generateSummary({ trackUsage = true } = {}) {
  await flushSave();
  const note = activeNote(), source = note?.body.trim();
  const en = currentLanguage() === 'en';
  if (!source) { $('#bodyInput').focus(); return toast(en ? 'Add text or a file before creating a summary' : 'เพิ่มข้อความหรือไฟล์ก่อนสร้างสรุป'); }
  if (trackUsage) await recordUsageEvent('summary');
  $('#summaryInput').value = localSummary(source);
  $('#summaryMethod').textContent = en ? 'Quick key points from the source · editable' : 'สรุปอัตโนมัติจากต้นฉบับ · แก้ไขได้';
  queueSave();
  await flushSave();
  renderInsights();
  $('#summarySection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  // Show the reliable local summary first; AI enhancement continues in the background.
  runLocalAi({ automatic: true }).catch(error => console.error('background AI summary', error));
}
async function runLocalAi({ automatic = false } = {}) {
  await flushSave();
  const note = activeNote(), source = note?.body?.trim();
  const language = currentLanguage() === 'en' ? 'en' : 'th', en = language === 'en';
  if (!source) return toast(en ? 'Add a PDF or text before summarizing' : 'เพิ่ม PDF หรือข้อความก่อนใช้ AI ในเครื่อง');
  const noteId = note.id;
  const button = $('#localAiButton');
  if (button.disabled) return;
  const existingSummary = $('#summaryInput').value;
  button.disabled = true;
  $('#localAiStatus').textContent = automatic ? (en ? 'Preparing your summary…' : 'AI กำลังปรับสรุปให้อัตโนมัติ...') : (en ? 'Starting on-device AI…' : 'กำลังเปิด AI ในเครื่อง...');
  try {
    let summary, provider = 'ollama';
    try {
      const { summarizeWithOllama } = await import('./ollama-ai.mjs?v=20261212-2');
      summary = await summarizeWithOllama(source, localSummary(source), message => { $('#localAiStatus').textContent = message; }, { language, title: note.title });
    } catch (ollamaError) {
      provider = 'browser';
      $('#localAiStatus').textContent = en ? 'Trying the AI model in your browser…' : 'กำลังลอง AI ในเบราว์เซอร์...';
      try {
        const { summarizeOnDevice } = await import('./local-ai.mjs?v=20261212-2');
        summary = await summarizeOnDevice(source, localSummary(source), message => { $('#localAiStatus').textContent = message; }, { title: note.title, style: 'study', language });
      } catch (browserError) {
        provider = 'cpu';
        summary = existingSummary.trim() || localSummary(source);
        $('#localAiStatus').textContent = en ? 'AI is unavailable here; kept a quick summary from your source' : 'เปิด AI ไม่ได้ในอุปกรณ์นี้ จึงเก็บสรุปย่อจากต้นฉบับไว้';
      }
    }
    if (state.activeId !== noteId || activeNote()?.body?.trim() !== source) return;
    $('#summaryInput').value = summary;
    $('#summaryMethod').textContent = provider === 'ollama'
      ? (en ? 'Ollama · OpenThai 2.0 · editable' : 'สรุปด้วย Ollama · OpenThai 2.0 · แก้ไขได้')
      : provider === 'browser'
        ? (en ? 'On-device AI · editable' : 'สรุปด้วย AI ในเบราว์เซอร์ · แก้ไขได้')
        : (en ? 'Quick source summary · editable' : 'สรุปย่อจากต้นฉบับ · แก้ไขได้');
    queueSave();
    await flushSave();
    if (provider !== 'cpu') $('#localAiStatus').textContent = provider === 'ollama'
      ? (en ? 'Summary created with OpenThai 2.0 on your device' : 'สรุปด้วย OpenThai 2.0 ในเครื่องแล้ว')
      : (en ? 'Summary created with the browser AI model' : 'สรุปด้วย AI ในเบราว์เซอร์แล้ว');
    $('#summarySection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    try { localStorage.setItem('note-local-ai-enabled', '1'); } catch {}
  } catch (error) { console.error(error); $('#localAiStatus').textContent = en ? 'Your quick source summary is still available' : 'ยังใช้สรุปย่อจากต้นฉบับได้'; }
  finally { button.disabled = false; }
}
function download(blob, name) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); }
function blobToDataUrl(blob) { return new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); }); }
function crc32(data) { let crc = -1; for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); } return (crc ^ -1) >>> 0; }
function zipFiles(files) {
  const encoder = new TextEncoder(), chunks = [], central = []; let offset = 0;
  const u16 = (view, at, n) => view.setUint16(at, n, true), u32 = (view, at, n) => view.setUint32(at, n, true);
  for (const file of files) {
    const name = encoder.encode(file.name), data = file.data, crc = crc32(data);
    const header = new Uint8Array(30 + name.length), h = new DataView(header.buffer);
    u32(h, 0, 0x04034b50); u16(h, 4, 20); u16(h, 6, 0x0800); u16(h, 8, 0); u32(h, 14, crc); u32(h, 18, data.length); u32(h, 22, data.length); u16(h, 26, name.length); header.set(name, 30);
    chunks.push(header, data);
    const entry = new Uint8Array(46 + name.length), e = new DataView(entry.buffer);
    u32(e, 0, 0x02014b50); u16(e, 4, 20); u16(e, 6, 20); u16(e, 8, 0x0800); u32(e, 16, crc); u32(e, 20, data.length); u32(e, 24, data.length); u16(e, 28, name.length); u32(e, 42, offset); entry.set(name, 46);
    central.push(entry); offset += header.length + data.length;
  }
  const centralLength = central.reduce((sum, item) => sum + item.length, 0), end = new Uint8Array(22), e = new DataView(end.buffer);
  u32(e, 0, 0x06054b50); u16(e, 8, files.length); u16(e, 10, files.length); u32(e, 12, centralLength); u32(e, 16, offset);
  return new Blob([...chunks, ...central, end], { type: 'application/zip' });
}
async function exportNote(type) {
  await flushSave(); const note = activeNote(); if (!note) return;
  $('#exportModal').hidden = true;
  const title = note.title || 'โน้ตไม่มีชื่อ';
  if (['summary', 'summary-md', 'print-summary'].includes(type) && !note.summary.trim()) return toast('สร้างหรือเขียนสรุปก่อนส่งออก');
  if (type === 'summary') { download(new Blob([`${title}\n\n${note.summary}\n`], { type: 'text/plain;charset=utf-8' }), fileName(`${title}-สรุป`, 'txt')); return; }
  if (type === 'summary-md') { download(new Blob([`# ${title}\n\n## สรุป\n\n${note.summary.trim()}\n`], { type: 'text/markdown;charset=utf-8' }), fileName(`${title}-สรุป`, 'md')); return; }
  if (type === 'print' || type === 'print-summary') {
    const assets = (await Promise.all(note.imageIds.map(getImage))).filter(Boolean);
    const imageHtml = type === 'print' ? (await Promise.all(assets.map(async asset => `<figure><img src="${await blobToDataUrl(asset.blob)}" alt="${escapeHtml(asset.name)}"><figcaption>${escapeHtml(asset.name)}</figcaption></figure>`))).join('') : '';
    $('#printContent').innerHTML = `<h1>${escapeHtml(title)}</h1>${note.summary ? `<aside><strong>สรุป</strong><pre>${escapeHtml(note.summary)}</pre></aside>` : ''}${type === 'print' ? `<h2>ต้นฉบับ</h2><pre>${escapeHtml(note.body)}</pre>${imageHtml}` : ''}`;
    await Promise.all([...$('#printContent').querySelectorAll('img')].map(image => image.decode().catch(() => {})));
    window.print(); return;
  }
  const assets = (await Promise.all(note.imageIds.map(getImage))).filter(Boolean);
  if (type === 'backup') {
    const images = await Promise.all(assets.map(async asset => ({ id: asset.id, name: asset.name, type: asset.type, data: await blobToDataUrl(asset.blob) })));
    download(new Blob([JSON.stringify({ format: 'laonote-v1', note, images, reminders: state.reminders }, null, 2)], { type: 'application/json' }), fileName(title, 'json')); return;
  }
  if (type === 'html') {
    const imageHtml = (await Promise.all(assets.map(async asset => `<figure><img src="${await blobToDataUrl(asset.blob)}" alt="${escapeHtml(asset.name)}"><figcaption>${escapeHtml(asset.name)}</figcaption></figure>`))).join('');
    const html = `<!doctype html><html lang="th"><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font:16px/1.8 system-ui,sans-serif;max-width:780px;margin:60px auto;padding:0 24px;color:#26352a}h1{font-size:2em}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}img{max-width:100%;border-radius:10px}figcaption{color:#777;font-size:12px}aside{background:#f1f5ec;padding:18px;border-radius:10px}</style><h1>${escapeHtml(title)}</h1>${note.summary ? `<aside><strong>สรุป</strong><pre>${escapeHtml(note.summary)}</pre></aside>` : ''}<pre>${escapeHtml(note.body)}</pre>${imageHtml}</html>`;
    download(new Blob([html], { type: 'text/html;charset=utf-8' }), fileName(title, 'html')); return;
  }
  if (type === 'markdown') {
    let md = `# ${title}\n\n`;
    if (note.summary) md += `## สรุป\n\n${note.summary}\n\n`;
    md += `${note.body}\n`;
    if (assets.length) md += '\n## รูปประกอบ\n\n' + assets.map((asset, index) => `![${asset.name}](images/${index + 1}-${asset.name.replace(/[\\/]/g, '-')})`).join('\n\n') + '\n';
    const files = [{ name: fileName(title, 'md'), data: new TextEncoder().encode(md) }];
    for (let i = 0; i < assets.length; i++) files.push({ name: `images/${i + 1}-${assets[i].name.replace(/[\\/]/g, '-')}`, data: new Uint8Array(await assets[i].blob.arrayBuffer()) });
    download(zipFiles(files), fileName(title, 'zip'));
  }
}
async function importBackup(file) {
  if (file.size > 80 * 1024 * 1024) throw new Error('ไฟล์สำรองใหญ่เกิน 80 MB');
  const backup = JSON.parse(await file.text());
  if (backup.format !== 'laonote-v1' || !backup.note || !Array.isArray(backup.images)) throw new Error('รูปแบบไฟล์สำรองไม่ถูกต้อง');
  const note = newBlankNote();
  note.title = String(backup.note.title || 'โน้ตนำเข้า').slice(0, 160);
  note.body = String(backup.note.body || '');
  note.summary = String(backup.note.summary || '');
  note.whiteboard = typeof backup.note.whiteboard === 'string' ? backup.note.whiteboard : '';
  for (const asset of backup.images) {
    if (typeof asset.data !== 'string' || !asset.data.startsWith('data:image/')) continue;
    const response = await fetch(asset.data), blob = await response.blob(), id = uid();
    await putImage({ id, name: String(asset.name || 'รูปนำเข้า'), type: blob.type, blob });
    note.imageIds.push(id);
  }
  if (Array.isArray(backup.reminders)) {
    const restored = backup.reminders.filter(item => item && typeof item.title === 'string' && Number.isFinite(Number(item.dueAt)))
      .slice(0, 500).map(item => ({ id: uid(), title: item.title.slice(0, 180), dueAt: Number(item.dueAt), done: Boolean(item.done), createdAt: Number(item.createdAt) || Date.now(), notifiedAt: Number(item.notifiedAt) || 0 }));
    state.reminders.push(...restored);
    await savePersonalState(); renderDailyHub();
  }
  await flushSave(); await putNote(note); state.notes.unshift(note); await selectNote(note.id);
  $('#exportModal').hidden = true; toast('นำเข้าโน้ตสำเร็จ');
}
async function deleteActiveNote() {
  const note = activeNote(); if (!note || !confirm(`ลบโน้ต “${note.title || 'โน้ตไม่มีชื่อ'}” และรูปประกอบทั้งหมด?`)) return;
  await flushSave();
  for (const id of note.imageIds) await deleteImageDb(id);
  await deleteNoteDb(note.id); state.pendingImports.delete(note.id); state.notes = state.notes.filter(item => item.id !== note.id); state.activeId = null;
  if (!state.notes.length) await createNote(); else await selectNote(state.notes[0].id);
  toast('ลบโน้ตแล้ว');
}
async function initDailyHub() {
  const today = new Date();
  state.selectedCalendarDate = dateKey(today);
  state.calendarMonth = new Date(today.getFullYear(), today.getMonth(), 1, 12);
  state.reminderTimeSuggested = false;
  const noteTime = $('#dailyNoteTime');
  if (noteTime) noteTime.value = `${String(today.getHours()).padStart(2, '0')}:${String(today.getMinutes()).padStart(2, '0')}`;
  await loadPersonalState();
  try {
    const draft = localStorage.getItem('note-daily-draft') || '';
    const savedDate = localStorage.getItem('note-daily-draft-date'), savedTime = localStorage.getItem('note-daily-draft-time');
    if (draft && savedDate && /^\d{4}-\d{2}-\d{2}$/.test(savedDate) && dateKey(dateFromKey(savedDate)) === savedDate) { state.selectedCalendarDate = savedDate; const selected = dateFromKey(savedDate); state.calendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1, 12); }
    if (draft && savedTime && /^\d{2}:\d{2}$/.test(savedTime)) noteTime.value = savedTime;
    if (draft) { $('#dailyNoteText').value = draft; $('#dailyNoteStatus').textContent = currentLanguage() === 'en' ? 'Draft restored · save it to keep it in your notes' : 'กู้ฉบับร่างแล้ว · กดบันทึกเพื่อเก็บไว้ในโน้ต'; }
  } catch {}
  renderDailyHub();
  clearInterval(state.reminderTimer);
  state.reminderTimer = setInterval(() => checkDueReminders().catch(error => console.error('Reminder check failed', error)), 30000);
  await checkDueReminders();
}
function bindEvents() {
  $('#newNote').addEventListener('click', createNote);
  $('#dailyNoteText').addEventListener('input', () => {
    clearTimeout(bindEvents.draftTimer);
    $('#dailyNoteStatus').textContent = currentLanguage() === 'en' ? 'Saving draft…' : 'กำลังบันทึกฉบับร่าง...';
    bindEvents.draftTimer = setTimeout(() => {
      try { localStorage.setItem('note-daily-draft', $('#dailyNoteText').value); localStorage.setItem('note-daily-draft-date', state.selectedCalendarDate); localStorage.setItem('note-daily-draft-time', $('#dailyNoteTime').value); $('#dailyNoteStatus').textContent = currentLanguage() === 'en' ? 'Draft saved in this browser' : 'บันทึกฉบับร่างไว้ในเบราว์เซอร์แล้ว'; }
      catch { $('#dailyNoteStatus').textContent = currentLanguage() === 'en' ? 'Draft could not be saved; use Save to my notes' : 'บันทึกฉบับร่างไม่ได้ กรุณากดบันทึกไว้ในโน้ต'; }
    }, 350);
  });
  $('#saveDailyNote').addEventListener('click', () => saveDailyNote().catch(error => { console.error(error); toast(currentLanguage() === 'en' ? 'Could not save the daily note' : 'บันทึกโน้ตประจำวันไม่สำเร็จ'); }));
  $('#dailyDateButton').addEventListener('click', () => {
    const panel = $('#calendarPopover'), open = !panel.classList.contains('is-open');
    panel.classList.toggle('is-open', open); panel.setAttribute('aria-hidden', String(!open));
    if (open) {
      panel.removeAttribute('inert');
      requestAnimationFrame(() => panel.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' }));
    } else panel.setAttribute('inert', '');
    $('#dailyDateButton').setAttribute('aria-expanded', String(open));
  });
  const closeCalendarPopover = () => { const panel = $('#calendarPopover'); panel.classList.remove('is-open'); panel.setAttribute('aria-hidden', 'true'); panel.setAttribute('inert', ''); $('#dailyDateButton').setAttribute('aria-expanded', 'false'); };
  $('#calendarPopoverClose').addEventListener('click', closeCalendarPopover);
  $('#dailyNoteTime').addEventListener('change', () => { try { localStorage.setItem('note-daily-draft-time', $('#dailyNoteTime').value); } catch {} });
  document.addEventListener('pointerdown', event => { if ($('#calendarPopover').classList.contains('is-open') && !event.target.closest('#calendarPopover') && !event.target.closest('#dailyDateButton')) closeCalendarPopover(); });
  $('#smartShortcut').addEventListener('click', async () => {
    const action = $('#smartShortcut').dataset.action || 'daily-note';
    if (action === 'daily-note') { $('#dailyNoteText').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#dailyNoteText').focus(); return; }
    if (action === 'reminder') { if (!$('#calendarPopover').classList.contains('is-open')) $('#dailyDateButton').click(); $('#reminderText').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#reminderText').focus(); return; }
    let note = state.notes.find(item => item.kind !== 'daily' && item.body?.trim());
    if (!note) note = state.notes.find(item => item.kind !== 'daily');
    if (note) await selectNote(note.id); else await createNote();
    if (action === 'summary' && activeNote()?.body?.trim()) await generateSummary();
    else if (action === 'summary') { $('#bodyInput').focus(); toast(currentLanguage() === 'en' ? 'Add some text, then create your summary' : 'เพิ่มข้อความก่อน แล้วกดสรุปได้เลย'); }
    else { $('.import-section').scrollIntoView({ behavior: 'smooth', block: 'center' }); toast(currentLanguage() === 'en' ? 'Your note is ready for a file' : 'เปิดโน้ตให้แล้ว เพิ่มไฟล์ได้เลย'); }
  });
  $('#calendarPrev').addEventListener('click', () => { state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() - 1, 1, 12); renderDailyHub(); });
  $('#calendarNext').addEventListener('click', () => { state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() + 1, 1, 12); renderDailyHub(); });
  $('#calendarDays').addEventListener('click', event => {
    const button = event.target.closest('[data-calendar-date]'); if (!button) return;
    state.selectedCalendarDate = button.dataset.calendarDate;
    const selected = dateFromKey(state.selectedCalendarDate); state.calendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1, 12);
    try { localStorage.setItem('note-daily-draft-date', state.selectedCalendarDate); } catch {}
    renderDailyHub();
  });
  $('#addReminder').addEventListener('click', () => addCalendarReminder().catch(error => { console.error(error); toast(currentLanguage() === 'en' ? 'Could not save the reminder' : 'บันทึกการเตือนไม่สำเร็จ'); }));
  $('#reminderText').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addCalendarReminder().catch(console.error); } });
  $('#reminderList').addEventListener('click', async event => {
    const doneButton = event.target.closest('[data-reminder-done]'), deleteButton = event.target.closest('[data-reminder-delete]');
    if (doneButton) { const item = state.reminders.find(reminder => reminder.id === doneButton.dataset.reminderDone); if (!item) return; item.done = !item.done; if (!item.done) item.notifiedAt = 0; }
    else if (deleteButton) state.reminders = state.reminders.filter(reminder => reminder.id !== deleteButton.dataset.reminderDelete);
    else return;
    try { await savePersonalState(); renderDailyHub(); }
    catch (error) { console.error(error); toast(currentLanguage() === 'en' ? 'Could not update the reminder' : 'ปรับรายการเตือนไม่สำเร็จ'); }
  });
  $('#notificationButton').addEventListener('click', enableReminderNotifications);
  $('#searchInput').addEventListener('input', renderList);
  $('#noteList').addEventListener('click', event => { const item = event.target.closest('[data-id]'); if (item) selectNote(item.dataset.id); });
  $('#noteList').addEventListener('keydown', event => { if (event.key === 'Enter') event.target.closest('[data-id]')?.click(); });
  $('#titleInput').addEventListener('input', queueSave);
  $('#bodyInput').addEventListener('input', () => { queueSave(); renderInsights(); });
  $('#summaryInput').addEventListener('input', () => { queueSave(); renderInsights(); });
  $('#bodyInput').addEventListener('paste', handlePaste);
  $('#dropFileInput').addEventListener('change', event => { stageFiles(event.target.files).catch(error => { console.error(error); setUploadStatus(`นำเข้าไม่สำเร็จ: ${error.message}`, 'error'); }); event.target.value = ''; });
  $('#addAllImport').addEventListener('click', () => applyImported().catch(error => { console.error(error); toast('เพิ่มข้อมูลไม่สำเร็จ'); }));
  $('#textEncoding').addEventListener('change', async event => {
    const pending = pendingForActiveNote(); if (!pending) return;
    try {
      const { decodeTextBytes } = await import('./text-reader.mjs');
      for (const entry of pending.entries.filter(item => item.kind === 'text')) {
        const decoded = decodeTextBytes(entry.bytes, event.target.value);
        entry.text = decoded.text; entry.encoding = decoded.encoding;
      }
      pending.status = 'เปลี่ยนการอ่าน TXT แล้ว ตรวจสระและวรรณยุกต์ก่อนเพิ่ม';
      renderImportReview();
    } catch { toast('การเข้ารหัสนี้อ่านไฟล์ไม่ได้ ลองเลือกอัตโนมัติหรือ Thai Windows-874'); }
  });
  $('#dismissImport').addEventListener('click', () => { state.pendingImports.delete(state.activeId); renderImportReview(); });
  $('#imageGrid').addEventListener('click', event => { const button = event.target.closest('[data-remove-image]'); if (button) removeImage(button.dataset.removeImage); });
  for (const zone of [$('#dropzone'), $('#fileDrop')]) {
    for (const name of ['dragenter', 'dragover']) zone.addEventListener(name, event => { event.preventDefault(); zone.classList.add('dragging'); });
    for (const name of ['dragleave', 'drop']) zone.addEventListener(name, event => { event.preventDefault(); zone.classList.remove('dragging'); });
    zone.addEventListener('drop', event => { event.stopPropagation(); stageFiles(event.dataTransfer.files).catch(error => { console.error(error); toast('นำเข้าไฟล์ไม่สำเร็จ'); }); });
  }
  $('#summaryButton').addEventListener('click', generateSummary);
  $('#refreshInsights').addEventListener('click', renderInsights);
  $('#mindmapAdd').addEventListener('click', () => { const note = activeNote(); if (!note) return; const nodes = note.mindmap?.nodes || []; nodes.push({ id: uid(), text: currentLanguage() === 'en' ? 'New editable topic' : 'หัวข้อใหม่ แก้ไขได้', type: $('#mindmapShape').value || 'card', x: 450, y: 260 }); note.mindmap = { nodes }; renderInsights(); putNote(note).catch(console.error); toast(currentLanguage() === 'en' ? 'Node added' : 'เพิ่มหัวข้อในแผนผังแล้ว'); });
  $('#mindmapReset').addEventListener('click', () => { const note = activeNote(), map = $('#mindmap'); if (!note) return; if (map) { map.innerHTML = ''; map.scrollTo({ left: 0, top: 0, behavior: 'auto' }); } note.mindmap = null; renderInsights(); centerMindmapView(map); putNote(note).catch(console.error); toast(currentLanguage() === 'en' ? 'Layout reset and lines rebuilt' : 'ล้างเส้นและจัดแผนผังจากสรุปใหม่แล้ว'); });
  $('#mindmapFullscreen').addEventListener('click', () => toggleMindmapFullscreen());
  $('#summaryToBoard').addEventListener('click', () => whiteboardText(currentLanguage() === 'en' ? 'Summary' : 'สรุป', $('#summaryInput').value));
  $('#mindmapToNote').addEventListener('click', async () => {
    const note = activeNote(), nodes = [...$('#mindmap').querySelectorAll('[data-map-id] .map-edit')].map(node => node.textContent.trim()).filter(Boolean);
    if (!note || !nodes.length) return toast(currentLanguage() === 'en' ? 'Create a mind map first' : 'เพิ่มข้อความแล้วสร้างแผนผังก่อน');
    const heading = currentLanguage() === 'en' ? 'Mind map topics' : 'หัวข้อจากแผนผังความคิด';
    const section = `## ${heading}\n${nodes.map(text => `- ${text}`).join('\n')}`;
    const body = $('#bodyInput').value.trim();
    if (body.includes(section)) return toast(currentLanguage() === 'en' ? 'These topics are already in the note' : 'หัวข้อชุดนี้อยู่ในโน้ตแล้ว');
    $('#bodyInput').value = `${body}${body ? '\n\n' : ''}${section}`;
    $('#bodyInput').dispatchEvent(new Event('input', { bubbles: true }));
    await flushSave(); goToWorkspaceSection('sourceSection', { focus: true });
    toast(currentLanguage() === 'en' ? 'Mind map topics added to the note' : 'เพิ่มหัวข้อแผนผังไว้ในโน้ตแล้ว');
  });
  $('#mindmapToBoard').addEventListener('click', () => {
    const title = $('#titleInput').value.trim() || (currentLanguage() === 'en' ? 'Mind map' : 'แผนผังความคิด');
    const nodes = [...$('#mindmap').querySelectorAll('[data-map-id] .map-edit')].map(node => node.textContent.trim()).filter(Boolean);
    if (!nodes.length) return toast(currentLanguage() === 'en' ? 'Create a mind map first' : 'เพิ่มข้อความแล้วสร้างแผนผังก่อน');
    whiteboardText(title, nodes.map((text, index) => `${index + 1}. ${text}`).join('\n'));
  });
  $('#embedWhiteboard').addEventListener('click', () => attachWhiteboardToNote().catch(error => { console.error(error); toast(currentLanguage() === 'en' ? 'Could not attach the whiteboard' : 'เพิ่มไวท์บอร์ดในโน้ตไม่สำเร็จ'); }));
  document.addEventListener('fullscreenchange', () => { const wrap = $('.mindmap-wrap'), button = $('#mindmapFullscreen'); if (!wrap || !button) return; const active = document.fullscreenElement === wrap; button.textContent = active ? (currentLanguage() === 'en' ? 'Exit full screen' : 'ออกจากเต็มจอ') : (currentLanguage() === 'en' ? 'Full screen' : 'เต็มจอ'); if (active) centerMindmapView($('#mindmap')); });
  $('#localAiButton').addEventListener('click', () => runLocalAi());
  $('#clearBoard').addEventListener('click', () => { if (confirm('ล้างภาพวาดในไวท์บอร์ดนี้?')) clearWhiteboard(); });
  $('#penTool').addEventListener('click', () => setBoardTool('pen'));
  $('#eraserTool').addEventListener('click', () => setBoardTool('eraser'));
  $('#boardFullscreen').addEventListener('click', () => setBoardFullscreen(true));
  $('#boardClose').addEventListener('click', () => setBoardFullscreen(false));
  $('#copySummary').addEventListener('click', async () => { const summary = $('#summaryInput').value.trim(); if (!summary) return toast('ยังไม่มีสรุป'); try { await navigator.clipboard.writeText(summary); toast('คัดลอกสรุปแล้ว'); } catch { toast('คัดลอกไม่สำเร็จ'); } });
  $('#downloadSummary').addEventListener('click', () => exportNote('summary-md'));
  $('#exportButton').addEventListener('click', () => { $('#exportModal').hidden = false; });
  $('#themeButton').addEventListener('click', () => { $('#themeModal').hidden = false; });
  $('#themeSelect').addEventListener('change', event => { applyTheme(event.target.value); toast('เปลี่ยนธีมแล้ว'); });
  $('#languageSelect').addEventListener('change', event => { applyLanguage(event.target.value); toast(event.target.value === 'en' ? 'Language changed' : 'เปลี่ยนภาษาแล้ว'); });
  document.querySelectorAll('[data-theme-choice]').forEach(button => button.addEventListener('click', () => { applyTheme(button.dataset.themeChoice); $('#themeModal').hidden = true; toast(`เปลี่ยนเป็นธีม${button.querySelector('strong').textContent}`); }));
  $('#deleteButton').addEventListener('click', deleteActiveNote);
  $('#backupInput').addEventListener('change', async event => { const file = event.target.files[0]; if (file) try { await importBackup(file); } catch (error) { console.error(error); toast(`นำเข้าไม่สำเร็จ: ${error.message}`); } event.target.value = ''; });
  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => { $(`#${button.dataset.close}`).hidden = true; }));
  document.querySelectorAll('.modal-backdrop').forEach(backdrop => backdrop.addEventListener('click', event => { if (event.target === backdrop) backdrop.hidden = true; }));
  document.querySelectorAll('[data-export]').forEach(button => button.addEventListener('click', () => exportNote(button.dataset.export).catch(error => { console.error(error); toast('ส่งออกไม่สำเร็จ'); })));
  $('#menuButton').addEventListener('click', () => setSidebar(!$('#sidebar').classList.contains('open')));
  $('#sidebarClose').addEventListener('click', () => setSidebar(false));
  $('#sidebarOverlay').addEventListener('click', () => setSidebar(false));
  window.addEventListener('resize', () => { clearTimeout(setupWhiteboard.resizeTimer); setupWhiteboard.resizeTimer = setTimeout(() => { syncBoardOrientation(); renderWhiteboard({ preserve: true }); }, 160); });
  document.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); flushSave(); toast('บันทึกแล้ว'); } if (event.key === 'Escape') { document.querySelectorAll('.modal-backdrop').forEach(el => el.hidden = true); if ($('#calendarPopover').classList.contains('is-open')) $('#calendarPopoverClose').click(); } });
  window.addEventListener('beforeunload', () => { if (state.saveTimer) flushSave(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state.saveTimer) flushSave(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDueReminders().catch(console.error); });
}
async function init() {
  initTheme();
  initLanguage();
  bindEvents();
  setupWorkspaceTabs();
  setupWhiteboard();
  syncBoardOrientation();
  $('#localFileNotice').hidden = location.protocol !== 'file:';
  let webGpuReady = Boolean(navigator.gpu);
  try { if (webGpuReady) webGpuReady = Boolean(await navigator.gpu.requestAdapter()); } catch { webGpuReady = false; }
  if (!webGpuReady) $('#localAiStatus').textContent = currentLanguage() === 'en' ? 'WebGPU not found · the button will use the light CPU mode' : 'ไม่พบ WebGPU · กดปุ่มเพื่อใช้ AI ในเครื่องโหมดเบา (CPU)';
  try { state.db = await openDb(); state.notes = await getAllNotes(); await initDailyHub(); if (!state.notes.length) { const note = newBlankNote(); state.notes.push(note); await putNote(note); } await selectNote([...state.notes].sort((a,b) => b.updated-a.updated)[0].id); setSaveStatus('บันทึกแล้ว'); }
  catch (error) { console.error(error); setSaveStatus('จัดเก็บไม่ได้'); toast('เปิดที่เก็บข้อมูลไม่สำเร็จ กรุณาใช้เบราว์เซอร์ปกติ'); }
}
init();
