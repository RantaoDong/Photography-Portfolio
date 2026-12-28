import GLightbox from 'glightbox';
import { createOrientationRowLayout, type RowLayout } from './orientation-row-layout';
import {
	DEFAULT_GALLERY_DENSITY,
	GALLERY_DENSITIES,
	GALLERY_DENSITY_KEY,
	parseGalleryDensity,
	type GalleryDensity,
} from './gallery-density.ts';

let lightbox: ReturnType<typeof GLightbox> | null = null;
const densityControl = '[data-gallery-density]';
let density = DEFAULT_GALLERY_DENSITY;

export function setupGallery() {
	if (typeof document === 'undefined') return;

	const control = document.querySelector<HTMLInputElement>(densityControl);
	if (control) {
		control.value = String(density);
		updateDensityLabel(control);
	}
	const container = document.getElementById('photo-grid');
	if (!container) return;

	const imageLinks = Array.from(container.querySelectorAll('.photo-item')) as HTMLElement[];

	if (imageLinks.length === 0) return;

	layoutGallery(container, imageLinks);

	lightbox?.destroy();
	lightbox = GLightbox({
		selector: '.glightbox',
		openEffect: 'zoom',
		closeEffect: 'fade',
		width: 'auto',
		height: 'auto',
	});

	const root = container.closest<HTMLElement>('[data-photo-grid-root]');
	if (root) updateProgressiveControls(root, imageLinks.length);
}

function layoutGallery(container: HTMLElement, imageLinks: HTMLElement[]) {
	const layout = createOrientationRowLayout(
		imageLinks.map((link) => ({
			width: Number(link.dataset.width),
			height: Number(link.dataset.height),
			group: `${link.dataset.layoutBatch ?? '0'}:${link.dataset.layoutGroup ?? '__all__'}`,
		})),
		container.clientWidth || window.innerWidth,
		{
			reorderWithinGroup: container.dataset.reorderWithinGroup === 'true',
			scoreFullWidth: container.dataset.scoreFullWidth === 'true',
			optimizeNeighbors: container.dataset.optimizeNeighbors === 'true',
			galleryDensity: container.closest('[data-gallery-browser]') ? density : undefined,
		},
	);

	applyImagesStyleBasedOnLayout(imageLinks, layout);
	applyContainerStyleBasedOnLayout(container, layout);
}

function updateDensityLabel(control: HTMLInputElement) {
	const label = GALLERY_DENSITIES[parseGalleryDensity(control.value)].label;
	control.setAttribute('aria-valuetext', label);
	const text = control
		.closest('[data-gallery-browser]')
		?.querySelector('[data-gallery-density-label]');
	if (text) text.textContent = label;
}

function commitDensity(control: HTMLInputElement, next: GalleryDensity) {
	if (next === density) return;
	density = next;
	try {
		window.localStorage.setItem(GALLERY_DENSITY_KEY, String(next));
	} catch {
		// Still apply the preference for this page when browser storage is unavailable.
	}
	const container = control
		.closest('[data-gallery-browser]')
		?.querySelector<HTMLElement>('#photo-grid');
	if (!container) return;
	const links = Array.from(container.querySelectorAll<HTMLElement>('.photo-item'));
	let anchor: { link: HTMLElement; top: number } | undefined;
	for (const link of links) {
		const { top, bottom } = link.getBoundingClientRect();
		if (bottom <= 0 || top >= window.innerHeight) continue;
		if (!anchor || Math.abs(top) < Math.abs(anchor.top)) anchor = { link, top };
	}
	layoutGallery(container, links);
	if (anchor) {
		const top = anchor.link.getBoundingClientRect().top - anchor.top;
		if (Math.abs(top) >= 1) window.scrollBy({ top, behavior: 'instant' });
	}
}

function loadNextBatch(button: HTMLButtonElement) {
	const root = button.closest<HTMLElement>('[data-photo-grid-root]');
	const container = root?.querySelector<HTMLElement>('#photo-grid');
	const template = root?.querySelector<HTMLTemplateElement>('template[data-photo-grid-batch]');
	if (!root || !container || !template) return;

	container.append(template.content.cloneNode(true));
	template.remove();
	setupGallery();
	button.focus({ preventScroll: true });
}

function updateProgressiveControls(root: HTMLElement, visibleCount: number) {
	const controls = root.querySelector<HTMLElement>('[data-photo-grid-controls]');
	if (!controls) return;

	const hasMore = Boolean(root.querySelector('template[data-photo-grid-batch]'));
	const totalCount = Number(root.dataset.totalCount) || visibleCount;
	const count = controls.querySelector<HTMLElement>('[data-photo-grid-count]');
	controls.hidden = !hasMore;
	if (count) count.textContent = `${visibleCount} / ${totalCount}`;
}

function applyImagesStyleBasedOnLayout(imageLinks: HTMLElement[], layout: RowLayout) {
	imageLinks.forEach((el, i) => {
		if (!layout.boxes[i]) return;
		const { left, top, width, height } = layout.boxes[i];

		el.style.position = 'absolute';
		el.style.left = `${left}px`;
		el.style.top = `${top}px`;
		el.style.width = `${width}px`;
		el.style.height = `${height}px`;
		el.style.display = 'block';
	});
}

function applyContainerStyleBasedOnLayout(container: HTMLElement, layout: RowLayout) {
	container.style.position = 'relative';
	container.style.height = `${layout.containerHeight}px`;
}
// Module scripts run after their markup is parsed, so lay out immediately instead of
// waiting on unrelated deferred resources to release DOMContentLoaded.
if (typeof window !== 'undefined') {
	const debouncedSetup = debounce(setupGallery, 250);

	if (document.querySelector(densityControl)) {
		try {
			density = parseGalleryDensity(window.localStorage.getItem(GALLERY_DENSITY_KEY));
		} catch {
			// Medium remains usable when browser storage is unavailable.
		}
	}
	setupGallery();
	window.addEventListener('resize', debouncedSetup);
	document.addEventListener('input', ({ target }) => {
		if (target instanceof HTMLInputElement && target.matches(densityControl))
			updateDensityLabel(target);
	});
	document.addEventListener('change', ({ target }) => {
		if (!(target instanceof HTMLInputElement) || !target.matches(densityControl)) return;
		updateDensityLabel(target);
		commitDensity(target, parseGalleryDensity(target.value));
	});
	document.addEventListener('click', (event) => {
		if (!(event.target instanceof Element)) return;
		const button = event.target.closest<HTMLButtonElement>('[data-photo-grid-load-more]');
		if (button) loadNextBatch(button);
	});
}

// Debounce helper
function debounce<T extends (...args: unknown[]) => unknown>(func: T, wait: number) {
	let timeout: ReturnType<typeof setTimeout>;
	return function executedFunction(...args: Parameters<T>) {
		const later = () => {
			clearTimeout(timeout);
			func(...args);
		};
		clearTimeout(timeout);
		timeout = setTimeout(later, wait);
	};
}
