import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';

export async function fingerprint(file: string) {
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	return hash.digest('hex');
}

function isMissing(error: unknown) {
	return (error as { code?: string } | null)?.code === 'ENOENT';
}

export async function fingerprintIfPresent(file: string) {
	try {
		return await fingerprint(file);
	} catch (error) {
		if (!isMissing(error)) throw error;
		return undefined;
	}
}

export async function readJson<T>(file: string): Promise<T | undefined> {
	try {
		return JSON.parse(await fs.readFile(file, 'utf8')) as T;
	} catch (error) {
		if (isMissing(error) || error instanceof SyntaxError) return undefined;
		throw error;
	}
}

export async function writeJsonAtomic(file: string, value: unknown) {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temporary = `${file}.tmp-${randomUUID()}`;
	try {
		await fs.writeFile(temporary, `${JSON.stringify(value)}\n`, { flag: 'wx' });
		await fs.rename(temporary, file);
	} finally {
		await fs.rm(temporary, { force: true });
	}
}

export interface ProcessingReport {
	processed: number;
	skipped: number;
	failures: string[];
}

export function reportFailure(report: ProcessingReport, id: string, error: unknown) {
	report.failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
}
