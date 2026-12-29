import { describe, it } from 'vitest';
import assert from 'assert';
import fs from 'fs';
import { resolveReleaseVersion, updateCDNPins } from '../../../scripts/release-version.js';

const jsDelivr = (version) =>
  `<script src="https://cdn.jsdelivr.net/npm/axios@${version}/dist/axios.min.js"></script>`;
const unpkg = (version) =>
  `<script src="https://unpkg.com/axios@${version}/dist/axios.min.js"></script>`;
const readme = (version) => `# axios\n\n${jsDelivr(version)}\n\n${unpkg(version)}\n`;

describe('scripts::release-version', () => {
  describe('resolveReleaseVersion', () => {
    it('should use the package version when the bump has already happened', () => {
      assert.strictEqual(resolveReleaseVersion('1.24.0', undefined, {}), '1.24.0');
    });

    it('should prefer the upcoming npm version over the package version', () => {
      const env = { npm_new_version: '1.24.0' };

      assert.strictEqual(resolveReleaseVersion('1.23.0', undefined, env), '1.24.0');
    });

    it('should prefer an explicit bump and strip its leading v', () => {
      const env = { npm_new_version: '1.24.0' };

      assert.strictEqual(resolveReleaseVersion('1.23.0', 'v1.25.0', env), '1.25.0');
    });
  });

  describe('updateCDNPins', () => {
    it('should set both examples to a stable version', () => {
      assert.strictEqual(updateCDNPins(readme('1.23.0'), '1.24.0'), readme('1.24.0'));
    });

    it('should leave the examples unchanged for a prerelease version', () => {
      assert.strictEqual(updateCDNPins(readme('1.23.0'), '1.24.0-beta.0'), readme('1.23.0'));
      assert.strictEqual(updateCDNPins(readme('1.23.0'), '1.24.0-beta.0+1'), readme('1.23.0'));
    });

    it('should treat a version with hyphenated build metadata as stable', () => {
      assert.strictEqual(updateCDNPins(readme('1.23.0'), '1.24.0+build-1'), readme('1.24.0'));
    });

    it('should leave other axios links unchanged', () => {
      const link = 'https://bundlephobia.com/package/axios@latest\n';

      assert.strictEqual(updateCDNPins(link + readme('1.23.0'), '1.24.0'), link + readme('1.24.0'));
    });

    it.each([
      ['jsDelivr is missing', unpkg('1.23.0'), /cdn\.jsdelivr\.net.*found 0/],
      ['unpkg is missing', jsDelivr('1.23.0'), /unpkg\.com.*found 0/],
      [
        'one is malformed',
        jsDelivr('1.23.0') + unpkg('1.23.0').replace('/dist/axios.min.js', '/axios.js'),
        /unpkg\.com.*found 0/,
      ],
      ['one is duplicated', jsDelivr('1.23.0') + readme('1.23.0'), /cdn\.jsdelivr\.net.*found 2/],
    ])('should throw when %s', (_, content, expected) => {
      assert.throws(() => updateCDNPins(content, '1.24.0'), expected);
    });

    it('should find both examples in the repository README', () => {
      const content = fs.readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
      const updated = updateCDNPins(content, '99.0.0');

      assert.ok(updated.includes(jsDelivr('99.0.0')));
      assert.ok(updated.includes(unpkg('99.0.0')));
    });
  });
});
