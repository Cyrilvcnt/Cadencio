import {parisDate} from "./training.js?v=19";

const dayMs = 86_400_000;

export function dateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const timestamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : "";
}

export function shiftDay(date, offset) {
  return new Date(Date.parse(date + "T00:00:00Z") + offset * dayMs).toISOString().slice(0, 10);
}

export function weekStart(date) {
  const day = new Date(date + "T00:00:00Z").getUTCDay();
  return shiftDay(date, -(day + 6) % 7);
}

export function scheduleBounds(plan, today) {
  const start = dateKey(plan?.startDate);
  const end = dateKey(plan?.weeks?.at(-1)?.endDate);
  const goal = dateKey(plan?.goalDate);
  const lastDay = goal ? shiftDay(goal, -1) : end || shiftDay(today, 112);
  return {min: start && start > today ? start : today, max: lastDay};
}

export function scheduledDate(schedule, id) {
  return schedule && Object.hasOwn(schedule, id) ? schedule[id] : "";
}

function periodStats(activities, start, end, discipline) {
  let count = 0;
  let distance = 0;
  let duration = 0;
  let measuredMinutes = 0;
  for (const activity of activities) {
    if (discipline && activity.discipline !== discipline) continue;
    const time = new Date(activity.date);
    if (!Number.isFinite(time.getTime())) continue;
    const key = parisDate(time);
    if (key < start || key > end) continue;
    count += 1;
    distance += Number(activity.distance) || 0;
    duration += Number(activity.duration) || 0;
    if (activity.distance>0) measuredMinutes += Number(activity.duration) || 0;
  }
  return {count, distance, duration, speed: measuredMinutes > 0 ? distance * 60 / measuredMinutes : null};
}

export function comparePeriods(activities, first, second, discipline = "") {
  if (![first, second].every(range => dateKey(range.start) && dateKey(range.end) && range.start <= range.end)) return null;
  return [first, second].map(range => periodStats(activities, range.start, range.end, discipline));
}

function calendarText(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/\r?\n|\r/g, "\\n").replace(/([;,])/g, "\\$1");
}

function foldCalendarLine(line) {
  const encoder = new TextEncoder();
  const parts = [];
  let buffer = "";
  let size = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (size + bytes > 75) {
      parts.push(buffer);
      buffer = " ";
      size = 1;
    }
    buffer += character;
    size += bytes;
  }
  parts.push(buffer);
  return parts.join("\r\n");
}

export function exportCalendar(sessions, schedule, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Cadencio//Calendrier vélo//FR", "CALSCALE:GREGORIAN"];
  for (const session of sessions) {
    const date = dateKey(scheduledDate(schedule, session.id));
    if (!date) continue;
    const identity = encodeURIComponent(session.id);
    const description = [session.duration + " min", session.intensity, session.focus].filter(Boolean).join(" · ");
    lines.push("BEGIN:VEVENT", "UID:" + identity + "@cadencio",
      "DTSTAMP:" + stamp, "DTSTART;VALUE=DATE:" + date.replaceAll("-", ""),
      "DTEND;VALUE=DATE:" + shiftDay(date, 1).replaceAll("-", ""),
      "SUMMARY:" + calendarText(session.title), "DESCRIPTION:" + calendarText(description), "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldCalendarLine).join("\r\n") + "\r\n";
}

export function advanceTimer(timer, intervals, now) {
  if (timer.status !== "running") return timer;
  let {index, endsAt} = timer;
  while (now >= endsAt) {
    index += 1;
    if (!intervals[index]) return {...timer, status: "done", index: intervals.length, remaining: 0, endsAt: 0};
    endsAt += intervals[index].seconds * 1000;
  }
  return {...timer, index, endsAt, remaining: endsAt - now};
}
