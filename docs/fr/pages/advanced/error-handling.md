# Gestion des erreurs

axios peut lever de nombreux types d'erreurs différents. Certaines de ces erreurs sont causées par axios lui-même, tandis que d'autres sont causées par le serveur ou le client. Le tableau suivant liste la structure générale de l'erreur levée :

| Propriété | Définition                                                                                                                                                                                                                                                           |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| message   | Un résumé rapide du message d'erreur et du statut avec lequel elle a échoué.                                                                                                                                                                                         |
| name      | Le nom de l'erreur : généralement `AxiosError`, `CanceledError` lors d'une annulation, ou le nom d'origine d'une erreur encapsulée. Utilisez `axios.isAxiosError(error)` pour identifier les erreurs Axios et `axios.isCancel(error)` pour détecter les annulations. |
| stack     | Fournit la trace de pile de l'erreur.                                                                                                                                                                                                                                |
| config    | Un objet de configuration axios avec les configurations d'instance spécifiques définies par l'utilisateur au moment de la requête.                                                                                                                                   |
| code      | Représente une erreur identifiée par axios. Le tableau ci-dessous liste les définitions spécifiques des erreurs internes d'axios.                                                                                                                                    |
| status    | Code de statut de la réponse HTTP. Consultez [ici](https://en.wikipedia.org/wiki/List_of_HTTP_status_codes) pour la signification des codes de statut HTTP courants.                                                                                                 |

Voici une liste des erreurs potentielles identifiées par axios :

| Code                      | Définition                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| ERR_BAD_OPTION_VALUE      | Valeur invalide ou non supportée fournie dans la configuration axios.                         |
| ERR_BAD_OPTION            | Option invalide fournie dans la configuration axios.                                          |
| ECONNABORTED              | Les adaptateurs `http` et `xhr` utilisent ce code par défaut lorsque le délai d'attente est dépassé. L'adaptateur `xhr` peut aussi l'utiliser lorsque le navigateur interrompt une requête. |
| ETIMEDOUT                 | Pour les erreurs de délai d'attente d'Axios, l'adaptateur `fetch` utilise ce code quelle que soit la valeur de `transitional.clarifyTimeoutError`. Les adaptateurs `http` et `xhr` l'utilisent lorsque cette option vaut `true`. |
| ECONNREFUSED              | Le serveur a refusé la connexion. Défini par l'adaptateur `http` de Node.js, avec l'erreur système d'origine dans `error.cause` ; les adaptateurs `xhr` et `fetch` renvoient `ERR_NETWORK` à la place. |
| ERR_NETWORK               | Problème lié au réseau. Dans le navigateur, cette erreur peut également être causée par une violation de politique [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) ou de [contenu mixte](https://developer.mozilla.org/en-US/docs/Web/Security/Mixed_content). Le navigateur ne permet pas au code JS de clarifier la raison réelle de l'erreur pour des raisons de sécurité ; veuillez vérifier la console. |
| ERR_FR_TOO_MANY_REDIRECTS | La requête est redirigée trop de fois ; dépasse le nombre maximum de redirections spécifié dans la configuration axios. |
| ERR_DEPRECATED            | Fonctionnalité ou méthode dépréciée utilisée dans axios.                                      |
| ERR_BAD_RESPONSE          | La réponse ne peut pas être analysée correctement ou est dans un format inattendu. Généralement lié à une réponse avec un code de statut `5xx`. |
| ERR_BAD_REQUEST           | La requête a un format inattendu ou des paramètres requis manquants. Généralement lié à une réponse avec un code de statut `4xx`. |
| ERR_CANCELED              | Fonctionnalité ou méthode annulée explicitement par l'utilisateur via un AbortSignal (ou un CancelToken). |
| ERR_NOT_SUPPORT           | Fonctionnalité ou méthode non supportée dans l'environnement axios actuel.                    |
| ERR_INVALID_URL           | URL invalide fournie pour la requête axios.                                                   |
| ERR_FORM_DATA_DEPTH_EXCEEDED | Un objet dépasse la `maxDepth` configurée lors de la sérialisation de `params` ou des données de formulaire. La limite par défaut est de 100 niveaux. La conversion de FormData en JSON, par `axios.formToJSON()` ou lors de l'envoi d'un `FormData` conforme à la spécification (doté d'une méthode `entries()`) ou d'un formulaire HTML avec `Content-Type: application/json`, a une limite fixe de 100 niveaux que `maxDepth` ne modifie pas. Voir [`paramsSerializer`](/fr/pages/advanced/request-config#paramsserializer) et [`formSerializer`](/fr/pages/advanced/request-config#formserializer). |

## Gérer les erreurs

Le comportement par défaut d'axios est de rejeter la promise si la requête échoue. Cependant, vous pouvez également capturer l'erreur et la gérer comme bon vous semble. Voici un exemple de capture d'une erreur :

```js
axios.get("/user/12345").catch(function (error) {
  if (error.response) {
    // La requête a été effectuée et le serveur a répondu avec un code de statut
    // qui n'est pas dans la plage 2xx
    console.log(error.response.data);
    console.log(error.response.status);
    console.log(error.response.headers);
  } else if (error.request) {
    // La requête a été effectuée mais aucune réponse n'a été reçue
    // `error.request` est une instance de XMLHttpRequest dans le navigateur et une instance de
    // http.ClientRequest dans Node.js
    console.log(error.request);
  } else {
    // Quelque chose s'est produit lors de la configuration de la requête qui a déclenché une erreur
    console.log("Error", error.message);
  }
  console.log(error.config);
});
```

## URL HTTP(S) mal formées

axios rejette une `url` ou une `baseURL` de requête `http:` ou `https:` qui omet `//` après le protocole. Par exemple, `https:example.com` et `https:/example.com` sont rejetées avec une `AxiosError` dont le code est `ERR_INVALID_URL`, au lieu d'être normalisées silencieusement par le parseur d'URL du navigateur ou de Node.js. Utilisez une URL bien formée comme `https://example.com`.

Le message identifie l'URL concernée, par exemple :

```text
Invalid URL "https:example.com": missing "//" after protocol
```

Ce comportement empêche les URL mal formées de contourner `baseURL` ou les listes d'URL autorisées. L'URL affichée est normalisée pour les caractères de contrôle et masque les identifiants, les valeurs des paramètres de requête et le contenu du fragment. Elle conserve le schéma, l'hôte, le chemin et les noms des paramètres afin que la requête reste identifiable. Ce masquage du message est systématique car `AxiosError.message` est toujours inclus par `toJSON()` ; l'option `redact` de la configuration ne peut pas nettoyer un message déjà créé.

Utilisez l'option de configuration `validateStatus` pour remplacer la condition par défaut (`status >= 200 && status < 300`). Pour une réponse ayant un code d'état HTTP, la fonction doit renvoyer `true` pour que la promesse de la réponse soit résolue, ou `false` pour qu'elle soit rejetée.

```js
axios.get("/user/12345", {
  validateStatus: function (status) {
    return status < 500; // Résoudre uniquement si le code de statut est inférieur à 500
  },
});
```

Dans cet exemple, une réponse `404` résout la promesse, tandis qu'une réponse `500` la rejette.

En utilisant la méthode `toJSON`, vous pouvez obtenir un objet avec plus d'informations sur l'erreur.

```js
axios.get("/user/12345").catch(function (error) {
  console.log(error.toJSON());
});
```

Pour éviter de journaliser des secrets depuis `error.config`, passez un tableau `redact` dans la configuration de la requête. Les clés de configuration correspondantes sont masquées de manière insensible à la casse à n'importe quelle profondeur lorsque `AxiosError#toJSON()` est appelée. Les objets autres que les objets simples et `AxiosHeaders` qui ont une méthode `toJSON()`, comme les objets `URL`, sont sérialisés tels quels et ne sont pas analysés, et les identifiants contenus dans des chaînes d'URL ne sont pas détectés. Indiquez la clé parente, comme `auth` ou `proxy`, pour masquer la valeur entière.

```js
axios.get("/user/12345", {
  headers: { Authorization: "Bearer token" },
  redact: ["authorization"]
}).catch(function (error) {
  console.log(error.toJSON().config.headers.Authorization); // [REDACTED ****]
});
```

Lorsqu'elle sérialise la configuration, `toJSON()` masque une clé d'objet correspondante sans lire sa valeur : un getter défini sur cette clé n'est donc pas exécuté. Les exceptions sont :

- `redact` et `serializeErrorResponse`, que `toJSON()` doit lire pour savoir quoi faire.
- Les en-têtes d'un objet `AxiosHeaders`, qui est converti en objet simple avant que ses clés soient masquées.
- Les éléments des tableaux. Les index des tableaux de la configuration ne sont pas comparés : `redact: ['0']` ne masque donc pas le premier élément d'un tableau.
- Le contenu des objets sérialisés tels quels parce qu'ils ont une méthode `toJSON()`.

Dans un instantané de la réponse, les getters des clés masquées imbriquées dans `headers` ou `data` sont tout de même exécutés.

Les agents Node présents dans la configuration apparaissent sous forme d'étiquette, comme `[Agent]` ou `[HttpsProxyAgent]`, au lieu de leurs champs, car parcourir le pool de sockets d'un agent en cours d'utilisation pouvait produire une sortie énorme ou épuiser la mémoire. L'étiquette remplace :

- Les instances de classe sous une clé `httpAgent` ou `httpsAgent`, à n'importe quelle profondeur, sauf `RegExp`, `URLSearchParams` et les valeurs dotées d'une méthode `toJSON()`.
- Toute autre référence à l'agent défini dans `config.httpAgent` ou `config.httpsAgent`.
- Les instances de classe sans méthode `toJSON()` qui ont la forme d'un agent Node (une méthode `addRequest()` et des propriétés de données propres `sockets`, `freeSockets` et `requests`), comme un agent atteint via un flux de réponse envoyé comme `data`.

Sous les clés d'agent, les objets simples, les tableaux, les valeurs `Date`, `RegExp` et `URLSearchParams`, ainsi que les valeurs dotées d'une méthode `toJSON()`, conservent leur sérialisation habituelle. Si vous avez besoin des détails de l'agent dans vos logs, lisez-les directement sur l'agent.

```js
import https from 'node:https';
import axios from 'axios';

try {
  await axios.get('https://example.com/user/12345', { httpsAgent: new https.Agent() });
} catch (error) {
  console.log(error.toJSON().config.httpsAgent); // '[Agent]'
}
```

## Instantanés de la réponse d'erreur

Par défaut, `error.toJSON()` omet `response` afin d'éviter un JSON circulaire. Définissez `serializeErrorResponse: true` dans la configuration de la requête ou dans les valeurs par défaut de l'instance pour inclure un instantané `response` contenant `status`, `statusText`, `headers` et `data`. L'instantané n'inclut jamais `response.config` ni `response.request`. Les valeurs non booléennes sont rejetées avec `ERR_BAD_OPTION_VALUE`.

```js
try {
  await axios.get('/user/12345', {
    serializeErrorResponse: true,
    redact: ['authorization', 'set-cookie', 'token'],
  });
} catch (error) {
  console.log(error.toJSON().response);
  // { status: 422, statusText: '...', headers: { ... }, data: { ... } }
}
```

::: warning Avertissement
L'instantané inclut les en-têtes de réponse comme `set-cookie` et le corps de la réponse, à l'exception des [valeurs omises](#valeurs-omises). Avant de l'envoyer dans un log, ajoutez à `redact` la clé `set-cookie` et les clés sensibles du corps.
:::

### Masquer des valeurs dans l'instantané

- `redact` compare les clés sans tenir compte de la casse, à n'importe quelle profondeur de `headers` et `data`. Un index de tableau ou de `Set`, comme `'0'`, compte comme une clé.
- Indiquer `data`, `headers` ou `statusText` remplace le champ entier.
- Une même liste `redact` s'applique à la configuration et à la réponse : indiquer `data` ou `headers` pour masquer le corps ou les en-têtes de la requête masque donc aussi ceux de la réponse.
- `status` n'est jamais masqué, car l'erreur l'expose déjà via `error.status` et généralement dans son message.
- Les corps de type chaîne, comme les réponses texte ou un JSON dont l'analyse a échoué, sont copiés tels quels et ne sont jamais analysés : `redact` ne peut donc pas masquer les valeurs qu'ils contiennent. Indiquez `data` pour masquer le corps entier.

### Sérialisation des valeurs

L'instantané suit les règles de `JSON.stringify` :

- Les méthodes `toJSON()` des corps de réponse, y compris sur les objets simples, sont appelées avec leur clé et leur résultat est développé avant l'application de `redact`.
- Les objets enveloppant une primitive sont remplacés par cette primitive. Les fonctions et les symboles sont supprimés, et un élément de tableau supprimé ou un trou devient `null`.
- Les tableaux sont lus index par index, et non via leur propre `forEach`.

Il diffère de `JSON.stringify` sur les points suivants :

- Les bigint deviennent des chaînes, et les références circulaires sont supprimées au lieu de lever une erreur.
- `NaN`, `Infinity`, `-Infinity` et `-0` conservent leur valeur dans l'instantané. Ils ne deviennent `null` ou `0` que lorsque l'instantané est converti en chaîne JSON.
- Un `Set` devient un tableau de ses valeurs.
- Les clés `__proto__`, `constructor` et `prototype` sont supprimées.
- Les objets de l'instantané, à l'exception des tableaux, ont un prototype nul : `console.log` les affiche donc sous la forme `[Object: null prototype]`.
- Les méthodes `toJSON` ajoutées à `Object.prototype` ou `Array.prototype` sont ignorées. Les tableaux de l'instantané portent une propriété propre non énumérable `toJSON` valant `undefined`, de sorte qu'une telle méthode ne s'exécute pas non plus lorsqu'un logger les convertit en JSON.

### Valeurs omises

L'instantané omet :

- Les corps de type flux et les corps binaires (`Buffer`, `ArrayBuffer`, tableaux typés, `DataView`, `Blob` et `File`).
- Les erreurs axios imbriquées dans `response.data`, y compris celles créées dans un autre realm, comme une iframe ou un contexte `vm`.
- Les valeurs imbriquées à plus de 100 niveaux de profondeur.

Si un corps ne peut pas être lu, `data` ou l'ensemble de `response` est omis et `toJSON()` ne lève pas d'erreur.

### Limiter la taille

L'instantané n'a pas de limite de taille propre. Définissez [`maxContentLength`](/fr/pages/advanced/request-config#maxcontentlength) pour borner le corps de la réponse, en sachant que son application dépend de l'adaptateur :

- L'adaptateur HTTP Node.js l'applique.
- L'adaptateur fetch l'applique lorsqu'il peut déterminer la taille : à partir d'un `Content-Length` déclaré, en mesurant le corps pendant sa lecture, à partir de la taille décodée estimée d'une URL `data:` ou, dans les environnements sans prise en charge des flux de réponse, à partir du corps une fois lu.
- L'adaptateur XHR ne l'applique pas : le corps de l'instantané n'a donc aucune limite de taille dans les navigateurs qui utilisent XHR.

Une valeur atteinte par plusieurs propriétés est copiée une fois par propriété, comme le fait `JSON.stringify`. Les données d'un `transformResponse` personnalisé qui réutilise beaucoup les mêmes objets peuvent donc produire un instantané volumineux.

### Utilisation avec pino

Le sérialiseur `err` par défaut de pino-std-serializers 7.1.0 et des versions antérieures, utilisé par pino 10.4.0, copie les propriétés énumérables de l'erreur et n'appelle jamais `toJSON()`. Avec ces versions, `serializeErrorResponse` et `redact` n'ont aucun effet et pino journalise la `response` brute. Il est possible que des versions ultérieures appellent `toJSON()`. Un sérialiseur `err` personnalisé qui l'appelle fonctionne avec toutes les versions :

```js
import axios from 'axios';
import pino from 'pino';

const logger = pino({
  serializers: {
    err: (err) => (axios.isAxiosError(err) ? err.toJSON() : pino.stdSerializers.err(err)),
  },
});
```

## Durée de la réponse en cas d'erreur

Lorsqu'une erreur comporte une réponse, par exemple un statut hors de la plage 2xx rejeté par `validateStatus`, `error.response.duration` contient le temps écoulé dans l'adaptateur, en millisecondes. Toutes les erreurs n'ont pas de réponse : les erreurs réseau, les délais d'attente dépassés et les annulations n'ont pas d'`error.response` et donc pas de durée. Vérifiez la présence d'une réponse avant de la lire :

```js
try {
  await axios.get('/users');
} catch (error) {
  if (axios.isAxiosError(error) && error.response) {
    console.log(error.response.status, error.response.duration);
  }
}
```

Les échecs d'analyse JSON stricte conservent la durée sur la réponse attachée à l'erreur. Consultez [Durée de la réponse](/fr/pages/advanced/response-schema#duree-de-la-reponse) pour savoir ce que mesure cette valeur.

## Piles des erreurs encapsulées

Lorsqu'axios encapsule une erreur de plus bas niveau, comme un échec de socket ou de DNS dans Node.js, l'erreur d'origine reste disponible dans `error.cause`. L'`error.stack` de l'erreur englobante inclut également la pile de l'erreur encapsulée après une ligne `Caused by:`, afin que les outils de rapport d'erreurs qui ne lisent que `stack` puissent voir l'échec sous-jacent. Les frames d'axios et les frames reconstituées de l'appelant viennent en premier, suivies de la pile encapsulée telle quelle :

```text
Error: getaddrinfo ENOTFOUND api.example.invalid
    at AxiosError.from (.../axios/lib/core/AxiosError.js)
    ...
    at Axios.request (.../axios/lib/core/Axios.js)
    at async loadUser (/app/users.js:4:5)
Caused by: Error: getaddrinfo ENOTFOUND api.example.invalid
    at GetAddrInfoReqWrap.onlookupall [as oncomplete] (node:dns:...)
```

Utilisez `error.cause` pour un accès programmatique ; il s'agit du même objet d'erreur d'origine :

```js
try {
  await axios.get('https://api.example.invalid/users');
} catch (error) {
  if (axios.isAxiosError(error) && error.cause) {
    console.log(error.cause.code); // par ex. 'ENOTFOUND'
  }
}
```

Gardez à l'esprit les points suivants :

- La chaîne combinée est également retournée par `error.toJSON().stack`. Il s'agit d'une sortie de diagnostic brute : `redact` ne nettoie pas les chaînes de pile.
- Les outils qui tiennent compte de la cause et affichent déjà `error.cause` peuvent afficher une partie du contenu de la pile en double.
- Seules les erreurs encapsulées via `AxiosError.from()` dont la cause possède une pile exploitable reçoivent une section. Les piles absentes, vides ou illisibles sont ignorées.
- Encapsuler une erreur déjà encapsulée ajoute à chaque fois une nouvelle section imbriquée, si bien que la chaîne s'allonge à chaque encapsulation.
- Une `stack` passée dans l'argument `customProps` d'`AxiosError.from()` remplace toujours la pile générée.
- Le marqueur `Caused by:` est un texte de diagnostic, pas un format stable à analyser.
- L'encapsulation ne peut pas récupérer des détails que la plateforme n'a jamais fournis. Par exemple, une `Network Error` XHR dans le navigateur n'a généralement pas de pile d'erreur sous-jacente, de sorte que les causes CORS, DNS ou TLS masquées restent indisponibles.

## Gestion des délais d'attente

Pour les erreurs de délai d'attente d'Axios, les adaptateurs `http` et `xhr` rejettent la requête avec `ECONNABORTED` par défaut. Définissez `transitional.clarifyTimeoutError: true` pour recevoir `ETIMEDOUT` de ces adaptateurs. L'adaptateur `fetch` utilise `ETIMEDOUT` quelle que soit la valeur de cette option.

```js
async function fetchWithTimeout() {
  try {
    const response = await axios.get("https://example.com/data", {
      timeout: 5000, // 5 secondes
      transitional: {
        // Utiliser ETIMEDOUT en cas de dépassement du délai pour les adaptateurs http et xhr.
        clarifyTimeoutError: true,
      },
    });

    console.log("Response:", response.data);
  } catch (error) {
    if (axios.isAxiosError(error)) {
      if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
        console.error("Request timed out. Please try again.");
        return;
      }

      console.error("Axios error:", error.message);
      return;
    }

    console.error("Unexpected error:", error);
  }
}
```

::: tip Définissez toujours un `timeout` en production
Sans cela, une requête bloquée peut rester en attente indéfiniment. Consultez [`timeout`](/fr/pages/advanced/request-config#timeout) et [`transitional.clarifyTimeoutError`](/fr/pages/advanced/request-config#transitional) pour les options de configuration correspondantes.
:::
