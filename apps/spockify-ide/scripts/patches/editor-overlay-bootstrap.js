/* SPOCKIFY_EDITOR_OVERLAY — floating Ctrl+K card over the active text editor.
 * Same host-DOM pattern as SPOCKIFY_TERMINAL_OVERLAY (no iframe).
 * Extension drives:
 *   spockify.editorOverlay.show | hide | post
 * UI posts back via:
 *   spockify.editorOverlay.fromUi
 */
(function spockifyEditorOverlayBootstrap() {
  if (globalThis.__spockifyEditorOverlayInstalled) {
    return;
  }
  globalThis.__spockifyEditorOverlayInstalled = true;

  const HOST_ID = 'spockify-editor-overlay-host';
  const STYLE_ID = 'spockify-editor-overlay-style';
  /** @type {HTMLDivElement | null} */
  let host = null;
  /** @type {HTMLTextAreaElement | null} */
  let input = null;
  /** @type {HTMLButtonElement | null} */
  let sendBtn = null;
  /** @type {HTMLSpanElement | null} */
  let labelEl = null;
  /** @type {HTMLSpanElement | null} */
  let locEl = null;
  /** @type {{ executeCommand: Function } | null} */
  let commandService = null;
  let escapeHooked = false;
  /** @type {'prompt' | 'streaming' | 'preview'} */
  let mode = 'prompt';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '#' + HOST_ID + '{',
      '  position:absolute;left:12px;right:12px;z-index:200;',
      '  display:flex;justify-content:flex-start;pointer-events:none;',
      '  padding:0;',
      '  /* default: near selection; fallback bottom if anchor missing */',
      '  bottom:24px;top:auto;',
      '}',
      '#' + HOST_ID + '.anchored{',
      '  bottom:auto;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-card{',
      '  pointer-events:auto;width:min(520px,calc(100% - 8px));',
      '  background:rgba(30,30,30,.94);border:1px solid rgba(255,255,255,.12);',
      '  border-radius:6px;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);',
      '  box-shadow:0 8px 28px rgba(0,0,0,.4);',
      '  padding:8px 10px 6px;min-height:72px;',
      '  display:flex;flex-direction:column;gap:6px;',
      '  color:#e8e8e8;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-loc{',
      '  font-size:11px;color:#9a9a9a;user-select:none;overflow:hidden;',
      '  text-overflow:ellipsis;white-space:nowrap;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-top{display:flex;align-items:flex-start;gap:8px;}',
      '#' + HOST_ID + ' .spockify-eo-input{',
      '  flex:1;min-height:40px;max-height:120px;resize:none;border:0;outline:none;',
      '  background:transparent;color:#e8e8e8;font:inherit;line-height:1.4;padding:2px 0;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-input::placeholder{color:#9a9a9a;}',
      '#' + HOST_ID + ' .spockify-eo-input:disabled{opacity:.75;}',
      '#' + HOST_ID + ' .spockify-eo-close{',
      '  flex:0 0 auto;width:22px;height:22px;border:0;border-radius:4px;',
      '  background:transparent;color:#9a9a9a;cursor:pointer;font-size:16px;line-height:1;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-close:hover{color:#e8e8e8;background:rgba(255,255,255,.06);}',
      '#' + HOST_ID + ' .spockify-eo-foot{',
      '  display:flex;align-items:center;justify-content:flex-end;gap:10px;min-height:28px;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-prompt-foot{',
      '  display:flex;align-items:center;gap:10px;margin-left:auto;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-label{font-size:12px;color:#9a9a9a;user-select:none;}',
      '#' + HOST_ID + ' .spockify-eo-send{',
      '  width:28px;height:28px;border-radius:50%;border:0;',
      '  background:rgba(255,255,255,.92);color:#111;cursor:pointer;',
      '  display:inline-flex;align-items:center;justify-content:center;',
      '  font-size:14px;line-height:1;padding:0;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-send:disabled{opacity:.4;cursor:default;}',
      '#' + HOST_ID + ' .spockify-eo-actions{display:none;gap:6px;}',
      '#' + HOST_ID + ' .spockify-eo-actions button{',
      '  font:inherit;font-size:12px;padding:4px 10px;border-radius:4px;',
      '  border:1px solid rgba(255,255,255,.12);cursor:pointer;',
      '  background:rgba(255,255,255,.06);color:#e8e8e8;',
      '}',
      '#' + HOST_ID + ' .spockify-eo-actions button.primary{',
      '  background:rgba(255,255,255,.9);color:#111;border-color:transparent;',
      '}',
      '#' + HOST_ID + '.preview .spockify-eo-prompt-foot{display:none;}',
      '#' + HOST_ID + '.preview .spockify-eo-actions{display:flex;}',
      '#' + HOST_ID + '.streaming .spockify-eo-send{opacity:.4;}',
      '#' + HOST_ID + '.streaming .spockify-eo-label::after{content:"…";}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function findMount() {
    const focusedMonaco = document.querySelector('.monaco-editor:focus-within');
    return (
      document.querySelector('.editor-instance:focus-within') ||
      document.querySelector('.editor-container:focus-within') ||
      (focusedMonaco && focusedMonaco.closest('.editor-instance')) ||
      (focusedMonaco && focusedMonaco.closest('.editor-container')) ||
      document.querySelector('.editor-group-container.active .editor-instance') ||
      document.querySelector('.editor-group-container.active .editor-container') ||
      document.querySelector('.editor-instance') ||
      document.querySelector('.editor-container')
    );
  }

  /** Place the card under the selection / current line (Cursor prompt-bar). */
  function positionNearAnchor(mount, anchorLine) {
    if (!host) {
      return;
    }
    host.classList.remove('anchored');
    host.style.top = '';
    host.style.bottom = '24px';

    const monaco =
      mount.querySelector('.monaco-editor') ||
      document.querySelector('.monaco-editor:focus-within') ||
      document.querySelector('.monaco-editor');
    if (!monaco) {
      return;
    }

    let anchorEl =
      monaco.querySelector('.view-overlays .selected-text') ||
      monaco.querySelector('.view-overlays .current-line') ||
      null;

    // Estimate Y from line height when we only have a 1-based anchorLine.
    if (!anchorEl && typeof anchorLine === 'number' && anchorLine > 0) {
      const lines = monaco.querySelectorAll('.view-lines .view-line');
      const firstLine = lines[0];
      if (firstLine) {
        const lineHeight = firstLine.getBoundingClientRect().height || 18;
        // Prefer margin glyph / line-number row for the visible top line number.
        let topVisible = 1;
        const ln =
          monaco.querySelector('.margin-view-overlays .line-numbers') ||
          monaco.querySelector('.line-numbers');
        if (ln && ln.textContent) {
          const n = parseInt(String(ln.textContent).trim(), 10);
          if (Number.isFinite(n) && n > 0) topVisible = n;
        }
        const offsetLines = Math.max(0, anchorLine - topVisible);
        const mountRect = mount.getBoundingClientRect();
        const firstRect = firstLine.getBoundingClientRect();
        let top = firstRect.top - mountRect.top + offsetLines * lineHeight + lineHeight + 6;
        const maxTop = Math.max(24, mountRect.height - 140);
        if (top < 8) top = 8;
        if (top > maxTop) top = maxTop;
        host.classList.add('anchored');
        host.style.bottom = 'auto';
        host.style.top = Math.round(top) + 'px';
        return;
      }
    }

    if (!anchorEl) {
      anchorEl = monaco.querySelector('.view-lines .view-line');
    }
    if (!anchorEl) {
      return;
    }
    const mountRect = mount.getBoundingClientRect();
    const anchorRect = anchorEl.getBoundingClientRect();
    let top = anchorRect.bottom - mountRect.top + 6;
    const maxTop = Math.max(24, mountRect.height - 140);
    if (top < 8) {
      top = 8;
    }
    if (top > maxTop) {
      top = Math.max(8, anchorRect.top - mountRect.top - 8);
    }
    host.classList.add('anchored');
    host.style.bottom = 'auto';
    host.style.top = Math.round(top) + 'px';
  }

  function forwardFromUi(data) {
    const payload =
      data && typeof data === 'object'
        ? Object.assign({ __spockify: 'editorOverlay' }, data)
        : data;
    if (commandService && typeof commandService.executeCommand === 'function') {
      void commandService.executeCommand('spockify.editorOverlay.fromUi', payload);
      return;
    }
    try {
      window.dispatchEvent(
        new CustomEvent('spockify-editor-overlay', { detail: payload }),
      );
    } catch (_) {
      /* ignore */
    }
  }

  function focusOverlayInput() {
    if (!input || input.disabled) {
      return;
    }
    try {
      input.focus({ preventScroll: true });
    } catch (_) {
      try {
        input.focus();
      } catch (__) {
        /* ignore */
      }
    }
  }

  function focusEditor() {
    if (commandService && typeof commandService.executeCommand === 'function') {
      try {
        void commandService.executeCommand('workbench.action.focusActiveEditorGroup');
      } catch (_) {
        /* ignore */
      }
    }
  }

  function setMode(next) {
    mode = next;
    if (!host) {
      return;
    }
    host.classList.remove('prompt', 'streaming', 'preview');
    host.classList.add(next);
    if (input) {
      input.disabled = next !== 'prompt';
    }
    if (labelEl) {
      if (next === 'streaming') {
        labelEl.textContent = 'Generating';
      } else if (next === 'preview') {
        labelEl.textContent = 'Preview';
      } else {
        labelEl.textContent = 'Inline Edit';
      }
    }
    if (sendBtn) {
      sendBtn.disabled = next !== 'prompt';
    }
    if (next === 'prompt') {
      requestAnimationFrame(function () {
        focusOverlayInput();
        requestAnimationFrame(focusOverlayInput);
      });
    }
  }

  function requestClose() {
    const type = mode === 'preview' ? 'reject' : 'cancel';
    forwardFromUi({ type: type });
    hide();
  }

  function submit() {
    if (!input || mode !== 'prompt') {
      return;
    }
    const text = (input.value || '').trim();
    if (!text) {
      return;
    }
    forwardFromUi({ type: 'submit', instruction: text });
    setMode('streaming');
  }

  function tearDown() {
    if (host && host.parentElement) {
      host.parentElement.removeChild(host);
    }
    host = null;
    input = null;
    sendBtn = null;
    labelEl = null;
    locEl = null;
    mode = 'prompt';
  }

  function onWorkbenchKeydown(ev) {
    if (!host) {
      return;
    }
    if (ev.key === 'Enter' && !ev.shiftKey && ev.target === input) {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') {
        ev.stopImmediatePropagation();
      }
      if (mode === 'prompt') {
        submit();
      } else if (mode === 'preview' && (ev.ctrlKey || ev.metaKey)) {
        forwardFromUi({ type: 'accept' });
      }
      return;
    }
    if (ev.key !== 'Escape' && ev.keyCode !== 27) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === 'function') {
      ev.stopImmediatePropagation();
    }
    requestClose();
  }

  function ensureEscapeHook() {
    if (escapeHooked) {
      return;
    }
    escapeHooked = true;
    window.addEventListener('keydown', onWorkbenchKeydown, true);
    document.addEventListener('keydown', onWorkbenchKeydown, true);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  }

  function show(opts) {
    ensureStyle();
    ensureEscapeHook();
    const mount = findMount();
    if (!mount) {
      return false;
    }
    const cs = window.getComputedStyle(mount);
    if (cs.position === 'static') {
      mount.style.position = 'relative';
    }
    tearDown();

    const placeholder =
      opts && typeof opts.placeholder === 'string' && opts.placeholder
        ? opts.placeholder
        : 'Describe the edit…';
    const location =
      opts && typeof opts.location === 'string' && opts.location
        ? opts.location
        : '';

    host = el('div');
    host.id = HOST_ID;

    const card = el('div', 'spockify-eo-card');
    if (location) {
      locEl = el('div', 'spockify-eo-loc', location);
      card.appendChild(locEl);
    }

    const top = el('div', 'spockify-eo-top');
    input = el('textarea', 'spockify-eo-input');
    input.rows = 2;
    input.tabIndex = 0;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', 'Inline edit instruction');

    const closeBtn = el('button', 'spockify-eo-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.tabIndex = 0;
    closeBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    });

    top.appendChild(input);
    top.appendChild(closeBtn);

    const foot = el('div', 'spockify-eo-foot');
    const promptFoot = el('div', 'spockify-eo-prompt-foot');
    labelEl = el('span', 'spockify-eo-label', 'Inline Edit');
    sendBtn = el('button', 'spockify-eo-send', '↑');
    sendBtn.type = 'button';
    sendBtn.title = 'Send';
    sendBtn.setAttribute('aria-label', 'Send');
    sendBtn.addEventListener('click', function (e) {
      e.preventDefault();
      submit();
    });
    promptFoot.appendChild(labelEl);
    promptFoot.appendChild(sendBtn);

    const actions = el('div', 'spockify-eo-actions');
    const rejectBtn = el('button', '', 'Reject');
    rejectBtn.type = 'button';
    rejectBtn.addEventListener('click', function () {
      forwardFromUi({ type: 'reject' });
      hide();
    });
    const followBtn = el('button', '', 'Follow-up');
    followBtn.type = 'button';
    followBtn.addEventListener('click', function () {
      forwardFromUi({ type: 'followUp' });
      if (input) {
        input.value = '';
        input.placeholder = 'Refine the previewed change…';
      }
      setMode('prompt');
    });
    const acceptBtn = el('button', 'primary', 'Accept');
    acceptBtn.type = 'button';
    acceptBtn.title = 'Apply edit (Ctrl+Enter)';
    acceptBtn.addEventListener('click', function () {
      forwardFromUi({ type: 'accept' });
    });
    actions.appendChild(rejectBtn);
    actions.appendChild(followBtn);
    actions.appendChild(acceptBtn);

    foot.appendChild(promptFoot);
    foot.appendChild(actions);
    card.appendChild(top);
    card.appendChild(foot);
    host.appendChild(card);
    mount.appendChild(host);

    const anchorLine =
      opts && typeof opts.anchorLine === 'number' ? opts.anchorLine : undefined;
    positionNearAnchor(mount, anchorLine);
    requestAnimationFrame(function () {
      positionNearAnchor(mount, anchorLine);
    });

    setMode('prompt');
    focusOverlayInput();
    requestAnimationFrame(focusOverlayInput);
    setTimeout(focusOverlayInput, 0);
    setTimeout(focusOverlayInput, 50);
    setTimeout(focusOverlayInput, 150);
    forwardFromUi({ type: 'ready' });
    return true;
  }

  function hide() {
    tearDown();
    focusEditor();
    requestAnimationFrame(focusEditor);
    setTimeout(focusEditor, 0);
    setTimeout(focusEditor, 40);
  }

  function post(msg) {
    if (!host || !msg || typeof msg !== 'object') {
      return false;
    }
    switch (msg.type) {
      case 'init':
        if (input) {
          if (typeof msg.placeholder === 'string' && msg.placeholder) {
            input.placeholder = msg.placeholder;
          }
          input.value = '';
        }
        if (locEl && typeof msg.location === 'string') {
          locEl.textContent = msg.location;
        }
        setMode('prompt');
        if (host && host.parentElement) {
          positionNearAnchor(
            host.parentElement,
            typeof msg.anchorLine === 'number' ? msg.anchorLine : undefined,
          );
        }
        focusOverlayInput();
        break;
      case 'streaming':
        setMode('streaming');
        break;
      case 'preview':
        setMode('preview');
        break;
      case 'reset':
        if (input) {
          input.value = '';
          if (typeof msg.placeholder === 'string' && msg.placeholder) {
            input.placeholder = msg.placeholder;
          }
        }
        setMode('prompt');
        break;
      case 'focus':
        focusOverlayInput();
        setTimeout(focusOverlayInput, 0);
        setTimeout(focusOverlayInput, 40);
        break;
      default:
        break;
    }
    return true;
  }

  CommandsRegistry.registerCommand('spockify.editorOverlay.show', (accessor, opts) => {
    try {
      commandService = accessor.get(ICommandService);
    } catch (_) {
      commandService = null;
    }
    return show(opts || {});
  });
  CommandsRegistry.registerCommand('spockify.editorOverlay.hide', () => {
    hide();
  });
  CommandsRegistry.registerCommand('spockify.editorOverlay.post', (_accessor, msg) => {
    return post(msg || {});
  });
})();
