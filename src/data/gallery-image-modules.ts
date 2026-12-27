// Local development and tests use the filesystem glob. The production build
// replaces this module with imports for public photographs only.
export default import.meta.glob(
	[
		'/src/gallery/photos/**/*.{jpg,jpeg,png,gif,webp,avif}',
		'/src/data/__tests__/gallery/**/*.{jpg,jpeg,png,gif,webp,avif}',
	],
	{ eager: true },
);
