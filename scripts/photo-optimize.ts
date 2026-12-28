import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import type { GalleryPhoto } from '../src/data/galleryData.ts';
import { libraryPaths, readGalleryFile, resolvePhotoPath } from './photo-library.ts';
import {
	fingerprint,
	fingerprintIfPresent,
	readJson,
	reportFailure,
	writeJsonAtomic,
	type ProcessingReport,
} from './photo-processing-state.ts';

const DEFAULT_MAX_EDGE = 2560;
const DEFAULT_QUALITY = 84;
// Bump when encoding, orientation handling, or output policy changes.
const optimizationVersion = 1;

interface OptimizationRecord {
	source: string;
	output: string;
	previousOutput?: string;
	settings: string;
}

interface OptimizationOptions {
	maxEdge?: number;
	quality?: number;
	force?: boolean;
	paths?: typeof libraryPaths;
}

export function optimizationRecordPath(paths: typeof libraryPaths, id: string) {
	const key = createHash('sha256').update(id).digest('hex');
	return path.join(paths.repositoryRoot, '.photo-processing', 'optimization', `${key}.json`);
}

export async function optimizedAfter(
	paths: typeof libraryPaths,
	id: string,
	hash: string,
	timestamp: number,
) {
	const file = optimizationRecordPath(paths, id);
	const record = await readJson<OptimizationRecord>(file);
	return (
		record?.output === hash && record.source !== hash && (await fs.stat(file)).mtimeMs > timestamp
	);
}

export async function planOptimization(
	photos: GalleryPhoto[],
	{
		maxEdge = DEFAULT_MAX_EDGE,
		quality = DEFAULT_QUALITY,
		force,
		paths = libraryPaths,
	}: OptimizationOptions = {},
) {
	const settings = JSON.stringify([optimizationVersion, maxEdge, quality]);
	const cache = path.join(paths.repositoryRoot, '.photo-processing');
	const report: ProcessingReport = { processed: 0, skipped: 0, failures: [] };
	const changed = new Set<string>();
	const jobs: Array<{ id: string; run: () => Promise<boolean> }> = [];
	for (const photo of photos) {
		if (!/\.jpe?g$/i.test(photo.file)) continue;
		try {
			const file = resolvePhotoPath(photo.file, paths.photosDirectory);
			const recordFile = optimizationRecordPath(paths, photo.id);
			const record = await readJson<OptimizationRecord>(recordFile);
			const current = await fingerprintIfPresent(file);
			if (!force && current && current === record?.output && record.settings === settings) {
				report.skipped++;
				continue;
			}

			const knownSource =
				(!current || current === record?.output || current === record?.previousOutput) &&
				/^[a-f0-9]{64}$/.test(record?.source ?? '')
					? record?.source
					: undefined;
			const sourceHash = knownSource ?? current;
			if (!sourceHash)
				throw new Error('Registered JPEG is missing and no cached original is available.');
			const original = path.join(cache, 'originals', `${sourceHash}.jpg`);
			let source = file;
			if (knownSource && (await fingerprintIfPresent(original)) === knownSource) {
				source = original;
			} else if (!current) {
				throw new Error('Registered JPEG and its cached original are unavailable.');
			}
			const effectiveSourceHash = source === original ? sourceHash : current!;
			const metadata = await sharp(source).metadata();
			if (!metadata.width || !metadata.height) throw new Error('Could not read JPEG dimensions.');
			// Existing web-sized JPEGs can establish their baseline without recompression.
			const encode =
				force ||
				Math.max(metadata.width, metadata.height) > maxEdge ||
				Boolean(record && record.settings !== settings);
			const needsWrite = encode || source !== file;
			jobs.push({
				id: photo.id,
				run: async () => {
					const save = async (output: string) => {
						if ((await fingerprintIfPresent(file)) !== current)
							throw new Error('Registered JPEG changed during optimization. Retry preprocessing.');
						await writeJsonAtomic(recordFile, {
							source: effectiveSourceHash,
							output,
							previousOutput: current !== output ? current : undefined,
							settings,
						});
					};
					if (!needsWrite) {
						await save(effectiveSourceHash);
						return false;
					}
					if (source === file) {
						const backup = path.join(cache, 'originals', `${effectiveSourceHash}.jpg`);
						await fs.mkdir(path.dirname(backup), { recursive: true });
						if ((await fingerprintIfPresent(backup)) !== effectiveSourceHash) {
							await fs.copyFile(file, backup);
							if ((await fingerprint(backup)) !== effectiveSourceHash)
								throw new Error(
									'Source JPEG changed while retaining its original. Retry preprocessing.',
								);
						}
					}
					let outputHash = current;
					await optimizeJpegFile(file, maxEdge, quality, source, encode, async (output) => {
						await save(output);
						outputHash = output;
					});
					if (outputHash !== current) {
						changed.add(photo.id);
						await writeJsonAtomic(recordFile, {
							source: effectiveSourceHash,
							output: outputHash,
							settings,
						});
					}
					return true;
				},
			});
		} catch (error) {
			reportFailure(report, photo.id, error);
		}
	}
	return {
		report,
		changed,
		count: jobs.length,
		async run() {
			for (const job of jobs) {
				try {
					if (await job.run()) report.processed++;
					else report.skipped++;
				} catch (error) {
					reportFailure(report, job.id, error);
				}
			}
			return report;
		},
	};
}

export async function optimizeJpegFile(
	file: string,
	maxEdge = DEFAULT_MAX_EDGE,
	quality = DEFAULT_QUALITY,
	source = file,
	encode = true,
	save?: (output: string) => Promise<void>,
) {
	const temporary = path.join(
		path.dirname(file),
		`.${path.basename(file)}.optimize-${randomUUID()}.tmp`,
	);
	try {
		const before = await fs.stat(source);
		if (encode) {
			await sharp(source)
				.rotate()
				.resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
				.jpeg({ quality, progressive: true, chromaSubsampling: '4:2:0' })
				.keepMetadata()
				.toFile(temporary);
			const output = await sharp(temporary).metadata();
			if (!output.width || !output.height || Math.max(output.width, output.height) > maxEdge)
				throw new Error(`Optimized image failed dimension validation: ${file}`);
		}
		const sourceMetadata = await sharp(source).metadata();
		const oversized = Math.max(sourceMetadata.width ?? 0, sourceMetadata.height ?? 0) > maxEdge;
		const useEncoded = encode && (oversized || (await fs.stat(temporary)).size < before.size);
		if (!useEncoded && source === file) {
			await save?.(await fingerprint(file));
			return;
		}
		if (!useEncoded) await fs.copyFile(source, temporary);
		// Record both hashes before swapping so interruption is recoverable on either side.
		await save?.(await fingerprint(temporary));
		await fs.rename(temporary, file);
	} finally {
		await fs.rm(temporary, { force: true });
	}
}

async function main() {
	const { values } = parseArgs({
		options: {
			'max-edge': { type: 'string', default: String(DEFAULT_MAX_EDGE) },
			quality: { type: 'string', default: String(DEFAULT_QUALITY) },
			'dry-run': { type: 'boolean' },
			yes: { type: 'boolean', short: 'y' },
			force: { type: 'boolean' },
		},
	});
	const maxEdge = parseInteger(values['max-edge'], 'max-edge', 800, 8000);
	const quality = parseInteger(values.quality, 'quality', 40, 95);
	const plan = await planOptimization((await readGalleryFile()).photos, {
		maxEdge,
		quality,
		force: values.force,
	});
	console.log(`JPEGs to check or regenerate: ${plan.count}; cache hits: ${plan.report.skipped}`);
	if (!values['dry-run'] && plan.count) {
		if (!values.yes) {
			if (!process.stdin.isTTY || !process.stdout.isTTY)
				throw new Error('Interactive confirmation is required. Pass --yes to run unattended.');
			const { askYesNo } = await import('./photo-import.ts');
			const prompt = createInterface({ input: process.stdin, output: process.stdout });
			try {
				if (!(await askYesNo(prompt, 'Apply JPEG optimization?', false))) return;
			} finally {
				prompt.close();
			}
		}
		await plan.run();
	}
	console.log(`Optimized: ${plan.report.processed}; skipped: ${plan.report.skipped}`);
	for (const failure of plan.report.failures) console.error(failure);
	if (plan.report.failures.length) process.exitCode = 1;
}

function parseInteger(value: string | undefined, name: string, minimum: number, maximum: number) {
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum)
		throw new Error(`--${name} must be an integer between ${minimum} and ${maximum}.`);
	return parsed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(`Optimization failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exitCode = 1;
	});
}
