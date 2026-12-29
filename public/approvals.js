// Approvals: tick some of a deal's lines, and its Approve and Send back
// buttons act on just those. With none ticked they act on the whole deal.
// Works without this script too: the server decides only the ticked lines.
(function () {
  var all = function (sel, el) { return Array.prototype.slice.call(el.querySelectorAll(sel)); };
  var usd = function (cents) { return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }); };
  var refreshers = all('.deal-lines', document).map(function (box) {
    var form = document.getElementById('decide-' + box.getAttribute('data-deal'));
    var picks = all('.line-pick', box);
    var everyone = box.querySelector('.line-all');
    if (!form || !picks.length) return function () {};
    var approve = form.querySelector('button[value="approved"]');
    var sendBack = form.querySelector('button[value="sent_back"]');
    var note = form.querySelector('label');
    var was = [approve.textContent, sendBack.textContent, note.textContent];

    function refresh() {
      var on = picks.filter(function (p) { return p.checked; });
      var n = on.length;
      var cents = on.reduce(function (t, p) { return t + Number(p.getAttribute('data-cents')); }, 0);
      approve.textContent = n ? 'Approve ' + n + ' selected · ' + usd(cents) : was[0];
      sendBack.textContent = n ? 'Send back ' + n + ' selected' : was[1];
      note.textContent = n > 1 ? 'Note (optional, kept on each of the ' + n + ' lines)' : was[2];
      everyone.checked = n === picks.length;
      everyone.indeterminate = n > 0 && n < picks.length;
    }
    everyone.addEventListener('change', function () {
      picks.forEach(function (p) { p.checked = everyone.checked; });
      refresh();
    });
    picks.forEach(function (p) {
      p.addEventListener('change', refresh);
      // Enter on a checkbox would submit the form, approving without a press.
      p.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') ev.preventDefault(); });
    });
    // Ticks hidden in a closed list could be decided by surprise.
    box.addEventListener('toggle', function () {
      if (box.open) return;
      picks.forEach(function (p) { p.checked = false; });
      refresh();
    });
    return refresh;
  });
  function refreshAll() { refreshers.forEach(function (r) { r(); }); }
  refreshAll();
  // Back to this page: the browser puts ticks back after this script runs.
  window.addEventListener('pageshow', refreshAll);
})();
