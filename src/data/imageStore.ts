import path from 'path';
import {
	browseDimensionIds,
	type BrowseCategory,
	type BrowseDimensionId,
	type BrowseDimensionWithCategories,
	type GalleryData,
	type GalleryPhoto,
	type Image,
	type ImageModule,
	loadGallery,
} from './galleryData.ts';
import {
	availableFacetValues,
	matchesTaxonomyFilters,
	type TaxonomyFilters,
} from './faceted-filtering.js';

export class ImageStoreError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ImageStoreError';
	}
}

const imageModules = import.meta.glob(
	[
		'/src/gallery/photos/**/*.{jpg,jpeg,png,gif,webp,avif}',
		'/src/data/__tests__/gallery/**/*.{jpg,jpeg,png,gif,webp,avif}',
	],
	{ eager: true },
);

const defaultGalleryPath = 'src/gallery/gallery.yaml';

export interface GetImagesOptions {
	galleryPath?: string;
	dimension?: BrowseDimensionId;
	category?: string;
	subjectDetail?: string;
	filters?: Partial<Record<BrowseDimensionId, string>>;
	featuredOnly?: boolean;
}

export type PublicGalleryRouteFilters = Partial<Record<BrowseDimensionId, string>> & {
	subjectDetail?: string;
};

export type PublicGalleryFilters = Partial<Record<BrowseDimensionId, string>> & {
	subjectDetail?: string;
};

export interface PublicGalleryView {
	filters: PublicGalleryFilters;
	browseDimensions: BrowseDimensionWithCategories[];
	subjectDetailCategories: BrowseCategory[];
	images: Image[];
}

export const getImages = async (options: GetImagesOptions = {}): Promise<Image[]> => {
	const { galleryPath = defaultGalleryPath } = options;
	try {
		let photos = (await loadGalleryData(galleryPath)).photos;
		photos = filterPhotos(photos, options);
		photos = sortPhotos(photos, options);
		return processImages(photos, galleryPath);
	} catch (error) {
		throw new ImageStoreError(
			`Failed to load images from ${galleryPath}: ${getErrorMsgFrom(error)}`,
		);
	}
};

export const getPublicGalleryView = async (
	routeFilters: PublicGalleryRouteFilters = {},
	galleryPath: string = defaultGalleryPath,
): Promise<PublicGalleryView> => {
	const gallery = await loadGalleryData(galleryPath);
	const publicPhotos = gallery.photos.filter((photo) => photo.published !== false);
	const globalDimensions = deriveBrowseDimensions(gallery, publicPhotos);
	const filters = resolvePublicFilters(routeFilters, globalDimensions, publicPhotos);
	const taxonomyFilters = toTaxonomyFilters(filters);
	const activeSubjectDetail = filters.subjectDetail;

	const browseDimensions = globalDimensions.map((dimension) => {
		const names = availableFacetValues(publicPhotos, taxonomyFilters, dimension.id, {
			requireBrowseVisibility: true,
			requireTargetBrowseVisibility: true,
			additionalMatcher: (photo) =>
				dimension.id === 'subject' || !activeSubjectDetail
					? true
					: (photo.taxonomy.subject_detail ?? []).includes(activeSubjectDetail),
		});
		return {
			...dimension,
			categories: names
				.map((name) => ({ id: toCategorySlug(name), name }))
				.sort((a, b) => sortCategories(dimension.id, a.name, b.name)),
		};
	});

	const subjectDetailCategories =
		filters.subject === 'Events'
			? deriveSubjectDetailCategories(
					publicPhotos.filter(
						(photo) =>
							matchesTaxonomyFilters(photo, taxonomyFilters, {
								requireBrowseVisibility: true,
							}) && photo.browse.subject,
					),
				)
			: [];

	let matchingPhotos = publicPhotos;
	const hasActiveFilters = browseDimensionIds.some((dimension) => filters[dimension]);
	if (hasActiveFilters) {
		matchingPhotos = matchingPhotos.filter((photo) =>
			matchesTaxonomyFilters(photo, taxonomyFilters, { requireBrowseVisibility: true }),
		);
		if (activeSubjectDetail) {
			matchingPhotos = matchingPhotos.filter((photo) =>
				(photo.taxonomy.subject_detail ?? []).includes(activeSubjectDetail),
			);
		}
	} else {
		matchingPhotos = matchingPhotos.filter((photo) => photo.browse.all !== false);
	}

	return {
		filters,
		browseDimensions,
		subjectDetailCategories,
		images: processImages(sortPhotosByYearDescending(matchingPhotos), galleryPath),
	};
};

export const getPublicGalleryPaths = async (
	galleryPath: string = defaultGalleryPath,
): Promise<string[]> => {
	const gallery = await loadGalleryData(galleryPath);
	const paths = new Set<string>(['', ...browseDimensionIds]);
	for (const photo of gallery.photos) {
		if (photo.published === false) continue;
		const choices = browseDimensionIds.map((dimension) => ({
			dimension,
			values: photo.browse[dimension] ? photo.taxonomy[dimension] : [],
		}));
		const combinations: Array<Partial<Record<BrowseDimensionId, string>>> = [];
		collectFilterCombinations(choices, 0, {}, combinations);
		for (const filters of combinations) {
			if (!browseDimensionIds.some((dimension) => filters[dimension])) continue;
			paths.add(publicGalleryPath(filters));
			if (filters.subject === 'Events') {
				for (const detail of photo.taxonomy.subject_detail ?? []) {
					paths.add(publicGalleryPath({ ...filters, subjectDetail: detail }));
				}
			}
		}
	}
	return [...paths];
};

export const getBrowseDimensions = async (
	galleryPath: string = defaultGalleryPath,
): Promise<BrowseDimensionWithCategories[]> => {
	const gallery = await loadGalleryData(galleryPath);
	return deriveBrowseDimensions(
		gallery,
		gallery.photos.filter((photo) => photo.published !== false),
	);
};

export const getSubjectDetailCategories = async (
	parentSubject: string,
	galleryPath: string = defaultGalleryPath,
): Promise<BrowseCategory[]> => {
	const gallery = await loadGalleryData(galleryPath);
	const names = new Set<string>();
	for (const photo of gallery.photos) {
		if (photo.published === false || !photo.browse.subject) continue;
		if (!photo.taxonomy.subject.includes(parentSubject)) continue;
		for (const value of photo.taxonomy.subject_detail ?? []) names.add(value);
	}
	return toSubjectDetailCategories(names);
};

export const isBrowseDimensionId = (value: string): value is BrowseDimensionId =>
	(browseDimensionIds as readonly string[]).includes(value);

export const toCategorySlug = (value: string): string =>
	value
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');

const loadGalleryData = async (galleryPath: string): Promise<GalleryData> => {
	try {
		const gallery = await loadGallery(galleryPath);
		validateGalleryData(gallery);
		return gallery;
	} catch (error) {
		throw new ImageStoreError(
			`Failed to load gallery data from ${galleryPath}: ${getErrorMsgFrom(error)}`,
		);
	}
};

function filterPhotos(photos: GalleryPhoto[], options: GetImagesOptions) {
	const { dimension, category, subjectDetail, filters, featuredOnly } = options;
	let result = photos;
	result = result.filter((photo) => photo.published !== false);

	if (featuredOnly) result = result.filter((photo) => photo.featured);
	else if (filters && browseDimensionIds.some((item) => filters[item])) {
		const taxonomyFilters = toTaxonomyFilters(filters);
		result = result.filter((photo) =>
			matchesTaxonomyFilters(photo, taxonomyFilters, { requireBrowseVisibility: true }),
		);
	} else if (!dimension) result = result.filter((photo) => photo.browse.all !== false);

	if (category && !dimension) {
		throw new ImageStoreError('A dimension is required for category filtering');
	}
	if (subjectDetail && (dimension !== 'subject' || !category)) {
		if (!filters?.subject) {
			throw new ImageStoreError('A subject category is required for subject detail filtering');
		}
	}

	if (dimension) {
		result = result.filter((photo) => photo.browse[dimension]);
		if (category) {
			result = result.filter((photo) =>
				photo.taxonomy[dimension].some((value) => toCategorySlug(value) === category),
			);
		}
		if (subjectDetail) {
			result = result.filter((photo) =>
				(photo.taxonomy.subject_detail ?? []).some(
					(value) => toCategorySlug(value) === subjectDetail,
				),
			);
		}
	}
	if (filters && subjectDetail) {
		result = result.filter((photo) =>
			(photo.taxonomy.subject_detail ?? []).some(
				(value) => value === subjectDetail || toCategorySlug(value) === subjectDetail,
			),
		);
	}

	return result;
}

function sortPhotos(photos: GalleryPhoto[], options: GetImagesOptions) {
	return options.featuredOnly ? sortFeaturedPhotos(photos) : sortPhotosByYearDescending(photos);
}

export function sortPhotosByYearDescending(photos: GalleryPhoto[]) {
	return photos
		.map((photo, index) => ({ photo, index, year: validYear(photo) }))
		.sort((a, b) => {
			if (a.year === null && b.year !== null) return 1;
			if (a.year !== null && b.year === null) return -1;
			if (a.year !== b.year) return (b.year ?? 0) - (a.year ?? 0);
			return a.index - b.index;
		})
		.map(({ photo }) => photo);
}

export function sortFeaturedPhotos(photos: GalleryPhoto[]) {
	return photos
		.map((photo, index) => ({ photo, index }))
		.sort((a, b) => {
			const orderA = validFeaturedOrder(a.photo.featured_order);
			const orderB = validFeaturedOrder(b.photo.featured_order);
			if (orderA === null && orderB !== null) return 1;
			if (orderA !== null && orderB === null) return -1;
			if (orderA !== orderB) return (orderA ?? 0) - (orderB ?? 0);
			return a.index - b.index;
		})
		.map(({ photo }) => photo);
}

function validYear(photo: GalleryPhoto) {
	const value = photo.taxonomy.year[0];
	return /^\d{4}$/.test(value ?? '') ? Number(value) : null;
}

function validFeaturedOrder(value: number | undefined) {
	return Number.isInteger(value) && Number(value) > 0 ? Number(value) : null;
}

function deriveBrowseDimensions(
	gallery: GalleryData,
	photos: GalleryPhoto[],
): BrowseDimensionWithCategories[] {
	return gallery.browseDimensions.map((dimension) => {
		const names = new Set<string>();
		for (const photo of photos) {
			if (!photo.browse[dimension.id]) continue;
			for (const value of photo.taxonomy[dimension.id]) names.add(value);
		}
		return {
			...dimension,
			categories: [...names]
				.map((name) => ({ id: toCategorySlug(name), name }))
				.sort((a, b) => sortCategories(dimension.id, a.name, b.name)),
		};
	});
}

function resolvePublicFilters(
	routeFilters: PublicGalleryRouteFilters,
	dimensions: BrowseDimensionWithCategories[],
	publicPhotos: GalleryPhoto[],
): PublicGalleryFilters {
	const filters: PublicGalleryFilters = {};
	for (const dimension of dimensions) {
		const requested = routeFilters[dimension.id];
		if (!requested) continue;
		const category = dimension.categories.find(
			(item) => item.id === requested || item.name === requested,
		);
		if (category) filters[dimension.id] = category.name;
	}
	if (filters.subject === 'Events' && routeFilters.subjectDetail) {
		const detail = deriveSubjectDetailCategories(
			publicPhotos.filter(
				(photo) => photo.browse.subject && photo.taxonomy.subject.includes('Events'),
			),
		).find(
			(item) => item.id === routeFilters.subjectDetail || item.name === routeFilters.subjectDetail,
		);
		if (detail) filters.subjectDetail = detail.name;
	}
	return filters;
}

function toTaxonomyFilters(filters: Partial<Record<BrowseDimensionId, string>>): TaxonomyFilters {
	return Object.fromEntries(
		browseDimensionIds
			.filter((dimension) => Boolean(filters[dimension]))
			.map((dimension) => [dimension, { operator: 'equals', value: filters[dimension] }]),
	) as TaxonomyFilters;
}

function deriveSubjectDetailCategories(photos: GalleryPhoto[]): BrowseCategory[] {
	const names = new Set<string>();
	for (const photo of photos) {
		for (const value of photo.taxonomy.subject_detail ?? []) names.add(value);
	}
	return toSubjectDetailCategories(names);
}

function toSubjectDetailCategories(names: Iterable<string>): BrowseCategory[] {
	return [...names]
		.map((name) => ({ id: toCategorySlug(name), name }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

function collectFilterCombinations(
	choices: Array<{ dimension: BrowseDimensionId; values: string[] }>,
	index: number,
	current: Partial<Record<BrowseDimensionId, string>>,
	result: Array<Partial<Record<BrowseDimensionId, string>>>,
) {
	if (index >= choices.length) {
		result.push({ ...current });
		return;
	}
	const choice = choices[index];
	collectFilterCombinations(choices, index + 1, current, result);
	for (const value of choice.values) {
		current[choice.dimension] = value;
		collectFilterCombinations(choices, index + 1, current, result);
	}
	delete current[choice.dimension];
}

function publicGalleryPath(filters: PublicGalleryFilters) {
	const segments: string[] = [];
	for (const dimension of browseDimensionIds) {
		const value = filters[dimension];
		if (value) segments.push(dimension, toCategorySlug(value));
	}
	if (filters.subject === 'Events' && filters.subjectDetail) {
		segments.push('event', toCategorySlug(filters.subjectDetail));
	}
	return segments.join('/');
}

function validateGalleryData(gallery: GalleryData) {
	if (!gallery || !Array.isArray(gallery.browseDimensions) || !Array.isArray(gallery.photos)) {
		throw new ImageStoreError('Gallery must contain browseDimensions and photos arrays');
	}

	const dimensionIds = gallery.browseDimensions.map((dimension) => dimension.id);
	if (new Set(dimensionIds).size !== dimensionIds.length) {
		throw new ImageStoreError('Browse dimension IDs must be unique');
	}
	for (const dimensionId of dimensionIds) {
		if (!isBrowseDimensionId(dimensionId)) {
			throw new ImageStoreError(`Unsupported browse dimension: ${dimensionId}`);
		}
	}
	for (const requiredId of browseDimensionIds) {
		if (!dimensionIds.includes(requiredId)) {
			throw new ImageStoreError(`Missing browse dimension: ${requiredId}`);
		}
	}

	const photoIds = new Set<string>();
	const files = new Set<string>();
	const featuredOrders = new Set<number>();
	for (const photo of gallery.photos) {
		if (!photo.id || photoIds.has(photo.id)) {
			throw new ImageStoreError(`Photo ID must be present and unique: ${photo.id || 'missing'}`);
		}
		photoIds.add(photo.id);

		if (!photo.file || files.has(photo.file)) {
			throw new ImageStoreError(
				`Photo file must be present and unique: ${photo.file || 'missing'}`,
			);
		}
		files.add(photo.file);

		if (photo.title !== undefined && typeof photo.title !== 'string')
			throw new ImageStoreError(`Photo ${photo.id} title must be a string`);
		if (photo.description !== undefined && typeof photo.description !== 'string')
			throw new ImageStoreError(`Photo ${photo.id} description must be a string`);
		for (const dimensionId of browseDimensionIds) {
			if (!Array.isArray(photo.taxonomy?.[dimensionId])) {
				throw new ImageStoreError(`Photo ${photo.id} is missing taxonomy.${dimensionId}`);
			}
			if (typeof photo.browse?.[dimensionId] !== 'boolean') {
				throw new ImageStoreError(`Photo ${photo.id} is missing browse.${dimensionId}`);
			}
			if (photo.browse[dimensionId] && photo.taxonomy[dimensionId].length === 0) {
				throw new ImageStoreError(
					`Photo ${photo.id} cannot browse by ${dimensionId} without a taxonomy value`,
				);
			}
		}
		if (
			photo.taxonomy.subject_detail !== undefined &&
			!Array.isArray(photo.taxonomy.subject_detail)
		) {
			throw new ImageStoreError(`Photo ${photo.id} taxonomy.subject_detail must be an array`);
		}
		for (const value of photo.taxonomy.subject_detail ?? []) {
			if (typeof value !== 'string' || !value.trim()) {
				throw new ImageStoreError(
					`Photo ${photo.id} taxonomy.subject_detail values must be non-empty strings`,
				);
			}
		}
		if (photo.browse.all !== undefined && typeof photo.browse.all !== 'boolean') {
			throw new ImageStoreError(`Photo ${photo.id} browse.all must be a boolean`);
		}

		if (typeof photo.featured !== 'boolean') {
			throw new ImageStoreError(`Photo ${photo.id} must declare featured as a boolean`);
		}
		if (photo.featured_order !== undefined) {
			if (!photo.featured || !Number.isInteger(photo.featured_order) || photo.featured_order < 1) {
				throw new ImageStoreError(
					`Photo ${photo.id} featured_order must be a positive integer on a featured photo`,
				);
			}
			if (featuredOrders.has(photo.featured_order)) {
				throw new ImageStoreError(`Duplicate featured_order: ${photo.featured_order}`);
			}
			featuredOrders.add(photo.featured_order);
		}
		if (photo.published !== undefined && typeof photo.published !== 'boolean') {
			throw new ImageStoreError(`Photo ${photo.id} published must be a boolean`);
		}
	}

	validateCategorySlugs(gallery);
}

function validateCategorySlugs(gallery: GalleryData) {
	for (const dimensionId of browseDimensionIds) {
		const slugs = new Map<string, string>();
		for (const photo of gallery.photos) {
			if (!photo.browse[dimensionId]) continue;
			for (const value of photo.taxonomy[dimensionId]) {
				const slug = toCategorySlug(value);
				if (!slug)
					throw new ImageStoreError(`Invalid empty ${dimensionId} category on ${photo.id}`);
				const existing = slugs.get(slug);
				if (existing && existing !== value) {
					throw new ImageStoreError(
						`${dimensionId} categories "${existing}" and "${value}" share the slug "${slug}"`,
					);
				}
				slugs.set(slug, value);
			}
		}
	}

	const detailSlugsBySubject = new Map<string, Map<string, string>>();
	for (const photo of gallery.photos) {
		if (!photo.browse.subject) continue;
		for (const subject of photo.taxonomy.subject) {
			let slugs = detailSlugsBySubject.get(subject);
			if (!slugs) {
				slugs = new Map<string, string>();
				detailSlugsBySubject.set(subject, slugs);
			}
			for (const value of photo.taxonomy.subject_detail ?? []) {
				const slug = toCategorySlug(value);
				if (!slug) throw new ImageStoreError(`Invalid empty subject detail on ${photo.id}`);
				const existing = slugs.get(slug);
				if (existing && existing !== value) {
					throw new ImageStoreError(
						`Subject details "${existing}" and "${value}" under "${subject}" share the slug "${slug}"`,
					);
				}
				slugs.set(slug, value);
			}
		}
	}
}

function processImages(photos: GalleryPhoto[], galleryPath: string): Image[] {
	return photos.reduce<Image[]>((images, photo) => {
		const normalizedFile = photo.file.replaceAll('\\', '/');
		const imagePath = path.posix.join('/', path.parse(galleryPath).dir, normalizedFile);
		const imageModule = imageModules[imagePath] as ImageModule | undefined;

		if (!imageModule) {
			console.warn(`[WARN] Image not found: ${imagePath}`);
			return images;
		}

		images.push({
			id: photo.id,
			src: imageModule.default,
			title: photo.title,
			description: photo.description,
			taxonomy: photo.taxonomy,
		});
		return images;
	}, []);
}

function sortCategories(dimension: BrowseDimensionId, a: string, b: string) {
	if (dimension === 'year') return b.localeCompare(a, undefined, { numeric: true });
	return a.localeCompare(b);
}

function getErrorMsgFrom(error: unknown) {
	return error instanceof Error ? error.message : 'Unknown error';
}
