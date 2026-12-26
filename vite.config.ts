import { defineConfig, type Plugin } from 'vite';

/** The preview runs inside a host frame with its own policy; ours would block the host's scripts. */
function dropOwnCsp(): Plugin {
  return {
    name: 'drop-own-csp',
    transformIndexHtml: (html) =>
      html.replace(
        /\s*<!--\s*Nothing this page loads[\s\S]*?-->\s*<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/,
        '',
      ),
  };
}

/**
 * `npm run build` makes the site in dist/.
 *
 * `npm run build:artifact` makes a preview for hosting inside a sandboxed
 * frame (such as a Claude artifact): relative paths, readable unminified
 * code, and the page's own Content-Security-Policy removed, because the host
 * frame applies its own.
 */
export default defineConfig(({ mode }) => {
  const preview = mode === 'artifact';
  return {
    base: preview ? './' : '/',
    plugins: preview ? [dropOwnCsp()] : [],
    define: { __PREVIEW__: JSON.stringify(preview) },
    worker: { format: 'es' },
    build: {
      target: 'es2022',
      sourcemap: !preview,
      minify: !preview,
      outDir: preview ? 'dist-artifact' : 'dist',
      // three.js alone is ~600 kB minified; that's expected.
      chunkSizeWarningLimit: 900,
      // Keep the audio worklet a real file: a data: URL would need 'unsafe' script rules.
      assetsInlineLimit: (file: string) => (file.endsWith('.js') ? false : undefined),
    },
  };
});
