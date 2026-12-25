import { Prisma } from '@prisma/client';
import { CACHE_TABLES } from './cache.database';
import { NOTIFICATIONS_TABLES } from './notifications.database';

/** Column names by table, from the CREATE TABLE statements */
function columns(statements: readonly string[]): Record<string, string[]> {
	const tables = statements.filter((s) => s.startsWith('CREATE TABLE'));
	return Object.fromEntries(
		tables.map((s) => [/EXISTS "(\w+)"/.exec(s)[1], [...s.matchAll(/^\s*"(\w+)" [A-Z]/gm)].map((m) => m[1]).sort()])
	);
}

describe('database tables', () => {
	it('match the Prisma schema, each in one database', () => {
		const models = Prisma.dmmf.datamodel.models;
		const expected = Object.fromEntries(models.map((m) => [m.dbName, m.fields.map((f) => f.dbName ?? f.name).sort()]));

		expect({ ...columns(CACHE_TABLES), ...columns(NOTIFICATIONS_TABLES) }).toEqual(expected);
		expect(CACHE_TABLES.length + Object.keys(columns(NOTIFICATIONS_TABLES)).length).toBe(models.length);
	});
});
