import {
	DEFAULT_GALLERY_DENSITY,
	GALLERY_DENSITIES,
	GALLERY_PREFERRED_AREA,
} from './gallery-density.ts';

export const GALLERY_ROW_OPTIMIZATION = {
	windowRows: 4,
	passes: 2,
	maxMixedItems: 4,
	areaWeight: 20,
	preferredAreaWeight: 12,
	preferredAreaSoftness: 0.15,
	rowCost: 0.5,
	extremeAreaRatio: 1.8,
	extremeAreaWeight: 65,
	minWidthTargetEdge: 0.5,
	minWidthWeight: 18,
	withinRowFreeRatio: 1.5,
	withinRowWeight: 9,
	adjacentFreeRatio: 1.15,
	adjacentWeight: 45,
	mixedRowCost: 1.5,
	inversionCost: 0.45,
	minimumImprovement: 1e-6,
} as const;

interface GalleryRowItem {
	index: number;
	aspectRatio: number;
	orientation: 'landscape' | 'portrait';
}

interface RowLimits {
	maxLandscapeItems: number;
	maxPortraitItems: number;
}

interface RowMetrics {
	cost: number;
	meanLogArea: number;
}

function excess(value: number, threshold: number) {
	return Math.max(0, value - threshold) ** 2;
}

const lowerLogArea = Math.log(GALLERY_PREFERRED_AREA.lower);
const upperLogArea = Math.log(GALLERY_PREFERRED_AREA.upper);

export function preferredPhotoAreaPenalty(logArea: number) {
	const distance = Math.max(0, lowerLogArea - logArea, logArea - upperLogArea);
	const { preferredAreaWeight, preferredAreaSoftness } = GALLERY_ROW_OPTIMIZATION;
	// Increase pressure just outside the band; the separate extreme term handles the far tails.
	return preferredAreaWeight * (distance / (preferredAreaSoftness + distance)) ** 2;
}

export function createGalleryRowScorer<T extends GalleryRowItem>(
	targetArea: number,
	heightFor: (row: T[]) => number,
) {
	const settings = GALLERY_ROW_OPTIMIZATION;
	const minimumWidth = Math.sqrt(targetArea) * settings.minWidthTargetEdge;
	const extreme = Math.log(settings.extremeAreaRatio);
	const within = Math.log(settings.withinRowFreeRatio);
	const adjacent = Math.log(settings.adjacentFreeRatio);

	function rowMetrics(row: T[]): RowMetrics {
		const height = heightFor(row);
		let total = 0;
		let minimum = Infinity;
		let maximum = -Infinity;
		let cost = settings.rowCost;
		for (const { aspectRatio } of row) {
			const logArea = Math.log((aspectRatio * height ** 2) / targetArea);
			total += logArea;
			minimum = Math.min(minimum, logArea);
			maximum = Math.max(maximum, logArea);
			cost += settings.areaWeight * logArea ** 2;
			cost += preferredPhotoAreaPenalty(logArea);
			cost += settings.extremeAreaWeight * excess(Math.abs(logArea), extreme);
			cost += settings.minWidthWeight * excess(Math.log(minimumWidth / (aspectRatio * height)), 0);
		}
		cost += settings.withinRowWeight * excess(maximum - minimum, within);
		if (!row.every(({ orientation }) => orientation === row[0].orientation))
			cost += settings.mixedRowCost;
		return { cost, meanLogArea: total / row.length };
	}

	function transition(left?: RowMetrics, right?: RowMetrics) {
		if (!left || !right) return 0;
		return (
			settings.adjacentWeight * excess(Math.abs(left.meanLogArea - right.meanLogArea), adjacent)
		);
	}

	function score(rows: T[][], left?: RowMetrics, right?: RowMetrics) {
		let cost = orderCost(rows.flat());
		for (const row of rows) {
			const metrics = rowMetrics(row);
			cost += metrics.cost + transition(left, metrics);
			left = metrics;
		}
		return cost + transition(left, right);
	}

	return { rowMetrics, transition, score };
}

function orderCost(items: GalleryRowItem[]) {
	let inversions = 0;
	for (let i = 0; i < items.length; i++) {
		for (let j = 0; j < i; j++) {
			if (items[j].index > items[i].index) inversions++;
		}
	}
	return inversions * GALLERY_ROW_OPTIMIZATION.inversionCost;
}

// Offer one proportional interleave that preserves order within each orientation.
// The inversion term charges for every crossing this makes in the original sequence.
function interleave<T>(first: T[], second: T[]) {
	const result: T[] = [];
	let a = 0;
	let b = 0;
	while (a < first.length || b < second.length) {
		if (b === second.length || (a < first.length && a / first.length <= b / second.length))
			result.push(first[a++]);
		else result.push(second[b++]);
	}
	return result;
}

interface Partition<T> {
	row: T[];
	metrics: RowMetrics;
	cost: number;
	previous?: Partition<T>;
}

// For each possible final row, retain the best prefix ending with that row.
// The transition depends only on the two row metrics, so other prefixes can be discarded.
function partition<T extends GalleryRowItem>(
	items: T[],
	scorer: ReturnType<typeof createGalleryRowScorer<T>>,
	limits: RowLimits,
	left?: RowMetrics,
	right?: RowMetrics,
) {
	const settings = GALLERY_ROW_OPTIMIZATION;
	const endings: Partition<T>[][] = Array.from({ length: items.length + 1 }, () => []);
	for (let start = 0; start < items.length; start++) {
		let landscapes = 0;
		for (
			let end = start + 1;
			end <= items.length && end - start <= limits.maxPortraitItems;
			end++
		) {
			if (items[end - 1].orientation === 'landscape') landscapes++;
			const count = end - start;
			const maximum =
				landscapes === 0
					? limits.maxPortraitItems
					: landscapes === count
						? limits.maxLandscapeItems
						: settings.maxMixedItems;
			if (count > maximum) break;
			const row = items.slice(start, end);
			const metrics = scorer.rowMetrics(row);
			let best: Partition<T> = {
				row,
				metrics,
				cost: start === 0 ? metrics.cost + scorer.transition(left, metrics) : Infinity,
			};
			for (const previous of endings[start]) {
				const cost = previous.cost + scorer.transition(previous.metrics, metrics) + metrics.cost;
				if (cost < best.cost) best = { row, metrics, cost, previous };
			}
			endings[end].push(best);
		}
	}
	let best: Partition<T> | undefined;
	let bestCost = Infinity;
	for (const ending of endings[items.length]) {
		const cost = ending.cost + scorer.transition(ending.metrics, right);
		if (cost < bestCost) {
			best = ending;
			bestCost = cost;
		}
	}
	const rows: T[][] = [];
	for (let cursor = best; cursor; cursor = cursor.previous) rows.push(cursor.row);
	return { rows: rows.reverse(), cost: bestCost + orderCost(items) };
}

export function optimizeGalleryRows<T extends GalleryRowItem>(
	initial: T[][],
	scorer: ReturnType<typeof createGalleryRowScorer<T>>,
	reorder: boolean,
	limits: RowLimits = GALLERY_DENSITIES[DEFAULT_GALLERY_DENSITY],
) {
	const settings = GALLERY_ROW_OPTIMIZATION;
	const rows = initial.slice();
	for (let pass = 0; pass < settings.passes; pass++) {
		let improved = false;
		// Freeze each pass's visit budget even if some windows split into more rows.
		const visitBudget = rows.length;
		for (let start = 0; start < Math.min(rows.length, visitBudget); start++) {
			const end = Math.min(rows.length, start + settings.windowRows);
			const current = rows.slice(start, end);
			const left = start > 0 ? scorer.rowMetrics(rows[start - 1]) : undefined;
			const right = end < rows.length ? scorer.rowMetrics(rows[end]) : undefined;
			const visual = current.flat();
			const source = visual.slice().sort((a, b) => a.index - b.index);
			const orders = [visual];
			if (reorder) {
				const landscape = source.filter(({ orientation }) => orientation === 'landscape');
				const portrait = source.filter(({ orientation }) => orientation === 'portrait');
				const firstIsLandscape = source[0].orientation === 'landscape';
				orders.push(
					source,
					[...landscape, ...portrait],
					[...portrait, ...landscape],
					firstIsLandscape ? interleave(landscape, portrait) : interleave(portrait, landscape),
					firstIsLandscape ? interleave(portrait, landscape) : interleave(landscape, portrait),
				);
			}
			const seen = new Set<string>();
			let best = { rows: current, cost: scorer.score(current, left, right) };
			for (const order of orders) {
				const key = order.map(({ index }) => index).join(',');
				if (seen.has(key)) continue;
				seen.add(key);
				const proposal = partition(order, scorer, limits, left, right);
				if (proposal.cost < best.cost - settings.minimumImprovement) best = proposal;
			}
			if (best.rows !== current) {
				rows.splice(start, end - start, ...best.rows);
				improved = true;
			}
		}
		if (!improved) break;
	}
	return rows;
}
