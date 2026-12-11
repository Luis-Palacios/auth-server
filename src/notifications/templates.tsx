import type { ReactElement } from 'react';
import { z } from 'zod';
import {
	CareLogConversationEmail,
	type CareLogConversationEmailProps,
	careLogConversationSubject,
} from '../emails/care-log-conversation.js';
import {
	CARE_LOG_KINDS,
	CareLogSharedEmail,
	type CareLogSharedEmailProps,
	careLogSharedSubject,
} from '../emails/care-log-shared.js';
import type { Locale } from '../emails/locale.js';
import {
	ReportConversationEmail,
	type ReportConversationEmailProps,
	reportConversationSubject,
} from '../emails/report-conversation.js';
import {
	ReportReminderEmail,
	type ReportReminderEmailProps,
	reportReminderSubject,
} from '../emails/report-reminder.js';
import {
	ReportSubmittedEmail,
	type ReportSubmittedEmailProps,
	reportSubmittedSubject,
} from '../emails/report-submitted.js';

// The envelope every notification request shares. `template` and `data` are only checked for shape
// here; what they must contain depends on the template (below).
export const notificationEnvelope = z.strictObject({
	idempotencyKey: z.string().min(1).max(200),
	recipientUserId: z.string().min(1).max(200),
	template: z.string().max(100),
	data: z.unknown(),
	path: z.string(),
	// The church the notification is about (multi-tenancy). Optional in the shape so the route can answer a
	// missing one with 400 `church_required`; it names the church and ministry in the email and puts
	// `?church=<id>` on the link.
	churchId: z.string().max(200).optional(),
	// Notifications spec Part 2. Absent = email, so older callers are unchanged. With "push",
	// notificationId (the in-app entry the push opens, null while in-app is off) and badgeCount (the
	// recipient's unread count) are required; with "email" they must be absent.
	channel: z.enum(['email', 'push']).optional(),
	notificationId: z.int().min(1).nullable().optional(),
	badgeCount: z.int().min(0).max(1_000_000).optional(),
});

const reportConversationData = z.strictObject({
	actorName: z.string().trim().min(1).max(200),
	groupName: z.string().trim().min(1).max(200),
	meetingDate: z.iso.date(),
	reason: z.enum(['leader', 'participant', 'watcher']),
	topic: z.enum(['person', 'prayer', 'praise', 'followUp']),
	startedBy: z.enum(['elders', 'leaders']),
});

// A thread's deep link in staff-app: a member's row, a guest's row, or a report section. Anchored,
// so only a path on our own app is ever accepted (never a full URL, never "//host").
const reportConversationPath =
	/^\/groups\/reports\/[1-9]\d*\?(?:person|guest)=[1-9]\d*$|^\/groups\/reports\/[1-9]\d*\?section=(?:prayer|praise|followUp)$/;

// `report.submitted`. `held` decides the rest: a held meeting must carry both counts, a no meeting
// must carry neither (strict objects, so an extra key fails too). Counts are attendance rows
// (members and guests) and those who attended, so attended can't exceed people.
const reportSubmittedCommon = {
	submitterName: z.string().trim().min(1).max(200),
	groupName: z.string().trim().min(1).max(200),
	meetingDate: z.iso.date(),
	reason: z.literal('watcher'),
};
const count = z.int().min(0).max(10_000);
const reportSubmittedData = z.discriminatedUnion('held', [
	z
		.strictObject({ ...reportSubmittedCommon, held: z.literal(true), attendedCount: count, peopleCount: count })
		.refine((data) => data.attendedCount <= data.peopleCount),
	z.strictObject({ ...reportSubmittedCommon, held: z.literal(false) }),
]);

// The report itself in staff-app, no query. Anchored, like the conversation links.
const reportPath = /^\/groups\/reports\/[1-9]\d*$/;

// `report.reminder`: one weekly email per leader listing the groups still missing this week's
// report. No report content (spec rule 16). `weekStart` is the church Sunday and picks the verse.
const reportReminderGroup = z.strictObject({
	name: z.string().trim().min(1).max(200),
	hasDraft: z.boolean(),
});
const reportReminderData = z.strictObject({
	recipientName: z.string().trim().min(1).max(200),
	groups: z.array(reportReminderGroup).min(1).max(50),
	weekStart: z.iso.date(),
});

// The reports list, the new-report form for one group, or one draft's edit page. Anchored.
const reportReminderPath =
	/^\/groups\/reports$|^\/groups\/reports\/new\?groupId=[1-9]\d*$|^\/groups\/reports\/[1-9]\d*\/edit$/;

// `care-log.shared`: lock-screen rule (care-sharing spec rule 13) — only actor, kind, date, and reason.
const careLogSharedData = z.strictObject({
	actorName: z.string().trim().min(1).max(200),
	kind: z.enum(CARE_LOG_KINDS),
	occurredOn: z.iso.date(),
	reason: z.literal('elder'),
});

// `care-log-conversation.new` and `.reply`: same lock-screen rule, no comment text or people's names.
// `startedBy` is validated and carried; the copy doesn't use it.
const careLogConversationData = z.strictObject({
	actorName: z.string().trim().min(1).max(200),
	kind: z.enum(CARE_LOG_KINDS),
	occurredOn: z.iso.date(),
	reason: z.enum(['onEntry', 'commented', 'elder']),
	startedBy: z.enum(['elders', 'leaders']),
});

// A care log entry in staff-app, no query or fragment. Anchored.
const careLogPath = /^\/care-log\/[1-9]\d*$/;

// What each template's `data` parses to; the push copy (push-copy.ts) renders from these.
export type ReportConversationData = z.infer<typeof reportConversationData>;
export type ReportSubmittedData = z.infer<typeof reportSubmittedData>;
export type ReportReminderData = z.infer<typeof reportReminderData>;
export type CareLogSharedData = z.infer<typeof careLogSharedData>;
export type CareLogConversationData = z.infer<typeof careLogConversationData>;

export type RenderContext = { url: string; locale: Locale };
export type RenderedEmail = { subject: string; react: ReactElement };

// What a template gives the route once data and path pass: the validated data (what the request
// hash is computed from) and a render function already bound to it.
export type ValidatedNotification = { data: unknown; render: (context: RenderContext) => RenderedEmail };
type TemplateEntry = { validate: (data: unknown, path: string) => ValidatedNotification | null };

// Ties a template's schema, allowed paths and renderer together, typed end to end: `render` receives
// exactly what `data` parsed to. The registry only stores the resulting validate().
function defineTemplate<T>(definition: {
	data: z.ZodType<T>;
	path: RegExp;
	render: (data: T, context: RenderContext) => RenderedEmail;
}): TemplateEntry {
	return {
		validate(data, path) {
			const parsed = definition.data.safeParse(data);
			if (!parsed.success || !definition.path.test(path)) return null;
			return { data: parsed.data, render: (context) => definition.render(parsed.data, context) };
		},
	};
}

function reportConversationEmail(props: ReportConversationEmailProps): RenderedEmail {
	return { subject: reportConversationSubject(props), react: <ReportConversationEmail {...props} /> };
}

function reportSubmittedEmail(props: ReportSubmittedEmailProps): RenderedEmail {
	return { subject: reportSubmittedSubject(props), react: <ReportSubmittedEmail {...props} /> };
}

function reportReminderEmail(props: ReportReminderEmailProps): RenderedEmail {
	return { subject: reportReminderSubject(props), react: <ReportReminderEmail {...props} /> };
}

function careLogSharedEmail(props: CareLogSharedEmailProps): RenderedEmail {
	return { subject: careLogSharedSubject(props), react: <CareLogSharedEmail {...props} /> };
}

function careLogConversationEmail(props: CareLogConversationEmailProps): RenderedEmail {
	return { subject: careLogConversationSubject(props), react: <CareLogConversationEmail {...props} /> };
}

// One entry per template key. A new email type is a new entry here (plus its React template), never
// a new route.
export const notificationTemplates: Record<string, TemplateEntry> = {
	'report-conversation.new': defineTemplate({
		data: reportConversationData,
		path: reportConversationPath,
		render: (data, context) => reportConversationEmail({ kind: 'new', ...data, ...context }),
	}),
	'report-conversation.reply': defineTemplate({
		data: reportConversationData,
		path: reportConversationPath,
		render: (data, context) => reportConversationEmail({ kind: 'reply', ...data, ...context }),
	}),
	'report.submitted': defineTemplate({
		data: reportSubmittedData,
		path: reportPath,
		render: (data, context) => reportSubmittedEmail({ ...data, ...context }),
	}),
	'report.reminder': defineTemplate({
		data: reportReminderData,
		path: reportReminderPath,
		render: (data, context) => reportReminderEmail({ ...data, ...context }),
	}),
	'care-log.shared': defineTemplate({
		data: careLogSharedData,
		path: careLogPath,
		render: (data, context) => careLogSharedEmail({ ...data, ...context }),
	}),
	'care-log-conversation.new': defineTemplate({
		data: careLogConversationData,
		path: careLogPath,
		render: (data, context) => {
			const { kind: entryKind, ...rest } = data;
			return careLogConversationEmail({ kind: 'new', entryKind, ...rest, ...context });
		},
	}),
	'care-log-conversation.reply': defineTemplate({
		data: careLogConversationData,
		path: careLogPath,
		render: (data, context) => {
			const { kind: entryKind, ...rest } = data;
			return careLogConversationEmail({ kind: 'reply', entryKind, ...rest, ...context });
		},
	}),
};

export function findNotificationTemplate(template: string): TemplateEntry | undefined {
	return Object.hasOwn(notificationTemplates, template) ? notificationTemplates[template] : undefined;
}
