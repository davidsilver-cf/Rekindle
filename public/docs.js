// Billback Queue pop-up: click a line (or its Docs link) to see its bill's
// lines beside the documents attached to the bill in Campfire.
// ← / → move between bills, Esc closes. Without script, Docs links open the
// same view as a page (/review).
(function () {
  var dialog = document.getElementById('docs');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  var title = dialog.querySelector('.dl-title');
  var total = dialog.querySelector('.dl-total');
  var linesPane = dialog.querySelector('.dl-lines');
  var viewer = dialog.querySelector('.dl-viewer');
  var lists = {}; // "kind:id" -> Promise of { attachments } or { error }
  // The page's view pass: the documents load even where the browser keeps
  // Rekindle's cookie out of Campfire's frame.
  var pass = dialog.getAttribute('data-t') ? '&t=' + encodeURIComponent(dialog.getAttribute('data-t')) : '';
  var current = null;

  // Bills in the order the queue shows them.
  function order() {
    var seen = {}, keys = [];
    Array.prototype.forEach.call(document.querySelectorAll('tr.openable[data-src]'), function (tr) {
      var k = tr.getAttribute('data-src');
      if (!seen[k]) { seen[k] = 1; keys.push(k); }
    });
    return keys;
  }
  function tplFor(key) { return document.getElementById('src-' + key); }
  function node(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function fileUrl(t, fileId, extra) {
    return '/review/file?kind=' + encodeURIComponent(t.getAttribute('data-kind')) + '&id=' + encodeURIComponent(t.getAttribute('data-id')) + '&file=' + encodeURIComponent(fileId) + (extra || '') + pass;
  }
  function load(t) {
    var k = t.getAttribute('data-kind') + ':' + t.getAttribute('data-id');
    if (!lists[k]) {
      lists[k] = fetch('/review/attachments?kind=' + encodeURIComponent(t.getAttribute('data-kind')) + '&id=' + encodeURIComponent(t.getAttribute('data-id')) + pass, { credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (j) { return r.ok ? j : { error: j.error || ('HTTP ' + r.status) }; }); })
        .catch(function (e) { return { error: e.message }; });
    }
    return lists[k];
  }
  function isImage(f) { return /^image\//i.test(f.type || '') || /\.(png|jpe?g|gif|webp)$/i.test(f.name || ''); }
  function isPdf(f) { return /pdf/i.test(f.type || '') || /\.pdf$/i.test(f.name || ''); }

  // PDFs are drawn with PDF.js (shipped with Rekindle): Chrome won't run its
  // own PDF viewer inside Campfire's frame ("This page has been blocked").
  var pdfLib = null;
  function pdfjs() {
    if (!pdfLib) {
      pdfLib = import('/static/pdfjs/pdf.min.mjs').then(function (m) {
        m.GlobalWorkerOptions.workerSrc = '/static/pdfjs/pdf.worker.min.mjs';
        return m;
      });
    }
    return pdfLib;
  }
  function showPdf(url, box, onFail) {
    var mine = {}; box._pdf = mine;
    var status = node('div', 'pdf-status', 'Loading the PDF\u2026');
    box.appendChild(status);
    pdfjs().then(function (lib) {
      return lib.getDocument({ url: url, isEvalSupported: false, standardFontDataUrl: '/static/pdfjs/standard_fonts/', wasmUrl: '/static/pdfjs/wasm/' }).promise;
    }).then(function (doc) {
      if (box._pdf !== mine) return;
      var pages = Math.min(doc.numPages, 50);
      status.textContent = doc.numPages + ' page' + (doc.numPages === 1 ? '' : 's') + (doc.numPages > pages ? ' \u00B7 showing the first ' + pages : '');
      var ratio = window.devicePixelRatio || 1;
      var width = Math.max(320, box.clientWidth - 8);
      var chain = Promise.resolve();
      for (var i = 1; i <= pages; i++) {
        (function (n) {
          chain = chain.then(function () {
            if (box._pdf !== mine) return;
            return doc.getPage(n).then(function (page) {
              var scale = width / page.getViewport({ scale: 1 }).width;
              var vp = page.getViewport({ scale: scale * ratio });
              var c = document.createElement('canvas');
              c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
              c.style.width = Math.floor(vp.width / ratio) + 'px';
              c.setAttribute('aria-label', 'Page ' + n);
              box.appendChild(c);
              return page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise;
            });
          });
        })(i);
      }
      return chain;
    }).catch(function (e) {
      if (box._pdf !== mine) return;
      box.textContent = '';
      onFail(e);
    });
  }
  function message(cls, text, icon, heading) {
    var box = node('div', 'viewer-empty');
    if (icon) box.appendChild(node('div', 'big', icon));
    if (heading) box.appendChild(node('h3', null, heading));
    box.appendChild(node('p', cls, text));
    viewer.appendChild(box);
  }
  function setChip(d) {
    var chip = dialog.querySelector('[data-files]');
    if (!chip || d.error || d.attachments == null) { if (chip && (d.error || d.attachments == null)) { chip.className = 'chip quiet'; chip.textContent = '\uD83D\uDCCE Unknown'; } return; }
    var n = d.attachments.length;
    chip.className = 'chip ' + (n ? 'files' : 'none');
    chip.textContent = n ? '\uD83D\uDCCE ' + n + ' file' + (n === 1 ? '' : 's') : '\u26A0 No backup';
  }

  function render(t, data) {
    viewer.textContent = '';
    if (t.getAttribute('data-expects') !== '1') return message('muted', 'Time entries are posted by Rekindle, so there’s no receipt to show.', '⏱', 'No receipt expected');
    if (data.error) return message('no', data.error, '⚠', 'Couldn’t load the documents');
    var files = data.attachments;
    if (files == null) return message('muted', 'Campfire didn’t list this record’s attachments. Open it in Campfire to check.', '🔍', 'Attachments unknown');
    if (!files.length) return message('muted', 'Nothing is attached to this record in Campfire. It can still be approved and invoiced; attach the receipt in Campfire if you have it.', '📭', 'No backup attached');
    var tabs = node('div', 'file-tabs');
    var holder = node('div'); holder.style.cssText = 'display:contents';
    var dl = node('a', null, '\u2B07 Download');
    var nt = node('a', null, '\u2197 Open in a new tab'); nt.target = '_blank'; nt.rel = 'noopener';
    function show(f) {
      holder.textContent = '';
      if (isImage(f)) {
        var box = node('div', 'doc img'); var img = node('img'); img.alt = f.name; img.src = fileUrl(t, f.id);
        box.appendChild(img); holder.appendChild(box);
      } else if (isPdf(f)) {
        var pbox = node('div', 'doc pdf');
        holder.appendChild(pbox);
        showPdf(fileUrl(t, f.id), pbox, function () {
          pbox.className = 'viewer-empty';
          pbox.appendChild(node('div', 'big', '\uD83D\uDCC4'));
          pbox.appendChild(node('h3', null, 'Couldn\u2019t show this PDF here'));
          pbox.appendChild(node('p', 'muted', 'Use Open in a new tab or Download above.'));
        });
      } else {
        // Not a PDF or image: Rekindle's own "can't be shown here" page, with a download link.
        var frame = node('iframe', 'doc'); frame.title = f.name; frame.src = fileUrl(t, f.id); holder.appendChild(frame);
      }
      dl.href = fileUrl(t, f.id, '&download=1'); nt.href = fileUrl(t, f.id);
      Array.prototype.forEach.call(tabs.querySelectorAll('.file-tab'), function (b) {
        var on = b.getAttribute('data-file') === String(f.id);
        b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    if (files.length > 1) {
      tabs.setAttribute('role', 'tablist');
      files.forEach(function (f) {
        var b = node('button', 'file-tab', (isImage(f) ? '\uD83D\uDDBC ' : '\uD83D\uDCC4 ') + f.name);
        b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('data-file', String(f.id));
        b.addEventListener('click', function () { show(f); });
        tabs.appendChild(b);
      });
    } else {
      tabs.appendChild(node('span', 'file-tab on', (isImage(files[0]) ? '\uD83D\uDDBC ' : '\uD83D\uDCC4 ') + files[0].name));
    }
    var bar = node('div'); bar.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:center';
    var actions = node('div', 'dl-actions'); actions.appendChild(dl); actions.appendChild(nt);
    bar.appendChild(tabs); bar.appendChild(actions);
    viewer.appendChild(bar); viewer.appendChild(holder);
    show(files[0]);
  }

  // Warm the server's cache for a bill: its list, then its first file.
  function prefetch(key) {
    var t = key && tplFor(key);
    if (!t || t.getAttribute('data-expects') !== '1') return;
    load(t).then(function (d) {
      if (d.attachments && d.attachments.length) fetch(fileUrl(t, d.attachments[0].id), { credentials: 'same-origin' }).catch(function () {});
    });
  }

  function open(key, lineId) {
    var t = tplFor(key);
    if (!t) return false;
    current = key;
    var frag = t.content.cloneNode(true);
    title.textContent = '';
    var head = frag.querySelector('.dl-head');
    if (head) { while (head.firstChild) title.appendChild(head.firstChild); head.remove(); }
    total.textContent = '';
    var sum = frag.querySelector('.dl-sum');
    if (sum) { while (sum.firstChild) total.appendChild(sum.firstChild); sum.remove(); }
    linesPane.textContent = '';
    linesPane.appendChild(frag);
    var hl = lineId && linesPane.querySelector('.dl-line[data-line="' + String(lineId).replace(/[^\w-]/g, '') + '"]');
    if (hl) { hl.classList.add('hl'); }
    var keys = order(), i = keys.indexOf(key);
    dialog.querySelector('[data-prev]').disabled = i <= 0;
    dialog.querySelector('[data-next]').disabled = i < 0 || i >= keys.length - 1;
    viewer.textContent = '';
    message('muted', 'Loading the documents from Campfire…', '⏳');
    if (!dialog.open) dialog.showModal();
    if (hl) hl.scrollIntoView({ block: 'nearest' });
    if (t.getAttribute('data-expects') !== '1') { render(t, {}); return true; }
    load(t).then(function (d) {
      if (current !== key) return; // another bill was opened meanwhile
      setChip(d);
      render(t, d);
      prefetch(keys[i + 1]);
    });
    return true;
  }
  function step(dir) {
    var keys = order(), i = keys.indexOf(current);
    var next = keys[i + dir];
    if (next) open(next, null);
  }

  // Click anywhere on a line (but not its checkbox or links) to open its bill.
  var table = document.querySelector('tr.openable') && document.querySelector('tr.openable').closest('table');
  if (table) {
    table.addEventListener('click', function (ev) {
      var tr = ev.target.closest && ev.target.closest('tr.openable');
      if (!tr || ev.target.closest('td.check')) return;
      var link = ev.target.closest('a');
      if (link && !link.classList.contains('docs-link')) return; // Campfire and Set up links keep working
      if (!link && ev.target.closest('input,button,label,select')) return;
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      if (open(tr.getAttribute('data-src'), tr.getAttribute('data-line'))) ev.preventDefault();
    });
  }

  dialog.querySelector('[data-prev]').addEventListener('click', function () { step(-1); });
  dialog.querySelector('[data-next]').addEventListener('click', function () { step(1); });
  dialog.querySelector('[data-close]').addEventListener('click', function () { dialog.close(); });
  // Click on the dimmed backdrop closes too.
  dialog.addEventListener('click', function (ev) { if (ev.target === dialog) dialog.close(); });
  dialog.addEventListener('close', function () { current = null; viewer.textContent = ''; });
  dialog.addEventListener('keydown', function (ev) {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement && document.activeElement.tagName) || '')) return;
    ev.preventDefault();
    step(ev.key === 'ArrowRight' ? 1 : -1);
  });
})();
