import { CODE_MAP } from './codes.js';
import { MONTH_NAMES, daysInMonth, iso, fyMonths, minutesBetween, isTime } from '../lib/dates.js';
import { PARTIAL_LEAVE_CODES, leaveMinutesOf } from './leave.js';

export const TARGET_CHANGE_DATE = '2027-04-01';
const NEW_TARGET = 0.60;

export function officeTargetForDate(date, settings) {
  return date >= TARGET_CHANGE_DATE ? NEW_TARGET : settings.officeReqPct;
}

const weightedTarget = (total, afterCutover, previousTarget) =>
  (total - afterCutover) * previousTarget + afterCutover * NEW_TARGET;

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Roll up one period. Both targets use Office + Home days; each must be met.
 *
 * The monthly row (drives the requirement):
 *   WORK DAYS = days coded O or H — working sick is excluded, as in the row formula
 *   OFFICE DAYS = days coded O
 *   REQ DAYS = WORK DAYS * the office target for each date
 *   GAP = REQ - OFFICE   (positive = short of requirement)
 *   AVAILABLE HRS = WORK DAYS * stdDayHours - partial leave hours
 *   REQ HRS = AVAILABLE HRS * the office target for each date
 *   OFFICE HRS = sum of (OUT - IN) on office days
 *
 * The key totals (a separate count, as in the workbook's key panel):
 *   DAYS WORKED = O + H + WS
 *   TOTAL WORK DAYS = everything except public holidays, non-working days and weekends
 */
export function summarise(dates, days, settings, todayStr = null) {
  let workDays = 0, officeDays = 0, officeMins = 0, timedOfficeDays = 0;
  // "So far": the days that could have their hours in by now. That's every day
  // before today, and today once it's settled - an office day when both times
  // are in, any other work day straight away. A day still in progress isn't
  // counted, so being at work doesn't read as hours behind.
  let pastOfficeDays = 0, pastTimedOfficeDays = 0, pastWorkDays = 0, pastOfficeMins = 0;
  // Planned: office days still to come (or today, still in progress). Their
  // entered times are the plan; missing times use the standard day less leave.
  let plannedOfficeMins = 0, plannedUntimed = 0, plannedEstimatedMins = 0;
  let availableMins = 0, pastAvailableMins = 0, partialLeaveMins = 0, pastPartialLeaveMins = 0;
  let newWorkDays = 0, newAvailableMins = 0, pastNewAvailableMins = 0;
  const partialLeaveMinutesByCode = Object.fromEntries([...PARTIAL_LEAVE_CODES].map((code) => [code, 0]));
  let futureWorkDays = 0;
  let daysWorked = 0, totalWorkDays = 0;
  const byCode = {};
  for (const date of dates) {
    const rec = days[date];
    if (!rec || !rec.code) continue;
    byCode[rec.code] = (byCode[rec.code] || 0) + 1;
    const def = CODE_MAP[rec.code];
    if (!def) continue;
    const timed = def.office && isTime(rec.in) && isTime(rec.out);
    const mins = def.office ? minutesBetween(rec.in, rec.out) : 0;
    const soFar = !todayStr || date < todayStr || (date === todayStr && (!def.office || timed));
    const leaveMins = def.workDay ? leaveMinutesOf(rec) : 0;
    const eligibleMins = Math.max(0, settings.stdDayHours * 60 - leaveMins);
    if (def.workDay) {
      workDays++;
      availableMins += eligibleMins;
      if (date >= TARGET_CHANGE_DATE) {
        newWorkDays++;
        newAvailableMins += eligibleMins;
        if (soFar) pastNewAvailableMins += eligibleMins;
      }
      partialLeaveMins += leaveMins;
      if (leaveMins) partialLeaveMinutesByCode[rec.leaveCode] += leaveMins;
      if (soFar) { pastWorkDays++; pastAvailableMins += eligibleMins; pastPartialLeaveMins += leaveMins; }
    }
    if (def.workDay && todayStr && date > todayStr) futureWorkDays++;
    if (def.worked) daysWorked++;
    if (def.keyWork) totalWorkDays++;
    if (def.office) {
      officeDays++;
      if (timed) { officeMins += mins; timedOfficeDays++; }
      if (soFar) { pastOfficeDays++; if (timed) { pastTimedOfficeDays++; pastOfficeMins += mins; } }
      else if (timed) plannedOfficeMins += mins;
      else { plannedUntimed++; plannedEstimatedMins += eligibleMins; }
    }
  }
  const officeHrs = officeMins / 60;
  const availableHrs = availableMins / 60;
  const reqDays = weightedTarget(workDays, newWorkDays, settings.officeReqPct);
  const reqMins = weightedTarget(availableMins, newAvailableMins, settings.officeReqPct);
  const pastReqMins = weightedTarget(pastAvailableMins, pastNewAvailableMins, settings.officeReqPct);
  const reqHrs = reqMins / 60;
  const pastReqHrs = pastReqMins / 60;
  const periodTarget = officeTargetForDate(dates[0], settings);
  const dayTargetPct = workDays ? reqDays / workDays : periodTarget;
  const hourTargetPct = availableMins ? reqMins / availableMins : periodTarget;
  const pastHourTargetPct = pastAvailableMins ? pastReqMins / pastAvailableMins : periodTarget;
  return {
    byCode,
    dayTargetPct,
    hourTargetPct,
    pastHourTargetPct,
    workDays,
    daysWorked,
    totalWorkDays,
    officeDays,
    homeDays: byCode.H || 0,
    workingSickDays: byCode.WS || 0,
    pctDays: workDays ? officeDays / workDays : null,
    reqDays: round2(reqDays),
    requiredOfficeDays: Math.ceil(reqDays),
    gapDays: round2(reqDays - officeDays),
    officeHrs: round2(officeHrs),
    availableHrs: round2(availableHrs),
    partialLeaveHrs: round2(partialLeaveMins / 60),
    partialLeaveMinutes: partialLeaveMins,
    partialLeaveMinutesByCode,
    pctHrs: availableHrs ? officeHrs / availableHrs : null,
    reqHrs: round2(reqHrs),
    gapHrs: round2(reqHrs - officeHrs),
    avgHrsPerOfficeDay: timedOfficeDays ? round2(officeHrs / timedOfficeDays) : null,
    timedOfficeDays,
    untimedOfficeDays: officeDays - timedOfficeDays,
    pastOfficeDays,
    pastTimedOfficeDays,
    untimedPastOfficeDays: pastOfficeDays - pastTimedOfficeDays,
    // Office hours against the target, so far - the number to watch.
    pastWorkDays,
    futureWorkDays,
    pastOfficeHrs: round2(pastOfficeMins / 60),
    pastAvgHrsPerOfficeDay: pastTimedOfficeDays ? round2(pastOfficeMins / 60 / pastTimedOfficeDays) : null,
    pastPartialLeaveHrs: round2(pastPartialLeaveMins / 60),
    pastAvailableHrs: round2(pastAvailableMins / 60),
    pastReqHrs: round2(pastReqHrs),
    pastGapHrs: round2(pastReqHrs - pastOfficeMins / 60),
    pastPctHrs: pastAvailableMins ? pastOfficeMins / pastAvailableMins : null,
    // With plans: everything entered for the period - hours done, plus the
    // hours planned on days still to come - against the target for all its
    // work days. What a month will come to if the plan holds.
    ...withPlans(pastOfficeMins, plannedOfficeMins, plannedUntimed, plannedEstimatedMins, availableHrs, hourTargetPct),
    plannedWorkDays: workDays - pastWorkDays,
  };
}

function withPlans(pastMins, plannedMins, plannedUntimed, estimatedMins, available, targetPct) {
  const estimated = estimatedMins / 60;
  const projOfficeHrs = pastMins / 60 + plannedMins / 60 + estimated;
  const req = available * targetPct;
  return {
    plannedOfficeHrs: round2(plannedMins / 60 + estimated),
    plannedUntimedOfficeDays: plannedUntimed,
    projOfficeHrs: round2(projOfficeHrs),
    projReqHrs: round2(req),
    projGapHrs: round2(req - projOfficeHrs),
    projPctHrs: available ? projOfficeHrs / available : null,
  };
}

function averageMonthStats(months, pctKey, officeKey, basisKey, targetKey, reqKey) {
  const counted = months.filter((month) => month[pctKey] != null);
  if (!counted.length) return null;
  const average = (key) => counted.reduce((sum, month) => sum + month[key], 0) / counted.length;
  return {
    monthCount: counted.length,
    pct: average(pctKey),
    office: average(officeKey),
    basis: average(basisKey),
    targetPct: average(targetKey),
    required: round2(average(reqKey)),
  };
}

function quarterStats(months, plans) {
  return {
    days: averageMonthStats(months, 'pctDays', 'officeDays', 'workDays', 'dayTargetPct', 'reqDays'),
    hours: plans
      ? averageMonthStats(months, 'projPctHrs', 'projOfficeHrs', 'availableHrs', 'hourTargetPct', 'projReqHrs')
      : averageMonthStats(months, 'pastPctHrs', 'pastOfficeHrs', 'pastAvailableHrs', 'pastHourTargetPct', 'pastReqHrs'),
    missingTimes: months.reduce((sum, month) => sum + month.untimedPastOfficeDays, 0),
  };
}

/** Financial-year rollup by month and quarter, plus year to date and full year. */
export function buildSummary(fy, days, settings, todayStr) {
  const months = fyMonths(fy).map(({ year, month }) => {
    const n = daysInMonth(year, month);
    const dates = [];
    for (let d = 1; d <= n; d++) dates.push(iso(year, month, d));
    return { year, month, name: MONTH_NAMES[month - 1], days: n, dates, ...summarise(dates, days, settings, todayStr) };
  });
  const all = months.flatMap((m) => m.dates);
  const ytdDates = all.filter((d) => d <= todayStr);

  // Month to date. For the financial year containing today that's the current
  // month up to today; for a year already finished it's that year's last month,
  // and for one not yet started, its first.
  const containsToday = todayStr >= all[0] && todayStr <= all[all.length - 1];
  const idx = containsToday ? months.findIndex((m) => m.dates.includes(todayStr))
    : todayStr > all[all.length - 1] ? 11
    : 0;
  const src = months[idx];
  const mtdDates = src.dates.filter((d) => d <= todayStr);
  const mtd = {
    year: src.year,
    month: src.month,
    name: src.name,
    monthIndex: idx,
    partial: containsToday,
    through: mtdDates.at(-1) || null,
    ...summarise(mtdDates, days, settings, todayStr),
  };

  const quarters = Array.from({ length: 4 }, (_, i) => {
    const quarterMonths = months.slice(i * 3, i * 3 + 3);
    const firstDate = quarterMonths[0].dates[0];
    const lastDate = quarterMonths.at(-1).dates.at(-1);
    const monthsToDate = quarterMonths.filter((m) => m.dates[0] <= todayStr).map((m) =>
      m.dates.at(-1) <= todayStr ? m : summarise(m.dates.filter((date) => date <= todayStr), days, settings, todayStr));
    return {
      number: i + 1,
      firstDate,
      lastDate,
      toDate: monthsToDate.length ? quarterStats(monthsToDate, false) : null,
      plan: quarterStats(quarterMonths, true),
    };
  });

  return {
    quarters,
    months: months.map(({ dates, ...rest }) => rest),
    total: summarise(all, days, settings, todayStr),
    ytd: summarise(ytdDates, days, settings, todayStr),
    mtd,
    firstDate: all[0],
    lastDate: all[all.length - 1],
  };
}
