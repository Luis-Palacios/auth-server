import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../data/database.js';
import { member, ministry, organization, user } from '../data/schemas/auth-schema.js';
import { auth } from '../lib/auth.js';
import { resend } from '../lib/emails.js';

// Rows for the integration tests (src/test-support/env.ts must be imported before this). Users are created
// through better-auth (sign-up, then sign-in for a session), as the app does; churches, memberships and bans
// are written with SQL, as the platform scripts and better-auth's own writes would leave them. Every id and
// address is random, so test files can run in parallel against one database; cleanup() removes what a
// Fixtures created.

const PASSWORD = 'correct-horse-battery-staple';

// Resend never sees a test: every send (sign-up verification, invitations, notifications) lands here.
type ResendSend = typeof resend.emails.send;
export type ResendCall = Parameters<ResendSend>;
export type ResendAnswer = Awaited<ReturnType<ResendSend>>;

export const resendStub = {
	calls: [] as ResendCall[],
	// Answers the next send; resolved once, then the default (accepted, a new email id) is back.
	nextAnswer: undefined as ResendAnswer | Error | undefined,
	// Only notification sends: they carry an idempotency key, the auth emails (sign-up, invitations) don't.
	notificationCalls(): ResendCall[] {
		return this.calls.filter(([, options]) => options?.idempotencyKey !== undefined);
	},
};

resend.emails.send = (async (...args: ResendCall) => {
	resendStub.calls.push(args);
	const answer = resendStub.nextAnswer;
	resendStub.nextAnswer = undefined;
	if (answer instanceof Error) throw answer;
	return answer ?? { data: { id: `email_${randomUUID()}` }, error: null, headers: null };
}) as ResendSend;

export type TestUser = { id: string; email: string };
export type SignedInUser = TestUser & { headers: Headers };

export class Fixtures {
	private readonly userIds: string[] = [];
	private readonly churchIds: string[] = [];
	private readonly ministryIds: string[] = [];

	// A ministry with one church. `products` defaults to the app's own default.
	async church(products: string[] = ['members']): Promise<string> {
		const suffix = randomUUID();
		const ministryId = `test-ministry-${suffix}`;
		const churchId = `test-church-${suffix}`;
		await db.insert(ministry).values({ id: ministryId, name: 'Test Ministry', slug: ministryId, initial: 'T' });
		this.ministryIds.push(ministryId);
		await db.insert(organization).values({
			id: churchId,
			name: 'Test Church',
			slug: churchId,
			ministryId,
			products,
			createdAt: new Date(),
		});
		this.churchIds.push(churchId);
		return churchId;
	}

	// Signed up through better-auth. Verified unless asked otherwise (sign-in and email both need it).
	async user(options: { verified?: boolean; locale?: 'en' | 'es' } = {}): Promise<TestUser> {
		const email = `test-${randomUUID()}@example.com`;
		const { user: created } = await auth.api.signUpEmail({
			body: { email, password: PASSWORD, name: 'Test Person', ...(options.locale ? { locale: options.locale } : {}) },
		});
		this.userIds.push(created.id);
		if (options.verified !== false) {
			await db.update(user).set({ emailVerified: true }).where(eq(user.id, created.id));
		}
		return { id: created.id, email };
	}

	// A session, as cookie headers for auth.api calls. The session starts in the user's church (rule 10), so
	// add the memberships first.
	async signIn(person: TestUser): Promise<SignedInUser> {
		const { headers } = await auth.api.signInEmail({
			body: { email: person.email, password: PASSWORD },
			returnHeaders: true,
		});
		const cookie = headers
			.getSetCookie()
			.map((entry) => entry.split(';')[0])
			.join('; ');
		return { ...person, headers: new Headers({ cookie }) };
	}

	// The person's roles in a church (comma-separated, rule 5). Returns the member id.
	async addMember(person: TestUser, churchId: string, roles: string): Promise<string> {
		const id = `test-member-${randomUUID()}`;
		await db
			.insert(member)
			.values({ id, organizationId: churchId, userId: person.id, role: roles, createdAt: new Date() });
		return id;
	}

	// `expires` in the past is a ban that has run out.
	async ban(person: TestUser, expires: Date | null = null): Promise<void> {
		await db.update(user).set({ banned: true, banExpires: expires }).where(eq(user.id, person.id));
	}

	// Users cascade to their sessions, accounts, memberships and invitations; churches to theirs.
	async cleanup(): Promise<void> {
		if (this.userIds.length > 0) await db.delete(user).where(inArray(user.id, this.userIds));
		if (this.churchIds.length > 0) await db.delete(organization).where(inArray(organization.id, this.churchIds));
		if (this.ministryIds.length > 0) await db.delete(ministry).where(inArray(ministry.id, this.ministryIds));
	}
}
