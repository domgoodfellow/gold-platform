/*
 * GildOps embeds. Place <div data-gildops-form="KEY"></div> where a form should appear, or
 * <div data-gildops-booking="ADDRESS"></div> where a business's booking page should, and load this
 * file once. Each becomes one iframe pointing at this same origin's /embed/forms/KEY or
 * /embed/book/ADDRESS, resized to its content's height. It reads nothing from the page it is on and
 * sends nothing but a height back to it.
 */
(function () {
  var script = document.currentScript;
  if (!script || !script.src) return;
  var origin = new URL(script.src).origin;

  function mount(el, path, title) {
    if (el.getAttribute('data-gildops-mounted')) return;
    el.setAttribute('data-gildops-mounted', '1');
    var frame = document.createElement('iframe');
    frame.src = origin + path;
    frame.title = el.getAttribute('data-title') || title;
    frame.loading = 'lazy';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    // Forms and scripts, and our own origin so the form can post to us. No top navigation, no popups.
    frame.setAttribute('sandbox', 'allow-forms allow-scripts allow-same-origin');
    frame.style.cssText = 'width:100%;border:0;display:block;min-height:320px;color-scheme:normal';
    el.appendChild(frame);
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== origin) return;
    var data = event.data;
    if (!data || (data.type !== 'gildops:form:height' && data.type !== 'gildops:booking:height') || typeof data.height !== 'number') return;
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i += 1) {
      if (frames[i].contentWindow === event.source) {
        frames[i].style.height = Math.min(Math.max(Math.ceil(data.height), 120), 4000) + 'px';
      }
    }
  });

  var forms = document.querySelectorAll('[data-gildops-form]');
  for (var i = 0; i < forms.length; i += 1) {
    var key = forms[i].getAttribute('data-gildops-form');
    if (/^[a-f0-9]{12}$/.test(key || '')) mount(forms[i], '/embed/forms/' + key, 'Form');
  }
  var bookings = document.querySelectorAll('[data-gildops-booking]');
  for (var j = 0; j < bookings.length; j += 1) {
    var address = bookings[j].getAttribute('data-gildops-booking');
    if (/^[a-z0-9][a-z0-9-]{1,62}$/.test(address || '')) mount(bookings[j], '/embed/book/' + address, 'Booking');
  }
})();
