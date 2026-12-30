// The whole of a dashboard page as one text: the html with its own files (assets/dash/*.js) put back in place of their
// <script src> tags, in page order. A test then finds the page's code wherever it was moved to.
'use strict';
const fs = require('fs'), path = require('path');
const SITE = path.join(__dirname, '..', '..', '..');

function pageSource(rel) {
  const html = fs.readFileSync(path.join(SITE, rel), 'utf8').replace(/\r\n/g, '\n');
  return html.replace(/<script src="\/(assets\/dash\/[^"?]+)[^"]*"[^>]*><\/script>/g, (tag, file) =>
    '<script>\n' + fs.readFileSync(path.join(SITE, file), 'utf8').replace(/\r\n/g, '\n') + '</script>');
}

/** Only the code of the page's own files, in page order. */
function pageScripts(rel) {
  const html = fs.readFileSync(path.join(SITE, rel), 'utf8');
  return [...html.matchAll(/<script src="\/(assets\/dash\/[^"?]+)/g)].map(m => fs.readFileSync(path.join(SITE, m[1]), 'utf8').replace(/\r\n/g, '\n')).join('\n');
}

module.exports = { pageSource, pageScripts };
