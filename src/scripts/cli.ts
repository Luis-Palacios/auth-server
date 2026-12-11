import { EXIT, UsageError } from './cli/common.js';

// The platform commands (multi-tenancy spec, *Scripts*). For the people running ekklesiaio only; each logs
// what it did.
//
//   pnpm cli <command> [flags]                          local dev (loads .env)
//   node dist/scripts/cli.js <command> [flags]          production image, as a one-off task
//
// Each command is its own module under cli/ and is loaded only when asked for, so `create-ministry` and
// `set-platform-admin` need just DATABASE_URL, `create-church` also MEMBERSHIP_API_URL and INTERNAL_API_TOKEN,
// and only `invite-church-admin` loads the whole app config.
const commands = {
	'create-ministry': () => import('./cli/create-ministry.js'),
	'create-church': () => import('./cli/create-church.js'),
	'invite-church-admin': () => import('./cli/invite-church-admin.js'),
	'set-platform-admin': () => import('./cli/set-platform-admin.js'),
} as const;

const [name, ...args] = process.argv.slice(2);

if (name === undefined || !Object.hasOwn(commands, name)) {
	console.error(
		`${name === undefined ? 'Missing command.' : `Unknown command "${name}".`} Commands: ${Object.keys(commands).join(', ')}`,
	);
	process.exit(EXIT.usage);
}

const command = await commands[name as keyof typeof commands]();
try {
	process.exitCode = await command.run(args);
} catch (error) {
	if (error instanceof UsageError) {
		console.error(`${error.message}\nUsage: ${command.usage}`);
		process.exitCode = EXIT.usage;
	} else {
		console.error(`${name} failed:`, error instanceof Error ? error.message : error);
		process.exitCode = EXIT.failed;
	}
}
