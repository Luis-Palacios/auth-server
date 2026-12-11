// Every link in an email or push notification names its church (multi-tenancy rule 12): staff-app switches
// to that church first if the reader holds a role there, then drops the parameter. `path` is an app path the
// template already validated, with or without a query.
export function withChurch(path: string, churchId: string): string {
	const hashAt = path.indexOf('#');
	const base = hashAt === -1 ? path : path.slice(0, hashAt);
	const hash = hashAt === -1 ? '' : path.slice(hashAt);
	return `${base}${base.includes('?') ? '&' : '?'}church=${encodeURIComponent(churchId)}${hash}`;
}
