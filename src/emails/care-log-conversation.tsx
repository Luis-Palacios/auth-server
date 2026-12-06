import { CARE_LOG_KINDS, type CareLogKind } from './care-log-shared.js';
import type { Locale } from './locale.js';
import { ActionButton, BodyText, EmailShell, FallbackLink, IgnoreNote } from './shared/layout.js';
import { formatRowDate } from './shared/meeting-date.js';
import { toText } from './shared/segments.js';
import { colors as c } from './shared/theme.js';

export { CARE_LOG_KINDS };

// What auth-server renders for the `care-log-conversation.new` and `.reply` templates. The zod
// schema in `notifications/templates.tsx` validates `data` into these (plus `kind` from the template
// key, and `url` and `locale`, which auth-server adds). Lock-screen rule (spec rule 13): only who
// wrote, the entry's kind and its date; never comment text or the people the entry is about.
export type CareLogConversationEmailProps = {
	kind: 'new' | 'reply';
	actorName: string;
	entryKind: CareLogKind;
	// ISO date (YYYY-MM-DD) of the entry; formatted here in the recipient's language.
	occurredOn: string;
	// Why this recipient gets it; picks the footer line (rule 27).
	reason: 'onEntry' | 'commented' | 'elder';
	// Which side started the thread. Validated and carried, not used by the copy (rule 27 has one
	// title per kind).
	startedBy: 'elders' | 'leaders';
	url: string;
	locale: Locale;
};

type ConversationCopy = {
	eyebrow: Record<CareLogConversationEmailProps['kind'], string>;
	subject: Record<CareLogConversationEmailProps['kind'], (actor: string) => string>;
	// Title-case labels, as in the push copy and staff-app's list.
	kinds: Record<CareLogKind, string>;
	body: string;
	button: string;
	why: Record<CareLogConversationEmailProps['reason'], string>;
};

// Spec rule 27, word for word (apostrophes typographic, like the other emails).
const copy: Record<Locale, ConversationCopy> = {
	en: {
		eyebrow: { new: 'New conversation', reply: 'New reply' },
		subject: {
			new: (actor) => `${actor} started a conversation on a care log entry`,
			reply: (actor) => `${actor} replied on a care log entry`,
		},
		kinds: {
			call: 'Call',
			message: 'Messages',
			meeting: 'Meeting',
			visit: 'Visit',
			heard: 'Someone told us',
			note: 'Note',
		},
		body: 'Open the entry to read and reply.',
		button: 'Open conversation',
		why: {
			onEntry: 'You’re getting this because you’re on this entry. You can turn off these emails in My profile.',
			commented: 'You’re getting this because you commented in it. You can turn off these emails in My profile.',
			elder: 'You’re getting this because it was shared with the elders. You can turn off these emails in My profile.',
		},
	},
	es: {
		eyebrow: { new: 'Nueva conversación', reply: 'Nueva respuesta' },
		subject: {
			new: (actor) => `${actor} inició una conversación en un registro de cuidado`,
			reply: (actor) => `${actor} respondió en un registro de cuidado`,
		},
		kinds: {
			call: 'Llamada',
			message: 'Mensajes',
			meeting: 'Reunión',
			visit: 'Visita',
			heard: 'Nos contaron',
			note: 'Nota',
		},
		body: 'Abre el registro para leer y responder.',
		button: 'Abrir conversación',
		why: {
			onEntry: 'Recibes este correo porque estás en este registro. Puedes desactivar estos correos en Mi perfil.',
			commented: 'Recibes este correo porque comentaste en ella. Puedes desactivar estos correos en Mi perfil.',
			elder: 'Recibes este correo porque se compartió con los ancianos. Puedes desactivar estos correos en Mi perfil.',
		},
	},
};

export function careLogConversationSubject(props: CareLogConversationEmailProps): string {
	return copy[props.locale].subject[props.kind](props.actorName);
}

export function CareLogConversationEmail(props: CareLogConversationEmailProps) {
	const { kind, entryKind, occurredOn, reason, url, locale } = props;
	const t = copy[locale];
	const secondary = `${t.kinds[entryKind]} · ${formatRowDate(occurredOn, locale)}`;
	return (
		<EmailShell
			locale={locale}
			preview={toText([secondary, ' · ', t.body])}
			eyebrow={t.eyebrow[kind]}
			heading={careLogConversationSubject(props)}
		>
			<BodyText spaceAfter={8}>
				<strong style={{ color: c.navy900 }}>{secondary}</strong>
			</BodyText>
			<BodyText spaceAfter={28}>{t.body}</BodyText>
			<ActionButton href={url}>{t.button}</ActionButton>
			<FallbackLink locale={locale} href={url} />
			<IgnoreNote>{t.why[reason]}</IgnoreNote>
		</EmailShell>
	);
}

export const careLogConversationPreviewProps = {
	kind: 'new',
	actorName: 'Roberto Aguilar',
	entryKind: 'visit',
	occurredOn: '2026-12-04',
	reason: 'onEntry',
	startedBy: 'elders',
	url: 'https://staff.ekklesiaio.com/care-log/42',
} as const satisfies Omit<CareLogConversationEmailProps, 'locale'>;

// Preview for `pnpm email:dev`. The Spanish one is care-log-conversation.es.tsx.
export default function CareLogConversationPreview() {
	return <CareLogConversationEmail locale="en" {...careLogConversationPreviewProps} />;
}
