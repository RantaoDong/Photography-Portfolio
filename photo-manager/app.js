/* global document, window, fetch, Option, structuredClone */

import {
	availableFacetValues,
	hasExcludedFacetValue,
	matchesTaxonomyFilters,
} from '/faceted-filtering.js';

const token = document.querySelector('meta[name="photo-manager-token"]').content;

let libraryState = null;
let selectedIds = new Set();
let searchTerm = '';
let collectionFilter = 'library';
let taxonomyFilters = {
	year: { operator: 'any' },
	place: { operator: 'any' },
	subject: { operator: 'any' },
};
let eventFilter = 'any';
let visibilityFilter = 'all';
let importDraft = null;
let featuredOrderDraft = [];
let draggedFeaturedId = null;

const mixedValue = '__mixed__';

const elements = {
	grid: document.querySelector('#photo-grid'),
	editor: document.querySelector('#editor-panel'),
	count: document.querySelector('#library-count'),
	selectionCount: document.querySelector('#selection-count'),
	deleteButton: document.querySelector('#delete-button'),
	notice: document.querySelector('#notice'),
	statusDialog: document.querySelector('#status-dialog'),
	statusContent: document.querySelector('#status-content'),
	deleteDialog: document.querySelector('#delete-dialog'),
	deletePreview: document.querySelector('#delete-preview'),
	deleteConfirmation: document.querySelector('#delete-confirmation'),
	confirmDelete: document.querySelector('#confirm-delete-button'),
	importDialog: document.querySelector('#import-dialog'),
	importContent: document.querySelector('#import-content'),
	featuredOrderDialog: document.querySelector('#featured-order-dialog'),
	featuredOrderList: document.querySelector('#featured-order-list'),
	saveFeaturedOrder: document.querySelector('#save-featured-order-button'),
	collectionFilter: document.querySelector('#collection-filter'),
	yearFilter: document.querySelector('#year-filter'),
	placeFilter: document.querySelector('#place-filter'),
	subjectFilter: document.querySelector('#subject-filter'),
	eventFilterField: document.querySelector('#event-filter-field'),
	eventFilter: document.querySelector('#event-filter'),
	visibilityFilter: document.querySelector('#visibility-filter'),
};

document
	.querySelector('#refresh-button')
	.addEventListener('click', () => loadState('Library refreshed.'));
document.querySelector('#status-button').addEventListener('click', openStatus);
document.querySelector('#featured-order-button').addEventListener('click', openFeaturedOrder);
document.querySelector('#import-button').addEventListener('click', openImport);
document.querySelector('#preprocess-button').addEventListener('click', retryPreprocessing);
document.querySelector('#select-all-button').addEventListener('click', selectVisible);
document.querySelector('#clear-selection-button').addEventListener('click', () => {
	selectedIds.clear();
	render();
});
document.querySelector('#delete-button').addEventListener('click', openDelete);
document.querySelector('#search-input').addEventListener('input', (event) => {
	searchTerm = event.target.value.trim().toLowerCase();
	renderLibrary();
});
elements.collectionFilter.addEventListener('change', (event) => {
	collectionFilter = event.target.value;
	render();
});
for (const dimension of ['year', 'place', 'subject']) {
	elements[`${dimension}Filter`].addEventListener('change', (event) => {
		taxonomyFilters = { ...taxonomyFilters, [dimension]: decodeTaxonomyFilter(event.target.value) };
		if (dimension === 'subject' && !isEventsSubjectFilter()) eventFilter = 'any';
		render();
	});
}
elements.eventFilter.addEventListener('change', (event) => {
	eventFilter = event.target.value;
	render();
});
elements.visibilityFilter.addEventListener('change', (event) => {
	visibilityFilter = event.target.value;
	render();
});
document.querySelector('#clear-filters-button').addEventListener('click', () => {
	collectionFilter = 'library';
	taxonomyFilters = {
		year: { operator: 'any' },
		place: { operator: 'any' },
		subject: { operator: 'any' },
	};
	eventFilter = 'any';
	visibilityFilter = 'all';
	render();
});
elements.deleteConfirmation.addEventListener('change', () => {
	elements.confirmDelete.disabled = !elements.deleteConfirmation.checked;
});
elements.confirmDelete.addEventListener('click', confirmDelete);
elements.saveFeaturedOrder.addEventListener('click', saveFeaturedOrder);
document.querySelectorAll('[data-close-dialog]').forEach((button) => {
	button.addEventListener('click', () =>
		document.querySelector(`#${button.dataset.closeDialog}`).close(),
	);
});

loadState();

async function loadState(successMessage) {
	try {
		const response = await fetch('/api/state', { cache: 'no-store' });
		if (!response.ok) throw new Error('Could not load the photo library.');
		libraryState = await response.json();
		selectedIds = new Set(
			[...selectedIds].filter((id) => libraryState.photos.some((p) => p.id === id)),
		);
		render();
		if (successMessage) showNotice(successMessage);
	} catch (error) {
		showNotice(error.message, true);
	}
}

function render() {
	renderFilterOptions();
	renderLibrary();
	renderEditor();
	updateSelectionControls();
}

function filteredPhotos() {
	if (!libraryState) return [];
	return libraryState.photos.filter((photo) => {
		if (!matchesVisibilityFilter(photo)) return false;
		if (!matchesCollectionFilter(photo)) return false;
		if (!matchesTaxonomyFilters(photo, taxonomyFilters)) return false;
		if (!matchesEventFilter(photo)) return false;
		if (!searchTerm) return true;
		return [
			photo.id,
			photo.file,
			...(photo.taxonomy?.year || []),
			...(photo.taxonomy?.place || []),
			...(photo.taxonomy?.subject || []),
			...(photo.taxonomy?.subject_detail || []),
		]
			.filter(Boolean)
			.join(' ')
			.toLowerCase()
			.includes(searchTerm);
	});
}

function isEventsSubjectFilter() {
	return (
		taxonomyFilters.subject.operator === 'equals' && taxonomyFilters.subject.value === 'Events'
	);
}

function matchesEventFilter(photo) {
	if (!isEventsSubjectFilter() || eventFilter === 'any') return true;
	const details = Array.isArray(photo.taxonomy?.subject_detail)
		? photo.taxonomy.subject_detail
		: [];
	if (eventFilter === 'untagged') return details.length === 0;
	const separator = eventFilter.indexOf(':');
	if (separator === -1) return true;
	const operation = eventFilter.slice(0, separator);
	const value = decodeURIComponent(eventFilter.slice(separator + 1));
	if (operation === 'tag') return details.includes(value);
	if (operation === 'without') return !details.includes(value);
	return true;
}

function matchesVisibilityFilter(photo) {
	if (visibilityFilter === 'public') return photo.published !== false;
	if (visibilityFilter === 'hidden') return photo.published === false;
	return true;
}

function matchesCollectionFilter(photo) {
	if (collectionFilter === 'all') return photo.browse?.all !== false;
	if (collectionFilter === 'featured:true') return photo.featured === true;
	if (collectionFilter === 'featured:false') return photo.featured !== true;
	return true;
}

function facetBasePhotos() {
	return libraryState.photos.filter(
		(photo) => matchesVisibilityFilter(photo) && matchesCollectionFilter(photo),
	);
}

function renderFilterOptions() {
	if (!libraryState) return;
	elements.collectionFilter.value = collectionFilter;
	elements.visibilityFilter.value = visibilityFilter;
	const photos = facetBasePhotos();
	for (const dimension of ['year', 'place', 'subject']) {
		const additionalMatcher = (photo) =>
			dimension === 'subject' ? true : matchesEventFilter(photo);
		const availableValues = availableFacetValues(photos, taxonomyFilters, dimension, {
			additionalMatcher,
		}).sort((a, b) =>
			dimension === 'year' ? b.localeCompare(a, undefined, { numeric: true }) : a.localeCompare(b),
		);
		const sourceValues = libraryState.options[`${dimension}s`] ?? [];
		const excludedValues = sourceValues.filter((value) =>
			hasExcludedFacetValue(photos, taxonomyFilters, dimension, value, {
				additionalMatcher,
			}),
		);
		renderTaxonomyFilter(
			elements[`${dimension}Filter`],
			dimension,
			availableValues,
			excludedValues,
		);
	}
	renderEventFilterOptions(photos);
}

function renderTaxonomyFilter(select, dimension, values, excludedValues) {
	const labels = { year: 'Year', place: 'Place', subject: 'Subject' };
	const label = labels[dimension];
	const current = encodeTaxonomyFilter(taxonomyFilters[dimension]);
	const currentValue = taxonomyFilters[dimension].value;
	if (
		currentValue &&
		!values.includes(currentValue) &&
		taxonomyFilters[dimension].operator === 'equals'
	) {
		values = [...values, currentValue];
	}
	if (
		currentValue &&
		!excludedValues.includes(currentValue) &&
		taxonomyFilters[dimension].operator === 'not-equals'
	) {
		excludedValues = [...excludedValues, currentValue];
	}
	select.innerHTML = [
		`<option value="any">Any ${label}</option>`,
		`<option value="missing">Missing ${label}</option>`,
		...values.map(
			(value) =>
				`<option value="equals:${encodeURIComponent(value)}">${escapeHtml(value)}</option>`,
		),
		excludedValues.length
			? `<optgroup label="Does not contain">${excludedValues
					.map(
						(value) =>
							`<option value="not-equals:${encodeURIComponent(value)}">Not ${escapeHtml(value)}</option>`,
					)
					.join('')}</optgroup>`
			: '',
	].join('');
	select.value = current;
}

function renderEventFilterOptions(photos) {
	const visible = isEventsSubjectFilter();
	elements.eventFilterField.hidden = !visible;
	if (!visible) return;
	const eventPhotos = photos.filter(
		(photo) =>
			matchesTaxonomyFilters(photo, taxonomyFilters) && photo.taxonomy?.subject?.includes('Events'),
	);
	const details = [
		...new Set(eventPhotos.flatMap((photo) => photo.taxonomy?.subject_detail ?? [])),
	].sort((a, b) => a.localeCompare(b));
	const currentValue = decodeEventFilterValue(eventFilter);
	if (currentValue && !details.includes(currentValue)) details.push(currentValue);
	elements.eventFilter.innerHTML = [
		'<option value="any">Any Event</option>',
		'<option value="untagged">Untagged Event</option>',
		...details.map(
			(value) => `<option value="tag:${encodeURIComponent(value)}">${escapeHtml(value)}</option>`,
		),
		...details.map(
			(value) =>
				`<option value="without:${encodeURIComponent(value)}">Without — ${escapeHtml(value)}</option>`,
		),
	].join('');
	elements.eventFilter.value = eventFilter;
}

function encodeTaxonomyFilter(filter) {
	if (!filter || filter.operator === 'any') return 'any';
	if (filter.operator === 'missing') return 'missing';
	return `${filter.operator}:${encodeURIComponent(filter.value)}`;
}

function decodeTaxonomyFilter(value) {
	if (value === 'missing') return { operator: 'missing' };
	const separator = value.indexOf(':');
	if (separator === -1) return { operator: 'any' };
	return {
		operator: value.slice(0, separator),
		value: decodeURIComponent(value.slice(separator + 1)),
	};
}

function decodeEventFilterValue(value) {
	const separator = value.indexOf(':');
	return separator === -1 ? '' : decodeURIComponent(value.slice(separator + 1));
}

function renderLibrary() {
	if (!libraryState) {
		elements.grid.innerHTML = '<div class="empty-grid">Loading library…</div>';
		return;
	}
	const photos = filteredPhotos();
	elements.count.textContent = `${photos.length} of ${libraryState.photos.length} photographs`;
	if (photos.length === 0) {
		elements.grid.innerHTML =
			'<div class="empty-grid">No photographs match the current filters.</div>';
		return;
	}
	elements.grid.innerHTML = photos
		.map(
			(photo) => `
			<article class="photo-card ${selectedIds.has(photo.id) ? 'selected' : ''}" data-photo-id="${escapeHtml(photo.id)}">
				${photo.featured ? '<span class="featured-badge">Featured</span>' : ''}
				<img src="${photo.imageUrl}" alt="" loading="lazy" />
				<div class="photo-card-content">
					<div class="photo-card-title">
						<input class="photo-select" type="checkbox" aria-label="Select ${escapeHtml(photo.id)}" ${selectedIds.has(photo.id) ? 'checked' : ''} />
						<span>${escapeHtml(photo.id)}</span>
						${photo.published === false ? '<span class="override-badge">Hidden</span>' : ''}
					</div>
					<p class="photo-card-summary">${escapeHtml(metadataSummary(photo))}</p>
				</div>
			</article>`,
		)
		.join('');

	elements.grid.querySelectorAll('.photo-card').forEach((card) => {
		const id = card.dataset.photoId;
		card.addEventListener('click', (event) => {
			if (event.target.matches('input')) return;
			selectedIds = new Set([id]);
			render();
		});
		card.querySelector('input').addEventListener('change', (event) => {
			if (event.target.checked) selectedIds.add(id);
			else selectedIds.delete(id);
			render();
		});
	});
}

function openFeaturedOrder() {
	featuredOrderDraft = libraryState.photos
		.map((photo, index) => ({ photo, index }))
		.filter(({ photo }) => photo.featured)
		.sort((a, b) => {
			const orderA = validFeaturedOrder(a.photo.featured_order);
			const orderB = validFeaturedOrder(b.photo.featured_order);
			if (orderA === null && orderB !== null) return 1;
			if (orderA !== null && orderB === null) return -1;
			if (orderA !== orderB) return (orderA ?? 0) - (orderB ?? 0);
			return a.index - b.index;
		})
		.map(({ photo }) => photo.id);
	renderFeaturedOrder();
	elements.featuredOrderDialog.showModal();
}

function renderFeaturedOrder() {
	if (featuredOrderDraft.length === 0) {
		elements.featuredOrderList.innerHTML =
			'<div class="empty-grid">No photographs are currently Featured.</div>';
		elements.saveFeaturedOrder.disabled = true;
		return;
	}
	elements.saveFeaturedOrder.disabled = false;
	const photosById = new Map(libraryState.photos.map((photo) => [photo.id, photo]));
	elements.featuredOrderList.innerHTML = featuredOrderDraft
		.map((id, index) => {
			const photo = photosById.get(id);
			return `<article class="featured-order-item" draggable="true" data-featured-id="${escapeHtml(id)}">
				<span class="drag-handle" aria-hidden="true">⋮⋮</span>
				<span class="featured-position">${index + 1}</span>
				<img src="${photo.imageUrl}" alt="" loading="lazy" />
				<div class="featured-order-details"><strong>${escapeHtml(id)}</strong><span>${escapeHtml(metadataSummary(photo))}${photo.published === false ? ' · Hidden' : ''}</span></div>
				<div class="featured-order-actions">
					<button class="button secondary small" type="button" data-move-featured="up" aria-label="Move ${escapeHtml(id)} up" ${index === 0 ? 'disabled' : ''}>↑</button>
					<button class="button secondary small" type="button" data-move-featured="down" aria-label="Move ${escapeHtml(id)} down" ${index === featuredOrderDraft.length - 1 ? 'disabled' : ''}>↓</button>
				</div>
			</article>`;
		})
		.join('');

	elements.featuredOrderList.querySelectorAll('.featured-order-item').forEach((item) => {
		item.addEventListener('dragstart', (event) => {
			draggedFeaturedId = item.dataset.featuredId;
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', draggedFeaturedId);
			item.classList.add('dragging');
		});
		item.addEventListener('dragend', () => {
			draggedFeaturedId = null;
			item.classList.remove('dragging');
		});
		item.addEventListener('dragover', (event) => {
			event.preventDefault();
			event.dataTransfer.dropEffect = 'move';
		});
		item.addEventListener('drop', (event) => {
			event.preventDefault();
			moveFeaturedBefore(
				draggedFeaturedId || event.dataTransfer.getData('text/plain'),
				item.dataset.featuredId,
			);
		});
		item.querySelectorAll('[data-move-featured]').forEach((button) => {
			button.addEventListener('click', () =>
				moveFeaturedBy(item.dataset.featuredId, button.dataset.moveFeatured),
			);
		});
	});
}

function moveFeaturedBefore(movedId, targetId) {
	if (!movedId || movedId === targetId) return;
	const from = featuredOrderDraft.indexOf(movedId);
	let to = featuredOrderDraft.indexOf(targetId);
	if (from < 0 || to < 0) return;
	featuredOrderDraft.splice(from, 1);
	if (from < to) to -= 1;
	featuredOrderDraft.splice(to, 0, movedId);
	renderFeaturedOrder();
}

function moveFeaturedBy(id, direction) {
	const from = featuredOrderDraft.indexOf(id);
	const to = direction === 'up' ? from - 1 : from + 1;
	if (from < 0 || to < 0 || to >= featuredOrderDraft.length) return;
	[featuredOrderDraft[from], featuredOrderDraft[to]] = [
		featuredOrderDraft[to],
		featuredOrderDraft[from],
	];
	renderFeaturedOrder();
}

async function saveFeaturedOrder() {
	elements.featuredOrderDialog.close();
	await mutate('/api/featured-order', { ids: featuredOrderDraft }, 'Featured Works order saved.');
}

function validFeaturedOrder(value) {
	return Number.isInteger(value) && value > 0 ? value : null;
}

function renderEditor() {
	if (!libraryState || selectedIds.size === 0) {
		elements.editor.innerHTML = `
			<div class="empty-state">
				<h2>Metadata</h2>
				<p>Select one or more photographs to edit their metadata.</p>
			</div>`;
		return;
	}
	const photos = libraryState.photos.filter((photo) => selectedIds.has(photo.id));
	if (photos.length === 1) renderSingleEditor(photos[0]);
	else renderBatchEditor(photos);
}

function renderSingleEditor(photo) {
	const isEvent = photo.taxonomy.subject.includes('Events');
	const hasOrphanedEventDetails =
		Array.isArray(photo.taxonomy.subject_detail) &&
		photo.taxonomy.subject_detail.length > 0 &&
		!isEvent;
	elements.editor.innerHTML = `
		<div>
			<p class="eyebrow">Individual edit</p>
			<h2>${escapeHtml(photo.id)}</h2>
			<p class="muted">${escapeHtml(photo.file)}</p>
			<img class="editor-preview" src="${photo.previewUrl}" alt="" />
			<form id="single-editor-form">
				${selectField('single-year', 'Year', libraryState.options.years, photo.taxonomy.year[0] || '', 'year')}
				${selectField('single-place', 'Place', libraryState.options.places, photo.taxonomy.place[0] || '', 'place')}
				${subjectField('single-subjects', photo.taxonomy.subject, 'single')}
				${isEvent ? eventDetailField('single-event-details', photo.taxonomy.subject_detail ?? [], 'single') : ''}
				${hasOrphanedEventDetails ? '<p class="warning-note">This photo has Event detail metadata but does not include Subject = Events. Add Events before editing those values.</p>' : ''}
				${booleanChecks('single', photo.browse, photo.featured, photo.published !== false)}
				<button class="button primary" type="submit">Save metadata</button>
			</form>
		</div>`;
	wireMetadataControls(elements.editor);
	document.querySelector('#single-editor-form').addEventListener('submit', async (event) => {
		event.preventDefault();
		const update = {
			year: valueOf('#single-year'),
			place: valueOf('#single-place'),
			subjects: {
				operation: 'replace',
				values: checkedValues('#single-subjects'),
			},
			browse: {
				all: checked('#single-browse-all'),
				year: checked('#single-browse-year'),
				place: checked('#single-browse-place'),
				subject: checked('#single-browse-subject'),
			},
			featured: checked('#single-featured'),
			published: checked('#single-published'),
		};
		if (isEvent) {
			update.eventDetails = {
				operation: 'replace',
				values: checkedValues('#single-event-details'),
			};
		}
		await mutate('/api/update', { ids: [photo.id], update }, 'Metadata saved.');
	});
}

function renderBatchEditor(photos) {
	const year = commonValue(photos.map((photo) => photo.taxonomy.year[0] || ''));
	const place = commonValue(photos.map((photo) => photo.taxonomy.place[0] || ''));
	const subjectState = commonValue(
		photos.map((photo) => [...photo.taxonomy.subject].sort().join('\u0000')),
	);
	const commonSubjects =
		subjectState === undefined || subjectState === '' ? [] : subjectState.split('\u0000');
	const browseAll = commonValue(photos.map((photo) => photo.browse.all !== false));
	const browseYear = commonValue(photos.map((photo) => photo.browse.year));
	const browsePlace = commonValue(photos.map((photo) => photo.browse.place));
	const browseSubject = commonValue(photos.map((photo) => photo.browse.subject));
	const featured = commonValue(photos.map((photo) => photo.featured));
	const published = commonValue(photos.map((photo) => photo.published !== false));
	const allEvents = photos.every((photo) => photo.taxonomy.subject.includes('Events'));
	const someEvents = photos.some((photo) => photo.taxonomy.subject.includes('Events'));
	const eventDetailState = allEvents
		? commonValue(
				photos.map((photo) => [...(photo.taxonomy.subject_detail ?? [])].sort().join('\u0000')),
			)
		: undefined;
	const commonEventDetails =
		eventDetailState === undefined || eventDetailState === ''
			? []
			: eventDetailState.split('\u0000');

	elements.editor.innerHTML = `
		<div>
			<p class="eyebrow">Batch edit</p>
			<h2>${photos.length} photographs selected</h2>
			<p class="field-note">Edit the values and save. Fields marked mixed keep each photograph's current value until you choose a replacement.</p>
			<form id="batch-editor-form">
				${batchSelect('batch-year', 'Year', libraryState.options.years, year, 'year')}
				${batchSelect('batch-place', 'Place', libraryState.options.places, place, 'place')}
				<div class="field">
					<label for="batch-subject-operation">Subjects${subjectState === undefined ? ' — mixed' : ''}</label>
					<select id="batch-subject-operation">
						<option value="add" ${subjectState === undefined ? 'selected' : ''}>Add selected subjects</option>
						<option value="remove">Remove selected subjects</option>
						<option value="replace" ${subjectState !== undefined ? 'selected' : ''}>Replace subject list</option>
					</select>
					<div class="field-group">${subjectField('batch-subjects', commonSubjects, 'batch')}</div>
				</div>
				${
					allEvents
						? `<div class="field">
							<label for="batch-event-operation">Event details${eventDetailState === undefined ? ' — mixed' : ''}</label>
							<select id="batch-event-operation">
								<option value="add" ${eventDetailState === undefined ? 'selected' : ''}>Add selected Event details</option>
								<option value="remove">Remove selected Event details</option>
								<option value="replace" ${eventDetailState !== undefined ? 'selected' : ''}>Replace Event detail list</option>
							</select>
							<div class="field-group">${eventDetailField('batch-event-details', commonEventDetails, 'batch')}</div>
						</div>`
						: someEvents
							? '<p class="warning-note">Event detail editing is disabled because this selection mixes Event and non-Event photographs.</p>'
							: ''
				}
				${batchBoolean('batch-browse-all', 'Show in All', browseAll)}
				${batchBoolean('batch-browse-year', 'Show in Year', browseYear)}
				${batchBoolean('batch-browse-place', 'Show in Place', browsePlace)}
				${batchBoolean('batch-browse-subject', 'Show in Subject', browseSubject)}
				${batchBoolean('batch-featured', 'Featured', featured)}
				${batchBoolean('batch-published', 'Visible on public site', published)}
				<button class="button primary" type="submit">Save metadata</button>
			</form>
		</div>`;
	wireMetadataControls(elements.editor);
	document.querySelector('#batch-editor-form').addEventListener('submit', async (event) => {
		event.preventDefault();
		const update = {
			subjects: {
				operation: valueOf('#batch-subject-operation'),
				values: checkedValues('#batch-subjects'),
			},
		};
		if (allEvents) {
			update.eventDetails = {
				operation: valueOf('#batch-event-operation'),
				values: checkedValues('#batch-event-details'),
			};
		}
		for (const field of ['year', 'place']) {
			const value = valueOf(`#batch-${field}`);
			if (value !== mixedValue) update[field] = value;
		}
		for (const [id, dimension] of [
			['batch-browse-all', 'all'],
			['batch-browse-year', 'year'],
			['batch-browse-place', 'place'],
			['batch-browse-subject', 'subject'],
		]) {
			const value = valueOf(`#${id}`);
			if (value !== mixedValue) {
				update.browse ||= {};
				update.browse[dimension] = value === 'true';
			}
		}
		for (const field of ['featured', 'published']) {
			const value = valueOf(`#batch-${field}`);
			if (value !== mixedValue) update[field] = value === 'true';
		}
		await mutate('/api/update', { ids: [...selectedIds], update }, 'Batch metadata saved.');
	});
}

function selectField(id, label, values, current, kind) {
	return `<div class="field">
		<label for="${id}">${label}</label>
		<div class="field-row">
			<select id="${id}">${optionsHtml(values, current, `No ${label.toLowerCase()}`)}</select>
			<button type="button" class="button secondary small" data-new-kind="${kind}" data-new-target="${id}">+ New</button>
		</div>
	</div>`;
}

function batchSelect(id, label, values, common, kind) {
	const mixedOption =
		common === undefined
			? `<option value="${mixedValue}" selected>Mixed — keep individual values</option>`
			: '';
	return `<div class="field">
		<label for="${id}">${label}${common === undefined ? ' — mixed' : ''}</label>
		<div class="field-row">
			<select id="${id}">${mixedOption}${optionsHtml(values, common ?? '', `No ${label.toLowerCase()}`)}</select>
			<button type="button" class="button secondary small" data-new-kind="${kind}" data-new-target="${id}">+ New</button>
		</div>
	</div>`;
}

function batchBoolean(id, label, common) {
	return `<div class="field">
		<label for="${id}">${label}${common === undefined ? ' — mixed' : ''}</label>
		<select id="${id}">
			${common === undefined ? `<option value="${mixedValue}" selected>Mixed — keep individual values</option>` : ''}
			<option value="true" ${common === true ? 'selected' : ''}>Yes</option>
			<option value="false" ${common === false ? 'selected' : ''}>No</option>
		</select>
	</div>`;
}

function subjectField(id, selected, context) {
	const choices = libraryState.options.subjects
		.map(
			(subject) =>
				`<label class="subject-chip"><input type="checkbox" value="${escapeHtml(subject)}" ${selected.includes(subject) ? 'checked' : ''} />${escapeHtml(subject)}</label>`,
		)
		.join('');
	return `<div class="field" id="${id}">
		<span class="field-label">Subjects</span>
		<div class="subject-options">${choices || '<span class="field-note">No subjects yet.</span>'}</div>
		<button type="button" class="button secondary small" data-new-subject="${context}" data-subject-target="${id}">+ New subject</button>
	</div>`;
}

function eventDetailField(id, selected, context, subjectTarget) {
	const values = [...new Set([...selected, ...libraryState.options.eventDetails])].sort();
	const choices = values
		.map(
			(value) =>
				`<label class="subject-chip"><input type="checkbox" value="${escapeHtml(value)}" ${selected.includes(value) ? 'checked' : ''} />${escapeHtml(value)}</label>`,
		)
		.join('');
	return `<div class="field" id="${id}" ${subjectTarget ? `data-event-subject-target="${subjectTarget}" ${selected.length === 0 ? 'hidden' : ''}` : ''}>
		<span class="field-label">Event</span>
		<div class="subject-options">${choices || '<span class="field-note">No Event details yet.</span>'}</div>
		<button type="button" class="button secondary small" data-new-event="${context}" data-event-target="${id}">+ New Event</button>
	</div>`;
}

function booleanChecks(prefix, browse, featured, published) {
	return `<div class="field-group">
		<label class="check-row"><input id="${prefix}-browse-all" type="checkbox" ${browse.all !== false ? 'checked' : ''} /> Show in All</label>
		<label class="check-row"><input id="${prefix}-browse-year" type="checkbox" ${browse.year ? 'checked' : ''} /> Show in Year</label>
		<label class="check-row"><input id="${prefix}-browse-place" type="checkbox" ${browse.place ? 'checked' : ''} /> Show in Place</label>
		<label class="check-row"><input id="${prefix}-browse-subject" type="checkbox" ${browse.subject ? 'checked' : ''} /> Show in Subject</label>
		<label class="check-row"><input id="${prefix}-featured" type="checkbox" ${featured ? 'checked' : ''} /> Featured</label>
		<label class="check-row"><input id="${prefix}-published" type="checkbox" ${published ? 'checked' : ''} /> Visible on public site</label>
	</div>`;
}

function wireMetadataControls(container) {
	container.querySelectorAll('[id$="-published"]').forEach((master) => {
		const prefix = master.id.slice(0, -'-published'.length);
		const browseControls = container.querySelectorAll(`[id^="${prefix}-browse-"]`);
		const updateBrowseControls = () => {
			const hidden = master.type === 'checkbox' ? !master.checked : master.value === 'false';
			browseControls.forEach((control) => {
				control.disabled = hidden;
			});
		};
		master.addEventListener('change', updateBrowseControls);
		updateBrowseControls();
	});

	container.querySelectorAll('[data-new-kind]').forEach((button) => {
		button.addEventListener('click', () => {
			const value = requestNewValue(button.dataset.newKind);
			if (!value) return;
			const select = document.querySelector(`#${button.dataset.newTarget}`);
			if (![...select.options].some((option) => option.value === value))
				select.add(new Option(value, value));
			select.value = value;
		});
	});
	container.querySelectorAll('[data-new-subject]').forEach((button) => {
		button.addEventListener('click', () => {
			const value = requestNewValue('subject');
			if (!value) return;
			const options = document.querySelector(`#${button.dataset.subjectTarget} .subject-options`);
			options.querySelector('.field-note')?.remove();
			if (![...options.querySelectorAll('input')].some((input) => input.value === value)) {
				const label = document.createElement('label');
				label.className = 'subject-chip';
				label.innerHTML = `<input type="checkbox" value="${escapeHtml(value)}" checked />${escapeHtml(value)}`;
				options.append(label);
			}
		});
	});
	container.querySelectorAll('[data-new-event]').forEach((button) => {
		button.addEventListener('click', () => {
			const value = requestNewValue('eventDetail');
			if (!value) return;
			const options = document.querySelector(`#${button.dataset.eventTarget} .subject-options`);
			options.querySelector('.field-note')?.remove();
			if (![...options.querySelectorAll('input')].some((input) => input.value === value)) {
				const label = document.createElement('label');
				label.className = 'subject-chip';
				label.innerHTML = `<input type="checkbox" value="${escapeHtml(value)}" checked />${escapeHtml(value)}`;
				options.append(label);
			}
		});
	});
	container.querySelectorAll('[data-event-subject-target]').forEach((field) => {
		const target = `#${field.dataset.eventSubjectTarget}`;
		const updateVisibility = () => {
			field.hidden = !checkedValues(target).includes('Events');
		};
		container
			.querySelectorAll(`${target} input[type="checkbox"]`)
			.forEach((input) => input.addEventListener('change', updateVisibility));
		updateVisibility();
	});
}

function requestNewValue(kind) {
	const labels = { year: 'year', place: 'place', subject: 'subject', eventDetail: 'Event' };
	const value = window.prompt(`New ${labels[kind]}:`)?.trim();
	if (!value) return null;
	if (kind === 'year' && !/^[1-9]\d{3}$/.test(value)) {
		showNotice('Year must contain four digits.', true);
		return null;
	}
	const key =
		kind === 'year'
			? 'years'
			: kind === 'place'
				? 'places'
				: kind === 'eventDetail'
					? 'eventDetails'
					: 'subjects';
	if (!libraryState.options[key].includes(value)) libraryState.options[key].push(value);
	return value;
}

function selectVisible() {
	for (const photo of filteredPhotos()) selectedIds.add(photo.id);
	render();
}

function updateSelectionControls() {
	elements.selectionCount.textContent = `${selectedIds.size} selected`;
	elements.deleteButton.disabled = selectedIds.size === 0;
}

function openStatus() {
	const report = libraryState.consistency;
	elements.statusContent.innerHTML = [
		statusGroup(
			'Metadata entries with missing files',
			report.missingFiles,
			(item) => `${item.id} — ${item.file}`,
		),
		statusGroup('Image files without metadata', report.orphanFiles, (item) => item),
		statusGroup('Duplicate photo IDs', report.duplicateIds, (item) => item),
		statusGroup('Duplicate metadata filenames', report.duplicateFiles, (item) => item),
		statusGroup(
			'Event details without Subject = Events',
			report.invalidSubjectDetails,
			(item) => item.id,
		),
	].join('');
	if (report.missingFiles.length > 0) {
		elements.statusContent.insertAdjacentHTML(
			'beforeend',
			`<div class="dialog-actions"><button id="remove-missing-button" class="button danger">Review removal of missing-file metadata</button></div>`,
		);
		document
			.querySelector('#remove-missing-button')
			.addEventListener('click', removeMissingMetadata);
	}
	elements.statusDialog.showModal();
}

function statusGroup(title, items, format) {
	return `<section class="status-group"><h3>${title} (${items.length})</h3>${
		items.length
			? items.map((item) => `<div class="status-item">${escapeHtml(format(item))}</div>`).join('')
			: '<p class="muted">None</p>'
	}</section>`;
}

async function removeMissingMetadata() {
	const items = libraryState.consistency.missingFiles;
	const preview = items.map((item) => `${item.id}: ${item.file}`).join('\n');
	if (
		!window.confirm(
			`Remove only these metadata entries?\n\n${preview}\n\nNo image files will be deleted.`,
		)
	)
		return;
	elements.statusDialog.close();
	await mutate(
		'/api/remove-missing-metadata',
		{ ids: items.map((item) => item.id), confirm: true },
		'Removed missing-file metadata entries.',
	);
}

function openDelete() {
	const photos = libraryState.photos.filter((photo) => selectedIds.has(photo.id));
	elements.deletePreview.innerHTML = photos
		.map(
			(photo) =>
				`<div class="preview-item"><strong>${escapeHtml(photo.id)}</strong><br />Image: ${escapeHtml(photo.file)}<br />Metadata: ${escapeHtml(metadataSummary(photo))}</div>`,
		)
		.join('');
	elements.deleteConfirmation.checked = false;
	elements.confirmDelete.disabled = true;
	elements.deleteDialog.showModal();
}

async function confirmDelete() {
	const ids = [...selectedIds];
	elements.deleteDialog.close();
	try {
		libraryState = await api('/api/delete', {
			revision: libraryState.revision,
			ids,
			confirm: true,
		});
		selectedIds.clear();
		render();
		showNotice(`Deleted ${ids.length} photograph(s).`);
	} catch (error) {
		showNotice(error.message, true);
		if (error.status === 409) await loadState();
	}
}

function openImport() {
	if (!libraryState.incoming.length) {
		showNotice('No JPG or JPEG files are currently in incoming/.', true);
		return;
	}
	importDraft = {
		selected: new Set(libraryState.incoming.map((item) => item.name)),
		defaults: emptyMetadata(),
		overrides: new Map(),
		previewed: false,
	};
	renderImport();
	elements.importDialog.showModal();
}

function emptyMetadata() {
	return {
		year: '',
		place: '',
		subjects: [],
		eventDetails: [],
		browse: { all: true, year: true, place: true, subject: true },
		featured: false,
		published: true,
	};
}

function renderImport() {
	const defaults = importDraft.defaults;
	elements.importContent.innerHTML = `
		<div class="import-layout">
			<section class="import-settings">
				<h3>Batch defaults</h3>
				${importMetadataFields('import-default', defaults)}
				<div class="inline-actions">
					<button id="clear-overrides-button" class="button secondary small" type="button">Apply defaults to all</button>
				</div>
			</section>
			<section>
				<div class="section-heading"><h3>Incoming photographs</h3><span class="muted">${importDraft.selected.size} selected</span></div>
				<div class="incoming-grid">${libraryState.incoming.map(importCard).join('')}</div>
			</section>
		</div>
		<div id="import-override-panel"></div>
		<div id="import-preview" class="import-preview" hidden></div>
		<div class="dialog-actions">
			<button class="button secondary" type="button" data-close-import>Cancel</button>
			<button id="preview-import-button" class="button primary" type="button">Preview import</button>
		</div>`;
	wireMetadataControls(elements.importContent);
	document
		.querySelector('[data-close-import]')
		.addEventListener('click', () => elements.importDialog.close());
	document.querySelector('#clear-overrides-button').addEventListener('click', () => {
		syncImportDefaults();
		importDraft.overrides.clear();
		importDraft.previewed = false;
		renderImport();
	});
	document.querySelector('#preview-import-button').addEventListener('click', previewImport);
	elements.importContent.querySelectorAll('[data-incoming-select]').forEach((input) => {
		input.addEventListener('change', () => {
			syncImportDefaults();
			if (input.checked) importDraft.selected.add(input.dataset.incomingSelect);
			else importDraft.selected.delete(input.dataset.incomingSelect);
			importDraft.previewed = false;
			renderImport();
		});
	});
	elements.importContent.querySelectorAll('[data-customize-incoming]').forEach((button) => {
		button.addEventListener('click', () => openImportOverride(button.dataset.customizeIncoming));
	});
}

function importCard(item) {
	const overridden = importDraft.overrides.has(item.name);
	return `<article class="photo-card ${importDraft.selected.has(item.name) ? 'selected' : ''}">
		<img src="${item.imageUrl}" alt="" loading="lazy" />
		<div class="photo-card-content">
			<div class="photo-card-title"><input class="photo-select" type="checkbox" data-incoming-select="${escapeHtml(item.name)}" ${importDraft.selected.has(item.name) ? 'checked' : ''} /><span>${escapeHtml(item.name)}</span></div>
			<div class="incoming-card-actions"><span class="override-badge">${overridden ? 'Customized' : 'Uses defaults'}</span><button class="button secondary small" type="button" data-customize-incoming="${escapeHtml(item.name)}">Customize</button></div>
		</div>
	</article>`;
}

function importMetadataFields(prefix, metadata) {
	return `
		${selectField(`${prefix}-year`, 'Year', libraryState.options.years, metadata.year, 'year')}
		${selectField(`${prefix}-place`, 'Place', libraryState.options.places, metadata.place, 'place')}
		${subjectField(`${prefix}-subjects`, metadata.subjects, prefix)}
		${eventDetailField(`${prefix}-event-details`, metadata.eventDetails ?? [], prefix, `${prefix}-subjects`)}
		${booleanChecks(prefix, metadata.browse, metadata.featured, metadata.published)}`;
}

function syncImportDefaults() {
	importDraft.defaults = readImportMetadata('import-default');
}

function openImportOverride(name) {
	syncImportDefaults();
	const current = structuredClone(importDraft.overrides.get(name) || importDraft.defaults);
	const panel = document.querySelector('#import-override-panel');
	panel.innerHTML = `<hr class="divider" /><p class="eyebrow">Per-photo override</p><h3>${escapeHtml(name)}</h3>${importMetadataFields('import-override', current)}<div class="inline-actions"><button id="save-import-override" type="button" class="button primary">Save override</button><button id="remove-import-override" type="button" class="button secondary">Use defaults</button></div>`;
	wireMetadataControls(panel);
	document.querySelector('#save-import-override').addEventListener('click', () => {
		const metadata = readImportMetadata('import-override');
		validateMetadata(metadata);
		importDraft.overrides.set(name, metadata);
		importDraft.previewed = false;
		renderImport();
	});
	document.querySelector('#remove-import-override').addEventListener('click', () => {
		importDraft.overrides.delete(name);
		importDraft.previewed = false;
		renderImport();
	});
	panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function readImportMetadata(prefix) {
	const subjects = checkedValues(`#${prefix}-subjects`);
	return {
		year: valueOf(`#${prefix}-year`),
		place: valueOf(`#${prefix}-place`),
		subjects,
		eventDetails: subjects.includes('Events') ? checkedValues(`#${prefix}-event-details`) : [],
		browse: {
			all: checked(`#${prefix}-browse-all`),
			year: checked(`#${prefix}-browse-year`),
			place: checked(`#${prefix}-browse-place`),
			subject: checked(`#${prefix}-browse-subject`),
		},
		featured: checked(`#${prefix}-featured`),
		published: checked(`#${prefix}-published`),
	};
}

function previewImport() {
	try {
		syncImportDefaults();
		const items = buildImportItems();
		if (items.length === 0) throw new Error('Select at least one incoming photograph.');
		const preview = document.querySelector('#import-preview');
		preview.hidden = false;
		preview.innerHTML = `<p class="eyebrow">Final preview</p><h3>${items.length} photographs will be imported</h3><div class="preview-list">${items
			.map(
				(item) =>
					`<div class="preview-item"><strong>${escapeHtml(item.name)}</strong><br />${escapeHtml(importSummary(item.metadata))}</div>`,
			)
			.join(
				'',
			)}</div><div class="dialog-actions"><button id="confirm-import-button" class="button primary" type="button">Confirm import</button></div>`;
		importDraft.previewed = true;
		document.querySelector('#confirm-import-button').addEventListener('click', confirmImport);
		preview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	} catch (error) {
		showNotice(error.message, true);
	}
}

function buildImportItems() {
	return libraryState.incoming
		.filter((item) => importDraft.selected.has(item.name))
		.map((item) => {
			const metadata = structuredClone(
				importDraft.overrides.get(item.name) || importDraft.defaults,
			);
			validateMetadata(metadata);
			return { name: item.name, metadata };
		});
}

async function confirmImport() {
	const button = document.querySelector('#confirm-import-button');
	button.disabled = true;
	button.textContent = 'Importing and preprocessing…';
	try {
		const items = buildImportItems();
		const response = await api('/api/import', { revision: libraryState.revision, items });
		libraryState = response;
		importDraft = null;
		elements.importDialog.close();
		selectedIds.clear();
		render();
		showPreprocessingReport(response.preprocessing, `Imported ${items.length} photograph(s).`);
	} catch (error) {
		showNotice(error.message, true);
	} finally {
		button.disabled = false;
		button.textContent = 'Confirm import';
	}
}

async function retryPreprocessing(event) {
	const button = event.currentTarget;
	button.disabled = true;
	button.textContent = 'Preprocessing…';
	try {
		libraryState = await api('/api/preprocess', {});
		render();
		showPreprocessingReport(libraryState.preprocessing);
	} catch (error) {
		showNotice(error.message, true);
	} finally {
		button.disabled = false;
		button.textContent = 'Retry preprocessing';
	}
}

function showPreprocessingReport({ optimization, analysis, failures }, prefix = '') {
	const summary = [
		prefix,
		`JPEGs optimized or restored: ${optimization.processed}; skipped: ${optimization.skipped}.`,
		`Analyzed: ${analysis.processed}; skipped: ${analysis.skipped}.`,
	];
	if (failures.length)
		summary.push('Preprocessing incomplete. Use Retry preprocessing.', ...failures);
	showNotice(summary.filter(Boolean).join(' '), failures.length > 0);
}

function validateMetadata(metadata) {
	if (metadata.year && !/^[1-9]\d{3}$/.test(metadata.year))
		throw new Error('Year must contain four digits.');
	for (const dimension of ['year', 'place', 'subject']) {
		const hasValue =
			dimension === 'subject' ? metadata.subjects.length > 0 : Boolean(metadata[dimension]);
		if (metadata.browse[dimension] && !hasValue)
			throw new Error(`Show in ${capitalize(dimension)} requires a ${dimension} value.`);
	}
	if (metadata.eventDetails.length > 0 && !metadata.subjects.includes('Events'))
		throw new Error('Event details require Subject = Events.');
}

async function mutate(route, payload, successMessage) {
	try {
		libraryState = await api(route, { revision: libraryState.revision, ...payload });
		render();
		showNotice(successMessage);
	} catch (error) {
		showNotice(error.message, true);
		if (error.status === 409) await loadState();
	}
}

async function api(route, body) {
	const response = await fetch(route, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Photo-Manager-Token': token },
		body: JSON.stringify(body),
	});
	const result = await response.json();
	if (!response.ok) {
		const error = new Error(result.error || 'The manager request failed.');
		error.status = response.status;
		throw error;
	}
	return result;
}

function optionsHtml(values, current, emptyLabel) {
	const unique = [...new Set([current, ...values].filter(Boolean))];
	return `<option value="">${escapeHtml(emptyLabel)}</option>${unique
		.map(
			(value) =>
				`<option value="${escapeHtml(value)}" ${value === current ? 'selected' : ''}>${escapeHtml(value)}</option>`,
		)
		.join('')}`;
}

function metadataSummary(photo) {
	return [
		photo.taxonomy.year.join(', ') || 'No year',
		photo.taxonomy.place.join(', ') || 'No place',
		photo.taxonomy.subject.join(', ') || 'No subject',
	]
		.filter(Boolean)
		.join(' · ');
}

function importSummary(metadata) {
	const visible = Object.entries(metadata.browse)
		.filter(([, value]) => value)
		.map(([key]) => capitalize(key))
		.join(', ');
	return [
		[
			metadata.year || 'No year',
			metadata.place || 'No place',
			metadata.subjects.join(', ') || 'No subject',
			metadata.eventDetails.join(', ') || '',
		].join(' | '),
		`Visible in: ${visible || 'Nowhere'}`,
		metadata.featured ? 'Featured' : '',
		metadata.published ? 'Public' : 'Hidden from public site',
	]
		.filter(Boolean)
		.join(' · ');
}

function commonValue(values) {
	return values.every((value) => value === values[0]) ? values[0] : undefined;
}

function checked(selector) {
	return document.querySelector(selector).checked;
}

function valueOf(selector) {
	return document.querySelector(selector).value;
}

function checkedValues(selector) {
	return [...document.querySelectorAll(`${selector} input[type="checkbox"]:checked`)].map(
		(input) => input.value,
	);
}

function showNotice(message, error = false) {
	elements.notice.textContent = message;
	elements.notice.classList.toggle('error', error);
	elements.notice.hidden = false;
	window.clearTimeout(showNotice.timeout);
	showNotice.timeout = window.setTimeout(() => (elements.notice.hidden = true), 5000);
}

function escapeHtml(value) {
	return String(value ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#039;');
}

function capitalize(value) {
	return value.charAt(0).toUpperCase() + value.slice(1);
}
