# Métodos de encabezados <Badge type="tip" text="Nuevo" />

Con la introducción de la nueva clase `AxiosHeaders`, Axios ofrece un conjunto de métodos para manipular encabezados. Estos métodos se usan para establecer, obtener y eliminar encabezados de una forma más conveniente que manipular directamente el objeto de encabezados.

## Constructor `new AxiosHeaders(headers?)`

El constructor de la clase `AxiosHeaders` acepta un objeto opcional con encabezados para inicializar la instancia. El objeto de encabezados puede contener cualquier número de encabezados, y las claves son insensibles a mayúsculas y minúsculas.

```js
constructor(headers?: RawAxiosHeaders | AxiosHeaders | string);
```

Por conveniencia, puedes pasar una cadena de texto con encabezados separados por un carácter de nueva línea. Los encabezados se analizan y se añaden a la instancia.

```js
const headers = new AxiosHeaders(`
Host: www.bing.com
User-Agent: curl/7.54.0
Accept: */*`);

console.log(headers);

// Object [AxiosHeaders] {
//   host: 'www.bing.com',
//   'user-agent': 'curl/7.54.0',
//   accept: '*/*'
// }
```

## Set (Establecer)

El método `set` se usa para establecer encabezados en la instancia de `AxiosHeaders`. El método puede ser llamado con un nombre de encabezado y un valor únicos, un objeto con múltiples encabezados, o una cadena de texto con encabezados separados por una nueva línea. El método también acepta un parámetro opcional `rewrite` que controla el comportamiento al establecer el encabezado.

```js
set(headerName, value: AxiosHeaderValue, rewrite?: boolean | AxiosHeaderMatcher);
set(headerName, value, rewrite?: (this: AxiosHeaders, value: string, name: string) => boolean);
set(headers?: RawAxiosHeaders | AxiosHeaders | string, rewrite?: boolean);
set(headers?: Iterable<[string, AxiosHeaderValue]>, rewrite?: boolean);
```

El argumento `rewrite` controla el comportamiento de sobreescritura:

- `false` - no sobreescribir si el valor del encabezado ya está definido (es decir, no es `undefined`)
- `undefined` (predeterminado) - sobreescribir el encabezado a menos que su valor esté establecido en `false`
- `true` - sobreescribir siempre

La opción también puede aceptar una función definida por el usuario que determina si el valor debe ser sobreescrito o no. La función recibe el valor actual, el nombre del encabezado y el objeto de encabezados como argumentos.

Los nombres de encabezado vacíos o compuestos solo por espacios se ignoran.

Se aceptan pares clave/valor iterables, como un `Map`:

```js
const headers = new AxiosHeaders();

headers.set(
  new Map([
    ['X-Trace-Id', 'abc123'],
    ['Accept', 'application/json'],
  ])
);
```

`AxiosHeaders` conserva el formato de la primera clave coincidente que encuentra. Puedes usar esto para preservar el formato específico de un encabezado inicializando una clave con `undefined` y luego estableciendo los valores posteriormente. Consulta [Preservar el formato de un encabezado específico](/es/pages/advanced/headers#preservar-el-formato-de-un-encabezado-especifico).

## Get (Obtener)

El método `get` se usa para recuperar el valor de un encabezado. El método se llama con un nombre de encabezado y un parser opcional. Sin parser, devuelve el valor sin procesar del encabezado. Pasa `true` para convertir el valor en pares clave-valor, una expresión regular para extraer parte del valor, o una función que recibe el valor y el nombre del encabezado. Si el encabezado existe, cualquier otro parser con valor verdadero produce un `TypeError`.

```js
get(headerName: string, parser: typeof AxiosHeaders.parseParameters): AxiosHeaderParameters;
get(headerName: string, parser: RegExp): RegExpExecArray | null;
get(headerName: string, matcher?: true | AxiosHeaderParser): AxiosHeaderValue;
```

A continuación se muestra un ejemplo de algunos de los posibles usos del método `get`:

```js
const headers = new AxiosHeaders({
  'Content-Type': 'multipart/form-data; boundary=Asrf456BGe4h',
});

console.log(headers.get('Content-Type'));
// multipart/form-data; boundary=Asrf456BGe4h

console.log(headers.get('Content-Type', true)); // parse key-value pairs from a string separated with \s,;= delimiters:
// [Object: null prototype] {
//   'multipart/form-data': undefined,
//    boundary: 'Asrf456BGe4h'
// }

const quotedHeaders = new AxiosHeaders({
  'Content-Type': 'multipart/form-data; boundary="a,b"',
});

console.log({
  ...quotedHeaders.get('Content-Type', AxiosHeaders.parseParameters),
});
// { boundary: 'a,b' }

console.log(
  headers.get('Content-Type', (value, name, headers) => {
    return String(value).replace(/a/g, 'ZZZ');
  })
);
// multipZZZrt/form-dZZZtZZZ; boundZZZry=Asrf456BGe4h

console.log(headers.get('Content-Type', /boundary=(\w+)/)?.[0]);
// boundary=Asrf456BGe4h
```

`AxiosHeaders.parseParameters` es un analizador opcional para valores normalizados de parámetros HTTP. Devuelve un mapa con prototipo nulo y nombres de parámetros sin distinción entre mayúsculas y minúsculas. Elimina los delimitadores de cadenas entre comillas, decodifica pares escapados de comillas dobles y barras invertidas, y conserva las comas o los puntos y coma dentro de valores entre comillas. En valores sin comillas solo elimina el espacio en blanco opcional de RFC (espacio y tabulación horizontal) alrededor del valor.

El analizador omite las claves inseguras para materializar objetos (`__proto__`, `constructor` y `prototype`). Pasar `true` sigue usando el tokenizador heredado y conserva su salida por compatibilidad.

## Has (Verificar existencia)

El método `has` se usa para verificar si un encabezado existe en la instancia de `AxiosHeaders`. El método puede ser llamado con un nombre de encabezado único y un matcher opcional.

```js
has(header: string, matcher?: AxiosHeaderMatcher): boolean;
```

::: info
Devuelve `true` si el encabezado está definido (tiene un valor que no es `undefined`).
:::

## Delete (Eliminar)

El método `delete` se usa para eliminar un encabezado de la instancia de `AxiosHeaders`. El método puede ser llamado con un nombre de encabezado único y un matcher opcional.

```js
delete(header: string | string[], matcher?: AxiosHeaderMatcher): boolean;
```

::: info
Devuelve `true` si al menos un encabezado fue eliminado.
:::

## Clear (Limpiar)

Sin argumentos, `clear()` elimina todos los encabezados. Si se pasa una cadena, se busca como subcadena en el nombre del encabezado. Una expresión regular se aplica al nombre. Una función recibe `(value, name)` y el encabezado se elimina si devuelve un valor verdadero en un contexto booleano.

```js
clear(matcher?: AxiosHeaderMatcher): boolean;
```

::: info
Devuelve `true` si al menos un encabezado fue eliminado.
:::

## Normalize (Normalizar)

Si el objeto de encabezados fue modificado directamente, puede generar duplicados con el mismo nombre pero en diferentes formatos. Este método normaliza el objeto de encabezados combinando claves duplicadas en una sola. Axios usa este método internamente antes de llamar a cada transformador de solicitud y de respuesta, y una vez más después de que se ejecutan los transformadores. Establece `format` en `true` para convertir los nombres de los encabezados a minúsculas y capitalizar las letras iniciales (`cOntEnt-type` => `Content-Type`) o en `false` para mantener el formato original.

```js
const headers = new AxiosHeaders({
  foo: '1',
});

headers.Foo = '2';
headers.FOO = '3';

console.log(headers.toJSON()); // [Object: null prototype] { foo: '1', Foo: '2', FOO: '3' }
console.log(headers.normalize().toJSON()); // [Object: null prototype] { foo: '3' }
console.log(headers.normalize(true).toJSON()); // [Object: null prototype] { Foo: '3' }
```

::: info
Devuelve `this` para encadenamiento.
:::

## Concat (Concatenar)

Combina la instancia con los objetivos en una nueva instancia de `AxiosHeaders`. Si el objetivo es una cadena de texto, se analizará como encabezados HTTP en formato RAW. Si el objetivo es una instancia de `AxiosHeaders`, se combinará con la instancia actual.

Esto es útil para formatos predefinidos de mayúsculas/minúsculas al componer encabezados. Por ejemplo:

```js
const headers = AxiosHeaders.concat(
  { 'content-type': undefined },
  { 'Content-Type': 'application/octet-stream' }
);
```

```js
concat(...targets: Array<AxiosHeaders | RawAxiosHeaders | string | undefined | null>): AxiosHeaders;
```

::: info
Devuelve una nueva instancia de `AxiosHeaders`.
:::

## toJSON

Resuelve todos los valores de encabezados internos en un nuevo objeto de prototipo nulo. Establece `asStrings` en `true` para resolver los arreglos como una cadena que contiene todos los elementos, separados por comas.

```js
toJSON(asStrings: true): Record<string, string>;
toJSON(asStrings?: false): Record<string, string | string[]>;
```

## toString

Devuelve los encabezados como un bloque HTTP sin CRLF, con un par `nombre: valor` por línea.

```js
toString(): string;
```

## getSetCookie

Devuelve los valores del encabezado de respuesta `Set-Cookie` como un arreglo. Un único valor se envuelve en un arreglo, y si el encabezado no existe se devuelve un arreglo vacío.

```js
getSetCookie(): string[];
```

## From (Desde)

Devuelve una nueva instancia de `AxiosHeaders` creada a partir de los encabezados en bruto pasados, o simplemente devuelve el objeto de encabezados dado si ya es una instancia de `AxiosHeaders`.

```js
from(thing?: AxiosHeaders | RawAxiosHeaders | string): AxiosHeaders;
```

## Atajos

Los siguientes atajos están disponibles:

- `setContentType`, `getContentType`, `hasContentType`
- `setContentLength`, `getContentLength`, `hasContentLength`
- `setAccept`, `getAccept`, `hasAccept`
- `setUserAgent`, `getUserAgent`, `hasUserAgent`
- `setContentEncoding`, `getContentEncoding`, `hasContentEncoding`
- `setAcceptEncoding`, `getAcceptEncoding`, `hasAcceptEncoding`
- `setAuthorization`, `getAuthorization`, `hasAuthorization`

Cada atajo `get` pasa su argumento de analizador opcional a [`get`](#get-obtener).
