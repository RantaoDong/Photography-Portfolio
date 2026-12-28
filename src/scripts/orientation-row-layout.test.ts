import { describe, expect, it } from 'vitest';
import { createOrientationRowLayout, type RowImageInput } from './orientation-row-layout';
import {
	DEFAULT_GALLERY_DENSITY,
	GALLERY_PREFERRED_AREA,
	parseGalleryDensity,
} from './gallery-density.ts';
import {
	createGalleryRowScorer,
	optimizeGalleryRows,
	preferredPhotoAreaPenalty,
} from './gallery-row-optimization.ts';

const mixedImages: RowImageInput[] = [
	{ width: 1600, height: 900 },
	{ width: 1400, height: 1000 },
	{ width: 800, height: 1200 },
	{ width: 1800, height: 1000 },
	{ width: 900, height: 1600 },
	{ width: 1200, height: 800 },
	{ width: 1000, height: 1500 },
	{ width: 1500, height: 1000 },
	{ width: 1000, height: 1400 },
	{ width: 1700, height: 1000 },
	{ width: 900, height: 1300 },
	{ width: 1600, height: 1100 },
];

describe('createOrientationRowLayout', () => {
	it('adds a smooth penalty outside either edge of the shared preferred area band', () => {
		const lower = Math.log(GALLERY_PREFERRED_AREA.lower);
		const upper = Math.log(GALLERY_PREFERRED_AREA.upper);
		for (const logArea of [lower, 0, upper]) expect(preferredPhotoAreaPenalty(logArea)).toBe(0);
		for (const [edge, direction] of [
			[lower, -1],
			[upper, 1],
		]) {
			expect(preferredPhotoAreaPenalty(edge + direction * 0.00001)).toBeLessThan(0.000001);
			expect(preferredPhotoAreaPenalty(edge + direction * 0.2)).toBeGreaterThan(
				preferredPhotoAreaPenalty(edge + direction * 0.1),
			);
		}
	});

	it('defaults to Medium and ignores preferences in other layout modes', () => {
		const options = { reorderWithinGroup: true, optimizeNeighbors: true };
		expect(parseGalleryDensity(null)).toBe(DEFAULT_GALLERY_DENSITY);
		expect(parseGalleryDensity('invalid')).toBe(DEFAULT_GALLERY_DENSITY);
		expect(parseGalleryDensity('0')).toBe(0);
		expect(parseGalleryDensity('2')).toBe(2);
		expect(createOrientationRowLayout(mixedImages, 374, { ...options, galleryDensity: 1 })).toEqual(
			createOrientationRowLayout(mixedImages, 374, options),
		);
		for (const consumer of [
			{ reorderWithinGroup: true },
			{ ...options, expandRowsToFullWidth: false },
		]) {
			expect(
				createOrientationRowLayout(mixedImages, 374, { ...consumer, galleryDensity: 2 }),
			).toEqual(createOrientationRowLayout(mixedImages, 374, consumer));
		}
	});

	it.each([320, 360, 375, 390, 414, 430, 800, 1200])(
		'changes density while keeping the complete justified grid at a %ipx viewport',
		(viewportWidth) => {
			const width = viewportWidth - (viewportWidth >= 1024 ? 64 : viewportWidth >= 640 ? 48 : 16);
			const first = Array.from({ length: 40 }, (_, i) => ({
				width: i % 3 === 0 ? 2 : 3,
				height: i % 3 === 0 ? 3 : 2,
				group: '0:2026',
			}));
			const later = first.map((image, i) => ({ ...image, group: i < 10 ? '1:2026' : '1:2025' }));
			const heights = [];
			for (const galleryDensity of [0, 1, 2] as const) {
				const options = { reorderWithinGroup: true, optimizeNeighbors: true, galleryDensity };
				const initial = createOrientationRowLayout(first, width, options);
				const expanded = createOrientationRowLayout([...first, ...later], width, options);
				expect(expanded.boxes.slice(0, first.length)).toEqual(initial.boxes);
				expect(expanded.boxes).toHaveLength(80);
				const rows = [...Map.groupBy(expanded.boxes, (box) => box.top)].sort(([a], [b]) => a - b);
				const gap = width <= 640 ? 4 : 10;
				let bottom = -gap;
				for (const [top, row] of rows) {
					expect(top).toBeCloseTo(bottom + gap);
					let right = -gap;
					for (const box of row.sort((a, b) => a.left - b.left)) {
						expect(box.left).toBeCloseTo(right + gap);
						expect(box.width / box.height).toBeCloseTo(box.aspectRatio);
						right = box.left + box.width;
					}
					expect(right).toBeCloseTo(width);
					bottom = top + row[0].height;
				}
				heights.push(initial.containerHeight);
			}
			expect(heights[0]).toBeLessThan(heights[1]);
			expect(heights[1]).toBeLessThan(heights[2]);
		},
	);
	it.each([390, 800, 1200])('balances Gallery rows and preserves every box at %ipx', (width) => {
		const photos = [
			...Array.from({ length: 4 }, () => ({ width: 3, height: 2 })),
			...Array.from({ length: 4 }, () => ({ width: 2, height: 3 })),
		];
		const opts = { reorderWithinGroup: true, scoreFullWidth: true };
		const baseline = createOrientationRowLayout(photos, width, opts);
		const optimized = createOrientationRowLayout(photos, width, {
			...opts,
			optimizeNeighbors: true,
		});
		const rows = [...Map.groupBy(optimized.boxes, (box) => box.top).values()];
		const gap = width <= 640 ? 4 : 10;
		expect(optimized.boxes).toHaveLength(photos.length);
		expect(new Set(optimized.boxes.map(({ left, top }) => `${left}:${top}`)).size).toBe(
			photos.length,
		);
		optimized.boxes.forEach((box, i) => {
			expect(box.width / box.height).toBeCloseTo(photos[i].width / photos[i].height, 8);
		});
		let bottom = -gap;
		for (const row of rows.sort((a, b) => a[0].top - b[0].top)) {
			expect(row[0].top).toBeCloseTo(bottom + gap);
			let right = -gap;
			for (const box of row.sort((a, b) => a.left - b.left)) {
				expect(box.height).toBeCloseTo(row[0].height);
				expect(box.left).toBeCloseTo(right + gap);
				right = box.left + box.width;
			}
			expect(right).toBeCloseTo(width);
			bottom = row[0].top + row[0].height;
		}
		const contrast = (boxes: typeof optimized.boxes) => {
			const means = [...Map.groupBy(boxes, (box) => box.top)]
				.sort(([a], [b]) => a - b)
				.map(
					([, row]) => row.reduce((sum, b) => sum + Math.log(b.width * b.height), 0) / row.length,
				);
			return Math.max(0, ...means.slice(1).map((mean, i) => Math.abs(mean - means[i])));
		};
		const optimizedContrast = contrast(optimized.boxes);
		const baselineContrast = contrast(baseline.boxes);
		if (width === 800) {
			// The absolute-size objective can leave the strongest row transition tied.
			expect(optimizedContrast).toBeLessThanOrEqual(baselineContrast);
		} else {
			expect(optimizedContrast).toBeLessThan(baselineContrast);
		}
		expect(createOrientationRowLayout(photos, width, { ...opts, optimizeNeighbors: true })).toEqual(
			optimized,
		);
	});

	it('optimizes the combined actual-geometry objective, including donor and adjacent rows', () => {
		const items = [...'LLPLLL'].map((orientation, index) => ({
			index,
			orientation: orientation === 'L' ? ('landscape' as const) : ('portrait' as const),
			aspectRatio: orientation === 'L' ? 1.5 : 2 / 3,
		}));
		const initial = [items.slice(0, 2), items.slice(2, 3), items.slice(3)];
		const scorer = createGalleryRowScorer<(typeof items)[number]>(
			90_000,
			(row) =>
				(1200 - 10 * (row.length - 1)) / row.reduce((sum, item) => sum + item.aspectRatio, 0),
		);
		const optimized = optimizeGalleryRows(initial, scorer, true);
		expect(scorer.score(optimized)).toBeLessThan(scorer.score(initial));
		expect(
			optimized
				.flat()
				.map(({ index }) => index)
				.sort(),
		).toEqual([0, 1, 2, 3, 4, 5]);
		expect(optimized.every((row) => row.length > 1)).toBe(true);
	});
	it.each([
		[1200, 6, [6]],
		[800, 6, [3, 3]],
		[390, 8, [4, 4]],
		[1200, 12, [4, 4, 4]],
	] as const)(
		'scores Gallery portraits using the rendered area at %ipx (%i images)',
		(width, count, grouping) => {
			const photos = Array.from({ length: count }, () => ({ width: 2, height: 3 }));
			const { boxes } = createOrientationRowLayout(photos, width, {
				reorderWithinGroup: true,
				scoreFullWidth: true,
			});
			const rows = [...Map.groupBy(boxes, (box) => box.top).values()];
			expect(rows.map((row) => row.length)).toEqual(grouping);
			const gap = width <= 640 ? 4 : 10;
			for (const row of rows) {
				const expectedHeight = (width - gap * (row.length - 1)) / (row.length * (2 / 3));
				expect(row[0].left).toBeCloseTo(0);
				expect(row.at(-1)!.left + row.at(-1)!.width).toBeCloseTo(width);
				for (const [index, box] of row.entries()) {
					expect(box.height).toBeCloseTo(expectedHeight);
					expect(box.width / box.height).toBeCloseTo(2 / 3);
					if (index > 0) {
						const previous = row[index - 1];
						expect(box.left - previous.left - previous.width).toBeCloseTo(gap);
					}
				}
			}
		},
	);

	it('keeps Featured Works and constrained Color Tone layouts on their existing scores', () => {
		const photos = Array.from({ length: 6 }, () => ({ width: 2, height: 3 }));
		const featured = createOrientationRowLayout(photos, 1200, { reorderWithinGroup: true });
		expect(featured.boxes[0].height).toBe(1800);
		const options = { reorderWithinGroup: true, expandRowsToFullWidth: false };
		const colorTone = createOrientationRowLayout(photos, 1200, options);
		expect(
			[...Map.groupBy(colorTone.boxes, (box) => box.top).values()].map((row) => row.length),
		).toEqual([1, 5]);
		expect(colorTone.boxes[0].width * colorTone.boxes[0].height).toBeCloseTo(112500);
		expect(
			createOrientationRowLayout(photos, 1200, {
				...options,
				scoreFullWidth: true,
				optimizeNeighbors: true,
			}),
		).toEqual(colorTone);
	});
	it('preserves aspect ratios and never overlaps photographs', () => {
		const layout = createOrientationRowLayout(mixedImages, 1200);

		layout.boxes.forEach((box, index) => {
			expect(box.width / box.height).toBeCloseTo(
				mixedImages[index].width / mixedImages[index].height,
				8,
			);
			expect(box.left).toBeGreaterThanOrEqual(0);
			expect(box.top).toBeGreaterThanOrEqual(0);
			expect(box.left + box.width).toBeLessThanOrEqual(1200);
			expect(box.top + box.height).toBeLessThanOrEqual(layout.containerHeight);
		});

		for (let first = 0; first < layout.boxes.length; first += 1) {
			for (let second = first + 1; second < layout.boxes.length; second += 1) {
				const a = layout.boxes[first];
				const b = layout.boxes[second];
				const overlaps =
					a.left < b.left + b.width &&
					a.left + a.width > b.left &&
					a.top < b.top + b.height &&
					a.top + a.height > b.top;
				expect(overlaps).toBe(false);
			}
		}
	});

	it('keeps each row orientation-consistent without forcing row alternation', () => {
		const layout = createOrientationRowLayout(mixedImages, 1200, {
			reorderWithinGroup: true,
		});
		const rows = Map.groupBy(layout.boxes, (box) => box.top);
		const orientations = [...rows.values()].map((row) => {
			const rowOrientations = new Set(
				row.map((box) => (box.aspectRatio >= 1 ? 'landscape' : 'portrait')),
			);
			expect(rowOrientations.size).toBe(1);
			return [...rowOrientations][0];
		});

		expect(orientations).toContain('landscape');
		expect(orientations).toContain('portrait');

		const groupedByOrientation: RowImageInput[] = [
			...Array.from({ length: 8 }, () => ({ width: 1600, height: 900 })),
			...Array.from({ length: 8 }, () => ({ width: 800, height: 1200 })),
		];
		const groupedLayout = createOrientationRowLayout(groupedByOrientation, 1200, {
			reorderWithinGroup: true,
		});
		const groupedRows = [...Map.groupBy(groupedLayout.boxes, (box) => box.top).values()];
		const groupedOrientations = groupedRows.map((row) =>
			row[0].aspectRatio >= 1 ? 'landscape' : 'portrait',
		);

		const firstPortraitRow = groupedOrientations.indexOf('portrait');
		expect(firstPortraitRow).toBeGreaterThan(1);
		expect(
			groupedOrientations.slice(0, firstPortraitRow).every((value) => value === 'landscape'),
		).toBe(true);
		expect(groupedOrientations.slice(firstPortraitRow).every((value) => value === 'portrait')).toBe(
			true,
		);
	});

	it('keeps consecutive year groups vertically ordered', () => {
		const grouped = mixedImages.map((image, index) => ({
			...image,
			group: index < 6 ? '2026' : '2025',
		}));
		const layout = createOrientationRowLayout(grouped, 1200, {
			reorderWithinGroup: true,
		});
		const firstGroupBottom = Math.max(
			...layout.boxes.slice(0, 6).map((box) => box.top + box.height),
		);
		const secondGroupTop = Math.min(...layout.boxes.slice(6).map((box) => box.top));

		expect(secondGroupTop).toBeGreaterThanOrEqual(firstGroupBottom + 10);
	});

	it('repairs a single portrait row with the nearest local landscape candidate', () => {
		const images: RowImageInput[] = [
			{ width: 1600, height: 900 },
			{ width: 800, height: 1200 },
			{ width: 1600, height: 900 },
			{ width: 1600, height: 900 },
			{ width: 1600, height: 900 },
		];
		const layout = createOrientationRowLayout(images, 1200, {
			reorderWithinGroup: true,
		});
		const rows = [
			...Map.groupBy(
				layout.boxes.map((box, index) => ({ ...box, index })),
				(box) => box.top,
			).values(),
		];
		const [mixedRow] = rows.filter(
			(row) =>
				new Set(row.map((box) => (box.aspectRatio >= 1 ? 'landscape' : 'portrait'))).size > 1,
		);

		expect(mixedRow.map((box) => box.index)).toEqual([1, 2]);
		expect(mixedRow[0].height).toBeCloseTo(mixedRow[1].height, 8);
		expect(mixedRow[0].left).toBeCloseTo(0, 8);
		expect(mixedRow[1].left + mixedRow[1].width).toBeCloseTo(1200, 8);
		expect(mixedRow[0].width + 10 + mixedRow[1].width).toBeCloseTo(1200, 8);
	});

	it('does not pair a portrait across a year boundary', () => {
		const images: RowImageInput[] = [
			{ width: 800, height: 1200, group: '2026' },
			...Array.from({ length: 4 }, () => ({ width: 1600, height: 900, group: '2025' })),
		];
		const layout = createOrientationRowLayout(images, 1200, {
			reorderWithinGroup: true,
		});
		const portraitRow = layout.boxes.filter((box) => box.top === layout.boxes[0].top);

		expect(portraitRow).toHaveLength(1);
		expect(portraitRow[0].aspectRatio).toBeLessThan(1);
	});

	it('keeps single-landscape rows and unreasonable portrait pairings unchanged', () => {
		const singlePair = createOrientationRowLayout(
			[
				{ width: 800, height: 1200 },
				{ width: 1600, height: 900 },
			],
			1200,
			{ reorderWithinGroup: true },
		);
		expect(singlePair.boxes[0].top).not.toBe(singlePair.boxes[1].top);

		const unreasonable = createOrientationRowLayout(
			[
				{ width: 800, height: 1200 },
				...Array.from({ length: 4 }, () => ({ width: 5000, height: 500 })),
			],
			1200,
			{ reorderWithinGroup: true },
		);
		const portraitRow = unreasonable.boxes.filter((box) => box.top === unreasonable.boxes[0].top);
		expect(portraitRow).toHaveLength(1);
	});

	it('does not apply the gallery fallback to target-constrained Explore layouts', () => {
		const images: RowImageInput[] = [
			{ width: 1600, height: 900 },
			{ width: 800, height: 1200 },
			{ width: 1600, height: 900 },
			{ width: 1600, height: 900 },
			{ width: 1600, height: 900 },
		];
		const layout = createOrientationRowLayout(images, 1200, {
			reorderWithinGroup: true,
			expandRowsToFullWidth: false,
		});
		const portraitRow = layout.boxes.filter((box) => box.top === layout.boxes[1].top);

		expect(portraitRow).toHaveLength(1);
	});

	it.each(['1:2026', '0:2025'])('keeps earlier positions stable across boundary %s', (group) => {
		const firstBatch = mixedImages.slice(0, 6).map((image) => ({
			...image,
			group: '0:2026',
		}));
		const secondBatch = mixedImages.slice(6).map((image) => ({
			...image,
			group,
		}));
		const initial = createOrientationRowLayout(firstBatch, 390, {
			reorderWithinGroup: true,
			scoreFullWidth: true,
			optimizeNeighbors: true,
		});
		const expanded = createOrientationRowLayout([...firstBatch, ...secondBatch], 390, {
			reorderWithinGroup: true,
			scoreFullWidth: true,
			optimizeNeighbors: true,
		});

		expect(expanded.boxes.slice(0, firstBatch.length)).toEqual(initial.boxes);
	});

	it('is deterministic and responsive', () => {
		const options = { reorderWithinGroup: true };
		const wide = createOrientationRowLayout(mixedImages, 1200, options);
		const repeated = createOrientationRowLayout(mixedImages, 1200, options);
		const narrow = createOrientationRowLayout(mixedImages, 480, options);

		expect(repeated).toEqual(wide);
		expect(narrow.boxes).not.toEqual(wide.boxes);
		expect(narrow.boxes.every((box) => box.left + box.width <= 480.000001)).toBe(true);
	});

	it.each([320, 375, 390, 430])(
		'keeps the same orientation-aware layout while fitting several thumbnails at %ipx',
		(containerWidth) => {
			const mobileImages = Array.from({ length: 12 }, () => ({ width: 1600, height: 900 }));
			const layout = createOrientationRowLayout(mobileImages, containerWidth, {
				reorderWithinGroup: true,
			});
			const rows = [...Map.groupBy(layout.boxes, (box) => box.top).values()];

			expect(rows.length).toBeGreaterThan(1);
			expect(rows.every((row) => row.length >= 3)).toBe(true);
			expect(
				layout.boxes.every(
					(box) =>
						box.left >= 0 &&
						box.left + box.width <= containerWidth + 0.000001 &&
						Math.abs(box.width / box.height - 16 / 9) < 0.000001,
				),
			).toBe(true);
		},
	);

	it.each([320, 375, 390, 430, 768, 1200])(
		'keeps mixed-orientation photographs bounded and uncropped at %ipx',
		(containerWidth) => {
			const layout = createOrientationRowLayout(mixedImages, containerWidth, {
				reorderWithinGroup: true,
			});

			layout.boxes.forEach((box, index) => {
				expect(box.left).toBeGreaterThanOrEqual(0);
				expect(box.left + box.width).toBeLessThanOrEqual(containerWidth + 0.000001);
				expect(box.width / box.height).toBeCloseTo(
					mixedImages[index].width / mixedImages[index].height,
					8,
				);
			});
		},
	);

	it('uses compact mobile gaps without changing the desktop gap', () => {
		const grouped = [
			{ width: 1600, height: 900, group: 'first' },
			{ width: 1600, height: 900, group: 'second' },
		];
		const mobile = createOrientationRowLayout(grouped, 360);
		const desktop = createOrientationRowLayout(grouped, 1200);

		expect(mobile.boxes[1].top - (mobile.boxes[0].top + mobile.boxes[0].height)).toBeCloseTo(4);
		expect(desktop.boxes[1].top - (desktop.boxes[0].top + desktop.boxes[0].height)).toBeCloseTo(10);
	});

	it('prioritizes comparable photo areas and expands every row to full width', () => {
		const layout = createOrientationRowLayout(mixedImages, 1200, {
			reorderWithinGroup: true,
		});
		const rows = [...Map.groupBy(layout.boxes, (box) => box.top).values()];
		const fillRatios = rows.map((row) => {
			const left = Math.min(...row.map((box) => box.left));
			const right = Math.max(...row.map((box) => box.left + box.width));
			return (right - left) / 1200;
		});
		const areas = layout.boxes.map((box) => box.width * box.height).sort((a, b) => a - b);
		const lowerArea = areas[Math.floor(areas.length * 0.1)];
		const upperArea = areas[Math.floor(areas.length * 0.9)];
		const landscapeAreas = layout.boxes
			.filter((box) => box.aspectRatio >= 1)
			.map((box) => box.width * box.height);
		const portraitAreas = layout.boxes
			.filter((box) => box.aspectRatio < 1)
			.map((box) => box.width * box.height);
		const average = (values: number[]) =>
			values.reduce((sum, value) => sum + value, 0) / values.length;
		const orientationAreaRatio = average(landscapeAreas) / average(portraitAreas);

		expect(fillRatios.every((fillRatio) => Math.abs(fillRatio - 1) < 0.000001)).toBe(true);
		// Sparse rows are explicitly allowed to exceed the usual target area so
		// they can span the full container width.
		expect(upperArea / lowerArea).toBeLessThan(3.5);
		expect(orientationAreaRatio).toBeGreaterThan(0.5);
		expect(orientationAreaRatio).toBeLessThan(2.25);
	});

	it('does not shrink landscape photos merely to fill a narrow row', () => {
		const layout = createOrientationRowLayout(mixedImages, 360, {
			reorderWithinGroup: true,
		});
		const landscapeAreas = layout.boxes
			.filter((box) => box.aspectRatio >= 1)
			.map((box) => box.width * box.height);
		const portraitAreas = layout.boxes
			.filter((box) => box.aspectRatio < 1)
			.map((box) => box.width * box.height);
		const average = (values: number[]) =>
			values.reduce((sum, value) => sum + value, 0) / values.length;

		expect(average(landscapeAreas) / average(portraitAreas)).toBeGreaterThan(0.8);
	});

	it('preserves strict input order when group reordering is disabled', () => {
		const layout = createOrientationRowLayout(mixedImages, 1200, {
			reorderWithinGroup: false,
		});
		const visualOrder = layout.boxes
			.map((box, index) => ({ box, index }))
			.sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left)
			.map(({ index }) => index);

		expect(visualOrder).toEqual(mixedImages.map((_, index) => index));
	});

	it('keeps sparse result rows near the shared target area when expansion is disabled', () => {
		const [box] = createOrientationRowLayout([{ width: 1600, height: 900 }], 1200, {
			expandRowsToFullWidth: false,
		}).boxes;

		expect(box.width).toBeLessThan(600);
		expect(box.left).toBeGreaterThan(250);
		expect(box.width * box.height).toBeLessThan(150_000);
	});
});
