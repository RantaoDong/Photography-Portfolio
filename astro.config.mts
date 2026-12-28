import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isPublicPhoto, loadGallery } from './src/data/galleryData.ts';

const imageModule = fileURLToPath(
	new URL('./src/data/gallery-image-modules.ts', import.meta.url),
).replaceAll('\\', '/');
const galleryMetadataFile = fileURLToPath(
	new URL('./src/gallery/gallery.yaml', import.meta.url),
).replaceAll('\\', '/');

// https://astro.build/config
export default defineConfig({
	site: 'https://rantaodong.github.io',
	base: 'Photography-Portfolio',
	vite: {
		plugins: [
			tailwindcss(),
			{
				name: 'reload-gallery-metadata',
				apply: 'serve',
				handleHotUpdate({ file, server }) {
					if (file.replaceAll('\\', '/') !== galleryMetadataFile) return;
					// The catalog is read from disk, outside Vite's normal module dependency graph.
					server.ws.send({ type: 'full-reload' });
					return [];
				},
			},
			{
				name: 'public-gallery-images',
				apply: 'build',
				enforce: 'pre',
				async load(id) {
					if (id !== imageModule) return;
					const { photos } = await loadGallery('src/gallery/gallery.yaml');
					const paths = photos
						.filter(isPublicPhoto)
						.map((photo) => {
							return '/src/gallery/' + photo.file.replaceAll('\\', '/');
						})
						.filter((path) => existsSync(new URL('.' + path, import.meta.url)));
					const imports = paths.map((path, i) => `import image${i} from ${JSON.stringify(path)};`);
					const modules = paths.map((path, i) => `${JSON.stringify(path)}: { default: image${i} }`);
					return `${imports.join('\n')}\nexport default {${modules.join(',')}};`;
				},
			},
		],
	},
});
