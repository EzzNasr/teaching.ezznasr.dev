// R-PHOTO-NOFR-1: photo/file reading must work when FileReader does not exist
// (iOS Lockdown Mode: "Can't find variable: FileReader"), and no upload spot may
// call FileReader without a fallback. Run from tools/quiz-maker-v2.
const fs = require('fs'), path = require('path');
const cap = require(path.resolve('assets_templates/capture.js'));
let pass = 0, fail = 0;
const t = (n, c, e) => { (c ? pass++ : fail++); console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + (e || ''))); };
(async () => {
  delete globalThis.FileReader;                       // Lockdown Mode
  const bytes = Buffer.alloc(100000); for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const want = bytes.toString('base64');
  let b = await cap.blobToBase64(new Blob([bytes]));
  t('no FileReader: Blob.arrayBuffer path gives identical base64 (100 KB)', b === want);
  const noAB = new Blob([bytes]); noAB.arrayBuffer = undefined;
  b = await cap.blobToBase64(noAB);
  t('no FileReader and no Blob.arrayBuffer: Response fallback works', b === want);
  const savedResponse = globalThis.Response; delete globalThis.Response;
  let err = null; try { await cap.blobToBase64(noAB); } catch (e) { err = e; }
  t('nothing available: clear error, not a ReferenceError', err && /read the photo/.test(err.message) && err.name !== 'ReferenceError');
  globalThis.Response = savedResponse;
  globalThis.FileReader = class { readAsDataURL() { this.onerror(); } };
  b = await cap.blobToBase64(new Blob([bytes]));
  t('FileReader present but errors: falls back', b === want);

  const root = path.resolve('..', '..');
  const guard = (f) => {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    return !/new FileReader\(\)/.test(s) || /typeof FileReader\s*===\s*"undefined"/.test(s);
  };
  ['assets/capture.js', 'assets/assign.js', 'dashboard/my-lessons.html'].forEach(f => t(f + ': FileReader guarded', guard(f)));
  ['capture', 'assign', 'quiz'].forEach(n => t(n + '.js identical in assets and assets_templates',
    fs.readFileSync(path.join(root, 'assets', n + '.js'), 'utf8') === fs.readFileSync(path.resolve('assets_templates', n + '.js'), 'utf8')));
  t('photo-error report carries the browser tag (assign + quiz)',
    /navigator\.userAgent/.test(fs.readFileSync(path.join(root, 'assets/assign.js'), 'utf8')) && /navigator\.userAgent/.test(fs.readFileSync(path.join(root, 'assets/quiz.js'), 'utf8')));
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
