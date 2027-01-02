import { AxiosHeaders, AxiosHeaderValue } from 'axios';

const headers = new AxiosHeaders();
const falsyHeaders = new AxiosHeaders({ 'Content-Type': false });

// Annotated AxiosHeaderValue parsers and unannotated boolean matchers must type-check in strict mode.
const values: AxiosHeaderValue[] = [
  headers.getContentType((value: AxiosHeaderValue) =>
    typeof value === 'string' ? value.toUpperCase() : value
  ),
  headers.getContentType((value, header) => value.startsWith(header)),
  headers.getContentLength((value: AxiosHeaderValue) =>
    typeof value === 'string' ? value.toUpperCase() : value
  ),
  headers.getContentLength((value, header) => value.startsWith(header)),
  headers.getAccept((value: AxiosHeaderValue) =>
    typeof value === 'string' ? value.toUpperCase() : value
  ),
  headers.getAccept((value, header) => value.startsWith(header)),
  headers.getUserAgent((value: AxiosHeaderValue) =>
    typeof value === 'string' ? value.toUpperCase() : value
  ),
  headers.getUserAgent((value, header) => value.startsWith(header)),
  headers.getAuthorization((value: AxiosHeaderValue) =>
    typeof value === 'string' ? value.toUpperCase() : value
  ),
  headers.getAuthorization((value, header) => value.startsWith(header)),
];

// Unannotated non-boolean callbacks must not assume value is always a string (may be false, null, or string[]).
// @ts-expect-error -- unannotated string-assuming parser must be rejected
falsyHeaders.getContentType((value) => value.toUpperCase());
// @ts-expect-error -- unannotated string-assuming parser must be rejected
headers.getContentLength((value) => value.toUpperCase());
// @ts-expect-error -- unannotated string-assuming parser must be rejected
headers.getAccept((value) => value.toUpperCase());
// @ts-expect-error -- unannotated string-assuming parser must be rejected
headers.getUserAgent((value) => value.toUpperCase());
// @ts-expect-error -- unannotated string-assuming parser must be rejected
headers.getAuthorization((value) => value.toUpperCase());

console.log(values);
