// Injected only into the temporary build by writing_native_test.py.
async function runWritingTest(profile) {
  if (Services.dirsvc.get('ProfD', Ci.nsIFile).path !== profile || runWritingTest.started) return;
  runWritingTest.started = true;
  const {setTimeout: later} = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');
  const report = {version: Services.appinfo.version};
  function check(ok, label) {
    if (!ok) throw Error(label);
  }
  async function until(read, label) {
    for (let i = 0; i < 200; i++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => later(resolve, 50));
    }
    throw Error('Timed out waiting for ' + label);
  }
  const win = await until(() => Services.wm.getMostRecentWindow('mail:3pane'), 'mail window');
  try {
    check(Services.io.offline, 'Expected offline mode');
    await until(() => win.document.readyState === 'complete', 'window load');
    // The mail pane can replace its child frames during startup.
    let lastDocument, stableSince;
    const outer = await until(() => {
      const current = win.document.getElementById('tabmail')?.currentAbout3Pane?.document;
      if (current !== lastDocument || current?.readyState !== 'complete' || !current.defaultView?.innerHeight) {
        lastDocument = current;
        stableSince = Date.now();
        return false;
      }
      return Date.now() - stableSince >= 1500 && current;
    }, 'stable three-pane view');
    const frame = outer.createElementNS('http://www.w3.org/1999/xhtml', 'iframe');
    frame.style.cssText = 'position:fixed;top:0;left:0;width:500px;height:180px;z-index:50000';
    outer.body.append(frame);
    // The initial about:blank document can be replaced during frame startup.
    let previous;
    const body = await until(() => {
      const current = frame.contentDocument;
      const ready = current && previous === current && current.readyState === 'complete';
      previous = current;
      return ready && current.body;
    }, 'editor frame');
    const doc = body.ownerDocument;
    body.contentEditable = true;
    await until(() => frame.contentWindow.docShell.editor, 'native editor');
    const requests = [];
    const native = {
      GetCurrentEditorElement: () => frame, GetCurrentEditor: () => frame.contentWindow.docShell.editor,
      gMsgCompose: {get editor() { return frame.contentWindow.docShell.editor; }}, AbortController: win.AbortController,
      async fetch(url, options) {
        requests.push(new win.URLSearchParams(options.body));
        return {ok: true, json: async () => ({matches: [
          {offset: 0, length: 4, replacements: [{value: 'Salve'}]}
        ]})};
      }
    };
    function element(tag, props, ...children) {
      const node = Object.assign(doc.createElement(tag), props);
      node.append(...children);
      return node;
    }

    gmSetLanguage('it');
    const panel = createLanguageToolTrial(outer, () => native);
    const ui = panel.element;
    outer.body.append(ui);
    ui.open = true;
    const button = text => Array.from(ui.querySelectorAll('button')).find(b => b.textContent === text);
    const select = ui.querySelector('select');
    select.value = 'it';
    select.dispatchEvent(new win.Event('change'));
    body.replaceChildren('Ciao', element('blockquote', {}, 'Quote'),
      element('div', {className: 'moz-signature'}, 'Signature'),
      element('div', {id: 'cloudAttachmentListRoot'}, element('a', {}, 'https://example.invalid/private')),
      element('div', {className: 'moz-forward-container'}, 'Forwarded text'),
      element('span', {hidden: true}, 'Hidden'));
    button('Anteprima testo').click();
    const preview = ui.querySelector('pre').textContent;
    check(preview === 'Ciao\n' && !requests.length, 'Preview must be filtered and local');
    button('Controlla').click();
    const next = button('Suggerimento successivo');
    await until(() => !next.disabled, 'suggestions');
    check(requests.length === 1 && requests[0].get('language') === 'it' &&
      requests[0].get('text') === preview, 'Posted text must match the preview');
    next.click();
    await until(() => ui.querySelector('summary span').textContent === '1 di 1', 'Italian counter');
    panel.close();
    ui.remove();
    check(!outer.querySelector('.gm-writing-suggestion, .gm-writing-underlines'), 'Leaked decorations');
    const reopened = createLanguageToolTrial(outer, () => native);
    check(reopened.element.querySelector('select').value === 'it', 'Language lost on reopen');
    reopened.close();

    const image = element('img', {alt: 'Attachment'});
    body.replaceChildren('ab', image, 'cd');
    const match = {offset: 0, length: 4, replacements: ['wrong']};
    function correct(text) {
      applyLanguageToolCorrection(native, {content: doc, text, matches: [match]}, match, 'wrong');
    }
    let rejected = false;
    try { correct('abcd'); } catch { rejected = true; }
    check(rejected && image.parentNode === body && body.textContent === 'abcd', 'Image boundary');
    const link = element('a', {href: 'https://example.invalid'}, element('b', {}, 'wron'));
    body.replaceChildren(link);
    const before = body.innerHTML;
    check(frame.isConnected && frame.contentDocument === doc, 'Frame navigated');

    correct('wron');
    check(body.innerHTML === before.replace('wron', 'wrong'), 'Correction lost link or bold styling');
    doc.execCommand('undo');
    check(body.innerHTML === before, 'Native undo did not restore original markup');

    body.replaceChildren(element('div', {}, 'first'), element('div', {style: 'height:1000px'}),
      element('div', {}, 'last'));
    doc.getSelection().collapse(body.firstChild, 0);
    frame.contentWindow.scrollTo(0, 0);
    const {text} = languageToolSnapshot(doc);
    const offset = text.indexOf('last');
    const range = languageToolTextRange(doc, offset, 4);
    const visible = () => {
      const rect = range.getBoundingClientRect();
      return rect.height > 0 && rect.top >= 0 && rect.bottom <= frame.contentWindow.innerHeight + 1;
    };
    check(!visible(), 'Expected offscreen suggestion');
    const hook = createInlineLanguageToolSuggestions(outer, native, {content: doc, text,
      matches: [{message: 'test', offset, length: 4, replacements: ['Last']}]}, {});
    // Allow initial ResizeObserver and caret scrolling to settle before navigation.
    const paint = () => new Promise(resolve => outer.defaultView.requestAnimationFrame(resolve));
    await paint();
    await paint();
    check(!visible() && hook.count === 1, 'Expected one offscreen target');
    hook.next();
    await until(() => visible() && outer.querySelector('.gm-writing-suggestion')?.hidden === false,
      'visible suggestion and popup');
    hook.close();
    frame.remove();
    report.complete = true;
  } catch (error) {
    report.error = String(error) + ' ' + error.stack;
  }
  await win.IOUtils.writeJSON(profile + '/writing.json', report);
  Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
}
