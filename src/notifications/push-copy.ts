import type { CareLogKind } from '../emails/care-log-shared.js';
import type { Locale } from '../emails/locale.js';
import { formatCalendarWith, formatRowDate } from '../emails/shared/meeting-date.js';
import type {
	CareLogConversationData,
	CareLogSharedData,
	ReportConversationData,
	ReportReminderData,
	ReportSubmittedData,
} from './templates.js';

// Title and body of a push, from a template's already validated `data` (notifications spec, *Copy
// (en / es)*). The same strings as staff-app's notification list: the title is the entry's title and
// the body its secondary line. Only what the emails' data carries (rule 8), never comment text.
// Pure: no I/O, no config.
export type PushCopy = { title: string; body: string };

// {weekStart}: "Nov 22" / "22 nov" (staff-app's formatCalendarShortDate).
function formatShortDate(iso: string, locale: Locale): string {
	return formatCalendarWith(iso, locale, { month: 'short', day: 'numeric' }) ?? '';
}

// The emails' section names (src/emails/report-conversation*.tsx), with the article Spanish needs.
const sections: Record<Locale, Record<'prayer' | 'praise' | 'followUp', string>> = {
	en: { prayer: 'prayer requests', praise: 'praise reports', followUp: 'items for the elders to follow up' },
	es: {
		prayer: 'las peticiones de oración',
		praise: 'los motivos de alabanza',
		followUp: 'los puntos para seguimiento de los ancianos',
	},
};

// `report-conversation.new` and `report-conversation.reply` share one data shape; `kind` picks.
export function reportConversationPushCopy(
	kind: 'new' | 'reply',
	data: ReportConversationData,
	locale: Locale,
): PushCopy {
	const date = formatRowDate(data.meetingDate, locale);
	const { actorName: actor, groupName: group } = data;
	const body = locale === 'es' ? `${group} · reporte del ${date}` : `${group} · report for ${date}`;

	if (kind === 'reply') {
		return {
			title: locale === 'es' ? `${actor} respondió en una conversación` : `${actor} replied in a conversation`,
			body,
		};
	}
	if (data.topic === 'person') {
		return {
			title:
				locale === 'es'
					? `${actor} inició una conversación sobre una persona`
					: `${actor} started a conversation about someone`,
			body,
		};
	}
	const section = sections[locale][data.topic];
	return {
		title: locale === 'es' ? `${actor} comentó en ${section}` : `${actor} commented on the ${section}`,
		body,
	};
}

export function reportSubmittedPushCopy(data: ReportSubmittedData, locale: Locale): PushCopy {
	const date = formatRowDate(data.meetingDate, locale);
	const { groupName: group, submitterName: submitter } = data;

	if (!data.held) {
		return locale === 'es'
			? { title: `${group} no se reunió`, body: `${date} · reportado por ${submitter}` }
			: { title: `${group} didn’t meet`, body: `${date} · reported by ${submitter}` };
	}
	const { attendedCount: attended, peopleCount: people } = data;
	return locale === 'es'
		? {
				title: `${group} envió su reporte`,
				body: `${date} · Asistieron ${attended} de ${people} · por ${submitter}`,
			}
		: {
				title: `${group} submitted its report`,
				body: `${date} · ${attended} of ${people} attended · by ${submitter}`,
			};
}

// One group (submit, or finish its draft) or several (a count). The caller sends `groups` non-empty.
export function reportReminderPushCopy(data: ReportReminderData, locale: Locale): PushCopy {
	const weekStart = formatShortDate(data.weekStart, locale);
	const body = locale === 'es' ? `Semana del ${weekStart}` : `Week of ${weekStart}`;
	const [only, ...others] = data.groups;

	if (only && others.length === 0) {
		const group = only.name;
		if (only.hasDraft) {
			return {
				title: locale === 'es' ? `El reporte de ${group} sigue en borrador` : `Your ${group} report is still a draft`,
				body,
			};
		}
		return {
			title: locale === 'es' ? `Es momento de enviar el reporte de ${group}` : `Time to submit the ${group} report`,
			body,
		};
	}
	const count = data.groups.length;
	return {
		title:
			locale === 'es'
				? `Es momento de enviar ${count} reportes de grupos pequeños`
				: `Time to submit ${count} small group reports`,
		body,
	};
}

// Care log kinds (care-sharing spec rule 14), title-cased as in staff-app's notification list.
const careLogKinds: Record<Locale, Record<CareLogKind, string>> = {
	en: {
		call: 'Call',
		message: 'Messages',
		meeting: 'Meeting',
		visit: 'Visit',
		heard: 'Someone told us',
		note: 'Note',
	},
	es: {
		call: 'Llamada',
		message: 'Mensajes',
		meeting: 'Reunión',
		visit: 'Visita',
		heard: 'Nos contaron',
		note: 'Nota',
	},
};

export function careLogSharedPushCopy(data: CareLogSharedData, locale: Locale): PushCopy {
	const date = formatRowDate(data.occurredOn, locale);
	return {
		title:
			locale === 'es' ? `${data.actorName} compartió con los ancianos` : `${data.actorName} shared with the elders`,
		body: `${careLogKinds[locale][data.kind]} · ${date}`,
	};
}

// `care-log-conversation.new` and `.reply` (spec rule 27); `startedBy` isn't used by the copy.
export function careLogConversationPushCopy(
	kind: 'new' | 'reply',
	data: CareLogConversationData,
	locale: Locale,
): PushCopy {
	const date = formatRowDate(data.occurredOn, locale);
	const actor = data.actorName;
	const title =
		kind === 'new'
			? locale === 'es'
				? `${actor} inició una conversación en un registro de cuidado`
				: `${actor} started a conversation on a care log entry`
			: locale === 'es'
				? `${actor} respondió en un registro de cuidado`
				: `${actor} replied on a care log entry`;
	return { title, body: `${careLogKinds[locale][data.kind]} · ${date}` };
}

// The copy for a template key, from data the template already validated (templates.tsx), so the casts
// only restate what that schema guaranteed. undefined for a template that has no push (none yet).
export function pushCopyFor(template: string, data: unknown, locale: Locale): PushCopy | undefined {
	switch (template) {
		case 'report-conversation.new':
			return reportConversationPushCopy('new', data as ReportConversationData, locale);
		case 'report-conversation.reply':
			return reportConversationPushCopy('reply', data as ReportConversationData, locale);
		case 'report.submitted':
			return reportSubmittedPushCopy(data as ReportSubmittedData, locale);
		case 'report.reminder':
			return reportReminderPushCopy(data as ReportReminderData, locale);
		case 'care-log.shared':
			return careLogSharedPushCopy(data as CareLogSharedData, locale);
		case 'care-log-conversation.new':
			return careLogConversationPushCopy('new', data as CareLogConversationData, locale);
		case 'care-log-conversation.reply':
			return careLogConversationPushCopy('reply', data as CareLogConversationData, locale);
		default:
			return undefined;
	}
}
