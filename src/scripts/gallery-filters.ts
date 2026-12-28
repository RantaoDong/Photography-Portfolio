import { setupGallery } from './photo-grid';

const galleryBrowserSelector = '[data-gallery-browser]';
let activeRequest: AbortController | null = null;

document.addEventListener('click', (event) => {
	if (!(event.target instanceof Element)) return;
	const link = event.target.closest<HTMLAnchorElement>('a[data-gallery-filter]');
	if (!link || event.defaultPrevented || event.button !== 0) return;
	if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	if (link.origin !== window.location.origin) return;

	event.preventDefault();
	void loadGallery(link.href, true, link.dataset.galleryFilterControl);
});

document.addEventListener('change', (event) => {
	if (!(event.target instanceof HTMLSelectElement)) return;
	if (!event.target.matches('[data-gallery-filter-select]')) return;
	void loadGallery(
		new URL(event.target.value, window.location.href).href,
		true,
		event.target.dataset.galleryFilterControl,
	);
});

window.addEventListener('popstate', () => {
	void loadGallery(window.location.href, false);
});

async function loadGallery(url: string, addHistoryEntry: boolean, focusedControl?: string) {
	const currentBrowser = document.querySelector<HTMLElement>(galleryBrowserSelector);
	if (!currentBrowser) return;

	activeRequest?.abort();
	const request = new AbortController();
	activeRequest = request;
	currentBrowser.setAttribute('aria-busy', 'true');

	try {
		const response = await fetch(url, {
			signal: request.signal,
			cache: 'no-cache',
			headers: { 'X-Requested-With': 'gallery-filter' },
		});
		if (!response.ok) throw new Error(`Gallery request failed with ${response.status}`);

		const nextDocument = new DOMParser().parseFromString(await response.text(), 'text/html');
		const nextBrowser = nextDocument.querySelector<HTMLElement>(galleryBrowserSelector);
		if (!nextBrowser) throw new Error('Gallery response did not contain the filter region.');

		const previousFocusedControl =
			focusedControl ??
			(document.activeElement instanceof HTMLElement
				? document.activeElement.dataset.galleryFilterControl
				: undefined);
		currentBrowser.style.minHeight = `${currentBrowser.offsetHeight}px`;
		currentBrowser.replaceChildren(
			...Array.from(nextBrowser.childNodes, (node) => document.importNode(node, true)),
		);
		currentBrowser.removeAttribute('aria-busy');
		setupGallery();
		document.title = nextDocument.title;
		if (addHistoryEntry) history.pushState({}, '', url);
		if (previousFocusedControl) {
			const matchingControl = Array.from(
				currentBrowser.querySelectorAll<HTMLElement>('[data-gallery-filter-control]'),
			).find((control) => control.dataset.galleryFilterControl === previousFocusedControl);
			matchingControl?.focus({ preventScroll: true });
		}
		requestAnimationFrame(() => {
			currentBrowser.style.minHeight = '';
		});
	} catch (error) {
		if (request.signal.aborted) return;
		currentBrowser.removeAttribute('aria-busy');
		for (const select of currentBrowser.querySelectorAll<HTMLSelectElement>(
			'[data-gallery-filter-select]',
		)) {
			// A failed fetch has not changed the displayed collection.
			select.selectedIndex = Array.from(select.options).findIndex(
				(option) => option.defaultSelected,
			);
		}
		console.error(error);
	} finally {
		if (activeRequest === request) activeRequest = null;
	}
}
