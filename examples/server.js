import fs from 'fs';
import path from 'path';
import http from 'http';
import minimist from 'minimist';
import url from 'url';

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dirs = listDirs(__dirname);

function listDirs(root) {
  const files = fs.readdirSync(root);
  const dirs = [];

  for (let i = 0, l = files.length; i < l; i++) {
    const file = files[i];
    if (file[0] !== '.') {
      const stat = fs.statSync(path.join(root, file));
      if (stat.isDirectory()) {
        dirs.push(file);
      }
    }
  }

  return dirs;
}

function getIndexTemplate() {
  const links = dirs.map(function (dir) {
    const url = '/' + dir;
    return (
      '<li onclick="document.location=\'' + url + '\'"><a href="' + url + '">' + url + '</a></li>'
    );
  });

  return (
    '<!doctype html>' +
    '<html>' +
    '<head>' +
    '<title>axios examples</title>' +
    '<style>' +
    'body {padding:25px;}' +
    'ul {margin:0; padding:0; list-style:none;}' +
    'li {padding:5px 10px;}' +
    'li:hover {background:#eee; cursor:pointer;}' +
    'a {text-decoration:none; color:#0080ff;}' +
    '</style>' +
    '<body>' +
    '<ul>' +
    links.join('') +
    '</ul>'
  );
}

function sendResponse(res, statusCode, body) {
  res.writeHead(statusCode);
  res.write(body);
  res.end();
}

function send200(res, body) {
  sendResponse(res, 200, body || '<h1>OK</h1>');
}

function send404(res, body) {
  sendResponse(res, 404, body || '<h1>Not Found</h1>');
}

function pipeFileToResponse(res, resolvedPath, type) {
  try {
    // Check if file exists
    if (!fs.existsSync(resolvedPath)) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }

    if (type) {
      res.writeHead(200, {
        'Content-Type': type,
      });
    } else {
      res.writeHead(200);
    }

    const stream = fs.createReadStream(resolvedPath);

    stream.on('error', (err) => {
      console.error('Error while reading file:', err.message);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
      }
      res.end('File read error');
    });

    stream.pipe(res);
  } catch (err) {
    console.error('Unexpected error:', err.message);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
    }
    res.end('Internal server error');
  }
}

// Only serve known build outputs and files from the listed examples.
const assets = new Map([
  ['/axios.min.js', 'axios.min.js'],
  ['/axios.min.js.map', 'axios.min.js.map'],
  ['/axios.min.map', 'axios.min.js.map'],
  ['/axios.amd.min.js', 'axios.amd.min.js'],
  ['/axios.amd.min.map', 'axios.amd.min.map'],
]);

export function handleRequest(req, res) {
  const [pathname] = req.url.split('?', 1);
  const asset = assets.get(pathname);
  if (asset) {
    const type = asset.endsWith('.map') ? 'application/json' : 'text/javascript';
    return pipeFileToResponse(res, path.join(__dirname, '../dist', asset), type);
  }

  if (pathname === '/' || pathname === '/index.html') {
    return send200(res, getIndexTemplate());
  }

  const [, name, file = '', extra] = pathname.split('/');
  if (extra !== undefined || !dirs.includes(name)) {
    return send404(res);
  }

  if (!file || file === 'index.html') {
    return pipeFileToResponse(res, path.join(__dirname, name, 'index.html'), 'text/html');
  }

  const handler = path.join(__dirname, name, 'server.js');
  if (file !== 'server' || !fs.existsSync(handler)) {
    return send404(res);
  }

  import(url.pathToFileURL(handler).href)
    .then((server) => server.default(req, res))
    .catch((err) => {
      console.error('Error importing server:', err);
      send404(res);
    });
}

if (process.argv[1] === __filename) {
  const argv = minimist(process.argv.slice(2));
  const port = argv.p || 3000;
  http.createServer(handleRequest).listen(port, () => {
    console.log(`Examples running on ${port}`);
  });
}
