import { applyExamples } from './swagger.examples';
import stored from './api.examples.json';

const doc = (paths: any) => ({ openapi: '3.0.0', info: { title: '', version: '' }, paths }) as any;

describe('applyExamples', () => {
	it('adds the stored response to a route without an example', () => {
		const out: any = applyExamples(doc({ '/a': { get: { responses: { '200': { description: '' } } } } }), { '/a': [{ x: 1 }] });
		expect(out.paths['/a'].get.responses['200'].content['application/json'].example).toEqual([{ x: 1 }]);
	});

	it('keeps an example written in the controller and ignores routes without one', () => {
		const own = { '200': { description: '', content: { 'application/json': { example: 'own' } } } };
		const out: any = applyExamples(
			doc({ '/a': { get: { responses: own } }, '/b': { get: { responses: { '200': { description: '' } } } } }),
			{
				'/a': 'stored',
				'/c': 'unused',
			}
		);
		expect(out.paths['/a'].get.responses['200'].content['application/json'].example).toBe('own');
		expect(out.paths['/b'].get.responses['200'].content).toBeUndefined();
	});

	it('stores no example with a hash key or a secret', () => {
		expect(JSON.stringify(stored)).not.toMatch(/api[_-]?key|secret|password/i);
	});
});
