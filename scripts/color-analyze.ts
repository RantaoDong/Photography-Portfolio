import path from 'node:path';
import { promises as fs } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { analyzePhoto, defaultColorAnalysisSettings } from '../src/color/color-analysis.ts';
import type { PhotoColorFeatureFile, PhotoColorFeatures } from '../src/color/color-types.ts';
import { libraryPaths, readGallerySnapshot, resolvePhotoPath } from './photo-library.ts';
import { optimizedAfter } from './photo-optimize.ts';
import {
	fingerprint,
	readJson,
	reportFailure,
	writeJsonAtomic,
	type ProcessingReport,
} from './photo-processing-state.ts';

const schemaVersion = 1;
// Bump whenever feature extraction changes, including changes in its dependencies.
const analysisVersion = '1.2.0';
const outputFile = path.join(
	libraryPaths.repositoryRoot,
	'src',
	'generated',
	'photo-color-features.json',
);
type IncrementalFeatures = PhotoColorFeatureFile & { fingerprints?: Record<string, string> };

export async function generateColorFeatures(
	destination = outputFile,
	{
		force,
		paths = libraryPaths,
		changed = new Set<string>(),
	}: {
		force?: boolean;
		paths?: typeof libraryPaths;
		changed?: Set<string>;
	} = {},
) {
	const { gallery } = await readGallerySnapshot(paths.metadataFile);
	const previous = await readJson<IncrementalFeatures>(destination);
	const legacyTimestamp =
		previous && previous.fingerprints === undefined
			? (await fs.stat(destination)).mtimeMs
			: undefined;
	const compatible =
		previous?.schemaVersion === schemaVersion &&
		previous.analysisVersion === analysisVersion &&
		isDeepStrictEqual(previous.analysis, defaultColorAnalysisSettings);
	const report: ProcessingReport = { processed: 0, skipped: 0, failures: [] };
	const entries: Array<{ id: string; hash: string; features: PhotoColorFeatures } | undefined> =
		new Array(gallery.photos.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(4, gallery.photos.length) }, async () => {
			while (next < gallery.photos.length) {
				const index = next++;
				const photo = gallery.photos[index];
				try {
					const file = resolvePhotoPath(photo.file, paths.photosDirectory);
					const hash = await fingerprint(file);
					const old = compatible ? previous?.photos?.[photo.id] : undefined;
					const legacy = legacyTimestamp !== undefined;
					const reuse =
						!force &&
						validFeatures(old) &&
						(legacy
							? !changed.has(photo.id) &&
								!(await optimizedAfter(paths, photo.id, hash, legacyTimestamp))
							: previous?.fingerprints?.[photo.id] === hash);
					const features = reuse ? old : await analyzePhoto(file);
					if (!reuse && (await fingerprint(file)) !== hash)
						throw new Error('Image changed during analysis. Retry preprocessing.');
					entries[index] = { id: photo.id, hash, features };
					if (reuse) report.skipped++;
					else report.processed++;
				} catch (error) {
					reportFailure(report, photo.id, error);
				}
			}
		}),
	);
	const photos = entries.filter((entry) => entry !== undefined);
	const generated: IncrementalFeatures = {
		schemaVersion,
		analysisVersion,
		analysis: { ...defaultColorAnalysisSettings },
		photos: Object.fromEntries(photos.map(({ id, features }) => [id, features])),
		fingerprints: Object.fromEntries(photos.map(({ id, hash }) => [id, hash])),
	};
	if (!isDeepStrictEqual(previous, generated)) await writeJsonAtomic(destination, generated);
	return report;
}

function validFeatures(features: PhotoColorFeatures | undefined): features is PhotoColorFeatures {
	const vector = (value: unknown, length: number) =>
		Array.isArray(value) && value.length === length && value.every(Number.isFinite);
	const palette = (value: unknown): boolean =>
		Array.isArray(value) &&
		value.every(
			(color) =>
				color && vector(color.lab, 3) && vector(color.rgb, 3) && Number.isFinite(color.proportion),
		);
	return Boolean(
		features &&
			vector(features.averageLab, 3) &&
			palette(features.dominantColors) &&
			vector(features.hueHistogram, defaultColorAnalysisSettings.hueBinCount) &&
			[
				features.brightness,
				features.saturation,
				features.neutralProportion,
				features.colorDiversity,
				features.paletteConcentration,
				features.toneStrength,
				features.neutralStrength,
			].every(Number.isFinite) &&
			Array.isArray(features.spatialCells) &&
			features.spatialCells.every(
				(cell) =>
					cell && Number.isFinite(cell.x) && Number.isFinite(cell.y) && palette(cell.colors),
			),
	);
}

async function main() {
	const { values } = parseArgs({ options: { force: { type: 'boolean' } } });
	const report = await generateColorFeatures(undefined, { force: values.force });
	console.log(`Analyzed: ${report.processed}; skipped: ${report.skipped}`);
	for (const failure of report.failures) console.error(failure);
	if (report.failures.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}
