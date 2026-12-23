/**
 * PRIVATE GITHUB REPOSITORY UPDATE RELAY WORKER (Cloudflare Workers / Edge Runtime)
 *
 * PURPOSE (Requirement 12 & 13):
 * - NEVER embed any GitHub Personal Access Token inside the Windows Desktop .exe!
 * - If your GitHub Repository is PRIVATE, deploy this lightweight proxy server and
 *   store GH_TOKEN strictly as a server-side secret (`wrangler secret put GH_TOKEN`).
 * - Configure desktop-app/update-config.json:
 *     "repositoryVisibility": "private",
 *     "privateFeedUrl": "https://your-worker.workers.dev/win"
 *
 * ROUTES:
 * - GET /win/latest.yml                  -> fetches official latest.yml from latest non-prerelease GitHub Release
 * - GET /win/<RideReportNotes-Setup...>  -> streams verified release asset with server-side GH_TOKEN
 */

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const owner = env.GITHUB_OWNER;
    const repo = env.GITHUB_REPO;
    const token = env.GH_TOKEN; // Server-side secret ONLY!
    if (!owner || !repo || !token) {
      return new Response('Update relay misconfigured', { status: 500 });
    }

    const url = new URL(request.url);
    const fileName = decodeURIComponent(url.pathname.replace(/^\/win\//, ''));
    if (!fileName || fileName.includes('..') || fileName.includes('/')) {
      return new Response('Invalid asset name', { status: 400 });
    }

    // Only allow official update metadata & Windows installer artifacts
    const allowed =
      fileName === 'latest.yml' ||
      /^RideReportNotes-Setup-\d+\.\d+\.\d+\.(exe|exe\.blockmap)$/.test(fileName);
    if (!allowed) {
      return new Response('Forbidden asset', { status: 403 });
    }

    const releaseRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'RideReportNotes-UpdateRelay',
        },
      }
    );
    if (!releaseRes.ok) {
      return new Response('Latest release unavailable', { status: releaseRes.status });
    }

    const release = await releaseRes.json();
    if (release.draft || release.prerelease) {
      return new Response('No official release available', { status: 404 });
    }

    const asset = (release.assets || []).find((a) => a.name === fileName);
    if (!asset) {
      return new Response('Asset not found', { status: 404 });
    }

    const assetRes = await fetch(asset.url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/octet-stream',
        'User-Agent': 'RideReportNotes-UpdateRelay',
      },
      redirect: 'follow',
    });

    return new Response(assetRes.body, {
      status: assetRes.status,
      headers: {
        'Content-Type':
          fileName === 'latest.yml' ? 'text/yaml; charset=utf-8' : 'application/octet-stream',
        'Cache-Control': fileName === 'latest.yml' ? 'no-cache' : 'private, max-age=300',
      },
    });
  },
};
