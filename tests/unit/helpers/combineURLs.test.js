import { describe, it, expect } from 'vitest';
import combineURLs from '../../../lib/helpers/combineURLs.js';

describe('helpers::combineURLs', () => {
  it('should combine URLs', () => {
    expect(combineURLs('https://api.github.com', '/users')).toBe('https://api.github.com/users');
  });

  it('should remove duplicate slashes', () => {
    expect(combineURLs('https://api.github.com/', '/users')).toBe('https://api.github.com/users');
  });

  it('should remove multiple trailing slashes from the base URL', () => {
    expect(combineURLs('https://api.github.com///', '/users')).toBe('https://api.github.com/users');
  });

  it('should insert missing slash', () => {
    expect(combineURLs('https://api.github.com', 'users')).toBe('https://api.github.com/users');
  });

  it('should not insert slash when relative url missing/empty', () => {
    expect(combineURLs('https://api.github.com/users', '')).toBe('https://api.github.com/users');
  });

  it('should allow a single slash for relative url', () => {
    expect(combineURLs('https://api.github.com/users', '/')).toBe('https://api.github.com/users/');
  });

  describe('slash-only base URL', () => {
    const origin = 'https://origin.example/app/page';
    const resolveHost = (url) => new URL(url, origin).host;

    it('should keep the result on the current origin', () => {
      const bases = ['/', '//', '///'];
      const relativeURLs = [
        'users',
        '/users',
        '//evil.example/users',
        '\\\\evil.example/users',
        '/\\evil.example/users',
        '\\/evil.example/users',
        '\t/evil.example/users',
        '/\t/evil.example/users',
        '\n//evil.example/users',
        '\r\n/evil.example/users',
      ];

      bases.forEach((base) => {
        relativeURLs.forEach((relativeURL) => {
          const combined = combineURLs(base, relativeURL);

          expect(resolveHost(combined)).toBe('origin.example');
          expect(combined.charAt(0)).toBe('/');
          expect(combined.charAt(1)).not.toBe('/');
        });
      });
    });

    it('should combine with a relative URL as a root path', () => {
      expect(combineURLs('/', 'users')).toBe('/users');
      expect(combineURLs('/', '/users')).toBe('/users');
      expect(combineURLs('//', '//users')).toBe('/users');
      expect(combineURLs('/', '\\\\evil.example/users')).toBe('/evil.example/users');
      expect(combineURLs('/', '\t/evil.example/users')).toBe('/evil.example/users');
    });

    it('should leave relative URLs untouched for a base URL with a path', () => {
      expect(combineURLs('/api', '\\users')).toBe('/api/\\users');
      expect(combineURLs('https://api.github.com/', '\t/users')).toBe(
        'https://api.github.com/\t/users'
      );
    });
  });
});
