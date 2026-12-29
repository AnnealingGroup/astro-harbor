/**
 * Unified UTC+8 (Asia/Shanghai) timestamp parser & formatter.
 *
 * - Naive ISO strings (without "Z" or "+/-HH:MM") are treated as UTC so
 *   legacy/SQLite timestamps are never misread as local browser time.
 * - All displayed dates/times are pinned to Asia/Shanghai (UTC+8) regardless
 *   of the user browser timezone.
 */

const BEIJING_TIMEZONE = "Asia/Shanghai";

const HAS_TZ_RE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;
const ISO_NAIVE_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

export function parseTimestamp(iso?: string | null): Date | null {
  if (!iso) return null;
  const trimmed = String(iso).trim();
  if (!trimmed) return null;
  let normalized = trimmed;
  if (!HAS_TZ_RE.test(normalized) && ISO_NAIVE_RE.test(normalized)) {
    normalized = normalized.replace(" ", "T") + "Z";
  }
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function formatBeijingTime(iso?: string | null, fallback = "—"): string {
  if (!iso) return fallback;
  const d = parseTimestamp(iso);
  if (!d) return String(iso);
  return d.toLocaleString("zh-CN", {
    timeZone: BEIJING_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatBeijingClock(iso?: string | null, fallback = "—"): string {
  if (!iso) return fallback;
  const d = parseTimestamp(iso);
  if (!d) return String(iso);
  return d.toLocaleTimeString("zh-CN", {
    timeZone: BEIJING_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatBeijingShort(iso?: string | null, fallback = "—"): string {
  if (!iso) return fallback;
  const d = parseTimestamp(iso);
  if (!d) return String(iso);
  return d.toLocaleString("zh-CN", {
    timeZone: BEIJING_TIMEZONE,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
