// Parse the reset hint in Claude usage-limit messages, e.g.
//   "You've hit your session limit · resets 3:45pm"
//   "You've hit your weekly limit · resets Mon 12:00am"
//   "Claude AI usage limit reached|1767830400"   (older epoch-seconds form)
// Times are interpreted in the Mac's local timezone (where the CLI runs).
// Returns null when no hint is present — callers then use a fixed backoff.

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function parseResetTime(text: string, now: Date = new Date()): Date | null {
  const epoch = /limit reached\|(\d{10})\b/i.exec(text);
  if (epoch) return new Date(Number(epoch[1]) * 1000);

  const m = /resets?\s+(?:at\s+)?(?:(sun|mon|tue|wed|thu|fri|sat)\w*\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text);
  if (!m) return null;
  const [, day, hourText, minuteText, meridiem] = m;
  let hour = Number(hourText) % 12;
  if (meridiem!.toLowerCase() === "pm") hour += 12;
  const minute = minuteText ? Number(minuteText) : 0;

  const reset = new Date(now);
  reset.setHours(hour, minute, 0, 0);
  if (day) {
    const target = DAYS.indexOf(day.toLowerCase().slice(0, 3));
    let delta = (target - now.getDay() + 7) % 7;
    if (delta === 0 && reset <= now) delta = 7;
    reset.setDate(reset.getDate() + delta);
  } else if (reset <= now) {
    reset.setDate(reset.getDate() + 1);
  }
  return reset;
}
