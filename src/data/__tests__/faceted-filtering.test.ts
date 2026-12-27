import { describe, expect, it } from 'vitest';
import {
	availableFacetValues,
	hasExcludedFacetValue,
	hasMissingFacetValue,
	matchesTaxonomyFilters,
	type TaxonomyFilters,
} from '../faceted-filtering.js';

const photos = [
	photo('stockholm-nature', ['2026'], ['Stockholm'], ['Nature']),
	photo('berlin-events', ['2026'], ['Berlin'], ['Events']),
	photo('stockholm-events', ['2025'], ['Stockholm'], ['Events']),
	photo('no-place-performance', ['2026'], [], ['Performance']),
];

describe('faceted filtering', () => {
	it('uses AND logic while leaving unselected dimensions unrestricted', () => {
		const filters: TaxonomyFilters = {
			year: { operator: 'equals', value: '2026' },
			place: { operator: 'equals', value: 'Stockholm' },
			subject: { operator: 'equals', value: 'Nature' },
		};
		expect(
			photos.filter((item) => matchesTaxonomyFilters(item, filters)).map((item) => item.id),
		).toEqual(['stockholm-nature']);
		expect(
			photos
				.filter((item) =>
					matchesTaxonomyFilters(item, {
						subject: { operator: 'equals', value: 'Performance' },
					}),
				)
				.map((item) => item.id),
		).toEqual(['no-place-performance']);
	});

	it('calculates each facet from the other dimensions only', () => {
		const filters: TaxonomyFilters = {
			year: { operator: 'equals', value: '2026' },
			place: { operator: 'equals', value: 'Stockholm' },
		};
		expect(availableFacetValues(photos, filters, 'place').sort()).toEqual(['Berlin', 'Stockholm']);
		expect(availableFacetValues(photos, filters, 'subject')).toEqual(['Nature']);
		expect(availableFacetValues(photos, filters, 'year').sort()).toEqual(['2025', '2026']);
	});

	it('supports missing and exclusion management filters', () => {
		const performance: TaxonomyFilters = {
			subject: { operator: 'equals', value: 'Performance' },
		};
		expect(hasMissingFacetValue(photos, performance, 'place')).toBe(true);
		expect(
			matchesTaxonomyFilters(photos[0], {
				subject: { operator: 'not-equals', value: 'Events' },
			}),
		).toBe(true);
		expect(hasExcludedFacetValue(photos, {}, 'subject', 'Events')).toBe(true);
	});

	it('applies browse visibility only to active public dimensions', () => {
		const restricted = photo('restricted', ['2026'], ['Stockholm'], ['Events']);
		restricted.browse.year = false;
		expect(
			matchesTaxonomyFilters(
				restricted,
				{ subject: { operator: 'equals', value: 'Events' } },
				{ requireBrowseVisibility: true },
			),
		).toBe(true);
		expect(
			matchesTaxonomyFilters(
				restricted,
				{
					year: { operator: 'equals', value: '2026' },
					subject: { operator: 'equals', value: 'Events' },
				},
				{ requireBrowseVisibility: true },
			),
		).toBe(false);
	});
});

function photo(id: string, year: string[], place: string[], subject: string[]) {
	return {
		id,
		taxonomy: { year, place, subject },
		browse: { year: true, place: true, subject: true },
	};
}
