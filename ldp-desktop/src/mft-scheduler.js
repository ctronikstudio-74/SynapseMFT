function pad(n) { return String(n).padStart(2, '0'); }
function hhmm(date) { return `${pad(date.getHours())}:${pad(date.getMinutes())}`; }
function atClock(base, clock) {
  const [h, m] = String(clock || '08:00').split(':').map(v => parseInt(v, 10) || 0);
  const next = new Date(base.getTime());
  next.setHours(h, m, 0, 0);
  return next;
}
function addDays(date, days) { return new Date(date.getTime() + days * 86400000); }

function parseField(field, min, max) {
  const values = new Set();
  for (const part of String(field).split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw ? parseInt(stepRaw, 10) : 1;
    let start = min, end = max;
    if (range !== '*') {
      const bits = range.split('-').map(v => parseInt(v, 10));
      start = bits[0];
      end = bits.length > 1 ? bits[1] : bits[0];
    }
    for (let v = start; v <= end; v += step) if (v >= min && v <= max) values.add(v);
  }
  return values;
}

function cronMatches(expr, date) {
  const fields = String(expr || '* * * * *').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return parseField(fields[0], 0, 59).has(date.getMinutes())
    && parseField(fields[1], 0, 23).has(date.getHours())
    && parseField(fields[2], 1, 31).has(date.getDate())
    && parseField(fields[3], 1, 12).has(date.getMonth() + 1)
    && parseField(fields[4], 0, 6).has(date.getDay());
}

function nextCron(expr, from) {
  const cursor = new Date(from.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(expr, cursor)) return cursor;
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return addDays(from, 1);
}

function nextRunAt(spec, from = new Date(), lastRunAt) {
  const start = spec.windowStart || '08:00';
  const end = spec.windowEnd || '18:00';
  if (spec.kind === 'IMMEDIATE') return from;
  if (spec.kind === 'ONCE') return spec.onceAt ? new Date(spec.onceAt) : from;
  if (spec.kind === 'HOURLY') {
    const next = new Date(from.getTime());
    next.setSeconds(0, 0);
    next.setMinutes(0);
    if (next <= from) next.setHours(next.getHours() + 1);
    return next;
  }
  if (spec.kind === 'DAILY') {
    let slot = atClock(from, start);
    if (slot <= from || (lastRunAt && new Date(lastRunAt) >= slot)) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'WEEKLY') {
    let slot = atClock(from, start);
    if (slot <= from) slot = addDays(slot, 1);
    const target = (lastRunAt ? new Date(lastRunAt) : from).getDay();
    while (slot.getDay() !== target) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'MONTHLY') {
    const slot = atClock(from, start);
    if (slot > from) return slot;
    const next = new Date(slot.getTime());
    next.setMonth(next.getMonth() + 1);
    return next;
  }
  if (spec.kind === 'BUSINESS_DAYS') {
    let cursor = atClock(from, start);
    if (cursor <= from) cursor = addDays(cursor, 1);
    while (cursor.getDay() === 0 || cursor.getDay() === 6) cursor = addDays(cursor, 1);
    return cursor;
  }
  if (spec.kind === 'END_OF_DAY') {
    let slot = atClock(from, end || '18:00');
    if (slot <= from) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'CALENDAR_WINDOW') {
    const nowClock = hhmm(from);
    if (nowClock >= start && nowClock <= end && !lastRunAt) return from;
    let slot = atClock(from, start);
    if (slot <= from) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'CRON') return nextCron(spec.cron || '0 * * * *', from);
  return from;
}

function isRecurring(kind) { return kind !== 'IMMEDIATE' && kind !== 'ONCE'; }

function scheduleDue(job, now = new Date()) {
  if (job.paused) return false;
  if (job.status !== 'SCHEDULED' && job.status !== 'QUEUED') return false;
  if ((job.schedule?.kind || 'IMMEDIATE') === 'IMMEDIATE') return true;
  if (job.nextRunAt) return new Date(job.nextRunAt) <= now;
  return nextRunAt(job.schedule || { kind: 'IMMEDIATE' }, new Date(job.createdAt || now), job.lastRunAt) <= now;
}

module.exports = { nextRunAt, scheduleDue, isRecurring, cronMatches };
