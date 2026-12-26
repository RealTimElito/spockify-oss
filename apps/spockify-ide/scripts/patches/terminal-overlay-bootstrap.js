/* SPOCKIFY_TERMINAL_OVERLAY — floating Ctrl+K card over the integrated terminal.
 * Injected after CommandsRegistry.registerCommand("noop") so CommandsRegistry +
 * ICommandService are in scope. Extension drives:
 *   spockify.terminalOverlay.show | hide | post
 * UI posts back via extension command:
 *   spockify.terminalOverlay.fromUi
 *
 * HARD FIX (0.6.13): host-side DOM card — NO iframe.
 * Prior blob/iframe builds lost Escape (events stay in the frame; parent capture
 * never sees them) and X clicks could fail postMessage bridging. Building the
 * card in the workbench document means Esc/X/autofocus share the same focus tree
 * as the terminal and need no sandbox/Trusted Types/blob URL.
 *
 * 0.6.14: on hide/cancel/close, restore focus to the integrated terminal
 * (.xterm-helper-textarea / workbench.action.terminal.focus).
 * 0.6.15: Accept label; command preview → sendText (extension-side).
 */
(function spockifyTerminalOverlayBootstrap() {
  if (globalThis.__spockifyTerminalOverlayInstalled) {
    return;
  }
  globalThis.__spockifyTerminalOverlayInstalled = true;

  const HOST_ID = 'spockify-terminal-overlay-host';
  const STYLE_ID = 'spockify-terminal-overlay-style';
  /** @type {HTMLDivElement | null} */
  let host = null;
  /** @type {HTMLTextAreaElement | null} */
  let input = null;
  /** @type {HTMLButtonElement | null} */
  let sendBtn = null;
  /** @type {HTMLSpanElement | null} */
  let labelEl = null;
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
      '  position:absolute;left:0;right:0;bottom:12px;z-index:200;',
      '  display:flex;justify-content:center;pointer-events:none;',
      '  padding:0 16px;',
      '}',
      '#' + HOST_ID + ' .spockify-to-card{',
      '  pointer-events:auto;width:min(520px,calc(100% - 8px));',
      '  background:rgba(30,30,30,.92);border:1px solid rgba(255,255,255,.12);',
      '  border-radius:8px;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);',
      '  box-shadow:0 12px 40px rgba(0,0,0,.45);',
      '  padding:10px 12px 8px;min-height:96px;',
      '  display:flex;flex-direction:column;gap:8px;',
      '  color:#e8e8e8;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;',
      '}',
      '#' + HOST_ID + ' .spockify-to-top{display:flex;align-items:flex-start;gap:8px;}',
      '#' + HOST_ID + ' .spockify-to-input{',
      '  flex:1;min-height:40px;max-height:96px;resize:none;border:0;outline:none;',
      '  background:transparent;color:#e8e8e8;font:inherit;line-height:1.4;padding:2px 0;',
      '}',
      '#' + HOST_ID + ' .spockify-to-input::placeholder{color:#9a9a9a;}',
      '#' + HOST_ID + ' .spockify-to-input:disabled{opacity:.75;}',
      '#' + HOST_ID + ' .spockify-to-close{',
      '  flex:0 0 auto;width:22px;height:22px;border:0;border-radius:4px;',
      '  background:transparent;color:#9a9a9a;cursor:pointer;font-size:16px;line-height:1;',
      '}',
      '#' + HOST_ID + ' .spockify-to-close:hover{color:#e8e8e8;background:rgba(255,255,255,.06);}',
      '#' + HOST_ID + ' .spockify-to-foot{',
      '  display:flex;align-items:center;justify-content:flex-end;gap:10px;min-height:28px;',
      '}',
      '#' + HOST_ID + ' .spockify-to-prompt-foot{',
      '  display:flex;align-items:center;gap:10px;margin-left:auto;',
      '}',
      '#' + HOST_ID + ' .spockify-to-label{font-size:12px;color:#9a9a9a;user-select:none;}',
      '#' + HOST_ID + ' .spockify-to-send{',
      '  width:28px;height:28px;border-radius:50%;border:0;',
      '  background:rgba(255,255,255,.92);color:#111;cursor:pointer;',
      '  display:inline-flex;align-items:center;justify-content:center;',
      '  font-size:14px;line-height:1;padding:0;',
      '}',
      '#' + HOST_ID + ' .spockify-to-send:disabled{opacity:.4;cursor:default;}',
      '#' + HOST_ID + ' .spockify-to-actions{display:none;gap:6px;}',
      '#' + HOST_ID + ' .spockify-to-actions button{',
      '  font:inherit;font-size:12px;padding:4px 10px;border-radius:4px;',
      '  border:1px solid rgba(255,255,255,.12);cursor:pointer;',
      '  background:rgba(255,255,255,.06);color:#e8e8e8;',
      '}',
      '#' + HOST_ID + ' .spockify-to-actions button.primary{',
      '  background:rgba(255,255,255,.9);color:#111;border-color:transparent;',
      '}',
      '#' + HOST_ID + '.preview .spockify-to-prompt-foot{display:none;}',
      '#' + HOST_ID + '.preview .spockify-to-actions{display:flex;}',
      '#' + HOST_ID + '.streaming .spockify-to-send{opacity:.4;}',
      '#' + HOST_ID + '.streaming .spockify-to-label::after{content:"…";}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function findMount() {
    return (
      document.querySelector('.terminal-wrapper:focus-within') ||
      document.querySelector('.pane-body.integrated-terminal .terminal-wrapper') ||
      document.querySelector('.terminal-group .terminal-wrapper') ||
      document.querySelector('.terminal-wrapper')
    );
  }

  function forwardFromUi(data) {
    const payload =
      data && typeof data === 'object'
        ? Object.assign({ __spockify: 'terminalOverlay' }, data)
        : data;
    if (commandService && typeof commandService.executeCommand === 'function') {
      void commandService.executeCommand('spockify.terminalOverlay.fromUi', payload);
      return;
    }
    try {
      window.dispatchEvent(
        new CustomEvent('spockify-terminal-overlay', { detail: payload }),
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

  /** Restore keyboard focus to the active integrated terminal after overlay closes. */
  function focusTerminal() {
    if (commandService && typeof commandService.executeCommand === 'function') {
      try {
        void commandService.executeCommand('workbench.action.terminal.focus');
      } catch (_) {
        /* fall through to DOM */
      }
    }
    const mount = findMount();
    const textarea =
      (mount && mount.querySelector('.xterm-helper-textarea')) ||
      document.querySelector(
        '.pane-body.integrated-terminal .xterm-helper-textarea',
      ) ||
      document.querySelector('.terminal-wrapper .xterm-helper-textarea') ||
      document.querySelector('.xterm-helper-textarea');
    if (!textarea || typeof textarea.focus !== 'function') {
      return;
    }
    try {
      textarea.focus({ preventScroll: true });
    } catch (_) {
      try {
        textarea.focus();
      } catch (__) {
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
        labelEl.textContent = 'Quick Question';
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
    // Capture on both window and document so Esc closes even when xterm has focus.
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
        : 'Command instructions';

    host = el('div');
    host.id = HOST_ID;

    const card = el('div', 'spockify-to-card');
    const top = el('div', 'spockify-to-top');
    input = el('textarea', 'spockify-to-input');
    input.rows = 2;
    input.tabIndex = 0;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', 'Command instructions');

    // Host-side close — outside any iframe, always clickable.
    const closeBtn = el('button', 'spockify-to-close', '×');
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

    const foot = el('div', 'spockify-to-foot');
    const promptFoot = el('div', 'spockify-to-prompt-foot');
    labelEl = el('span', 'spockify-to-label', 'Quick Question');
    sendBtn = el('button', 'spockify-to-send', '↑');
    sendBtn.type = 'button';
    sendBtn.title = 'Send';
    sendBtn.setAttribute('aria-label', 'Send');
    sendBtn.addEventListener('click', function (e) {
      e.preventDefault();
      submit();
    });
    promptFoot.appendChild(labelEl);
    promptFoot.appendChild(sendBtn);

    const actions = el('div', 'spockify-to-actions');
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
        input.placeholder = 'Refine the command…';
      }
      setMode('prompt');
    });
    const acceptBtn = el('button', 'primary', 'Accept');
    acceptBtn.type = 'button';
    acceptBtn.title = 'Insert and run in terminal';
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

    setMode('prompt');
    // Autofocus before terminal reclaims keys.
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
    // Overlay input held focus — hand it back to the terminal (Esc/X/reject/hide).
    focusTerminal();
    requestAnimationFrame(focusTerminal);
    setTimeout(focusTerminal, 0);
    setTimeout(focusTerminal, 40);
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
        setMode('prompt');
        focusOverlayInput();
        break;
      case 'streaming':
        setMode('streaming');
        break;
      case 'preview':
        setMode('preview');
        break;
      case 'previewCommand':
        if (input && typeof msg.command === 'string') {
          input.value = msg.command;
        }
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

  CommandsRegistry.registerCommand('spockify.terminalOverlay.show', (accessor, opts) => {
    try {
      commandService = accessor.get(ICommandService);
    } catch (_) {
      commandService = null;
    }
    return show(opts || {});
  });
  CommandsRegistry.registerCommand('spockify.terminalOverlay.hide', () => {
    hide();
  });
  CommandsRegistry.registerCommand('spockify.terminalOverlay.post', (_accessor, msg) => {
    return post(msg || {});
  });
})();
