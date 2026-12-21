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

  describe('base URL with a query string or fragment', () => {
    it('should append the relative path before the base query string', () => {
      expect(combineURLs('https://api.example.com/v1?x=1', 'users')).toBe(
        'https://api.example.com/v1/users?x=1'
      );
      expect(combineURLs('https://api.example.com/v1/?x=1', '/users')).toBe(
        'https://api.example.com/v1/users?x=1'
      );
      expect(combineURLs('/api?x=1', 'users')).toBe('/api/users?x=1');
    });

    it('should drop the base fragment', () => {
      expect(combineURLs('https://api.example.com/v1#section', 'users')).toBe(
        'https://api.example.com/v1/users'
      );
      expect(combineURLs('https://api.example.com/v1?x=1#section', 'users')).toBe(
        'https://api.example.com/v1/users?x=1'
      );
    });

    it('should merge the base query string with the relative query string', () => {
      expect(combineURLs('https://api.example.com/v1?x=1', 'users?page=2')).toBe(
        'https://api.example.com/v1/users?page=2&x=1'
      );
      expect(combineURLs('https://api.example.com/v1?x=1', 'users?page=2#top')).toBe(
        'https://api.example.com/v1/users?page=2&x=1#top'
      );
      expect(combineURLs('https://api.example.com/v1?x=1', 'users#top')).toBe(
        'https://api.example.com/v1/users?x=1#top'
      );
    });

    it('should let the base query win on conflicting keys', () => {
      expect(combineURLs('https://api.example.com/v1?token=base', 'users?token=evil&page=2')).toBe(
        'https://api.example.com/v1/users?page=2&token=base'
      );
      expect(combineURLs('https://api.example.com/v1?x=1', 'users?x=2&x=3')).toBe(
        'https://api.example.com/v1/users?x=1'
      );
      expect(combineURLs('https://api.example.com/v1?x=1&y=2', 'users?y=9&z=3#top')).toBe(
        'https://api.example.com/v1/users?z=3&x=1&y=2#top'
      );
      expect(combineURLs('https://api.example.com/v1?flag', 'users?flag=1')).toBe(
        'https://api.example.com/v1/users?flag'
      );
    });

    it('should preserve empty query components in the relative URL', () => {
      expect(combineURLs('https://api.example.com/v1?x=1', 'users?foo=1&&bar=2')).toBe(
        'https://api.example.com/v1/users?foo=1&&bar=2&x=1'
      );
      expect(combineURLs('https://api.example.com/v1?x=1', 'users?&&x=2')).toBe(
        'https://api.example.com/v1/users?&&x=1'
      );
    });

    it('should not let raw whitespace in a relative key bypass the conflict check', () => {
      // URL parsers strip tabs/newlines, so `to\tken` would reach the
      // server as `token` and shadow the base value under first-value
      // parsing if it were kept.
      expect(
        combineURLs('https://api.example.com/v1?token=base', 'users?to\tken=evil&page=2')
      ).toBe('https://api.example.com/v1/users?page=2&token=base');
      expect(combineURLs('https://api.example.com/v1?token=base', 'users?to\nken=evil')).toBe(
        'https://api.example.com/v1/users?token=base'
      );
      expect(combineURLs('https://api.example.com/v1?token=base', 'users?to\rken=evil')).toBe(
        'https://api.example.com/v1/users?token=base'
      );
      expect(combineURLs('https://api.example.com/v1?to\tken=base', 'users?token=evil')).toBe(
        'https://api.example.com/v1/users?to\tken=base'
      );
    });

    it('should handle query- and fragment-only relative URLs against a base query', () => {
      expect(combineURLs('https://api.example.com/v1?x=1', '?y=2')).toBe(
        'https://api.example.com/v1?y=2&x=1'
      );
      expect(combineURLs('https://api.example.com/v1?x=1', '?x=2&y=3')).toBe(
        'https://api.example.com/v1?y=3&x=1'
      );
      expect(combineURLs('https://api.example.com/v1?x=1', '#top')).toBe(
        'https://api.example.com/v1?x=1#top'
      );
      expect(combineURLs('https://api.example.com/v1#section', '?y=2')).toBe(
        'https://api.example.com/v1?y=2'
      );
      expect(combineURLs('https://api.example.com/v1#section', '#top')).toBe(
        'https://api.example.com/v1#top'
      );
      // Without a base query/fragment the existing behaviour is unchanged.
      expect(combineURLs('https://api.example.com/v1', '?y=2')).toBe(
        'https://api.example.com/v1/?y=2'
      );
    });
  });

  describe('slash-only base URL', () => {
    const origin = 'https://origin.example/app/page';
    const resolveHost = (url) => new URL(url, origin).host;

    it('should keep the result on the current origin', () => {
      const bases = ['/', '//', '///'];
      const relativeURLs = [
        'users',
        '/users',
        '//other.example/users',
        '\\\\other.example/users',
        '/\\other.example/users',
        '\\/other.example/users',
        '\t/other.example/users',
        '/\t/other.example/users',
        '\n//other.example/users',
        '\r\n/other.example/users',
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
      expect(combineURLs('/', '\\\\other.example/users')).toBe('/other.example/users');
      expect(combineURLs('/', '\t/other.example/users')).toBe('/other.example/users');
    });

    it('should leave relative URLs untouched for a base URL with a path', () => {
      expect(combineURLs('/api', '\\users')).toBe('/api/\\users');
      expect(combineURLs('https://api.github.com/', '\t/users')).toBe(
        'https://api.github.com/\t/users'
      );
    });
  });
});
