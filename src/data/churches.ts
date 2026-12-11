import { eq } from 'drizzle-orm';
import { db } from './database.js';
import { ministry, organization } from './schemas/auth-schema.js';

// A church is a better-auth organization; its ministry names and brands it (multi-tenancy rules 3, 21).
export type MinistryInfo = { id: string; name: string; slug: string; initial: string; logoUrl: string | null };
export type ChurchInfo = { id: string; name: string; slug: string; products: string[]; ministry: MinistryInfo };

export const churchColumns = {
	id: organization.id,
	name: organization.name,
	slug: organization.slug,
	products: organization.products,
	ministryId: ministry.id,
	ministryName: ministry.name,
	ministrySlug: ministry.slug,
	ministryInitial: ministry.initial,
	ministryLogoUrl: ministry.logoUrl,
};

export function toChurchInfo(row: {
	id: string;
	name: string;
	slug: string;
	products: string[];
	ministryId: string;
	ministryName: string;
	ministrySlug: string;
	ministryInitial: string;
	ministryLogoUrl: string | null;
}): ChurchInfo {
	return {
		id: row.id,
		name: row.name,
		slug: row.slug,
		products: row.products,
		ministry: {
			id: row.ministryId,
			name: row.ministryName,
			slug: row.ministrySlug,
			initial: row.ministryInitial,
			logoUrl: row.ministryLogoUrl,
		},
	};
}

// null = no such church. Used by the internal routes (400 unknown_church) and the emails.
export async function findChurch(churchId: string): Promise<ChurchInfo | null> {
	const [row] = await db
		.select(churchColumns)
		.from(organization)
		.innerJoin(ministry, eq(organization.ministryId, ministry.id))
		.where(eq(organization.id, churchId))
		.limit(1);
	return row ? toChurchInfo(row) : null;
}
