import { expect, it } from 'vitest';
import { browseDimensionIds, loadGallery } from '../galleryData.ts';
import { getPublicGalleryPaths, getPublicGalleryView, toCategorySlug } from '../imageStore.ts';

it('matches every real category and generated combined route against the saved catalog', async () => {
	const catalog = await loadGallery('src/gallery/gallery.yaml');
	const paths = new Set(await getPublicGalleryPaths());
	const routeCandidates = new Set(paths);
	for (const photo of catalog.photos) {
		for (const dimension of browseDimensionIds) {
			for (const tag of photo.taxonomy[dimension]) {
				routeCandidates.add(`${dimension}/${toCategorySlug(tag)}`);
			}
		}
		if (photo.taxonomy.subject.includes('Events')) {
			for (const event of photo.taxonomy.subject_detail ?? []) {
				routeCandidates.add(`subject/events/event/${toCategorySlug(event)}`);
			}
		}
	}

	for (const route of routeCandidates) {
		const parts = route.split('/');
		if (parts.length === 1 && route) continue;
		const conditions = new Map<string, string>();
		for (let i = 0; i + 1 < parts.length; i += 2) conditions.set(parts[i], parts[i + 1]);
		const expected = catalog.photos
			.filter((photo) => {
				if (photo.published === false) return false;
				if (!conditions.size) return photo.browse.all !== false;
				for (const dimension of browseDimensionIds) {
					const value = conditions.get(dimension);
					if (
						value &&
						(!photo.browse[dimension] ||
							!photo.taxonomy[dimension].some((tag) => toCategorySlug(tag) === value))
					)
						return false;
				}
				const event = conditions.get('event');
				return (
					!event ||
					(photo.taxonomy.subject_detail ?? []).some((tag) => toCategorySlug(tag) === event)
				);
			})
			.map(({ id }) => id)
			.sort();
		expect(paths.has(route), route).toBe(route === '' || expected.length > 0);
		if (!paths.has(route)) continue;
		const view = await getPublicGalleryView({
			year: conditions.get('year'),
			place: conditions.get('place'),
			subject: conditions.get('subject'),
			subjectDetail: conditions.get('event'),
		});
		expect(view.images.map(({ id }) => id).sort(), route).toEqual(expected);
	}
});
