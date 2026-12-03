/** "m:ss" (or "h:mm:ss"), for player times. Negative and NaN show as 0:00. */
export function formatTime(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** A length in words: "3 דקות ו־5 שניות", "דקה", "42 שניות". */
export function durationWords(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  const m = Math.floor(total / 60);
  const s = total % 60;
  const minutes = m === 1 ? 'דקה' : `${m} דקות`;
  const secs = s === 1 ? 'שנייה' : `${s} שניות`;
  if (!m) return secs;
  return s ? `${minutes} ${s === 1 ? 'ו' : 'ו־'}${secs}` : minutes; // "ושנייה", "ו־5 שניות"
}
