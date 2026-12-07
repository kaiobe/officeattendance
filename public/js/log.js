/** The "Log a day" card: the selected date, the code chips, times and comment. */
import { S, saveDays, serverToday, loadState } from './state.js';
import { $, longDate, shortDate, nowHHMM, fmtDur, fmtClock, parseHours, plural, codeVars } from './format.js';
import { askConfirm, flash } from './dialogs.js';
import { isTime } from './timefield.js';
import { DAY_NAMES, weekdayOf, minutesBetween, isWeekend, fyOfDate } from '../lib/dates.js';
import { officeTargetForDate } from '../core/calc.js';
import { allowsPartialLeave, partialLeaveFor, leaveMinutesOf } from '../core/leave.js';

/** Codes the calendar puts down by itself - not something you log. */
const CALENDAR = new Set(['W', 'NW', 'PH']);
const clockTime = () => nowHHMM(S.tz);
let punching = false;

let rerender = () => {};
let renderedFor = null;          // the date the fields currently show
let leaveDirty = false;

/** Set a field from the record, unless you're typing in it right now. */
function fill(id, value, sameDay) {
  const el = $(id);
  if (sameDay && document.activeElement === el) return;
  el.value = value;
}

export function renderLog() {
  const date = S.sel;
  const rec = S.days[date] || {};
  const sameDay = renderedFor === date;
  if (!sameDay) hidePunched();
  renderedFor = date;

  $('dateInput').value = date;
  const dow = DAY_NAMES[weekdayOf(date)];
  // Long form on a wide screen, abbreviated on a phone so it stays on one line.
  // The heading is also the date picker: tap it to choose another day.
  $('dayline').innerHTML =
    `<span class="dl-long"><span class="dow">${dow}</span> ${longDate(date)}</span>` +
    `<span class="dl-short"><span><span class="dow">${dow.slice(0, 3)}</span> ${shortDate(date)}<svg class="pick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></span></span>` +
    '<span class="today-tag">Today</span>';
  $('dayline').setAttribute('aria-label', `${dow} ${longDate(date)}${date === S.today ? ', today' : ''}. Choose another date`);
  $('logCard').classList.toggle('on-today', date === S.today);

  const multi = S.range.length > 1;
  const note = $('rangenote');
  note.hidden = !multi;
  if (multi) {
    note.innerHTML = `<span>${S.range.length} days selected</span><button id="clearRange">Clear</button>`;
    $('clearRange').onclick = () => { S.range = []; rerender(); };
  }

  // Weekends aren't worked: nothing on a Saturday or Sunday can be changed.
  // A weekend on its own shows just its W - no codes, times or comment to try
  // and be refused. A range or set of picks that merely includes one still
  // works - the weekend days in it are skipped.
  const weekend = isWeekend(date);
  const locked = weekend && !multi;
  $('logCard').classList.toggle('weekend', weekend);
  $('logCard').classList.toggle('locked', locked);
  for (const id of ['inTime', 'outTime', 'comment', 'stdTimes', 'clearTimes']) $(id).disabled = weekend;

  if (locked) {
    const w = S.codeMap.W;
    $('chipzone').innerHTML = `<div class="chipgroup"><div class="chips"><button class="chip code" aria-pressed="true" disabled style="${codeVars(w)}"><span class="dot"></span>${w.label}</button></div></div>`;
  } else {
  // Grouped by spacing alone; each group keeps its name for screen readers.
  const groups = [['work', 'Work'], ['leave', 'Leave'], ['off', 'Not a work day']];
  $('chipzone').innerHTML = groups.map(([g, title]) => `
    <div class="chipgroup" role="group" aria-label="${title}"><div class="chips">
      ${S.codes.filter((c) => c.group === g).map((c) => `
        <button class="chip code" data-code="${c.code}" aria-pressed="${rec.code === c.code && !multi}"${locked ? ' disabled' : ''}
          style="${codeVars(c)}">
          <span class="dot"></span>${c.label}
        </button>`).join('')}
    </div></div>`).join('') +
    `<div class="chipgroup clearzone"><button class="chip clear" data-code=""${locked ? ' disabled' : ''}><span aria-hidden="true">✕</span>Clear day</button></div>`;
  $('chipzone').querySelectorAll('.chip').forEach((b) => { b.onclick = () => applyCode(b.dataset.code); });
  }

  fill('inTime', rec.in || '', sameDay);
  fill('outTime', rec.out || '', sameDay);
  fill('comment', rec.comment || '', sameDay);
  renderPartialLeave(rec, sameDay, multi);
  // What's on record, so a direct edit of a time can be compared against it
  // and offered back if the change wasn't intended.
  S.prevTimes = { in: rec.in || '', out: rec.out || '' };
  updateHrs();
}

function renderPartialLeave(rec, sameDay, multi) {
  const panel = $('partialLeavePanel');
  panel.hidden = multi || !allowsPartialLeave(rec.code);
  if (!sameDay || !allowsPartialLeave(rec.code)) leaveDirty = false;
  const leave = leaveMinutesOf(rec);
  if (!sameDay) panel.open = leave > 0;
  $('partialLeaveSummary').textContent = leave ? ` · ${S.codeMap[rec.leaveCode].short} ${fmtDur(leave / 60)}` : '';
  if (!leaveDirty) {
    fill('leaveCode', rec.leaveCode || 'S', sameDay);
    fill('leaveDuration', leave ? fmtClock(leave / 60) : '', sameDay);
  }
  $('removeLeave').hidden = !leave;
  updateLeaveImpact();
}

function enteredLeaveMinutes() {
  const h = parseHours($('leaveDuration').value);
  return h == null ? null : Math.round(h * 60);
}

function updateLeaveImpact() {
  if (!S.summary) return;
  const mins = enteredLeaveMinutes();
  const std = S.settings.stdDayHours;
  const valid = mins != null && mins > 0 && mins < std * 60;
  $('leaveImpact').hidden = !valid;
  $('leaveImpact').textContent = valid
    ? `1 ${S.days[S.sel]?.code === 'H' ? 'Home' : 'Office'} day · ${fmtDur(std - mins / 60)} work hours · ${fmtDur((std - mins / 60) * officeTargetForDate(S.sel, S.settings))} office target`
    : '';
}

let savingLeave = false;
async function savePartialLeave(remove = false) {
  if (savingLeave) return;
  const date = S.sel, rec = S.days[date];
  if (!rec || !allowsPartialLeave(rec.code) || S.range.length > 1) return;
  const mins = remove ? 0 : enteredLeaveMinutes();
  if (!remove && (mins == null || mins <= 0 || mins >= S.settings.stdDayHours * 60)) {
    flash('Enter partial leave of at least one minute and less than your standard day.', true);
    $('leaveDuration').focus();
    return;
  }
  savingLeave = true;
  const controls = ['saveLeave', 'removeLeave', 'leaveCode', 'leaveDuration'].map($);
  controls.forEach((el) => { el.disabled = true; });
  try {
    const saved = await saveDays({ [date]: {
      code: rec.code, ...fields(rec.code),
      leaveCode: remove ? null : $('leaveCode').value, leaveMinutes: mins,
    } }, remove ? 'Partial leave removed' : 'Partial leave saved');
    if (saved && S.sel === date) {
      leaveDirty = false;
      $('leaveDuration').value = remove ? '' : fmtClock(mins / 60);
      if (remove) $('leaveCode').value = 'S';
      updateLeaveImpact();
    }
  } finally {
    savingLeave = false;
    controls.forEach((el) => { el.disabled = false; });
  }
}

/**
 * The running total beside the times. While you're in today and haven't
 * punched out, it counts up from the In time instead. An Out earlier than the
 * In gets a nudge, in case it was meant as a daytime time.
 */
function updateHrs() {
  if (!S.summary || !$('inTime')) return;
  // Only whole times count - not one still being typed.
  const valid = (v) => (isTime(v) ? v : '');
  const inV = valid($('inTime').value), outV = valid($('outTime').value);
  const el = $('hrsOut');
  const overnight = inV && outV && outV < inV;
  let text = '';
  if (inV && outV) {
    text = `${fmtDur(minutesBetween(inV, outV) / 60)}${overnight ? ' · Out is before In' : ''}`;
  } else if (inV && !outV && S.sel === S.today && clockTime() > inV) {
    const mins = minutesBetween(inV, clockTime());
    text = fmtDur(mins / 60);                 // still counting: styled as running (.sofar)
  }
  el.textContent = text;
  el.classList.toggle('warn', !!overnight);
  el.classList.toggle('sofar', !!(inV && !outV && text));
  el.title = overnight ? 'Counted as a shift across midnight. If you meant a daytime Out, fix the time.' : '';
  updatePunch();
}

/** What the punch button does next: In until there's an In time, then Out. */
function punchMode() {
  if (!isTime($('inTime').value)) return 'in';
  return isTime($('outTime').value) ? 'again' : 'out';
}

function updatePunch() {
  const mode = punchMode(), now = clockTime(), b = $('punchBtn');
  const weekend = isWeekend(S.sel);
  b.disabled = weekend || punching;
  const label = weekend ? 'Weekend' : mode === 'in' ? 'In now' : 'Out now';
  b.classList.toggle('out', mode === 'out');
  b.classList.toggle('again', mode === 'again');
  $('punchLabel').textContent = label;
  $('punchTime').textContent = weekend ? '' : now;
  b.setAttribute('aria-label', weekend ? 'Weekend: no punching in' : `${label}, ${now}`);
}

let punchedTimer, undoPunch = null;
function hidePunched() {
  clearTimeout(punchedTimer);
  $('punched').hidden = true;
  undoPunch = null;
}
/** The confirmation under the button, with a way back. It stays for ten seconds. */
function showPunched(text, undo) {
  $('punchedText').textContent = text;
  $('punched').hidden = false;
  undoPunch = undo;
  clearTimeout(punchedTimer);
  punchedTimer = setTimeout(hidePunched, 10000);
}

const weekendRefused = () => { flash("Weekends aren't work days, so they can't be changed", true); return false; };

const fields = (code = S.days[S.sel]?.code) => ({
  in: $('inTime').value || null, out: $('outTime').value || null, comment: $('comment').value || null,
  ...partialLeaveFor(code, S.days[S.sel]),
});

/**
 * Apply a code to the selected day, or to every day in a range. A range skips
 * weekends, public holidays and non-working days - blocking out a fortnight of
 * leave shouldn't recode the Saturdays in it - unless the code being applied is
 * one of those, or the range is being cleared.
 */
async function applyCode(code) {
  if (S.range.length <= 1 && isWeekend(S.sel)) return weekendRefused();
  if (S.range.length <= 1) return saveDays({ [S.sel]: code === '' ? null : { code, ...fields(code) } });
  return applyCodeTo(S.range, code);
}

/**
 * Apply a code to a set of days - a Shift-click range, or a range picked by
 * touch in the month view. Each day keeps its own times and comment.
 */
export async function applyCodeTo(dates, code) {
  // Weekends are never changed. Holidays and non-working days are spared too,
  // unless it's one of those codes being put down, or the range being cleared.
  const spares = code !== '' && !CALENDAR.has(code);
  const targets = dates.filter((d) => !isWeekend(d) && !(spares && CALENDAR.has(S.days[d]?.code)));
  const skipped = dates.length - targets.length;
  if (!targets.length) { flash('Nothing to change - every day in the range is a weekend, holiday or non-working day', true); return false; }
  const payload = {};
  for (const date of targets) {
    const prev = S.days[date] || {};
    payload[date] = code === '' ? null : { code, in: prev.in, out: prev.out, comment: prev.comment, ...partialLeaveFor(code, prev) };
  }
  return saveDays(payload, `${targets.length} ${plural(targets.length, 'day')} ${code === '' ? 'cleared' : 'updated'}`
    + (skipped ? ` · ${skipped} weekend/holiday ${plural(skipped, 'day')} left as they were` : ''));
}

/**
 * Save what's in the fields against the selected day. Entering a time on a day
 * with no code yet - or one the calendar filled in - means you were in the
 * office, so it's saved as O.
 */
function saveCurrent() {
  if (isWeekend(S.sel)) return weekendRefused();
  const rec = S.days[S.sel];
  const f = fields();
  if (!rec || CALENDAR.has(rec.code)) {
    if (f.in || f.out) return saveDays({ [S.sel]: { code: 'O', ...f } }, 'Saved as Office');
    if (!rec && f.comment) { flash('Pick a code to save the comment with', true); return; }
    if (!rec) return;
  }
  return saveDays({ [S.sel]: { code: rec.code, ...f } });
}

const shownTime = (t) => t || 'not set';

/**
 * Editing a time field gets the same guard as the buttons - typing over a
 * recorded time, or fumbling the picker on a phone, loses it just as easily.
 * Declining puts the original back.
 */
const asking = new Set();          // fields with a question already on screen
async function onTimeEdited(which) {
  if (asking.has(which)) return;    // a second change event for the same edit
  const date = S.sel;
  const el = $(which === 'in' ? 'inTime' : 'outTime');
  const prev = (S.prevTimes || {})[which] || '';
  const next = el.value;
  if (prev && next !== prev) {
    const label = which === 'in' ? 'In' : 'Out';
    asking.add(which);
    const ok = await askConfirm({
      title: `Change the ${label} time?`,
      body: next
        ? `${shortDate(S.sel)} has a recorded ${label} time of ${prev}. Change it to ${next}?`
        : `${shortDate(S.sel)} has a recorded ${label} time of ${prev}. Remove it?`,
      ok: next ? 'Change it' : 'Remove it',
    }).finally(() => asking.delete(which));
    if (S.sel !== date) return;
    if (!ok) { el.value = prev; updateHrs(); return; }
  }
  S.prevTimes[which] = next;
  updateHrs();
  saveCurrent();
}

/**
 * Punch in or out now. Punching is a statement that you were in the office, so
 * it codes the day O whatever it was before; the confirmation says so, and
 * Undo puts the day back exactly as it was.
 */
export async function punch(force = null) {
  if (!S.summary || punching) return;
  punching = true;
  updatePunch();
  try { await punchNow(force); }
  finally { punching = false; updateHrs(); }
}

async function punchNow(force) {
  // Verify the date at the action itself: a tab can stay visible across midnight
  // without firing a focus/visibility event. Keep deliberately selected past days.
  try {
    const selected = S.sel, wasToday = selected === S.today;
    const today = await serverToday();
    if (S.sel !== selected) return;
    if (wasToday && today !== S.today) {
      S.sel = today; S.anchor = today; S.range = [];
      if (!(await loadState(fyOfDate(today)))) return;
    }
  } catch (e) { flash(e.message, true); return; }
  if (isWeekend(S.sel)) return weekendRefused();
  const date = S.sel;
  const which = force === 'in' || punchMode() === 'in' ? 'in' : 'out';
  const field = which === 'in' ? 'inTime' : 'outTime', label = which === 'in' ? 'In' : 'Out';
  const now = clockTime(), current = $(field).value;
  if (!(await confirmReplace(current, {
    title: `Change the ${label} time?`,
    body: `${shortDate(S.sel)} already has an ${label} time of ${current}. Change it to ${now}?`,
    ok: 'Change it',
  }))) return;
  if (S.sel !== date) return;
  const before = S.days[date] ? { ...S.days[date] } : null;
  $(field).value = now;
  S.prevTimes[which] = now;
  updateHrs();
  const ok = await saveDays({ [date]: { code: 'O', ...fields('O') } }, null, { quiet: true });
  if (!ok || S.sel !== date) return;
  showPunched(`${label} ${now}`,
    () => saveDays({ [date]: before }, 'Put back as it was'));
}

/** Ask first when a button would overwrite a time already there. Punching in on a blank day stays one tap. */
const confirmReplace = (condition, question) => (condition ? askConfirm(question) : Promise.resolve(true));

export function wireLog(ctx) {
  rerender = ctx.rerender;

  // The date heading opens the browser's own date picker.
  $('dayline').onclick = () => {
    const input = $('dateInput');
    try { input.showPicker(); } catch { input.focus(); input.click(); }
  };

  $('inTime').oninput = updateHrs;
  $('outTime').oninput = updateHrs;
  $('inTime').onchange = () => onTimeEdited('in');
  $('outTime').onchange = () => onTimeEdited('out');
  $('comment').onchange = saveCurrent;
  $('leaveDuration').oninput = () => { leaveDirty = true; updateLeaveImpact(); };
  $('leaveCode').onchange = () => { leaveDirty = true; };
  $('leaveDuration').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); savePartialLeave(); } };
  $('saveLeave').onclick = () => savePartialLeave();
  $('removeLeave').onclick = () => savePartialLeave(true);

  $('stdTimes').onclick = async () => {
    const date = S.sel;
    const inV = $('inTime').value, outV = $('outTime').value;
    const { defaultIn, defaultOut } = S.settings;
    if (!(await confirmReplace(inV || outV, {
      title: 'Replace the times?',
      body: `${shortDate(S.sel)} is ${shownTime(inV)} to ${shownTime(outV)}. Replace with the standard day, ${defaultIn} to ${defaultOut}?`,
      ok: 'Replace',
    }))) return;
    if (S.sel !== date) return;
    $('inTime').value = defaultIn;
    $('outTime').value = defaultOut;
    updateHrs();
    saveCurrent();
  };

  $('punchBtn').onclick = punch;
  $('undoPunch').onclick = () => { const undo = undoPunch; hidePunched(); if (undo) undo(); };
  // Keep the time on the button and the running total current.
  setInterval(updateHrs, 20000);

  $('clearTimes').onclick = async () => {
    const date = S.sel;
    const inV = $('inTime').value, outV = $('outTime').value;
    if (!(await confirmReplace(inV || outV, {
      title: 'Clear the times?',
      body: `${shortDate(S.sel)} is ${shownTime(inV)} to ${shownTime(outV)}. Clearing removes both.`,
      ok: 'Clear them',
    }))) return;
    if (S.sel !== date) return;
    $('inTime').value = '';
    $('outTime').value = '';
    updateHrs();
    saveCurrent();
  };
}
