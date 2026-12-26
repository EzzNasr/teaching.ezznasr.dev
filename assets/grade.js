/* ==========================================================================
   grade.js: small extras on a grade page (programming Senior 1/2, science Prep 3/Senior 1).
   Runs after the page has loaded and only ADDS to what the HTML already shows, so the page
   works the same without it. It never touches the HTML file itself: the lesson grid between
   <div class="lessons"> ... </div></div></section> is written by the Quiz Maker
   (tools/quiz-maker-v2/modules/common.py, layout_grid_cards).

     - each chapter heading gets its lesson count and a "watched" bar (n of m watched);
     - the hero gets the totals and one jump link per chapter;
     - a lesson WATCHED on this device (at least 80 % of its video really played, set by
       video.js under localStorage key handasa:watched) gets a "watched" tick; a lesson only
       OPENED here (clicked, key handasa:seen) gets a weaker "opened" tag, never "watched".
   Both are kept in this browser only, never sent anywhere.
   ========================================================================== */
(function () {
  'use strict';
  var KEY = 'handasa:seen', WATCHED_KEY = 'handasa:watched';

  function readMap(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function readSeen() { return readMap(KEY); }
  function saveSeen(map) {
    try { localStorage.setItem(KEY, JSON.stringify(map)); } catch (e) { /* private mode: no ticks, nothing breaks */ }
  }
  function pathOf(a) {
    try { return new URL(a.getAttribute('href'), location.href).pathname; } catch (e) { return a.getAttribute('href'); }
  }
  function lessonsWord(n) { return n === 1 ? 'درس واحد' : n === 2 ? 'درسان' : (n >= 3 && n <= 10 ? n + ' دروس' : n + ' درس'); }
  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function init() {
    var grid = document.querySelector('.lessons');
    if (!grid) return;
    var seen = readSeen(), watched = readMap(WATCHED_KEY);
    var cards = grid.querySelectorAll('a.lesson');

    // ---- watched ticks (>= 80 % played) and weaker "opened" tags
    for (var i = 0; i < cards.length; i++) {
      var p = pathOf(cards[i]).replace(/index\.html?$/i, '');
      if (watched[p]) cards[i].classList.add('is-watched');
      else if (seen[p]) cards[i].classList.add('is-opened');
    }
    grid.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a.lesson') : null;
      if (!a) return;
      var map = readSeen();
      map[pathOf(a)] = 1;
      saveSeen(map);
    });

    // ---- chapters: count, watched bar, jump links
    var heads = grid.querySelectorAll('.chapter-head');
    var jump = document.querySelector('[data-grade-jump]');
    var chapters = [];
    for (var h = 0; h < heads.length; h++) {
      var head = heads[h], total = 0, done = 0, n = head.nextElementSibling;
      while (n && !n.classList.contains('chapter-head')) {
        if (n.matches('a.lesson')) { total++; if (n.classList.contains('is-watched')) done++; }
        n = n.nextElementSibling;
      }
      var num = (head.id.match(/chapter-(\d+)/) || [])[1];
      head.setAttribute('data-ch', num || '★');
      var meta = make('b', 'ch-meta');
      meta.appendChild(make('span', 'ch-count', lessonsWord(total)));
      if (total) {
        var bar = make('span', 'ch-bar');
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', 'Watched ' + done + ' of ' + total);
        var fill = make('i');
        fill.style.width = Math.round(100 * done / total) + '%';
        bar.appendChild(fill);
        meta.appendChild(bar);
        meta.appendChild(make('span', 'ch-done', done + '/' + total));
      }
      head.appendChild(meta);
      var title = head.querySelector('span');
      chapters.push({ id: head.id, label: title ? title.textContent : head.id, total: total, done: done });
    }

    var stats = document.querySelector('[data-grade-stats]');
    if (stats && cards.length) {
      var seenCount = grid.querySelectorAll('a.lesson.is-watched').length;
      var openedCount = grid.querySelectorAll('a.lesson.is-opened').length;
      stats.textContent = '';
      var s1 = make('span', 'gs-item'); s1.appendChild(make('b', null, String(cards.length))); s1.appendChild(document.createTextNode(' درس'));
      var real = chapters.filter(function (c) { return /^chapter-/.test(c.id); }).length;
      var s2 = make('span', 'gs-item'); s2.appendChild(make('b', null, String(real))); s2.appendChild(document.createTextNode(' فصول'));
      stats.appendChild(s1); stats.appendChild(s2);
      if (seenCount) {
        var s3 = make('span', 'gs-item gs-seen'); s3.appendChild(make('b', null, seenCount + '/' + cards.length)); s3.appendChild(document.createTextNode(' شاهدتها'));
        stats.appendChild(s3);
      }
      if (openedCount) {
        var s4 = make('span', 'gs-item gs-opened'); s4.appendChild(make('b', null, String(openedCount))); s4.appendChild(document.createTextNode(' فتحتها ولم تكملها'));
        stats.appendChild(s4);
      }
      stats.hidden = false;
    }
    if (jump && chapters.length > 1) {
      for (var c = 0; c < chapters.length; c++) {
        if (!chapters[c].total) continue;
        var a = make('a', 'gj-link');
        a.href = '#' + chapters[c].id;
        a.appendChild(make('span', null, chapters[c].label));
        var all = chapters[c].done === chapters[c].total;
        a.appendChild(make('small', null, all ? '✓' : String(chapters[c].total)));
        if (all) a.classList.add('is-done');
        jump.appendChild(a);
      }
      jump.hidden = false;
    }
    document.documentElement.classList.add('grade-js');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
