const CDN_PREFIXES = ['https://cdn.jsdelivr.net/npm/axios@', 'https://unpkg.com/axios@'];

const CDN_PIN =
  /(https:\/\/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com)\/axios@)[^/\s"]+(?=\/dist\/axios\.min\.js)/g;

/**
 * Resolve the version being released.
 *
 * `npm version` runs the `preversion` script before it updates package.json, and exposes the
 * upcoming version as `npm_new_version`. The package.json version is only correct when the task
 * runs after the bump, as it does in the release workflow.
 *
 * @param {string} packageVersion The version currently in package.json
 * @param {string} [bump] An explicit version, from `--bump`
 * @param {Object} [env] The environment to read `npm_new_version` from
 *
 * @returns {string} The version without a leading `v`
 */
export function resolveReleaseVersion(packageVersion, bump, env = process.env) {
  return (bump || env.npm_new_version || packageVersion).replace(/^v/, '');
}

/**
 * Set the pinned CDN examples to a release version. Prerelease versions return the content
 * unchanged, because the examples should always load a stable release.
 *
 * @param {string} content The README content
 * @param {string} releaseVersion The version being released
 *
 * @returns {string} The updated README content
 */
export function updateCDNPins(content, releaseVersion) {
  // npm drops build metadata when publishing, so it is never part of the CDN URL. It can also
  // contain hyphens, which would otherwise look like a prerelease.
  const [publishedVersion] = releaseVersion.split('+');

  if (publishedVersion.includes('-')) {
    return content;
  }

  const found = Array.from(content.matchAll(CDN_PIN), ([, prefix]) => prefix);

  CDN_PREFIXES.forEach((prefix) => {
    const count = found.filter((match) => match === prefix).length;

    if (count !== 1) {
      throw new Error(
        `Expected one ${prefix}<version>/dist/axios.min.js example in README.md, found ${count}`
      );
    }
  });

  return content.replace(CDN_PIN, (_, prefix) => prefix + publishedVersion);
}
