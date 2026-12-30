/* My lessons page: a lesson's three videos and the lesson video in parts. */
(function (Lessons) {
  "use strict";

  var S = Lessons.S, tr = Lessons.tr, el = Lessons.el, clear = Lessons.clear, say = Lessons.say,
      SLOTS = Lessons.SLOTS, api = Lessons.api, videoOf = Lessons.videoOf;

  Lessons.videosCard = videosCard;

  // videos
  function videosCard(key, parts) {
    var card = el("section", { class: "l-card", id: "ml-videos" }, [el("h2", { text: "الفيديوهات" }),
      el("p", { class: "sub", text: "الصق لينك يوتيوب أو فيميو واضغط حفظ. الفيديو الجديد بيبدأ مقفول؛ افتحه للطلاب من «الوصول للدروس» لما تبقى جاهز. سيب الخانة فاضية واحفظ علشان تشيل الفيديو." })]);
    SLOTS.filter(function (s) { return s[0] === "lesson" || (parts && parts[s[0]]); }).forEach(function (s) {
      var v = videoOf(key, s[0]);
      if (s[0] === "lesson" && v && v.parts) { card.appendChild(partsEditor(key, v.parts)); return; }
      var input = el("input", { type: "url", id: "ml-video-" + s[0], placeholder: "https://www.youtube.com/watch?v=…", value: v ? v.embed_url : "", "aria-label": tr(s[1]) });
      var msg = el("span", { class: "l-msg", role: "status" });
      if (v) say(msg, v.locked ? tr("محفوظ · مقفول للطلاب") : tr("محفوظ · مفتوح للطلاب"));
      var btn = el("button", { class: "l-btn", type: "button", id: "ml-vsave-" + s[0], text: "حفظ" });
      btn.addEventListener("click", function () {
        btn.disabled = true; say(msg, tr("بنحفظ…"));
        api({ action: "admin_set_video", lesson: key, slot: s[0], video_url: input.value.trim() }).then(function () {
          return api({ action: "admin_list_videos" });
        }).then(function (r) {
          S.videos = r.videos || [];
          var now = videoOf(key, s[0]);
          input.value = now ? now.embed_url : "";
          say(msg, now ? tr("اتحفظ. مقفول للطلاب لحد ما تفتحه.") : tr("اتشال الفيديو."), "ok");
        }, function (e) { say(msg, e.message, "err"); }).then(function () { btn.disabled = false; });
      });
      card.appendChild(el("div", { class: "l-field" }, [el("label", { for: "ml-video-" + s[0] }, [tr(s[1]), el("div", { class: "l-msg", text: tr(s[2]) })]), input, btn]));
      card.appendChild(el("div", {}, [msg]));
      if (s[0] === "lesson") {
        var split = el("button", { class: "l-btn ghost small", type: "button", id: "ml-split", text: "قسّم فيديو الدرس على أجزاء" });
        split.addEventListener("click", function () {
          var ed = partsEditor(key, [{ title: "", embed_url: input.value.trim() }, { title: "", embed_url: "" }]);
          field.replaceWith(ed); state.remove(); split.remove();
          ed.querySelector("input").focus();
        });
        var field = card.children[card.children.length - 2], state = card.lastChild;
        card.appendChild(split);
      }
    });
    return card;
  }

  // The lesson video in several parts: a title and a link each. The whole list is saved at once, in order.
  function partsEditor(key, list) {
    var MAX = 12;
    var rows = list.map(function (p) { return { title: p.title || "", url: p.embed_url || "" }; });
    var box = el("div", { id: "ml-vparts" }), host = el("div"), msg = el("span", { class: "l-msg", role: "status" });
    var add = el("button", { class: "l-btn ghost", type: "button", id: "ml-part-add", text: "+ جزء" });
    var save = el("button", { class: "l-btn", type: "button", id: "ml-parts-save", text: "احفظ الأجزاء" });
    function small(label, sym, off, fn) {
      var b = el("button", { class: "l-btn ghost small", type: "button", "aria-label": tr(label), title: tr(label), text: sym });
      b.disabled = off; b.addEventListener("click", fn);
      return b;
    }
    function draw() {
      clear(host);
      rows.forEach(function (r, i) {
        var title = el("input", { type: "text", value: r.title, maxlength: "80", dir: "auto", placeholder: tr("اسم الجزء (اختياري)"), "aria-label": tr("اسم الجزء {0}", [i + 1]) });
        var url = el("input", { type: "url", value: r.url, placeholder: "https://www.youtube.com/watch?v=…", "aria-label": tr("لينك الجزء {0}", [i + 1]) });
        title.addEventListener("input", function () { r.title = title.value; });
        url.addEventListener("input", function () { r.url = url.value; });
        var swap = function (j) { return function () { var x = rows[i]; rows[i] = rows[j]; rows[j] = x; draw(); }; };
        host.appendChild(el("div", { class: "l-part" }, [el("b", { text: String(i + 1) }), title, url, el("div", { class: "l-part-btns" }, [
          small("لفوق", "↑", i === 0, swap(i - 1)), small("لتحت", "↓", i === rows.length - 1, swap(i + 1)),
          small("امسح", "✕", rows.length === 1, function () { rows.splice(i, 1); draw(); })])]));
      });
      add.disabled = rows.length >= MAX;
    }
    add.addEventListener("click", function () { rows.push({ title: "", url: "" }); draw(); host.lastChild.querySelector("input").focus(); });
    save.addEventListener("click", function () {
      var missing = rows.findIndex(function (r) { return !r.url.trim(); });
      if (missing !== -1) return say(msg, tr("الجزء {0} من غير لينك. الصق اللينك أو امسح الجزء.", [missing + 1]), "err");
      save.disabled = true; say(msg, tr("بنحفظ…"));
      api({ action: "admin_set_video_parts", lesson: key, parts: rows.map(function (r) { return { title: r.title.trim(), video_url: r.url.trim() }; }) })
        .then(function () { return api({ action: "admin_list_videos" }); })
        .then(function (r) {
          S.videos = r.videos || [];
          var now = videoOf(key, "lesson");
          say(msg, now && !now.locked ? tr("محفوظ · مفتوح للطلاب") : tr("اتحفظ. مقفول للطلاب لحد ما تفتحه."), "ok");
        }, function (e) { say(msg, e.message, "err"); })
        .then(function () { save.disabled = false; });
    });
    draw();
    [el("h3", { text: "فيديو الدرس على أجزاء" }), el("p", { class: "sub", text: "الطلاب بيشوفوا الأجزاء بالترتيب ده فوق الفيديو. قفل واحد واشتراك واحد لكل الأجزاء." }),
      host, el("div", { class: "l-part-btns", style: "margin:8px 0" }, [add, save]), msg].forEach(function (n) { box.appendChild(n); });
    return box;
  }
})(window.MyLessonsPage = window.MyLessonsPage || {});
