import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ministry, organization } from '../../data/schemas/auth-schema.js';
import { EXIT, parseFlags, required, UsageError, withDb } from './common.js';

export const usage =
	'create-church --ministry <id> --name <name> --slug <slug> --timezone <IANA zone> [--reminder-day <1-7, ISO: 1 Monday ... 7 Sunday>] [--reminder-time <HH:MM>] [--guest-groups]';

// Today's Petra Managua values (membership-management's REPORT_REMINDER_DAY / _TIME and GUEST_GROUPS_ENABLED).
// The day is an ISO weekday, as membership-management stores it: 1 Monday ... 7 Sunday, so 6 is Saturday.
const DEFAULT_REMINDER_DAY = 6;
const DEFAULT_REMINDER_TIME = '08:00';

// Creates the church here, then its settings in membership-management (`PUT /internal/churches/{id}`), as one
// step: the church row is only committed if that call succeeds, so a failure leaves nothing here. (The
// call is an upsert, so running the command again after a failed commit is safe.) The two env variables are
// the ones the app already uses; read here, not through config.ts, so the command needs no app secrets.
export async function run(args: string[]): Promise<number> {
	const flags = parseFlags(args, {
		ministry: { type: 'string' },
		name: { type: 'string' },
		slug: { type: 'string' },
		timezone: { type: 'string' },
		'reminder-day': { type: 'string' },
		'reminder-time': { type: 'string' },
		'guest-groups': { type: 'boolean' },
	});
	const ministryId = required(flags.ministry, 'ministry');
	const name = required(flags.name, 'name');
	const slug = required(flags.slug, 'slug');
	const timezone = required(flags.timezone, 'timezone');
	// A regex, not Number(): Number('') is 0, which would quietly pass a range check.
	const rawReminderDay = flags['reminder-day']?.trim();
	if (rawReminderDay !== undefined && !/^[1-7]$/.test(rawReminderDay)) {
		throw new UsageError('--reminder-day must be an ISO weekday from 1 (Monday) to 7 (Sunday).');
	}
	const reminderDay = rawReminderDay === undefined ? DEFAULT_REMINDER_DAY : Number(rawReminderDay);
	const reminderTime = flags['reminder-time'] ?? DEFAULT_REMINDER_TIME;
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime)) throw new UsageError('--reminder-time must look like 08:00.');
	try {
		new Intl.DateTimeFormat('en', { timeZone: timezone });
	} catch {
		throw new UsageError(`--timezone "${timezone}" is not an IANA time zone (for example America/Managua).`);
	}

	const env = z
		.object({
			MEMBERSHIP_API_URL: z.url("MEMBERSHIP_API_URL must be set to membership-management's URL"),
			INTERNAL_API_TOKEN: z.string().min(1, 'INTERNAL_API_TOKEN must be set'),
		})
		.safeParse(process.env);
	if (!env.success) throw new Error(`Invalid environment configuration:\n${z.prettifyError(env.error)}`);

	// A generated id (rule 3); Petra Managua's is the fixed one.
	const churchId = randomUUID();
	const settings = {
		timezone,
		reportReminderDay: reminderDay,
		reportReminderTime: reminderTime,
		guestGroupsEnabled: flags['guest-groups'] ?? false,
	};

	return withDb(async (db) => {
		const [parent] = await db.select({ id: ministry.id }).from(ministry).where(eq(ministry.id, ministryId)).limit(1);
		if (!parent) {
			console.error(`No ministry "${ministryId}". Create it first with create-ministry.`);
			return EXIT.failed;
		}
		const [clash] = await db
			.select({ id: organization.id })
			.from(organization)
			.where(eq(organization.slug, slug))
			.limit(1);
		if (clash) {
			console.error(`A church with slug "${slug}" already exists (${clash.id}). Nothing was changed.`);
			return EXIT.failed;
		}

		class Refused extends Error {}
		try {
			await db.transaction(async (tx) => {
				await tx.insert(organization).values({ id: churchId, name, slug, ministryId, createdAt: new Date() });
				const url = new URL(`/internal/churches/${encodeURIComponent(churchId)}`, env.data.MEMBERSHIP_API_URL);
				const response = await fetch(url, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/json', 'X-Internal-Token': env.data.INTERNAL_API_TOKEN },
					body: JSON.stringify(settings),
					signal: AbortSignal.timeout(15_000),
				});
				if (!response.ok) {
					const body = (await response.json().catch(() => ({}))) as { code?: unknown };
					throw new Refused(
						`membership-management answered ${response.status}${typeof body.code === 'string' ? ` ${body.code}` : ''}`,
					);
				}
			});
		} catch (error) {
			// The error name or system code only (ECONNREFUSED, ...): a fetch error's message can carry the URL.
			const cause = error instanceof Error ? error.cause : undefined;
			const code = cause instanceof Error && 'code' in cause ? String(cause.code) : undefined;
			const reason =
				error instanceof Refused ? error.message : (code ?? (error instanceof Error ? error.name : 'unknown error'));
			console.error(`Church not created: ${reason}. Nothing was changed here.`);
			return EXIT.failed;
		}
		console.log(
			`Church created: ${churchId} (${name}), slug ${slug}, ministry ${ministryId}, ${JSON.stringify(settings)}`,
		);
		return EXIT.ok;
	});
}
