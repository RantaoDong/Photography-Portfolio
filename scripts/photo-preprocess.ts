import { generateColorFeatures } from './color-analyze.ts';
import { libraryPaths, readGalleryFile } from './photo-library.ts';
import { planOptimization } from './photo-optimize.ts';
import { reportFailure, type ProcessingReport } from './photo-processing-state.ts';

export async function preprocessPhotos({
	ids,
	paths = libraryPaths,
	destination,
	log,
}: {
	ids?: string[];
	paths?: typeof libraryPaths;
	destination?: string;
	log?: (message: string) => void;
} = {}) {
	const optimization: ProcessingReport = { processed: 0, skipped: 0, failures: [] };
	const analysis: ProcessingReport = { processed: 0, skipped: 0, failures: [] };
	const selected = ids && new Set(ids);
	let changed = new Set(ids);
	log?.('Checking JPEG optimization…');
	try {
		const gallery = await readGalleryFile(paths.metadataFile);
		const photos = selected ? gallery.photos.filter(({ id }) => selected.has(id)) : gallery.photos;
		const plan = await planOptimization(photos, { paths });
		Object.assign(optimization, await plan.run());
		changed = new Set([...changed, ...plan.changed]);
	} catch (error) {
		reportFailure(optimization, 'Optimization', error);
	}
	log?.(`Optimized: ${optimization.processed}; skipped: ${optimization.skipped}.`);
	log?.('Checking color analysis…');
	try {
		Object.assign(analysis, await generateColorFeatures(destination, { paths, changed }));
	} catch (error) {
		reportFailure(analysis, 'Color analysis', error);
	}
	log?.(`Analyzed: ${analysis.processed}; skipped: ${analysis.skipped}.`);
	const failures = [...optimization.failures, ...analysis.failures];
	for (const failure of failures) log?.(failure);
	return { optimization, analysis, failures };
}
