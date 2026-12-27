const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const vscode = require('vscode');
const deadline = (promise, label, milliseconds = 10000) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + ' timed out')), milliseconds);
  })]).finally(() => clearTimeout(timer));
};
const phase = name => console.log('Spockify acceptance: ' + name);
exports.run = async () => {
  phase('entered; workspace trusted=' + vscode.workspace.isTrusted);
  const id = process.env.SPOCKIFY_EXTENSION_ID || 'GiggleByteAB.spockify';
  const extension = vscode.extensions.getExtension(id);
  assert.ok(extension, 'Installed extension found');
  assert.equal(extension.packageJSON.version, process.env.SPOCKIFY_RELEASE_VERSION || require('../../extensions/spockify/package.json').version);
  phase('activate');
  await deadline(extension.activate(), 'extension activation', 30000);
  phase('commands');
  const commands = await deadline(vscode.commands.getCommands(true), 'command registry');
  for (const command of ['spockify.chat', 'spockify.inlineEdit', 'spockify.composer', 'spockify.agent.cancel',
    'spockify.help', 'spockify.remoteSsh.connect']) {
    assert.ok(commands.includes(command), command + ' registered');
  }
  const configuration = vscode.workspace.getConfiguration('spockify');
  if (process.env.SPOCKIFY_UPGRADE_CHECK === '1') {
    assert.equal(configuration.get('defaultModel'), 'release-fixture-model');
    assert.equal(vscode.workspace.getConfiguration('editor').get('fontSize'), 17);
  }
  let mode = 'success', requestSeen, connectionClosed;
  const requests = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => body += chunk);
    request.on('end', () => {
      if (request.url !== '/api/v1/spockify/ghost/suggest') {
        response.writeHead(404); response.end(); return;
      }
      requests.push(JSON.parse(body));
      assert.equal(request.headers.authorization, 'Bearer release-acceptance-fixture');
      if (mode === 'hold') {
        response.on('close', () => connectionClosed?.()); requestSeen?.(); return;
      }
      response.writeHead(mode === 'error' ? 503 : 200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(mode === 'error' ? { detail: 'controlled fixture failure' } :
        { ok: true, mode: 'complete', insert_text: '42;', model: 'gpt-oss-20b' }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const originalBase = configuration.get('baseUrl');
  try {
    phase('configure fixture');
    await deadline(configuration.update('baseUrl', baseUrl, vscode.ConfigurationTarget.Global), 'fixture configuration');
    assert.equal(vscode.workspace.getConfiguration('spockify').get('baseUrl'), baseUrl);
    const { createModelTransport } = require(path.join(extension.extensionPath, 'node_modules/@spockify/ide-client/dist/index.js'));
    const { SpockifyInlineCompletionProvider } = require(path.join(extension.extensionPath, 'dist/complete/inlineCompletion.js'));
    const transport = createModelTransport({ provider: 'remote', baseUrl: vscode.workspace.getConfiguration('spockify').get('baseUrl'),
      apiKey: 'release-acceptance-fixture', apiBackend: 'litellm' });
    const provider = () => new SpockifyInlineCompletionProvider(async () => transport, { appendLine() {} });
    phase('completion');
    const document = await vscode.workspace.openTextDocument({ language: 'typescript', content: 'const answer = ' });
    const position = document.positionAt(document.getText().length);
    const context = { triggerKind: vscode.InlineCompletionTriggerKind.Invoke };
    const token = new vscode.CancellationTokenSource();
    const result = await deadline(provider().provideInlineCompletionItems(document, position, context, token.token), 'completion');
    assert.equal(result.items[0].insertText, '42;');
    const edit = new vscode.WorkspaceEdit(); edit.insert(document.uri, position, result.items[0].insertText);
    assert.equal(await vscode.workspace.applyEdit(edit), true);
    assert.equal(document.getText(), 'const answer = 42;');
    token.dispose();

    phase('cancellation');
    mode = 'hold';
    const seen = new Promise(resolve => requestSeen = resolve);
    const closed = new Promise(resolve => connectionClosed = resolve);
    const cancel = new vscode.CancellationTokenSource();
    const slowDocument = await vscode.workspace.openTextDocument({ language: 'typescript', content: 'const slow = ' });
    const pending = provider().provideInlineCompletionItems(slowDocument,
      slowDocument.positionAt(slowDocument.getText().length), context, cancel.token);
    await deadline(seen, 'pending HTTP request'); cancel.cancel();
    assert.equal(await deadline(pending, 'cancellation'), undefined);
    await deadline(closed, 'HTTP cancellation'); cancel.dispose();

    phase('error recovery');
    mode = 'error';
    const failed = await provider().provideInlineCompletionItems(slowDocument,
      slowDocument.positionAt(slowDocument.getText().length), context, new vscode.CancellationTokenSource().token);
    assert.equal(failed, undefined);
    assert.equal(slowDocument.getText(), 'const slow = ');
    mode = 'success';
    const recovered = await provider().provideInlineCompletionItems(slowDocument,
      slowDocument.positionAt(slowDocument.getText().length), context, new vscode.CancellationTokenSource().token);
    assert.equal(recovered.items[0].insertText, '42;');

    // Exercise the packaged provider through the stable API and editor accept command.
    // Credentials stay in the fixture transport; the user's secret store is untouched.
    phase('editor acceptance');
    const subscriptions = [];
    const editorProvider = provider();
    subscriptions.push(vscode.languages.registerInlineCompletionItemProvider({ pattern: '**/release-acceptance.ts' }, {
      provideInlineCompletionItems: editorProvider.provideInlineCompletionItems.bind(editorProvider)
    }));
    let editorCommandAccepted = false;
    let reopenedWorkspaceFile = false;
    try {
      const workspace = vscode.workspace.workspaceFolders?.[0]?.uri;
      assert.ok(workspace, 'Isolated acceptance workspace supplied');
      const file = vscode.Uri.joinPath(workspace, 'release-acceptance.ts');
      if (process.env.SPOCKIFY_REOPEN_CHECK === '1') {
        assert.equal(Buffer.from(await vscode.workspace.fs.readFile(file)).toString(), 'const accepted = 42;');
        reopenedWorkspaceFile = true;
      }
      await vscode.workspace.fs.writeFile(file, Buffer.from('const accepted = '));
      const editorDocument = await vscode.workspace.openTextDocument(file);
      const editor = await vscode.window.showTextDocument(editorDocument);
      const end = editorDocument.positionAt(editorDocument.getText().length);
      editor.selection = new vscode.Selection(end, end);
      await deadline(vscode.commands.executeCommand('editor.action.inlineSuggest.trigger'), 'editor completion trigger');
      await new Promise(resolve => setTimeout(resolve, 750));
      await deadline(vscode.commands.executeCommand('editor.action.inlineSuggest.commit'), 'editor completion commit');
      assert.equal(editorDocument.getText(), 'const accepted = 42;');
      assert.equal(await editorDocument.save(), true);
      editorCommandAccepted = true;
    } finally {
      for (const subscription of subscriptions) subscription.dispose();
    }
    phase('write result');
    fs.writeFileSync(process.env.SPOCKIFY_ACCEPTANCE_RESULT, JSON.stringify({
      editor: vscode.version, extension: extension.id, extensionPath: extension.extensionPath, version: extension.packageJSON.version,
      activation: true, coreCommandsRegistered: true, lateCommandsRegistered: true, providerConfiguration: true,
      packagedInlineCompletion: true, workspaceEdit: true, cancellation: true,
      httpCancellationObserved: true, errorRecovery: true, requestCount: requests.length,
      upgradeSettingsPreserved: process.env.SPOCKIFY_UPGRADE_CHECK === '1',
      editorCommandAccepted, reopenedWorkspaceFile,
      limits: 'Loopback fixture verifies packaged client and editor accept-command behavior; it does not measure physical keypresses, real model quality or GPU inference.'
    }, null, 2));
  } finally {
    phase('restore fixture configuration');
    await deadline(configuration.update('baseUrl', originalBase, vscode.ConfigurationTarget.Global), 'configuration restoration');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
};
