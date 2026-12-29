// Billback Queue: select-all, live selected count, and the Approve selected and
// Stamp selected buttons. Each button counts only the ticked lines it acts on.
// The page works without this script; it only makes selecting easier.
(function () {
  var all = document.getElementById('select-all');
  var count = document.getElementById('sel-count');
  var stampSelected = document.getElementById('stamp-selected');
  var picks = Array.prototype.slice.call(document.querySelectorAll('input.pick'));
  var approveSelected = document.getElementById('approve-selected');
  if (!stampSelected && !approveSelected) return;

  function refresh() {
    var on = picks.filter(function (p) { return p.checked; });
    var n = on.length;
    if (approveSelected) {
      var toApprove = on.filter(function (p) { return p.hasAttribute('data-approve'); });
      var cents = toApprove.reduce(function (t, p) { return t + Number(p.getAttribute('data-approve')); }, 0);
      approveSelected.disabled = toApprove.length === 0;
      approveSelected.textContent = toApprove.length
        ? 'Approve ' + toApprove.length + ' selected · ' + (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
        : 'Approve selected';
    }
    if (stampSelected) {
      // On the queue only some ticked lines need stamping; elsewhere all count.
      var m = approveSelected ? on.filter(function (p) { return p.hasAttribute('data-stamp'); }).length : n;
      var verb = stampSelected.getAttribute('data-verb') || 'Stamp';
      stampSelected.disabled = m === 0;
      stampSelected.textContent = m ? verb + ' ' + m + ' selected' : verb + ' selected';
    }
    if (count) count.textContent = n ? n + ' selected' : '';
    if (all) {
      all.checked = picks.length > 0 && n === picks.length;
      all.indeterminate = n > 0 && n < picks.length;
      all.disabled = picks.length === 0;
    }
  }

  if (all) {
    all.addEventListener('change', function () {
      picks.forEach(function (p) { p.checked = all.checked; });
      refresh();
    });
  }
  picks.forEach(function (p) {
    p.addEventListener('change', refresh);
    // Enter on a checkbox would submit the form, approving without a press.
    if (approveSelected) p.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') ev.preventDefault(); });
  });

  // Auto-apply filters when a dropdown changes.
  Array.prototype.forEach.call(document.querySelectorAll('form.filters select'), function (s) {
    s.addEventListener('change', function () { s.form.submit(); });
  });

  refresh();
  // Back to this page: the browser puts ticks back after this script runs.
  window.addEventListener('pageshow', refresh);
})();
