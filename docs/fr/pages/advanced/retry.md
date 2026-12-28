# Nouvelles tentatives et récupération sur erreur

Les requêtes réseau peuvent échouer pour des raisons transitoires — une défaillance momentanée du serveur, une brève interruption du réseau, ou une réponse de limitation de débit. Implémenter une stratégie de nouvelle tentative dans un intercepteur vous permet de gérer ces échecs de manière transparente, sans polluer votre code applicatif.

## Nouvelle tentative de base avec un intercepteur de réponse

L'approche la plus simple consiste à intercepter des codes de statut d'erreur spécifiques et à renvoyer immédiatement la requête originale un nombre limité de fois :

```js
import axios from "axios";

const api = axios.create({ baseURL: "https://api.example.com" });

const MAX_RETRIES = 3;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    // Ne réessayer que pour les erreurs réseau ou les erreurs serveur 5xx
    const shouldRetry =
      !error.response || (error.response.status >= 500 && error.response.status < 600);

    if (!shouldRetry) {
      return Promise.reject(error);
    }

    config._retryCount = config._retryCount ?? 0;

    if (config._retryCount >= MAX_RETRIES) {
      return Promise.reject(error);
    }

    config._retryCount += 1;
    return api(config);
  }
);
```

## Délai exponentiel

Réessayer immédiatement après un échec peut surcharger un serveur déjà en difficulté. Le délai exponentiel attend progressivement plus longtemps entre chaque tentative :

```js
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    const shouldRetry =
      !error.response || (error.response.status >= 500 && error.response.status < 600);

    if (!shouldRetry) return Promise.reject(error);

    config._retryCount = config._retryCount ?? 0;

    if (config._retryCount >= 3) return Promise.reject(error);

    config._retryCount += 1;

    // Attendre 200ms, 400ms, 800ms, ... avant chaque nouvelle tentative
    const backoff = 100 * 2 ** config._retryCount;
    await delay(backoff);

    return api(config);
  }
);
```

## Nouvelle tentative sur 429 (limite de débit) avec Retry-After

Lorsque le serveur répond avec `429 Too Many Requests`, il inclut souvent un en-tête `Retry-After` indiquant exactement combien de temps attendre. Cet en-tête peut être un nombre de secondes ou une date HTTP :

```js
// HTTP-date formats: IMF-fixdate, obsolete RFC 850, and asctime (RFC 9110)
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IMF_FIXDATE = new RegExp(`^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat), (\\d{2}) (${MONTHS.join("|")}) (\\d{4}) (\\d{2}):(\\d{2}):(\\d{2}) GMT$`);
const RFC850_DATE = new RegExp(`^(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), (\\d{2})-(${MONTHS.join("|")})-(\\d{2}) (\\d{2}):(\\d{2}):(\\d{2}) GMT$`);
const ASCTIME_DATE = new RegExp(`^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) (${MONTHS.join("|")}) ([ \\d]\\d) (\\d{2}):(\\d{2}):(\\d{2}) (\\d{4})$`);
const MAX_TIMEOUT = 2 ** 31 - 1;

const parseHttpDate = (value) => {
  let m;
  let year, month, day, hour, minute, second;
  if ((m = IMF_FIXDATE.exec(value))) {
    [, day, month, year, hour, minute, second] = m;
  } else if ((m = RFC850_DATE.exec(value))) {
    [, day, month, year, hour, minute, second] = m;
    // RFC 9110: a two-digit year more than 50 years ahead means the past century
    const thisYear = new Date().getUTCFullYear();
    year = Math.floor(thisYear / 100) * 100 + Number(year);
    if (year - thisYear > 50) year -= 100;
  } else if ((m = ASCTIME_DATE.exec(value))) {
    [, month, day, hour, minute, second, year] = m;
  } else {
    return NaN;
  }
  const leap = Number(second) === 60 && Number(hour) === 23 && Number(minute) === 59; // leap seconds are written as 23:59:60
  // reject out-of-range clock fields such as 08:99:00 instead of letting them roll over
  if (Number(hour) > 23 || Number(minute) > 59 || (Number(second) > 59 && !leap)) return NaN;
  const time = Date.UTC(Number(year), MONTHS.indexOf(month), Number(day), Number(hour), Number(minute), leap ? 59 : Number(second));
  const date = new Date(time);
  // reject out-of-range fields such as 31 Feb instead of letting them roll over
  if (date.getUTCMonth() !== MONTHS.indexOf(month) || date.getUTCDate() !== Number(day)) return NaN;
  return time + (leap ? 1000 : 0);
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;

    if (error.response?.status !== 429) return Promise.reject(error);

    config._retryCount = config._retryCount ?? 0;
    if (config._retryCount >= 3) return Promise.reject(error);

    config._retryCount += 1;

    const retryAfterHeader = error.response.headers["retry-after"] ?? "";
    let waitMs = 1000; // default to 1 second
    if (/^\d+$/.test(retryAfterHeader)) {
      waitMs = Number(retryAfterHeader) * 1000; // header is in seconds
    } else {
      const retryAt = parseHttpDate(retryAfterHeader);
      if (!Number.isNaN(retryAt)) waitMs = Math.max(0, retryAt - Date.now());
    }
    // Cap to the maximum timer delay so large values do not retry immediately
    waitMs = Math.min(waitMs, MAX_TIMEOUT);

    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return api(config);
  }
);
```

## Désactiver les nouvelles tentatives pour une requête spécifique

Si certaines requêtes ne doivent jamais être réessayées (ex. des mutations non idempotentes que vous ne voulez pas dupliquer), ajoutez un indicateur à la configuration de la requête :

```js
// Ajoutez ceci dans votre intercepteur avant la logique de nouvelle tentative :
if (config._noRetry) return Promise.reject(error);

// Puis désactivez les nouvelles tentatives pour des appels spécifiques :
await api.post("/payments/charge", body, { _noRetry: true });
```

## Combiner nouvelles tentatives et annulation

Utilisez un `AbortController` pour annuler une requête qui attend un délai de backoff :

```js
const controller = new AbortController();

try {
  await api.get("/api/data", { signal: controller.signal });
} catch (error) {
  if (axios.isCancel(error)) {
    console.log("Request aborted by user");
  }
}

// Annuler la requête (et tout délai de nouvelle tentative en attente) depuis un autre endroit :
controller.abort();
```
