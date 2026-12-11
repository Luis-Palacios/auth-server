import { eq, or } from 'drizzle-orm';
import { ministry } from '../../data/schemas/auth-schema.js';
import { EXIT, parseFlags, required, withDb } from './common.js';

export const usage =
	'create-ministry --id <id> --name <name> --slug <slug> --initial <letter> [--logo-url <url or /path>]';

export async function run(args: string[]): Promise<number> {
	const flags = parseFlags(args, {
		id: { type: 'string' },
		name: { type: 'string' },
		slug: { type: 'string' },
		initial: { type: 'string' },
		'logo-url': { type: 'string' },
	});
	const values = {
		id: required(flags.id, 'id'),
		name: required(flags.name, 'name'),
		slug: required(flags.slug, 'slug'),
		initial: required(flags.initial, 'initial'),
		logoUrl: flags['logo-url']?.trim() || null,
	};

	return withDb(async (db) => {
		const [clash] = await db
			.select({ id: ministry.id })
			.from(ministry)
			.where(or(eq(ministry.id, values.id), eq(ministry.slug, values.slug)))
			.limit(1);
		if (clash) {
			console.error(`A ministry with that id or slug already exists (${clash.id}). Nothing was changed.`);
			return EXIT.failed;
		}
		await db.insert(ministry).values(values);
		console.log(`Ministry created: ${values.id} (${values.name}), slug ${values.slug}`);
		return EXIT.ok;
	});
}
