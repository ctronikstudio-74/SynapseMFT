import type { ScheduleSpec, TransferJob } from './types';

const DAY = 24 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function hhmm(date: Date, utc: boolean): string {
  const h = utc ? date.getUTCHours() : date.getHours();
  const m = utc ? date.getUTCMinutes() : date.getMinutes();
  return `${pad(h)}:${pad(m)}`;
}

function atClock(base: Date, clock: string, utc: boolean): Date {
  const [h, m] = (clock || '08:00').split(':').map(v => parseInt(v, 10) || 0);
  const next = new Date(base.getTime());
  if (utc) next.setUTCHours(h, m, 0, 0);
  else next.setHours(h, m, 0, 0);
  return next;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY);
}

function weekday(date: Date, utc: boolean): number {
  return utc ? date.getUTCDay() : date.getDay();
}

function isBusinessDay(date: Date, utc: boolean): boolean {
  const day = weekday(date, utc);
  return day >= 1 && day <= 5;
}

function parseField(field: string, min: number, max: number): number[] {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw ? parseInt(stepRaw, 10) : 1;
    let start = min;
    let end = max;
    if (range !== '*') {
      const bits = range.split('-').map(v => parseInt(v, 10));
      start = bits[0];
      end = bits.length > 1 ? bits[1] : bits[0];
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || step < 1) continue;
    for (let v = start; v <= end; v += step) {
      if (v >= min && v <= max) values.add(v);
    }
  }
  return [...values].sort((a, b) => a - b);
}

export function cronMatches(expr: string, date: Date, utc = false): boolean {
  const fields = (expr || '* * * * *').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const minute = utc ? date.getUTCMinutes() : date.getMinutes();
  const hour = utc ? date.getUTCHours() : date.getHours();
  const dom = utc ? date.getUTCDate() : date.getDate();
  const month = (utc ? date.getUTCMonth() : date.getMonth()) + 1;
  const dow = weekday(date, utc);
  return parseField(fields[0], 0, 59).includes(minute)
    && parseField(fields[1], 0, 23).includes(hour)
    && parseField(fields[2], 1, 31).includes(dom)
    && parseField(fields[3], 1, 12).includes(month)
    && parseField(fields[4], 0, 6).includes(dow);
}

export function nextCron(expr: string, from: Date, utc = false): Date {
  const cursor = new Date(from.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(expr, cursor, utc)) return cursor;
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return addDays(from, 1);
}

function nextBusinessMorning(from: Date, clock: string, utc: boolean): Date {
  let cursor = atClock(from, clock, utc);
  if (cursor <= from) cursor = addDays(cursor, 1);
  while (!isBusinessDay(cursor, utc)) cursor = addDays(cursor, 1);
  return cursor;
}

export function isRecurring(kind: ScheduleSpec['kind']): boolean {
  return kind !== 'IMMEDIATE' && kind !== 'ONCE';
}

export function nextRunAt(spec: ScheduleSpec, from = new Date(), lastRunAt?: string): Date {
  const utc = spec.timezone === 'UTC';
  const start = spec.windowStart || '08:00';
  const end = spec.windowEnd || '18:00';
  if (spec.kind === 'IMMEDIATE') return from;
  if (spec.kind === 'ONCE') return spec.onceAt ? new Date(spec.onceAt) : from;
  if (spec.kind === 'HOURLY') {
    const next = new Date(from.getTime());
    if (utc) {
      next.setUTCMinutes(0, 0, 0);
      if (next <= from) next.setUTCHours(next.getUTCHours() + 1);
    } else {
      next.setMinutes(0, 0, 0);
      if (next <= from) next.setHours(next.getHours() + 1);
    }
    return next;
  }
  if (spec.kind === 'DAILY') {
    let slot = atClock(from, start, utc);
    if (slot <= from || (lastRunAt && new Date(lastRunAt) >= slot)) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'WEEKLY') {
    let slot = atClock(from, start, utc);
    if (slot <= from) slot = addDays(slot, 1);
    const target = weekday(lastRunAt ? new Date(lastRunAt) : from, utc);
    while (weekday(slot, utc) !== target) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'MONTHLY') {
    const slot = atClock(from, start, utc);
    if (slot > from && (!lastRunAt || new Date(lastRunAt).getMonth() !== from.getMonth())) return slot;
    const next = new Date(slot.getTime());
    next.setMonth(next.getMonth() + 1);
    return next;
  }
  if (spec.kind === 'BUSINESS_DAYS') return nextBusinessMorning(from, start, utc);
  if (spec.kind === 'END_OF_DAY') {
    let slot = atClock(from, end || '18:00', utc);
    if (slot <= from) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'CALENDAR_WINDOW') {
    const nowClock = hhmm(from, utc);
    if (nowClock >= start && nowClock <= end && !lastRunAt) return from;
    let slot = atClock(from, start, utc);
    if (slot <= from) slot = addDays(slot, 1);
    return slot;
  }
  if (spec.kind === 'CRON') return nextCron(spec.cron || '0 * * * *', from, utc);
  return from;
}

export function scheduleDue(job: TransferJob, now = new Date()): boolean {
  if (job.paused) return false;
  if (job.status !== 'SCHEDULED' && job.status !== 'QUEUED') return false;
  if (job.schedule.kind === 'IMMEDIATE') return job.status === 'QUEUED' || job.status === 'SCHEDULED';
  if (job.nextRunAt) return new Date(job.nextRunAt) <= now;
  return nextRunAt(job.schedule, new Date(job.createdAt), job.lastRunAt) <= now;
}

export function stampSchedule(job: TransferJob, now = new Date()): TransferJob {
  const next = job.nextRunAt || nextRunAt(job.schedule, now, job.lastRunAt).toISOString();
  return { ...job, nextRunAt: next, paused: !!job.paused };
}

export function rescheduleAfterRun(job: TransferJob, now = new Date()): TransferJob {
  if (!isRecurring(job.schedule.kind) || job.status !== 'COMPLETED') {
    return { ...job, lastRunAt: now.toISOString() };
  }
  return {
    ...job,
    status: 'SCHEDULED',
    lastRunAt: now.toISOString(),
    nextRunAt: nextRunAt(job.schedule, now, now.toISOString()).toISOString(),
    lastError: undefined
  };
}

export function retryPlan(job: TransferJob, now = new Date()): TransferJob | null {
  if (job.status !== 'FAILED') return null;
  if (job.retries >= job.schedule.retryLimit) return null;
  const delay = Math.max(1, job.schedule.retryDelayMin || 15) * 60 * 1000;
  const anchor = job.completedAt || job.lastRunAt || now.toISOString();
  if (new Date(anchor).getTime() + delay > now.getTime()) return null;
  return {
    ...job,
    status: job.schedule.kind === 'IMMEDIATE' ? 'QUEUED' : 'SCHEDULED',
    retries: job.retries + 1,
    nextRunAt: now.toISOString(),
    lastError: `Retry ${job.retries + 1}/${job.schedule.retryLimit}`
  };
}
