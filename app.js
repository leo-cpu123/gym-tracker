/*
 * app.js – Hauptlogik des Gym Trackers.
 *
 * Aufbau:
 *   1. Hilfsfunktionen
 *   2. Zustand (alle Daten liegen zusätzlich im Speicher, damit die App schnell ist)
 *   3. Vergleich & Verlauf (besser / gleich / schlechter)
 *   4. Dialoge & Hinweise
 *   5. Ansichten: Start, Trainingstag, Verlauf
 *   6. Aktionen (was passiert beim Antippen)
 *   7. Sicherung: Export & Import
 *   8. Start der App
 */
'use strict';

/* ========== 1. Hilfsfunktionen ========== */
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const DAY_MS = 24 * 60 * 60 * 1000;

// Eindeutige ID für Tage, Übungen und Trainings
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Text sicher in HTML einsetzen (verhindert kaputte Anzeige bei Sonderzeichen)
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Zahl aus Eingabe lesen – akzeptiert Komma (deutsche iPhone-Tastatur) und Punkt
function num(v) {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const fmtNum = n => Number(n).toLocaleString('de-DE', { maximumFractionDigits: 2 });
// Heutiges Datum als JJJJ-MM-TT (in lokaler Zeit)
function todayISO() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
const fmtDate = iso => iso.split('-').reverse().join('.');
const fmtDateTime = ts => new Date(ts).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

/* ========== 2. Zustand ========== */
const state = {
  days: [],          // Trainingstage
  sessions: [],      // gespeicherte Trainings
  lastBackup: null,  // Zeitpunkt der letzten Sicherung (Millisekunden)
  persisted: null,   // ob iOS den Speicher dauerhaft behält
  view: { name: 'home' }
};

async function loadAll() {
  state.days = (await DB.getAll('days')).sort((a, b) => a.order - b.order);
  state.sessions = await DB.getAll('sessions');
  const m = await DB.get('meta', 'lastBackup');
  state.lastBackup = m ? m.value : null;
}
const getDay = id => state.days.find(d => d.id === id);
const saveDay = day => DB.put('days', day);

// Trainings sortiert vom ältesten zum neuesten
function sessionsAsc() {
  return [...state.sessions].sort((a, b) =>
    a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date));
}

// Halb ausgefüllte Eingaben werden zwischengespeichert, falls iOS die App im Hintergrund beendet
const loadDraft = dayId => { try { return JSON.parse(localStorage.getItem('draft-' + dayId)); } catch { return null; } };
const saveDraft = (dayId, draft) => localStorage.setItem('draft-' + dayId, JSON.stringify(draft));
const clearDraft = dayId => localStorage.removeItem('draft-' + dayId);

/* ========== 3. Vergleich & Verlauf ========== */

// Alle Einträge einer Übung (ältester zuerst), nur mit derselben Tracking-Art
function historyOf(exId, type) {
  const out = [];
  for (const session of sessionsAsc()) {
    const entry = session.entries.find(e => e.exId === exId);
    if (entry && entry.type === type) out.push({ session, entry });
  }
  return out;
}
// Der letzte gespeicherte Eintrag einer Übung (oder null)
function lastEntry(ex) {
  const h = historyOf(ex.id, ex.type);
  return h.length ? h[h.length - 1] : null;
}

// Wurde irgendwo Gewicht eingetragen? Dann zählt das Volumen, sonst die Wiederholungen.
const hasWeight = (...entries) => entries.some(e => e && e.type === 'sets' && e.sets.some(s => s.kg > 0));

// Kennzahl für den Vergleich:
//   Minuten -> Dauer
//   Sätze   -> Volumen (Wiederholungen × kg) bzw. Summe der Wiederholungen ohne Gewicht
function score(entry, useWeight) {
  if (entry.type === 'minutes') return entry.minutes;
  return entry.sets.reduce((sum, s) => sum + (useWeight ? s.reps * s.kg : s.reps), 0);
}

// Ergebnis: 'up' (besser), 'same' (gleich), 'down' (schlechter) oder null (nichts zu vergleichen)
function compare(cur, prev, useWeight = hasWeight(cur, prev)) {
  if (!cur || !prev || cur.type !== prev.type) return null;
  const diff = score(cur, useWeight) - score(prev, useWeight);
  if (Math.abs(diff) < 1e-9) return 'same';
  return diff > 0 ? 'up' : 'down';
}

function trendBadge(trend) {
  const t = { up: '▲ besser', same: '→ gleich', down: '▼ schlechter' }[trend];
  return t ? `<span class="trend ${trend}">${t}</span>` : '';
}

// Lesbare Beschreibung eines Eintrags, z. B. "10 × 50 kg · 8 × 55 kg"
function describe(entry) {
  if (entry.type === 'minutes') return `${fmtNum(entry.minutes)} min`;
  return entry.sets.map(s => s.kg > 0 ? `${fmtNum(s.reps)} × ${fmtNum(s.kg)} kg` : `${fmtNum(s.reps)} Wdh.`).join(' · ');
}

// Macht aus den Roh-Eingaben einer Übung einen speicherbaren Eintrag (oder null, wenn leer)
function entryFromRaw(ex, raw) {
  if (!raw) return null;
  if (ex.type === 'minutes') {
    const minutes = num(raw.minutes);
    return minutes > 0 ? { exId: ex.id, name: ex.name, type: 'minutes', minutes } : null;
  }
  const sets = (raw.sets || []).slice(0, ex.sets)
    .map(s => ({ reps: num(s.reps), kg: num(s.kg) }))
    .filter(s => s.reps > 0 || s.kg > 0);
  return sets.length ? { exId: ex.id, name: ex.name, type: 'sets', sets } : null;
}

/* ========== 4. Dialoge & Hinweise ========== */

// Zeigt das Dialogfenster. buttons: [{ label, value, cls, cancel }]
// Liefert { value, form } – value ist der Wert der angetippten Taste ('' = abgebrochen).
function showDialog({ title, text = '', html = '', buttons, onOpen }) {
  return new Promise(resolve => {
    const dlg = $('#dialog');
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${esc(title)}</h2>
        ${text ? `<p>${esc(text)}</p>` : ''}
        ${html}
        <div class="dlg-btns">
          ${buttons.map(b => `<button class="btn ${b.cls || ''}" value="${b.value}" ${b.cancel ? 'formnovalidate' : ''}>${esc(b.label)}</button>`).join('')}
        </div>
      </form>`;
    dlg.returnValue = '';
    dlg.onclose = () => resolve({ value: dlg.returnValue, form: dlg.querySelector('form') });
    dlg.showModal();
    if (onOpen) onOpen(dlg);
  });
}
const CANCEL = { label: 'Abbrechen', value: 'cancel', cancel: true };

// Rückfrage mit Ja/Nein – liefert true, wenn bestätigt
async function confirmDialog(title, text, okLabel = 'Löschen') {
  const r = await showDialog({ title, text, buttons: [{ label: okLabel, value: 'ok', cls: 'danger' }, CANCEL] });
  return r.value === 'ok';
}

// Texteingabe (z. B. Name eines Tages) – liefert den Text oder null
async function promptText(title, label, initial = '') {
  const r = await showDialog({
    title,
    html: `<label class="field-block">${esc(label)}
             <input class="text-input" name="text" required maxlength="40" autocomplete="off" value="${esc(initial)}">
           </label>`,
    buttons: [{ label: 'Speichern', value: 'ok', cls: 'primary' }, CANCEL]
  });
  if (r.value !== 'ok') return null;
  return r.form.elements.text.value.trim() || null;
}

// Dialog zum Anlegen / Ändern einer Übung – liefert { name, type, sets } oder null
async function exerciseDialog(ex) {
  const cur = ex || { name: '', type: 'sets', sets: 3 };
  const r = await showDialog({
    title: ex ? 'Übung ändern' : 'Neue Übung',
    html: `
      <label class="field-block">Name der Übung
        <input class="text-input" name="name" required maxlength="40" autocomplete="off"
               placeholder="z. B. Bankdrücken" value="${esc(cur.name)}">
      </label>
      <div class="field-block">Tracking
        <div class="seg">
          <label><input type="radio" name="type" value="sets" ${cur.type === 'sets' ? 'checked' : ''}><span>Sätze</span></label>
          <label><input type="radio" name="type" value="minutes" ${cur.type === 'minutes' ? 'checked' : ''}><span>Minuten</span></label>
        </div>
      </div>
      <div class="field-block sets-row">Anzahl Sätze
        <div class="stepper">
          <button type="button" data-step="-1" aria-label="Weniger">−</button>
          <input class="text-input num" name="sets" inputmode="numeric" value="${cur.sets || 3}" style="margin:0">
          <button type="button" data-step="1" aria-label="Mehr">+</button>
        </div>
      </div>`,
    buttons: [{ label: 'Speichern', value: 'ok', cls: 'primary' }, CANCEL],
    onOpen: dlg => dlg.querySelectorAll('[data-step]').forEach(b => {
      b.onclick = () => {
        const input = dlg.querySelector('[name=sets]');
        input.value = clampSets((parseInt(input.value, 10) || 1) + Number(b.dataset.step));
      };
    })
  });
  if (r.value !== 'ok') return null;
  const f = r.form.elements;
  const name = f.name.value.trim();
  if (!name) return null;
  return { name, type: f.type.value, sets: clampSets(parseInt(f.sets.value, 10) || 3) };
}
const clampSets = n => Math.min(20, Math.max(1, n));

function alertDialog(title, text) {
  return showDialog({ title, text, buttons: [{ label: 'OK', value: 'ok', cls: 'primary' }] });
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2500);
}

/* ========== 5. Ansichten ========== */

// Wechselt die Ansicht und springt nach oben
function go(view) {
  state.view = view;
  render();
  window.scrollTo(0, 0);
}
function render() {
  const v = state.view.name;
  if (v === 'day') renderDay();
  else if (v === 'history') renderHistory();
  else renderHome();
}

// Ist eine Sicherung fällig? (Daten vorhanden und 14 Tage ohne Sicherung)
function backupDue() {
  if (!state.days.length) return false;
  return !state.lastBackup || Date.now() - state.lastBackup > 14 * DAY_MS;
}

// ----- Startseite: Liste der Trainingstage + Sicherung -----
function renderHome() {
  const sessions = sessionsAsc();
  const list = state.days.map(d => {
    const last = sessions.filter(s => s.dayId === d.id).pop();
    const n = d.exercises.length;
    return `
      <button class="day-btn" data-action="open-day" data-id="${d.id}">
        <span class="day-name">${esc(d.name)}</span>
        <span class="day-sub">${n} ${n === 1 ? 'Übung' : 'Übungen'} · ${last ? 'zuletzt ' + fmtDate(last.date) : 'noch kein Training'}</span>
        <span class="chev">›</span>
      </button>`;
  }).join('');

  let reminder = '';
  if (backupDue()) {
    const days = state.lastBackup ? Math.floor((Date.now() - state.lastBackup) / DAY_MS) : null;
    reminder = `
      <div class="banner warn">
        <strong>Zeit für eine Sicherung!</strong><br>
        ${days === null ? 'Du hast noch keine Sicherung erstellt.' : `Deine letzte Sicherung ist ${days} Tage her.`}
        <button class="btn primary" data-action="export">Jetzt in iCloud sichern</button>
      </div>`;
  }

  let persistInfo = '';
  if (state.persisted === true) persistInfo = 'Dauerhafter Speicher ist aktiv.';
  else if (state.persisted === false) persistInfo = 'Tipp: Füge die App zum Home-Bildschirm hinzu, damit iOS die Daten dauerhaft behält.';

  app.innerHTML = `
    <h1 class="title">Gym Tracker</h1>
    ${reminder}
    <section>${list || '<p class="empty">Noch keine Trainingstage.<br>Lege deinen ersten Tag an, z. B. „Push“ oder „Beine“.</p>'}</section>
    <button class="btn primary" data-action="add-day">＋ Neuer Trainingstag</button>

    <section class="card">
      <h2>Sicherung</h2>
      <p>Letzte Sicherung: <strong>${state.lastBackup ? fmtDateTime(state.lastBackup) : 'noch nie'}</strong></p>
      <button class="btn" style="background:var(--input)" data-action="export">In iCloud sichern</button>
      <button class="btn" style="background:var(--input)" data-action="import">Aus Sicherung wiederherstellen</button>
      <p class="small muted">Alle Daten bleiben nur auf diesem Gerät. ${persistInfo}</p>
    </section>`;
}

// ----- Trainingstag: Training eintragen oder (im Bearbeiten-Modus) Übungen verwalten -----
function renderDay() {
  const day = getDay(state.view.dayId);
  if (!day) return go({ name: 'home' });
  const edit = state.view.edit;
  let body;

  if (edit) {
    body = `
      <div class="row2">
        <button class="btn" data-action="rename-day">Umbenennen</button>
        <button class="btn danger" data-action="delete-day">Tag löschen</button>
      </div>
      <h2 class="section-title">Übungen</h2>
      <ul class="edit-list">
        ${day.exercises.map((ex, i) => `
          <li>
            <div class="edit-info">
              <strong>${esc(ex.name)}</strong>
              <span class="small muted">${ex.type === 'sets' ? ex.sets + ' Sätze' : 'Minuten'}</span>
            </div>
            <div class="edit-btns">
              <button class="icon-btn" data-action="move" data-i="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Nach oben">↑</button>
              <button class="icon-btn" data-action="move" data-i="${i}" data-dir="1" ${i === day.exercises.length - 1 ? 'disabled' : ''} aria-label="Nach unten">↓</button>
              <button class="icon-btn" data-action="edit-ex" data-i="${i}" aria-label="Ändern">✎</button>
              <button class="icon-btn danger" data-action="delete-ex" data-i="${i}" aria-label="Löschen">✕</button>
            </div>
          </li>`).join('')}
      </ul>
      ${day.exercises.length ? '' : '<p class="empty">Noch keine Übungen.</p>'}
      <button class="btn primary" data-action="add-ex">＋ Übung hinzufügen</button>`;
  } else {
    const draft = loadDraft(day.id) || { date: todayISO(), v: {} };
    body = `
      <label class="date-row">Datum <input type="date" id="wDate" value="${esc(draft.date)}"></label>
      ${day.exercises.map(ex => exerciseCard(ex, draft.v[ex.id])).join('')}
      ${day.exercises.length ? `
        <button class="btn primary" data-action="save-workout">Training speichern</button>
        <button class="btn ghost" data-action="clear-draft">Eingaben leeren</button>` : `
        <p class="empty">Dieser Tag hat noch keine Übungen.</p>
        <button class="btn primary" data-action="add-ex">＋ Übung hinzufügen</button>`}`;
  }

  app.innerHTML = `
    <nav class="bar">
      <button class="link" data-action="home">‹ Tage</button>
      <button class="link" data-action="toggle-edit">${edit ? 'Fertig' : 'Bearbeiten'}</button>
    </nav>
    <h1 class="title">${esc(day.name)}</h1>
    ${body}`;
}

// "zuletzt …"-Hinweis unter einem Eingabefeld. Antippen übernimmt den Wert.
function lastHint(value, suffix = '') {
  if (value === undefined || value === null) return `<span class="last">zuletzt –</span>`;
  const v = fmtNum(value);
  return `<button type="button" class="last" data-action="copy-last" data-value="${v}">zuletzt ${v}${suffix}</button>`;
}

// Eine Übung im Trainingsmodus: Eingabefelder + Werte vom letzten Mal + Trend
function exerciseCard(ex, raw) {
  const last = lastEntry(ex);
  const le = last && last.entry;
  let rows;

  if (ex.type === 'minutes') {
    rows = `
      <div class="min-row">
        <span class="field-label">Minuten</span>
        <div class="field">
          <input class="num" data-field="minutes" inputmode="decimal" autocomplete="off"
                 value="${esc(raw?.minutes ?? '')}" placeholder="${le ? fmtNum(le.minutes) : '0'}" aria-label="Minuten">
          ${lastHint(le?.minutes, ' min')}
        </div>
      </div>`;
  } else {
    rows = `<div class="set-head"><span>Satz</span><span>Wdh.</span><span>kg</span></div>`;
    for (let i = 0; i < ex.sets; i++) {
      const prev = le?.sets[i];
      const r = raw?.sets?.[i] || {};
      rows += `
        <div class="set-row">
          <span class="set-no">${i + 1}</span>
          <div class="field">
            <input class="num" data-field="reps" inputmode="numeric" autocomplete="off" aria-label="Satz ${i + 1} Wiederholungen"
                   value="${esc(r.reps ?? '')}" placeholder="${prev ? fmtNum(prev.reps) : ''}">
            ${lastHint(prev?.reps)}
          </div>
          <div class="field">
            <input class="num" data-field="kg" inputmode="decimal" autocomplete="off" aria-label="Satz ${i + 1} Gewicht in kg"
                   value="${esc(r.kg ?? '')}" placeholder="${prev ? fmtNum(prev.kg) : ''}">
            ${lastHint(prev?.kg, ' kg')}
          </div>
        </div>`;
    }
  }

  return `
    <section class="card ex-card" data-ex="${ex.id}">
      <div class="ex-head">
        <h2>${esc(ex.name)}</h2>
        <span class="trend-slot">${trendBadge(compare(entryFromRaw(ex, raw), le))}</span>
      </div>
      <p class="small muted last-info">${le
        ? `Letztes Mal (${fmtDate(last.session.date)}): ${esc(describe(le))}`
        : 'Noch kein Verlauf – das wird dein erstes Mal.'}</p>
      ${rows}
      <button class="btn small" style="background:var(--input)" data-action="history" data-ex="${ex.id}">📈 Verlauf</button>
    </section>`;
}

// Liest alle Eingaben der aktuellen Trainingsansicht aus
function readForm(day) {
  const draft = { date: $('#wDate')?.value || todayISO(), v: {} };
  for (const ex of day.exercises) {
    const card = app.querySelector(`.ex-card[data-ex="${ex.id}"]`);
    if (!card) continue;
    if (ex.type === 'minutes') {
      draft.v[ex.id] = { minutes: card.querySelector('[data-field=minutes]').value };
    } else {
      draft.v[ex.id] = {
        sets: [...card.querySelectorAll('.set-row')].map(row => ({
          reps: row.querySelector('[data-field=reps]').value,
          kg: row.querySelector('[data-field=kg]').value
        }))
      };
    }
  }
  return draft;
}

// ----- Verlauf einer Übung: Diagramm + Liste -----
function renderHistory() {
  const day = getDay(state.view.dayId);
  const ex = day?.exercises.find(x => x.id === state.view.exId);
  if (!ex) return go({ name: 'home' });

  const hist = historyOf(ex.id, ex.type);
  const useW = ex.type === 'sets' && hasWeight(...hist.map(h => h.entry));
  const unit = ex.type === 'minutes' ? 'Minuten' : useW ? 'Volumen (Wdh. × kg)' : 'Wiederholungen gesamt';

  // Trend jedes Eintrags im Vergleich zum vorherigen
  const items = hist.map((h, i) => ({ ...h, trend: i > 0 ? compare(h.entry, hist[i - 1].entry, useW) : null }));

  const list = [...items].reverse().map(it => `
    <li class="hist-item">
      <div class="hist-top"><strong>${fmtDate(it.session.date)}</strong>${trendBadge(it.trend)}</div>
      <div>${esc(describe(it.entry))}</div>
      <div class="small muted">${unit}: ${fmtNum(score(it.entry, useW))}</div>
      <button class="link danger-text" data-action="delete-entry" data-session="${it.session.id}">Eintrag löschen</button>
    </li>`).join('');

  app.innerHTML = `
    <nav class="bar"><button class="link" data-action="back-day">‹ ${esc(day.name)}</button><span></span></nav>
    <h1 class="title">${esc(ex.name)}</h1>
    <p class="subtitle">Verlauf</p>
    <section class="card">${chartSVG(items, useW, unit)}</section>
    <ul class="hist-list">${list}</ul>`;
}

// Einfaches Liniendiagramm als SVG (ohne externe Bibliothek)
function chartSVG(items, useW, unit) {
  if (!items.length) return '<p class="empty">Noch keine Daten. Speichere ein Training, dann erscheint hier dein Verlauf.</p>';
  const W = 340, H = 190, left = 48, right = 14, top = 16, bottom = 30;
  const ys = items.map(it => score(it.entry, useW));
  let min = Math.min(...ys), max = Math.max(...ys);
  if (min === max) { max += 1; min = Math.max(0, min - 1); }

  const x = i => items.length === 1 ? (left + W - right) / 2 : left + i * (W - left - right) / (items.length - 1);
  const y = v => top + (max - v) * (H - top - bottom) / (max - min);
  const points = ys.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const dots = ys.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="5" class="${items[i].trend || ''}"/>`).join('');

  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Diagramm: ${esc(unit)}">
      <line class="grid" x1="${left}" x2="${W - right}" y1="${top}" y2="${top}"/>
      <line class="grid" x1="${left}" x2="${W - right}" y1="${H - bottom}" y2="${H - bottom}"/>
      <text x="${left - 6}" y="${top + 4}" text-anchor="end">${fmtNum(max)}</text>
      <text x="${left - 6}" y="${H - bottom + 4}" text-anchor="end">${fmtNum(min)}</text>
      ${items.length > 1 ? `<polyline class="line" points="${points}"/>` : ''}
      ${dots}
      <text x="${left}" y="${H - 8}">${fmtDate(items[0].session.date)}</text>
      ${items.length > 1 ? `<text x="${W - right}" y="${H - 8}" text-anchor="end">${fmtDate(items[items.length - 1].session.date)}</text>` : ''}
    </svg>
    <p class="small muted center">${esc(unit)}</p>`;
}

/* ========== 6. Aktionen ========== */

// Entfernt den Eintrag einer Übung aus einem Training (leere Trainings werden gelöscht)
async function removeEntry(session, exId) {
  session.entries = session.entries.filter(e => e.exId !== exId);
  if (session.entries.length) {
    await DB.put('sessions', session);
  } else {
    await DB.remove('sessions', session.id);
    state.sessions = state.sessions.filter(s => s.id !== session.id);
  }
}

const actions = {
  'home': () => go({ name: 'home' }),
  'open-day': b => go({ name: 'day', dayId: b.dataset.id, edit: false }),
  'back-day': () => go({ name: 'day', dayId: state.view.dayId, edit: false }),
  'toggle-edit': () => { state.view.edit = !state.view.edit; render(); },
  'history': b => go({ name: 'history', dayId: state.view.dayId, exId: b.dataset.ex }),

  // --- Trainingstage ---
  async 'add-day'() {
    const name = await promptText('Neuer Trainingstag', 'Name, z. B. „Push“ oder „Beine“');
    if (!name) return;
    const day = { id: uid(), name, order: Date.now(), exercises: [] };
    await saveDay(day);
    state.days.push(day);
    go({ name: 'day', dayId: day.id, edit: true }); // direkt Übungen hinzufügen
  },
  async 'rename-day'() {
    const day = getDay(state.view.dayId);
    const name = await promptText('Tag umbenennen', 'Neuer Name', day.name);
    if (!name) return;
    day.name = name;
    await saveDay(day);
    render();
  },
  async 'delete-day'() {
    const day = getDay(state.view.dayId);
    const ok = await confirmDialog(`„${day.name}“ löschen?`,
      'Der Tag, seine Übungen und alle gespeicherten Trainings dieses Tages werden gelöscht. Das kann nicht rückgängig gemacht werden.',
      'Tag löschen');
    if (!ok) return;
    const ids = state.sessions.filter(s => s.dayId === day.id).map(s => s.id);
    await DB.removeDay(day.id, ids);
    state.days = state.days.filter(d => d.id !== day.id);
    state.sessions = state.sessions.filter(s => s.dayId !== day.id);
    clearDraft(day.id);
    go({ name: 'home' });
    toast('Tag gelöscht');
  },

  // --- Übungen ---
  async 'add-ex'() {
    const day = getDay(state.view.dayId);
    const data = await exerciseDialog(null);
    if (!data) return;
    day.exercises.push({ id: uid(), ...data });
    await saveDay(day);
    render();
  },
  async 'edit-ex'(b) {
    const day = getDay(state.view.dayId);
    const ex = day.exercises[+b.dataset.i];
    const data = await exerciseDialog(ex);
    if (!data) return;
    Object.assign(ex, data);
    await saveDay(day);
    render();
  },
  async 'move'(b) {
    const day = getDay(state.view.dayId);
    const i = +b.dataset.i, j = i + Number(b.dataset.dir);
    if (j < 0 || j >= day.exercises.length) return;
    [day.exercises[i], day.exercises[j]] = [day.exercises[j], day.exercises[i]];
    await saveDay(day);
    render();
  },
  async 'delete-ex'(b) {
    const day = getDay(state.view.dayId);
    const ex = day.exercises[+b.dataset.i];
    const ok = await confirmDialog(`„${ex.name}“ löschen?`,
      'Die Übung und ihr gesamter Verlauf werden gelöscht. Das kann nicht rückgängig gemacht werden.', 'Übung löschen');
    if (!ok) return;
    day.exercises.splice(+b.dataset.i, 1);
    await saveDay(day);
    for (const s of state.sessions.filter(s => s.entries.some(e => e.exId === ex.id))) await removeEntry(s, ex.id);
    render();
  },

  // --- Training ---
  'copy-last'(b) {
    // Wert vom letzten Mal ins Feld darüber übernehmen
    const input = b.closest('.field').querySelector('input');
    input.value = b.dataset.value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  },
  async 'clear-draft'() {
    const ok = await confirmDialog('Eingaben leeren?', 'Alle noch nicht gespeicherten Werte dieses Trainings werden entfernt.', 'Leeren');
    if (!ok) return;
    clearDraft(state.view.dayId);
    render();
  },
  async 'save-workout'() {
    const day = getDay(state.view.dayId);
    const draft = readForm(day);
    const entries = day.exercises.map(ex => entryFromRaw(ex, draft.v[ex.id])).filter(Boolean);
    if (!entries.length) return alertDialog('Noch nichts eingetragen', 'Trage bei mindestens einer Übung Werte ein.');

    // Vergleich mit dem letzten Mal für die Zusammenfassung (vor dem Speichern berechnen)
    const summary = entries.map(e => {
      const last = lastEntry(day.exercises.find(x => x.id === e.exId));
      const badge = trendBadge(compare(e, last && last.entry)) || '<span class="trend new">neu</span>';
      return `<li><span>${esc(e.name)}</span>${badge}</li>`;
    }).join('');

    const session = { id: uid(), dayId: day.id, date: draft.date, createdAt: new Date().toISOString(), entries };
    await DB.put('sessions', session);
    state.sessions.push(session);
    clearDraft(day.id);

    await showDialog({
      title: 'Training gespeichert 💪',
      text: `${day.name} am ${fmtDate(session.date)}`,
      html: `<ul class="summary">${summary}</ul>`,
      buttons: [{ label: 'Fertig', value: 'ok', cls: 'primary' }]
    });
    go({ name: 'home' });
  },

  // --- Verlauf ---
  async 'delete-entry'(b) {
    const session = state.sessions.find(s => s.id === b.dataset.session);
    const ok = await confirmDialog('Eintrag löschen?',
      `Der Eintrag vom ${fmtDate(session.date)} wird aus dem Verlauf dieser Übung entfernt.`, 'Löschen');
    if (!ok) return;
    await removeEntry(session, state.view.exId);
    render();
  },

  // --- Sicherung ---
  'export': () => exportBackup(),
  'import': () => $('#importFile').click()
};

// Alle Tipps auf Tasten landen hier (Ereignis-Delegation)
app.addEventListener('click', e => {
  const b = e.target.closest('[data-action]');
  if (!b || b.disabled) return;
  const fn = actions[b.dataset.action];
  if (fn) Promise.resolve(fn(b, e)).catch(err => {
    console.error(err);
    alertDialog('Fehler', 'Das hat nicht geklappt: ' + err.message);
  });
});

// Bei jeder Eingabe: Zwischenstand sichern und Trend-Anzeige aktualisieren
function onFormInput(e) {
  if (state.view.name !== 'day' || state.view.edit) return;
  const day = getDay(state.view.dayId);
  const draft = readForm(day);
  saveDraft(day.id, draft);
  const card = e.target.closest('.ex-card');
  if (card) {
    const ex = day.exercises.find(x => x.id === card.dataset.ex);
    const last = lastEntry(ex);
    card.querySelector('.trend-slot').innerHTML = trendBadge(compare(entryFromRaw(ex, draft.v[ex.id]), last && last.entry));
  }
}
app.addEventListener('input', onFormInput);
app.addEventListener('change', onFormInput);

/* ========== 7. Sicherung: Export & Import ========== */

// Exportiert alles als JSON-Datei und öffnet das iOS-Teilen-Menü ("In Dateien sichern").
// Wichtig: navigator.share muss direkt nach dem Antippen aufgerufen werden,
// deshalb wird die Datei aus den Daten im Speicher erzeugt (ohne vorher zu warten).
async function exportBackup() {
  const data = {
    app: 'gym-tracker',
    version: 1,
    exportedAt: new Date().toISOString(),
    days: state.days,
    sessions: state.sessions
  };
  const fileName = `gym-tracker-sicherung-${todayISO()}.json`;
  const file = new File([JSON.stringify(data, null, 2)], fileName, { type: 'application/json' });

  let done = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Gym-Tracker-Sicherung' });
      done = true;
    } catch (err) {
      if (err.name === 'AbortError') return; // Teilen-Menü wurde geschlossen
      console.warn('Teilen fehlgeschlagen, lade stattdessen herunter', err);
      done = downloadFile(file);
    }
  } else {
    done = downloadFile(file); // Fallback: normaler Download
  }

  if (done) {
    state.lastBackup = Date.now();
    await DB.put('meta', { key: 'lastBackup', value: state.lastBackup });
    render();
    toast('Sicherung erstellt ✔');
  }
}

function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

// Prüft eine Sicherungsdatei und bereinigt die Daten grob
function parseBackup(text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.days) || !Array.isArray(data.sessions)) throw new Error('Ungültiges Format');
  const days = data.days
    .filter(d => d && d.id && d.name)
    .map((d, i) => ({ ...d, order: d.order ?? i, exercises: Array.isArray(d.exercises) ? d.exercises : [] }));
  const sessions = data.sessions.filter(s => s && s.id && s.dayId && s.date && Array.isArray(s.entries))
    .map(s => ({ ...s, createdAt: s.createdAt || s.date }));
  return { days, sessions };
}

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = ''; // damit dieselbe Datei erneut gewählt werden kann
  if (!file) return;

  let data;
  try {
    data = parseBackup(await file.text());
  } catch {
    return alertDialog('Datei nicht lesbar', 'Das ist keine gültige Gym-Tracker-Sicherung.');
  }

  // Vorher fragen: ersetzen oder ergänzen?
  let replace = true;
  if (state.days.length || state.sessions.length) {
    const r = await showDialog({
      title: 'Sicherung wiederherstellen',
      text: `Die Sicherung enthält ${data.days.length} Trainingstage und ${data.sessions.length} Trainings. Was soll mit deinen aktuellen Daten passieren?`,
      buttons: [
        { label: 'Ergänzen (aktuelle Daten behalten)', value: 'merge', cls: 'primary' },
        { label: 'Ersetzen (aktuelle Daten löschen)', value: 'replace', cls: 'danger' },
        CANCEL
      ]
    });
    if (r.value !== 'merge' && r.value !== 'replace') return;
    replace = r.value === 'replace';
  }

  await DB.importData(data.days, data.sessions, replace);
  await loadAll();
  go({ name: 'home' });
  toast('Sicherung wiederhergestellt ✔');
});

/* ========== 8. Start der App ========== */

// iOS bitten, die Daten nicht automatisch zu löschen
async function requestPersist() {
  if (!navigator.storage || !navigator.storage.persist) return;
  try {
    state.persisted = (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch { /* ignorieren */ }
}

(async function init() {
  try {
    await loadAll();
  } catch (err) {
    app.innerHTML = '<p class="empty">Die Datenbank konnte nicht geöffnet werden. Ist privates Surfen aktiv?</p>';
    return;
  }
  render();
  await requestPersist();
  if (state.view.name === 'home') render();
})();

// Service Worker für die Offline-Nutzung registrieren (relativer Pfad!)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => console.warn('Service Worker:', err));
  });
}
