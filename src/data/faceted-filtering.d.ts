import type { BrowseDimensionId } from './galleryData';

export type TaxonomyOperator = 'any' | 'equals' | 'missing' | 'not-equals';
export interface TaxonomyFilter {
	operator: TaxonomyOperator;
	value?: string;
}
export type TaxonomyFilters = Partial<Record<BrowseDimensionId, TaxonomyFilter>>;
export interface FacetedPhoto {
	taxonomy?: Partial<Record<BrowseDimensionId, string[]>> & { subject_detail?: string[] };
	browse?: Partial<Record<BrowseDimensionId, boolean>>;
}
export interface MatchOptions {
	excludeDimension?: BrowseDimensionId;
	requireBrowseVisibility?: boolean;
}
export interface FacetOptions extends MatchOptions {
	requireTargetBrowseVisibility?: boolean;
	additionalMatcher?: (photo: FacetedPhoto) => boolean;
}

export const taxonomyDimensions: BrowseDimensionId[];
export function taxonomyValues(photo: FacetedPhoto, dimension: BrowseDimensionId): string[];
export function matchesTaxonomyFilter(
	photo: FacetedPhoto,
	dimension: BrowseDimensionId,
	filter?: TaxonomyFilter,
): boolean;
export function matchesTaxonomyFilters(
	photo: FacetedPhoto,
	filters?: TaxonomyFilters,
	options?: MatchOptions,
): boolean;
export function availableFacetValues<T extends FacetedPhoto>(
	photos: T[],
	filters: TaxonomyFilters,
	dimension: BrowseDimensionId,
	options?: Omit<FacetOptions, 'additionalMatcher'> & {
		additionalMatcher?: (photo: T) => boolean;
	},
): string[];
export function hasMissingFacetValue<T extends FacetedPhoto>(
	photos: T[],
	filters: TaxonomyFilters,
	dimension: BrowseDimensionId,
	options?: Omit<FacetOptions, 'additionalMatcher'> & {
		additionalMatcher?: (photo: T) => boolean;
	},
): boolean;
export function hasExcludedFacetValue<T extends FacetedPhoto>(
	photos: T[],
	filters: TaxonomyFilters,
	dimension: BrowseDimensionId,
	value: string,
	options?: Omit<FacetOptions, 'additionalMatcher'> & {
		additionalMatcher?: (photo: T) => boolean;
	},
): boolean;
