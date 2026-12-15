import { describe, it } from 'vitest';
import assert from 'assert';
import defaults from '../../lib/defaults/index.js';
import AxiosHeaders from '../../lib/core/AxiosHeaders.js';
import utils from '../../lib/utils.js';

const transformRequest = defaults.transformRequest[0];

describe('transformRequest content type casing', () => {
  it('serializes urlencoded bodies for mixed-case content types', () => {
    const headers = new AxiosHeaders({
      'Content-Type': 'Application/X-WWW-Form-Urlencoded',
    });

    const result = transformRequest.call({}, { a: 1, b: 'x' }, headers);

    assert.strictEqual(result, 'a=1&b=x');
  });

  it('serializes multipart bodies for mixed-case content types', () => {
    const headers = new AxiosHeaders({ 'Content-Type': 'Multipart/Form-Data' });

    const result = transformRequest.call({}, { a: '1' }, headers);

    assert.strictEqual(utils.isFormData(result), true);
  });

  it('serializes FormData as JSON for mixed-case json content types', () => {
    const headers = new AxiosHeaders({ 'Content-Type': 'Application/JSON' });
    const form = new FormData();
    form.append('a', '1');

    const result = transformRequest.call({}, form, headers);

    assert.strictEqual(result, '{"a":"1"}');
  });
});
