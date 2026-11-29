import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'prerender-features-page',
        apply: 'build',
        generateBundle(_options, bundle): void {
          const indexAsset = Object.values(bundle).find(
            (asset) => asset.type === 'asset' && asset.fileName === 'index.html'
          );
          if (!indexAsset || indexAsset.type !== 'asset') {
            throw new Error('Could not find the built index.html asset for the features page.');
          }

          let html = typeof indexAsset.source === 'string'
            ? indexAsset.source
            : new TextDecoder().decode(indexAsset.source);
          const title = 'Creator Rights Management Features | Creator Rights Manager';
          const description =
            'Explore creator rights management features for influencer and UGC agencies, including usage permissions, license dates, expiration monitoring and campaign clearance.';
          const replaceMeta = (pattern: RegExp, replacement: string) => {
            html = html.replace(pattern, replacement);
          };

          replaceMeta(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`);
          replaceMeta(
            /<meta name="description" content="[^"]*"\s*\/>/,
            `<meta name="description" content="${description}" />`
          );
          replaceMeta(
            /<link rel="canonical" href="[^"]*"\s*\/>/,
            '<link rel="canonical" href="https://backend-integration-five.vercel.app/features" />'
          );
          replaceMeta(
            /<meta property="og:title" content="[^"]*"\s*\/>/,
            `<meta property="og:title" content="${title}" />`
          );
          replaceMeta(
            /<meta property="og:description" content="[^"]*"\s*\/>/,
            `<meta property="og:description" content="${description}" />`
          );
          replaceMeta(
            /<meta property="og:url" content="[^"]*"\s*\/>/,
            '<meta property="og:url" content="https://backend-integration-five.vercel.app/features" />'
          );
          replaceMeta(
            /<meta name="twitter:title" content="[^"]*"\s*\/>/,
            `<meta name="twitter:title" content="${title}" />`
          );
          replaceMeta(
            /<meta name="twitter:description" content="[^"]*"\s*\/>/,
            `<meta name="twitter:description" content="${description}" />`
          );

          const featuresHtml = `
            <main>
              <header>
                <a href="/">Creator Rights Manager</a>
                <nav aria-label="Main navigation">
                  <a href="/">Product</a>
                  <a href="/features" aria-current="page">Features</a>
                  <a href="/#pricing">Pricing</a>
                </nav>
              </header>
              <section>
                <p>Creator usage rights software for influencer and UGC agencies</p>
                <h1>Creator content rights, organized from approval to campaign.</h1>
                <p>Creator Rights Manager helps agency teams organize creator profiles, content assets, usage permissions, license dates and supporting documents in one workspace. Review recorded rights before content is used in a campaign.</p>
              </section>
              <section aria-labelledby="features-heading">
                <h2 id="features-heading">Features for managing creator usage rights</h2>
                <article>
                  <h3>Creator Management</h3>
                  <p>Keep creator profiles and collaboration details organized across brand clients.</p>
                </article>
                <article>
                  <h3>Content Library</h3>
                  <p>Keep videos, images and post links connected to the creator and client they belong to.</p>
                </article>
                <article>
                  <h3>Usage Rights Tracking</h3>
                  <p>Record where, how and for how long each creator asset can be used, including platforms, usage type, territory and license dates.</p>
                </article>
                <article>
                  <h3>Contract and Evidence Storage</h3>
                  <p>Keep supporting agreements and permission evidence attached to content records.</p>
                </article>
                <article>
                  <h3>Expiry Monitoring</h3>
                  <p>Review rights that are approaching their end date or have already expired.</p>
                </article>
                <article>
                  <h3>Campaign Clearance</h3>
                  <p>Review recorded permissions against campaign platforms, usage types, territories and dates.</p>
                </article>
              </section>
              <section>
                <h2>How the rights workflow fits together</h2>
                <ol>
                  <li>Add creators and brand clients.</li>
                  <li>Add content and record its usage permissions.</li>
                  <li>Attach supporting agreements and permission evidence.</li>
                  <li>Review rights against campaign requirements before launch.</li>
                </ol>
              </section>
              <footer>
                <a href="/">Back to Creator Rights Manager homepage</a>
              </footer>
            </main>
          `;

          html = html.replace(
            /<div id="root">[\s\S]*?(?=\s*<script type="module")/,
            `<div id="root">${featuresHtml}</div>\n    `
          );

          this.emitFile({ type: 'asset', fileName: 'features/index.html', source: html });
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
