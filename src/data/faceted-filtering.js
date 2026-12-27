export const taxonomyDimensions = ['year', 'place', 'subject'];

export function taxonomyValues(photo, dimension) {
	const values = photo?.taxonomy?.[dimension];
	return Array.isArray(values) ? values : [];
}

export function matchesTaxonomyFilter(photo, dimension, filter) {
	if (!filter || filter.operator === 'any') return true;
	const values = taxonomyValues(photo, dimension);
	if (filter.operator === 'missing') return values.length === 0;
	if (filter.operator === 'equals') return values.includes(filter.value);
	if (filter.operator === 'not-equals') return !values.includes(filter.value);
	return true;
}

export function matchesTaxonomyFilters(photo, filters = {}, options = {}) {
	const { excludeDimension, requireBrowseVisibility = false } = options;
	return taxonomyDimensions.every((dimension) => {
		if (dimension === excludeDimension) return true;
		const filter = filters[dimension];
		if (!filter || filter.operator === 'any') return true;
		if (requireBrowseVisibility && photo?.browse?.[dimension] !== true) return false;
		return matchesTaxonomyFilter(photo, dimension, filter);
	});
}

export function availableFacetValues(photos, filters, dimension, options = {}) {
	const {
		requireBrowseVisibility = false,
		requireTargetBrowseVisibility = requireBrowseVisibility,
		additionalMatcher = () => true,
	} = options;
	const values = new Set();
	for (const photo of photos) {
		if (
			!matchesTaxonomyFilters(photo, filters, {
				excludeDimension: dimension,
				requireBrowseVisibility,
			}) ||
			(requireTargetBrowseVisibility && photo?.browse?.[dimension] !== true) ||
			!additionalMatcher(photo)
		) {
			continue;
		}
		for (const value of taxonomyValues(photo, dimension)) values.add(value);
	}
	return [...values];
}

export function hasMissingFacetValue(photos, filters, dimension, options = {}) {
	const { requireBrowseVisibility = false, additionalMatcher = () => true } = options;
	return photos.some(
		(photo) =>
			matchesTaxonomyFilters(photo, filters, {
				excludeDimension: dimension,
				requireBrowseVisibility,
			}) &&
			additionalMatcher(photo) &&
			taxonomyValues(photo, dimension).length === 0,
	);
}

export function hasExcludedFacetValue(photos, filters, dimension, value, options = {}) {
	const { requireBrowseVisibility = false, additionalMatcher = () => true } = options;
	return photos.some(
		(photo) =>
			matchesTaxonomyFilters(photo, filters, {
				excludeDimension: dimension,
				requireBrowseVisibility,
			}) &&
			additionalMatcher(photo) &&
			!taxonomyValues(photo, dimension).includes(value),
	);
}
