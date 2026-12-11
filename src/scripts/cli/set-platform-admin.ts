import { eq } from 'drizzle-orm';
import { user } from '../../data/schemas/auth-schema.js';
import { EXIT, parseFlags, required, withDb } from './common.js';

export const usage = 'set-platform-admin --email <email> [--remove]';

// `user.role` is the platform role (multi-tenancy rule 6): `platformAdmin` or `user`. It grants no church
// data. Written with SQL, like set-role.ts did, so better-auth's databaseHooks don't run (none is set on
// user.role). Sessions are not revoked: the new role shows on the user's next request.
export async function run(args: string[]): Promise<number> {
	const flags = parseFlags(args, { email: { type: 'string' }, remove: { type: 'boolean' } });
	// better-auth lowercases emails at sign-up, so match on the same form.
	const email = required(flags.email, 'email').toLowerCase();
	const role = flags.remove ? 'user' : 'platformAdmin';

	return withDb(async (db) => {
		const [found] = await db
			.select({ id: user.id, role: user.role, emailVerified: user.emailVerified })
			.from(user)
			.where(eq(user.email, email))
			.limit(1);
		if (!found) {
			console.error(`No user with email ${email}. They must sign up first.`);
			return EXIT.failed;
		}
		if (!found.emailVerified && !flags.remove) {
			console.error(`${email} hasn't verified their email address yet. Refusing to make them a platform admin.`);
			return EXIT.failed;
		}
		if (found.role === role) {
			console.log(`Platform role unchanged: ${email} (${found.id}) is already ${role}`);
			return EXIT.ok;
		}
		await db.update(user).set({ role }).where(eq(user.id, found.id));
		console.log(`Platform role changed: ${email} (${found.id}) ${found.role ?? '(none)'} -> ${role}`);
		return EXIT.ok;
	});
}
