import type { Locale } from './locale.js';
import { ActionButton, BodyText, EmailShell, FallbackLink, IgnoreNote, Strong } from './shared/layout.js';
import { formatRowDate } from './shared/meeting-date.js';
import { type Segment, Segments, toText } from './shared/segments.js';
import { colors as c } from './shared/theme.js';

export const CARE_LOG_KINDS = ['call', 'message', 'meeting', 'visit', 'heard', 'note'] as const;
export type CareLogKind = (typeof CARE_LOG_KINDS)[number];

// Title-case kind labels (care-sharing spec rule 14), as in staff-app's notification list. Used by the
// push copy and the care conversation email; change them together with staff-app's.
export const CARE_LOG_KIND_TITLES: Record<Locale, Record<CareLogKind, string>> = {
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

// What auth-server renders for the `care-log.shared` template. The zod schema in
// `notifications/templates.tsx` validates `data` into these (plus `url` and `locale`, which
// auth-server adds). Lock-screen rule (spec rule 13): only the sharer's name, the entry's kind,
// and its date — never entry text, notes, Others, heard from, people it's about, participants,
// or visibility.
export type CareLogSharedEmailProps = {
	actorName: string;
	kind: CareLogKind;
	// ISO date (YYYY-MM-DD) of the entry; formatted here in the recipient's language.
	occurredOn: string;
	// Why this recipient gets it; elders are the only audience.
	reason: 'elder';
	url: string;
	locale: Locale;
};

type SharedCopy = {
	eyebrow: string;
	subject: (actor: string) => string;
	kinds: Record<CareLogKind, string>;
	body: (actor: string, kind: string, date: string) => Segment[];
	button: string;
	why: Record<CareLogSharedEmailProps['reason'], Segment[]>;
};

// Spec rule 14, word for word (apostrophes typographic, like the other emails).
const copy: Record<Locale, SharedCopy> = {
	en: {
		eyebrow: 'Care shared',
		subject: (actor) => `${actor} shared a care log entry with the elders`,
		kinds: {
			call: 'call',
			message: 'messages',
			meeting: 'meeting',
			visit: 'visit',
			heard: 'something heard',
			note: 'note',
		},
		body: (actor, kind, date) => [
			{ strong: actor },
			` wants the elders to know about this ${kind} from ${date}. Open it to read it.`,
		],
		button: 'Open entry',
		why: {
			elder: ['You’re getting this because you’re an elder. You can turn off these emails in My profile.'],
		},
	},
	es: {
		eyebrow: 'Cuidado compartido',
		subject: (actor) => `${actor} compartió un registro de cuidado con los ancianos`,
		kinds: {
			call: 'llamada',
			message: 'mensajes',
			meeting: 'reunión',
			visit: 'visita',
			heard: 'algo que supimos',
			note: 'nota',
		},
		body: (actor, kind, date) => [
			{ strong: actor },
			` quiere que los ancianos sepan de este registro (${kind}) del ${date}. Ábrelo para leerlo.`,
		],
		button: 'Abrir registro',
		why: {
			elder: ['Recibes este correo porque eres anciano. Puedes desactivar estos correos en Mi perfil.'],
		},
	},
};

export function careLogSharedSubject(props: CareLogSharedEmailProps): string {
	return copy[props.locale].subject(props.actorName);
}

// Bold in the footer is ink, not navy (as in the conversation and submitted emails).
const footerStrong = (text: string) => <strong style={{ color: c.ink }}>{text}</strong>;

export function CareLogSharedEmail(props: CareLogSharedEmailProps) {
	const { actorName, kind, occurredOn, reason, url, locale } = props;
	const t = copy[locale];
	const date = formatRowDate(occurredOn, locale);
	const body = t.body(actorName, t.kinds[kind], date);
	return (
		<EmailShell locale={locale} preview={toText(body)} eyebrow={t.eyebrow} heading={careLogSharedSubject(props)}>
			<BodyText spaceAfter={28}>
				<Segments segments={body} strong={(text) => <Strong>{text}</Strong>} />
			</BodyText>
			<ActionButton href={url}>{t.button}</ActionButton>
			<FallbackLink locale={locale} href={url} />
			<IgnoreNote>
				<Segments segments={t.why[reason]} strong={footerStrong} />
			</IgnoreNote>
		</EmailShell>
	);
}

export const careLogSharedPreviewProps = {
	actorName: 'Roberto Aguilar',
	kind: 'visit',
	occurredOn: '2026-12-04',
	reason: 'elder',
	url: 'https://staff.ekklesiaio.com/care-log/42',
} as const satisfies Omit<CareLogSharedEmailProps, 'locale'>;

// Preview for `pnpm email:dev`. The Spanish one is care-log-shared.es.tsx.
export default function CareLogSharedPreview() {
	return <CareLogSharedEmail locale="en" {...careLogSharedPreviewProps} />;
}
