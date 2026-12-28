export const GALLERY_DENSITIES = [
	{ label: 'Small', edgeScale: 0.8, maxLandscapeItems: 7, maxPortraitItems: 10 },
	{ label: 'Medium', edgeScale: 1, maxLandscapeItems: 5, maxPortraitItems: 8 },
	{ label: 'Large', edgeScale: 1.2, maxLandscapeItems: 5, maxPortraitItems: 8 },
] as const;

export type GalleryDensity = 0 | 1 | 2;
export const DEFAULT_GALLERY_DENSITY: GalleryDensity = 1;
export const GALLERY_DENSITY_KEY = 'gallery-photo-density';

/** Relative to the selected density's global target area, not to the current collection. */
export const GALLERY_PREFERRED_AREA = { lower: 0.75, upper: 1.25 } as const;

export function parseGalleryDensity(value: string | null): GalleryDensity {
	if (value === '0') return 0;
	if (value === '2') return 2;
	return DEFAULT_GALLERY_DENSITY;
}
