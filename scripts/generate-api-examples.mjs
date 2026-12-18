// Calls every GET route of a running API and stores a shortened response as the Swagger example.
//   yarn api:examples [url]        writes src/common/swagger/api.examples.json
//   yarn api:examples [url] --check  fails if a stored example no longer has the shape of the response
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const check = args.includes('--check');
const base = (args.find((a) => a.startsWith('http')) ?? 'http://localhost:3000').replace(/\/$/, '');
const file = new URL('../src/common/swagger/api.examples.json', import.meta.url);

// routes with their own examples in the controller are left alone
const SKIP = [/^\/ecosystem\/coinmarketcap/, /^\/fcs\/coinmarketcap/, /^\/status$/, /\/csv$/];
const MAX_ITEMS = 2;
const MAX_KEYS = 4;

const get = async (path) => {
	const res = await fetch(base + path, { headers: { 'cache-control': 'no-cache' } });
	if (!res.ok) throw new Error(`${res.status}`);
	return res.json();
};

/** Keeps the shape and drops the volume: two items per list, a few keys of a map. */
function shorten(value, depth = 0) {
	if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((v) => shorten(v, depth + 1));
	if (value && typeof value === 'object') {
		const entries = Object.entries(value);
		const isMap = entries.length > 12 && entries.every(([k]) => /^(0x[0-9a-f]{40}|\d+)$/i.test(k));
		return Object.fromEntries((isMap ? entries.slice(0, MAX_KEYS) : entries).map(([k, v]) => [k, shorten(v, depth + 1)]));
	}
	return value;
}

/** Structural signature: keys and kinds of values, lists by their first item. */
function shape(value) {
	if (Array.isArray(value)) return value.length ? [shape(value[0])] : [];
	if (value && typeof value === 'object')
		return Object.fromEntries(
			Object.keys(value)
				.sort()
				.map((k) => [k, shape(value[k])])
		);
	return value === null ? 'null' : typeof value;
}

function differences(a, b, at = '') {
	if (typeof a !== typeof b) return [`${at || '/'}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
	if (Array.isArray(a)) return a.length && b.length ? differences(a[0], b[0], at + '[]') : [];
	if (a && typeof a === 'object') {
		const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
		return [...keys].flatMap((k) =>
			k in a && k in b ? differences(a[k], b[k], `${at}.${k}`) : [`${at}.${k}: missing in ${k in a ? 'response' : 'example'}`]
		);
	}
	return a === 'null' || b === 'null' ? [] : a === b ? [] : [`${at}: ${a} vs ${b}`];
}

const doc = await get('/-json');

// values for path parameters and required queries, taken from the data itself
const first = async (path, pick) => {
	try {
		const r = await get(path);
		const list = Array.isArray(r) ? r : r.items ?? [];
		return list.map(pick).find(Boolean);
	} catch {
		return undefined;
	}
};
const position = await first('/positions?status=open&limit=1', (p) => p);
// the referrer is not part of any response: ask the indexer the API reads from (its url is in /status)
const referrer = await (async () => {
	try {
		const { indexer } = await get('/status');
		const res = await fetch(indexer.url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				query: '{ savingsReferrerMappings(where: { balance_gt: "0" }, limit: 50) { items { referrer } } }',
			}),
		});
		const items = (await res.json()).data.savingsReferrerMappings.items;
		return items.map((i) => i.referrer).find((r) => r && r !== '0x0000000000000000000000000000000000000000');
	} catch {
		return undefined;
	}
})();
const owner = position?.owner ?? '0x963ec454423cd543db08bc38fc7b3036b425b301';
const zchf = '0xb58e61c3098d85632df34eecfb899a1ed80921cb';

const VALUES = {
	address: (path) =>
		path.startsWith('/prices/history') ? position?.collateral : /^\/positions\/\{address\}$/.test(path) ? position?.position : owner,
	referrer,
	chainId: 1,
	count: 1015,
	token: zchf,
	q: owner.slice(0, 8),
	from: 1767225600,
	to: 1769904000,
	at: undefined,
};

const examples = JSON.parse(readFileSync(file, 'utf8').trim() || '{}');
// a route that cannot be reached right now keeps its stored example
const out = { ...examples };
const problems = [];

for (const [path, item] of Object.entries(doc.paths)) {
	if (!item.get || SKIP.some((r) => r.test(path))) continue;

	let url = path;
	const query = new URLSearchParams();
	for (const p of item.get.parameters ?? []) {
		const v = p.example ?? (typeof VALUES[p.name] === 'function' ? VALUES[p.name](path) : VALUES[p.name]);
		if (p.in === 'path') url = url.replace(`{${p.name}}`, v ?? '');
		else if (p.required && v !== undefined && !(p.name === 'chainId' && path.startsWith('/godeye') === false))
			query.set(p.name, String(v));
	}
	if (url.includes('{') || url.includes('//') || url.endsWith('/')) {
		console.log(`skip   ${path} (no sample value)`);
		continue;
	}

	try {
		const response = await get(url + (query.size ? `?${query}` : ''));
		const example = shorten(response);
		// an empty list or a response of nulls says nothing about the shape
		const empty = (v) => {
			if (v == null) return true;
			if (Array.isArray(v)) return !v.length;
			if (typeof v !== 'object') return false;
			const nested = Object.values(v).filter((x) => x && typeof x === 'object');
			return nested.length ? nested.every(empty) : Object.values(v).every((x) => x == null);
		};
		if (empty(example)) {
			console.log(`empty  ${path} (kept out, no data to show)`);
			if (check && examples[path]) problems.push(path);
			continue;
		}
		if (check) {
			const diff = examples[path] ? differences(shape(examples[path]), shape(shorten(response))) : ['no example'];
			console.log(`${diff.length ? 'DIFF  ' : 'ok    '} ${path}${diff.length ? '  ' + diff.slice(0, 3).join('; ') : ''}`);
			if (diff.length) problems.push(path);
		} else {
			out[path] = example;
			console.log(`example ${path} (${JSON.stringify(example).length} bytes)`);
		}
	} catch (e) {
		console.log(`fail   ${path} (${e.message})`);
		if (check) problems.push(path);
	}
}

if (check) process.exit(problems.length ? 1 : 0);
writeFileSync(file, JSON.stringify(out, null, '\t') + '\n');
