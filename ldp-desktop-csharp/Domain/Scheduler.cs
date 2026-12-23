using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using LDPDesktop.Models;

namespace LDPDesktop.Domain
{
    public static class Scheduler
    {
        public static bool IsRecurring(string kind) => kind is not ("IMMEDIATE" or "ONCE");

        public static DateTime NextRunAt(ScheduleSpec spec, DateTime from, string? lastRunAt = null)
        {
            var start = string.IsNullOrEmpty(spec.WindowStart) ? "08:00" : spec.WindowStart;
            var end = string.IsNullOrEmpty(spec.WindowEnd) ? "18:00" : spec.WindowEnd;
            if (spec.Kind == "IMMEDIATE") return from;
            if (spec.Kind == "ONCE") return string.IsNullOrEmpty(spec.OnceAt) ? from : DateTime.Parse(spec.OnceAt);
            if (spec.Kind == "HOURLY")
            {
                var next = new DateTime(from.Year, from.Month, from.Day, from.Hour, 0, 0, from.Kind);
                if (next <= from) next = next.AddHours(1);
                return next;
            }
            if (spec.Kind == "DAILY")
            {
                var slot = AtClock(from, start);
                if (slot <= from || (!string.IsNullOrEmpty(lastRunAt) && DateTime.Parse(lastRunAt) >= slot)) slot = slot.AddDays(1);
                return slot;
            }
            if (spec.Kind == "WEEKLY")
            {
                var slot = AtClock(from, start);
                if (slot <= from) slot = slot.AddDays(1);
                var target = string.IsNullOrEmpty(lastRunAt) ? from.DayOfWeek : DateTime.Parse(lastRunAt).DayOfWeek;
                while (slot.DayOfWeek != target) slot = slot.AddDays(1);
                return slot;
            }
            if (spec.Kind == "MONTHLY")
            {
                var slot = AtClock(from, start);
                return slot > from ? slot : slot.AddMonths(1);
            }
            if (spec.Kind == "BUSINESS_DAYS")
            {
                var cursor = AtClock(from, start);
                if (cursor <= from) cursor = cursor.AddDays(1);
                while (cursor.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) cursor = cursor.AddDays(1);
                return cursor;
            }
            if (spec.Kind == "END_OF_DAY")
            {
                var slot = AtClock(from, end);
                return slot <= from ? slot.AddDays(1) : slot;
            }
            if (spec.Kind == "CALENDAR_WINDOW")
            {
                var nowClock = from.ToString("HH:mm");
                if (string.CompareOrdinal(nowClock, start) >= 0 && string.CompareOrdinal(nowClock, end) <= 0 && string.IsNullOrEmpty(lastRunAt))
                    return from;
                var slot = AtClock(from, start);
                return slot <= from ? slot.AddDays(1) : slot;
            }
            if (spec.Kind == "CRON") return NextCron(spec.Cron ?? "0 * * * *", from);
            return from;
        }

        public static bool Due(TransferJob job, DateTime now)
        {
            if (job.Paused) return false;
            if (job.Status is not ("SCHEDULED" or "QUEUED")) return false;
            if (job.Schedule.Kind == "IMMEDIATE") return true;
            if (!string.IsNullOrEmpty(job.NextRunAt)) return DateTime.Parse(job.NextRunAt) <= now;
            return NextRunAt(job.Schedule, DateTime.Parse(job.CreatedAt), job.LastRunAt) <= now;
        }

        public static void Stamp(TransferJob job, DateTime now)
        {
            if (string.IsNullOrEmpty(job.NextRunAt))
                job.NextRunAt = NextRunAt(job.Schedule, now, job.LastRunAt).ToString("o");
        }

        public static void Reschedule(TransferJob job, DateTime now)
        {
            job.LastRunAt = now.ToString("o");
            if (!IsRecurring(job.Schedule.Kind) || job.Status != "COMPLETED") return;
            job.Status = "SCHEDULED";
            job.NextRunAt = NextRunAt(job.Schedule, now, job.LastRunAt).ToString("o");
            job.LastError = null;
        }

        public static bool TryRetry(TransferJob job, DateTime now)
        {
            if (job.Status != "FAILED" || job.Retries >= job.Schedule.RetryLimit) return false;
            var anchor = DateTime.Parse(job.CompletedAt ?? job.LastRunAt ?? now.ToString("o"));
            if (anchor.AddMinutes(Math.Max(1, job.Schedule.RetryDelayMin)) > now) return false;
            job.Retries++;
            job.Status = job.Schedule.Kind == "IMMEDIATE" ? "QUEUED" : "SCHEDULED";
            job.NextRunAt = now.ToString("o");
            job.LastError = $"Retry {job.Retries}/{job.Schedule.RetryLimit}";
            return true;
        }

        private static DateTime AtClock(DateTime from, string clock)
        {
            var parts = clock.Split(':');
            var h = parts.Length > 0 ? int.Parse(parts[0], CultureInfo.InvariantCulture) : 8;
            var m = parts.Length > 1 ? int.Parse(parts[1], CultureInfo.InvariantCulture) : 0;
            return new DateTime(from.Year, from.Month, from.Day, h, m, 0, from.Kind);
        }

        private static DateTime NextCron(string expr, DateTime from)
        {
            var cursor = new DateTime(from.Year, from.Month, from.Day, from.Hour, from.Minute, 0, from.Kind).AddMinutes(1);
            for (var i = 0; i < 366 * 24 * 60; i++)
            {
                if (CronMatches(expr, cursor)) return cursor;
                cursor = cursor.AddMinutes(1);
            }
            return from.AddDays(1);
        }

        private static bool CronMatches(string expr, DateTime date)
        {
            var fields = expr.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (fields.Length != 5) return false;
            return Field(fields[0], 0, 59).Contains(date.Minute)
                && Field(fields[1], 0, 23).Contains(date.Hour)
                && Field(fields[2], 1, 31).Contains(date.Day)
                && Field(fields[3], 1, 12).Contains(date.Month)
                && Field(fields[4], 0, 6).Contains((int)date.DayOfWeek);
        }

        private static HashSet<int> Field(string field, int min, int max)
        {
            var values = new HashSet<int>();
            foreach (var part in field.Split(','))
            {
                var bits = part.Split('/');
                var step = bits.Length > 1 ? int.Parse(bits[1], CultureInfo.InvariantCulture) : 1;
                var start = min;
                var end = max;
                if (bits[0] != "*")
                {
                    var range = bits[0].Split('-');
                    start = int.Parse(range[0], CultureInfo.InvariantCulture);
                    end = range.Length > 1 ? int.Parse(range[1], CultureInfo.InvariantCulture) : start;
                }
                for (var v = start; v <= end; v += Math.Max(1, step))
                    if (v >= min && v <= max) values.Add(v);
            }
            return values;
        }
    }
}
