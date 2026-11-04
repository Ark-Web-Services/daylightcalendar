'use strict';

const FREQUENCIES = ['daily', 'weekdays', 'weekly', 'monthly'];

function isDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number(value.slice(0, 4)) >= 1000 &&
    !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
}

function validateSchedule(dueDate, recurrence) {
  if (dueDate !== undefined && dueDate !== null && dueDate !== '' && !isDate(dueDate)) {
    return 'Choose a valid due date';
  }
  if (recurrence !== undefined && recurrence !== null) {
    if (typeof recurrence !== 'object' || Array.isArray(recurrence) || !FREQUENCIES.includes(recurrence.frequency)) {
      return 'Choose a valid repeat option';
    }
    if (!isDate(dueDate)) return 'Choose the first due date for this repeating chore';
  }
  return null;
}

function normalizeRecurrence(recurrence, dueDate, existing = null) {
  if (!recurrence || !FREQUENCIES.includes(recurrence.frequency)) return null;
  return {
    frequency: recurrence.frequency,
    ...(recurrence.frequency === 'monthly' ? {
      dayOfMonth: existing?.frequency === 'monthly' ? existing.dayOfMonth : Number(dueDate.slice(8, 10))
    } : {})
  };
}

// Advance on calendar dates, avoiding DST shifts and preserving month-end anchors.
// Missed occurrences remain one outstanding chore instead of accumulating copies.
function nextDueDate(dueDate, recurrence, today) {
  if (!isDate(dueDate) || !isDate(today) || !recurrence) return null;
  const date = new Date(`${dueDate}T12:00:00Z`);
  const after = dueDate > today ? dueDate : today;
  do {
    if (recurrence.frequency === 'monthly') {
      const day = recurrence.dayOfMonth || Number(dueDate.slice(8, 10));
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() + 1);
      const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      date.setUTCDate(Math.min(day, lastDay));
    } else {
      date.setUTCDate(date.getUTCDate() + (recurrence.frequency === 'weekly' ? 7 : 1));
      if (recurrence.frequency === 'weekdays') {
        while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
      }
    }
  } while (date.toISOString().slice(0, 10) <= after);
  return date.toISOString().slice(0, 10);
}

module.exports = { isDate, validateSchedule, normalizeRecurrence, nextDueDate };
