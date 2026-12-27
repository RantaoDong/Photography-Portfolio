import { describe, expect, it } from 'vitest';
import { managerTaxonomy } from './photo-manager-server.ts';
import {
	availableFacetValues,
	matchesTaxonomyFilters,
	type TaxonomyFilters,
} from '../src/data/faceted-filtering.js';

describe('Photo Manager missing metadata', () => {
	it('presents absent, null, and blank fields as empty without editing the source', () => {
		const source = { year: null, subject: [], subject_detail: [null, '', '  '] };
		expect(managerTaxonomy(source)).toEqual({
			year: [],
			place: [],
			subject: [],
			subject_detail: [],
		});
		expect(source).toEqual({ year: null, subject: [], subject_detail: [null, '', '  '] });
		expect(managerTaxonomy(null)).toEqual(managerTaxonomy());
	});

	it('combines missing conditions with tags and keeps exclusion distinct', () => {
		const photos = [
			{ id: 'a', taxonomy: managerTaxonomy({ year: ['2026'], subject: ['Performance'] }) },
			{ id: 'b', taxonomy: managerTaxonomy({ year: ['2026'], place: ['Stockholm'] }) },
			{ id: 'c', taxonomy: managerTaxonomy({ year: null, subject: ['Performance'] }) },
			{ id: 'd', taxonomy: managerTaxonomy({ year: ['2025'], place: ['Berlin'] }) },
		];
		const matchingIds = (filters: TaxonomyFilters) =>
			photos.filter((photo) => matchesTaxonomyFilters(photo, filters)).map(({ id }) => id);
		const missing = { operator: 'missing' } as const;
		expect(matchingIds({ year: { operator: 'equals', value: '2026' }, place: missing })).toEqual([
			'a',
		]);
		expect(
			matchingIds({ place: { operator: 'equals', value: 'Stockholm' }, subject: missing }),
		).toEqual(['b']);
		expect(
			matchingIds({ subject: { operator: 'equals', value: 'Performance' }, year: missing }),
		).toEqual(['c']);
		expect(matchingIds({ place: { operator: 'not-equals', value: 'Stockholm' } })).toEqual([
			'a',
			'c',
			'd',
		]);
		expect(availableFacetValues(photos, { place: missing }, 'subject')).toEqual(['Performance']);
	});
});
