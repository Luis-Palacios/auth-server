import type { Locale } from '../locale.js';

export function formatCalendarWith(
	isoDate: string,
	locale: Locale,
	options: Intl.DateTimeFormatOptions,
): string | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
	if (!match) return null;
	const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
	if (Number.isNaN(date.getTime())) return null;
	return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(date);
}

// "Thursday, October 8" / "jueves 8 de octubre". Parsed as a UTC calendar date and formatted in UTC,
// so the server's time zone can't move it a day. Anything that isn't YYYY-MM-DD is shown as given
// (the templates' zod schemas reject it first; this just keeps a bad value from throwing mid-render).
export function formatMeetingDate(isoDate: string, locale: Locale): string {
	const formatted = formatCalendarWith(isoDate, locale, { weekday: 'long', month: 'long', day: 'numeric' });
	if (!formatted) return isoDate;
	// Intl gives "jueves, 8 de octubre"; the boards' Spanish has no comma after the weekday.
	return locale === 'es' ? formatted.replace(', ', ' ') : formatted;
}

// "Thu, Oct 8" / "jue 8 oct" (staff-app's formatCalendarRowDate; Spanish has no comma).
// Same fallback as formatMeetingDate: anything non-ISO is shown as given so a bad value never
// leaves a blank gap mid-sentence (zod schemas reject it first).
export function formatRowDate(isoDate: string, locale: Locale): string {
	const formatted = formatCalendarWith(isoDate, locale, { weekday: 'short', month: 'short', day: 'numeric' });
	if (!formatted) return isoDate;
	return locale === 'es' ? formatted.replace(',', '') : formatted;
}
