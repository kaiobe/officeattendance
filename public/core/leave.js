/** Partial leave belongs to an Office/Home day; its day count remains one. */
export const PARTIAL_LEAVE_CODES = new Set(['S', 'PL', 'L']);
export const allowsPartialLeave = (code) => code === 'O' || code === 'H';

/** Preserve leave when editing times or switching Office/Home; other codes clear it. */
export function partialLeaveFor(code, rec) {
  if (!allowsPartialLeave(code) || !PARTIAL_LEAVE_CODES.has(rec?.leaveCode)
    || !Number.isInteger(rec.leaveMinutes) || rec.leaveMinutes <= 0) return {};
  return { leaveCode: rec.leaveCode, leaveMinutes: rec.leaveMinutes };
}

export const leaveMinutesOf = (rec) => partialLeaveFor(rec?.code, rec).leaveMinutes || 0;
