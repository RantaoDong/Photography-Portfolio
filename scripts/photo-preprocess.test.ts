import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';
import { defaultBrowseDimensions, type GalleryPhoto } from '../src/data/galleryData.ts';
import { generateColorFeatures } from './color-analyze.ts';
import { commitImport, readGalleryFile, writeGalleryFileAtomic } from './photo-library.ts';
import { planOptimization } from './photo-optimize.ts';
import { preprocessPhotos } from './photo-preprocess.ts';

let root: string | undefined;
afterEach(async () => {
	if (root) await fs.rm(root, { recursive: true, force: true });
});

it('imports, reuses, repairs, and rebuilds JPEGs and color data by content', async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-preprocess-'));
	const paths = {
		repositoryRoot: root,
		galleryDirectory: root,
		incomingDirectory: root,
		photosDirectory: path.join(root, 'photos'),
		metadataFile: path.join(root, 'gallery.yaml'),
	};
	const destination = path.join(root, 'color.json');
	await writeGalleryFileAtomic(
		{ browseDimensions: defaultBrowseDimensions, photos: [] },
		paths.metadataFile,
	);
	const image = (file: string, background: string) =>
		sharp({ create: { width: 2700, height: 40, channels: 3, background } })
			.jpeg()
			.toFile(file);
	const plan = (id: string, published: boolean) => {
		const fileName = `${id}.jpg`;
		const photo: GalleryPhoto = {
			id,
			file: `photos/${fileName}`,
			taxonomy: { year: [], place: [], subject: [] },
			browse: { year: false, place: false, subject: false },
			featured: false,
			published,
		};
		return { id, fileName, photo, source: path.join(paths.incomingDirectory, fileName) };
	};
	const run = (ids?: string[]) => preprocessPhotos({ ids, paths, destination });
	const read = async () => JSON.parse(await fs.readFile(destination, 'utf8'));
	const first = plan('photo-0001', false);
	await image(first.source, 'red');
	await commitImport([first], await readGalleryFile(paths.metadataFile), paths);
	expect(await run([first.id])).toMatchObject({
		optimization: { processed: 1 },
		analysis: { processed: 1 },
		failures: [],
	});

	const second = plan('photo-0002', true);
	const third = plan('photo-0003', true);
	await image(second.source, 'blue');
	await fs.writeFile(third.source, 'invalid jpeg');
	await commitImport([second, third], await readGalleryFile(paths.metadataFile), paths);
	const incomplete = await run([second.id, third.id]);
	expect(incomplete.failures).toHaveLength(2);
	expect(incomplete.analysis).toMatchObject({ processed: 1, skipped: 1 });
	await image(path.join(paths.photosDirectory, third.fileName), 'green');
	expect(await run()).toMatchObject({ analysis: { processed: 1, skipped: 2 }, failures: [] });
	expect((await readGalleryFile(paths.metadataFile)).photos).toHaveLength(3);

	const before = await fs.readFile(destination, 'utf8');
	expect(await run()).toMatchObject({
		optimization: { processed: 0, skipped: 3 },
		analysis: { processed: 0, skipped: 3 },
	});
	expect(await fs.readFile(destination, 'utf8')).toBe(before);
	const gallery = await readGalleryFile(paths.metadataFile);
	gallery.photos[0].taxonomy.year = ['2026'];
	await writeGalleryFileAtomic(gallery, paths.metadataFile);
	expect(await run()).toMatchObject({ analysis: { processed: 0, skipped: 3 } });

	const legacy = await read();
	delete legacy.fingerprints;
	await fs.writeFile(destination, JSON.stringify(legacy));
	expect(await generateColorFeatures(destination, { paths })).toMatchObject({
		processed: 0,
		skipped: 3,
	});
	expect((await read()).photos).toEqual(legacy.photos);

	const firstPath = path.join(paths.photosDirectory, first.fileName);
	await fs.rm(firstPath);
	expect(await run()).toMatchObject({
		optimization: { processed: 1 },
		analysis: { processed: 0 },
		failures: [],
	});
	expect((await sharp(firstPath).metadata()).width).toBe(2560);
	await image(firstPath, 'yellow');
	const missing = await read();
	delete missing.photos[second.id];
	await fs.writeFile(destination, JSON.stringify(missing));
	expect(await run()).toMatchObject({
		optimization: { processed: 1 },
		analysis: { processed: 2, skipped: 1 },
	});
	const rebuild = await planOptimization(gallery.photos, { paths, maxEdge: 800 });
	expect(await rebuild.run()).toMatchObject({ processed: 3, failures: [] });
	expect((await sharp(firstPath).metadata()).width).toBe(800);
	const forced = await planOptimization(gallery.photos, { paths, maxEdge: 800, force: true });
	expect(await forced.run()).toMatchObject({ processed: 3, failures: [] });
	const invalid = await read();
	invalid.photos[third.id].averageLab = [];
	await fs.writeFile(destination, JSON.stringify(invalid));
	expect(await generateColorFeatures(destination, { paths })).toMatchObject({
		processed: 3,
		skipped: 0,
	});
	expect(await generateColorFeatures(destination, { paths, force: true })).toMatchObject({
		processed: 3,
		skipped: 0,
	});
});
