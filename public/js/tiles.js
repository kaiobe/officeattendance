/** The banner: office days, office hours against the target, and day length, for the chosen period. */
import { S } from './state.js';
import { $, nowHHMM } from './format.js';
import { daysStat, hoursStat, dayLengthStat, quarterAverageStat } from './stat.js';
import { pad, isTime, MONTH_SHORT, parseIso } from '../lib/dates.js';
import { summarise } from '../core/calc.js';

/** The month the Month view opens on: the current one, else the last with any data. */
function defaultMonthIdx() {
  const ms = S.summary.months;
  if (S.todayInFy) {
    const i = ms.findIndex((m) => `${m.year}-${pad(m.month)}` === S.today.slice(0, 7));
    if (i >= 0) return i;
  }
  for (let i = ms.length - 1; i >= 0; i--) if (ms[i].workDays > 0) return i;
  return 0;
}

function periodStats() {
  if (S.period === 'month') {
    if (S.monthIdx == null) S.monthIdx = defaultMonthIdx();
    return S.summary.months[S.monthIdx];
  }
  if (S.period === 'mtd') return S.summary.mtd;
  return S.summary[S.period === 'ytd' ? 'ytd' : 'total'];
}

function quarterName(q) {
  const [, firstMonth] = parseIso(q.firstDate);
  const [, lastMonth] = parseIso(q.lastDate);
  return `Q${q.number} · ${MONTH_SHORT[firstMonth - 1]}–${MONTH_SHORT[lastMonth - 1]}`;
}

function renderQuarter(tiles) {
  const quarters = S.summary.quarters;
  const defaultIdx = Math.floor(S.summary.mtd.monthIndex / 3);
  const idx = S.quarterIdx ?? defaultIdx;
  const quarter = quarters[idx];
  const ended = quarter.lastDate < S.today;
  const rows = (heading, stats, note = '') => `
    <h3 class="quarter-head">${heading}${note ? ` <span class="quarter-note">· ${note}</span>` : ''}</h3>
    <div class="tile hero">${quarterAverageStat(stats.days)}</div>
    <div class="tile">${quarterAverageStat(stats.hours, { hours: true, missingTimes: stats.missingTimes })}</div>`;
  tiles.innerHTML = (quarter.toDate ? rows(ended ? 'Quarter results' : 'Quarter to date', quarter.toDate) : '')
    + (ended ? '' : rows('Quarter-end projection', quarter.plan, 'Based on entered days'));
  $('tilesTitle').textContent = `FY${S.fy} ${quarterName(quarter)}`;
  $('quarterSel').innerHTML = quarters
    .map((q, i) => `<option value="${i}" ${i === idx ? 'selected' : ''}>${quarterName(q)}</option>`)
    .join('');
}

export function renderTiles() {
  const quarter = S.period === 'quarter';
  const tiles = $('tiles');
  tiles.classList.toggle('quarter-tiles', quarter);
  $('quarterSel').hidden = !quarter;
  const mtd = S.summary.mtd;
  if (quarter) renderQuarter(tiles);
  else renderStandardTiles(tiles, mtd);

  const ytd = $('periodYtd');
  ytd.disabled = !S.todayInFy;
  ytd.title = S.todayInFy ? '' : `Today is outside FY${S.fy}`;
  for (const [id, period] of PERIODS) {
    $(id).setAttribute('aria-pressed', String(S.period === period));
  }
  $('periodMtd').title = mtd.partial ? '' : `FY${S.fy} doesn't contain today, so this shows ${mtd.name} ${mtd.year}`;

  const sel = $('monthSel');
  sel.hidden = S.period !== 'month';
  if (!sel.hidden) {
    sel.innerHTML = S.summary.months
      .map((mo, i) => `<option value="${i}" ${i === S.monthIdx ? 'selected' : ''}>${mo.name} ${mo.year}</option>`)
      .join('');
  }
}

const PERIODS = [
  ['periodYtd', 'ytd'], ['periodFull', 'full'], ['periodMtd', 'mtd'], ['periodMonth', 'month'], ['periodQuarter', 'quarter'],
];

function renderStandardTiles(tiles, mtd) {
  const s = periodStats();
  const std = S.settings.stdDayHours;
  // Periods that end today count what's done; a whole month or the full year
  // counts plans too - the hours entered on days still to come.
  const plans = S.period === 'month' || S.period === 'full';
  tiles.innerHTML = `
    <div class="tile hero">${daysStat(s)}</div>
    <div class="tile">${hoursStat(s, std, { plans })}</div>
    <div class="tile">${dayLengthStat(s, std)}</div>`;

  const m = S.period === 'month' ? S.summary.months[S.monthIdx] : null;
  // Read by screen readers only: the period buttons already show it.
  $('tilesTitle').textContent = S.period === 'ytd' ? `FY${S.fy} to date`
    : S.period === 'month' ? `${m.name} ${m.year}`
    : S.period === 'mtd' ? `${mtd.name} ${mtd.year}${mtd.partial ? ' to date' : ''}`
    : `FY${S.fy}`;
}

export function wireTiles() {
  const choose = (period) => () => { if (!S.summary) return; S.period = period; renderTiles(); };
  $('periodYtd').onclick = () => { if (S.todayInFy) choose('ytd')(); };
  $('periodFull').onclick = choose('full');
  $('periodMtd').onclick = choose('mtd');
  $('periodMonth').onclick = choose('month');
  $('periodQuarter').onclick = choose('quarter');
  $('quarterSel').onchange = (e) => { S.quarterIdx = Number(e.target.value); renderTiles(); };
  $('monthSel').onchange = (e) => { S.monthIdx = Number(e.target.value); renderTiles(); };
}

/**
 * The phone's Today tab: how this month is going, in one card under the log -
 * office days and office hours, to date. Always month to date, whatever the
 * Year tab's period is set to.
 */
export function renderSoFar() {
  const live = liveMtd();
  const m = live || S.summary.mtd;
  $('soFar').classList.toggle('live', !!live);
  $('soFar').innerHTML = `
    <div class="sf-head"><h2>${m.name} ${m.partial ? 'so far' : m.year}</h2></div>
    <div class="stat-pair">${daysStat(m, { label: 'Days' })}${hoursStat(m, S.settings.stdDayHours, { label: 'Hours' })}</div>`;
}

/**
 * Today, while you're at work: the month so far as if you clocked out now.
 * The saved figures leave an office day out until both times are in (so being
 * at work never reads as behind - see calc.js); this card alone counts today
 * from your In time to the minute, so it moves as the day goes. Desktop tiles
 * and the Month tab keep the saved figures. Null when there's nothing running.
 */
function liveMtd() {
  const m = S.summary?.mtd;
  const rec = S.days[S.today];
  if (!m?.partial || rec?.code !== 'O' || !isTime(rec.in) || isTime(rec.out)) return null;
  const now = nowHHMM(S.tz);
  if (now <= rec.in) return null;
  const dates = [];
  for (let d = 1; ; d++) {
    const date = `${m.year}-${pad(m.month)}-${pad(d)}`;
    if (date > S.today) break;
    dates.push(date);
  }
  const days = { ...S.days, [S.today]: { ...rec, out: now } };
  return { ...m, ...summarise(dates, days, S.settings, S.today) };
}

/** Keep the live card moving: every 20 seconds while it's live and on screen. */
export function tickSoFar() {
  setInterval(() => {
    if (!S.summary || document.visibilityState !== 'visible') return;
    if (getComputedStyle($('soFar')).display === 'none') return;   // desktop, or another tab
    if (liveMtd() || $('soFar').classList.contains('live')) renderSoFar();
  }, 20000);
}
