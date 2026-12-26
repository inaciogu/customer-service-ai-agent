// Embeds the chat in an iframe served by the app. Served as is, without a build step.
(function () {
  var script = document.currentScript;
  if (!script) return;
  var key = script.getAttribute('data-key');
  if (!/^web_[a-f0-9]{32}$/.test(key || '') || window.__assistantWidget) return;
  window.__assistantWidget = true;
  var origin = new URL(script.src, window.location.href).origin;
  var frame = document.createElement('iframe');
  var open = false;
  var visible = false;

  function layout() {
    var full = open && window.matchMedia('(max-width: 480px), (max-height: 500px)').matches;
    frame.style.cssText =
      'position:fixed;display:block;margin:0;padding:0;border:0;min-width:0;min-height:0;' +
      'max-width:none;max-height:none;z-index:2147483000;background:transparent;color-scheme:normal;' +
      'box-shadow:0 8px 30px rgba(0,0,0,.2);visibility:' +
      (visible ? 'visible;' : 'hidden;') +
      (full
        ? 'top:0;left:0;width:100%;height:100%;border-radius:0;'
        : 'right:16px;bottom:16px;' +
          (open
            ? 'width:380px;height:600px;max-width:calc(100% - 32px);max-height:calc(100% - 32px);border-radius:16px;'
            : 'width:64px;height:64px;border-radius:50%;'));
    // Ignored by browsers without dynamic viewport units.
    if (full) frame.style.height = '100dvh';
  }

  window.addEventListener('message', function (event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    var data = event.data;
    if (!data || data.source !== 'assistant-widget') return;
    if (data.type === 'ready') visible = true;
    else if (data.type === 'open') open = true;
    else if (data.type === 'close') open = false;
    else return;
    layout();
  });
  window.addEventListener('resize', layout);

  frame.title = 'Chat de atendimento';
  frame.src = origin + '/widget/' + key;
  layout();
  if (document.body) document.body.appendChild(frame);
  else
    document.addEventListener('DOMContentLoaded', function () {
      document.body.appendChild(frame);
    });
})();
