// Invoices: choose which of each customer's approved lines go on its invoice.
// Every customer's preview is already on the page; clicking a customer shows
// its preview without reloading, so ticks are kept. The page works without
// this script: the links reload it, and the server totals the ticked lines.
(function () {
  var all = function (sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); };
  var usd = function (cents) { return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }); };
  var rows = all('tr[data-customer]');
  var items = rows.map(function (row) {
    var name = row.getAttribute('data-customer');
    var pane = all('.preview').filter(function (p) { return p.getAttribute('data-customer') === name; })[0];
    var pdf = pane.querySelector('.draft-pdf');
    return { row: row, pane: pane, box: row.querySelector('input.pick'), lines: all('.line-pick', pane), allBox: pane.querySelector('.line-all'), pdf: pdf, pdfHref: pdf && pdf.getAttribute('href') };
  });
  var grand = document.getElementById('lines-total');

  function on(item) { return item.lines.filter(function (l) { return l.checked; }); }
  function centsOf(lines) { return lines.reduce(function (t, l) { return t + Number(l.getAttribute('data-cents')); }, 0); }

  function refresh(item) {
    if (!item.lines.length) return;
    var picked = on(item);
    var some = picked.length < item.lines.length;
    var amount = usd(centsOf(picked));
    item.row.querySelector('.line-count').textContent = some ? picked.length + ' of ' + item.lines.length : String(item.lines.length);
    item.row.querySelector('.line-total').textContent = amount;
    item.pane.querySelector('tr.due td.num').textContent = amount;
    item.allBox.checked = !some;
    item.allBox.indeterminate = some && picked.length > 0;
    if (item.pdf) {
      item.pdf.style.display = picked.length ? '' : 'none';
      item.pdf.href = item.pdfHref + (some ? '&lines=chosen' + picked.map(function (l) { return '&line=' + encodeURIComponent(l.value); }).join('') : '');
    }
    grand.textContent = usd(items.reduce(function (t, i) { return t + centsOf(on(i)); }, 0));
  }

  // Picking lines picks the customer; leaving none leaves the customer out.
  function linesChanged(item) {
    refresh(item);
    var want = on(item).length > 0;
    if (item.box && item.box.checked !== want) {
      item.box.checked = want;
      item.box.dispatchEvent(new Event('change')); // queue.js updates the button
    }
  }
  // Ticking a customer with no lines picked brings all its lines back.
  function customerChanged(item) {
    if (item.box && item.box.checked && !on(item).length) {
      item.lines.forEach(function (l) { l.checked = true; });
      refresh(item);
    }
  }

  function show(item) {
    items.forEach(function (i) {
      i.pane.hidden = i !== item;
      i.row.style.background = i === item ? 'var(--accent-tint)' : '';
    });
  }

  items.forEach(function (item) {
    item.lines.forEach(function (l) { l.addEventListener('change', function () { linesChanged(item); }); });
    if (item.allBox) {
      item.allBox.addEventListener('change', function () {
        item.lines.forEach(function (l) { l.checked = item.allBox.checked; });
        linesChanged(item);
      });
    }
    if (item.box) item.box.addEventListener('change', function () { customerChanged(item); });
    var link = item.row.querySelector('.show-lines');
    link.addEventListener('click', function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; // new tab
      ev.preventDefault();
      show(item);
      history.replaceState(null, '', link.getAttribute('href'));
    });
  });
  function refreshAll() { items.forEach(refresh); }
  refreshAll();
  // Back to this page: the browser puts ticks back after this script runs.
  window.addEventListener('pageshow', refreshAll);
  var everyone = document.getElementById('select-all');
  if (everyone) everyone.addEventListener('change', function () { items.forEach(customerChanged); });
})();
