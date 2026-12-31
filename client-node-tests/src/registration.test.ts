/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import {
	BaseLanguageClient, MessageTransports, DidChangeConfigurationNotification, DidChangeWorkspaceFoldersNotification, ExecuteCommandRequest,
	HoverRequest, NotebookDocumentSyncRegistrationType, TextDocumentContentRequest, WorkspaceSymbolRequest
} from 'vscode-languageclient/node';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Dynamic Registration Tests', () => {

	teardown(() => {
		sinon.restore();
	});

	function testSameId(method: string, registerOptions: any, target: any, name: string): void {
		test(`${method}: a registration replaces the one with the same id`, () => {
			const client = new TestLanguageClient('foo', 'bar', {});
			// Registering the workspace folders feature sends the open folders to the server.
			sinon.stub(client, 'sendNotification').resolves();
			let active = 0;
			const stub = sinon.stub(target, name).callsFake((...args: any[]) => {
				// VS Code doesn't allow to register a command twice.
				assert.strictEqual(active, 0, 'the old registration is disposed first');
				active++;
				const disposable = new vscode.Disposable(() => { active--; });
				// The notebook feature passes an array for the disposables and ignores the return value.
				args[2]?.push(disposable);
				return disposable;
			});
			const feature = client.getFeature(method as any) as any;
			feature.register({ id: '1', registerOptions });
			feature.register({ id: '1', registerOptions });
			assert.strictEqual(stub.callCount, 2, 'the second registration is not ignored');
			assert.strictEqual(active, 1, 'after registering twice');
			feature.unregister('1');
			assert.strictEqual(active, 0, 'after unregistering');
		});
	}

	testSameId(HoverRequest.method, { documentSelector: [{ language: 'plaintext' }] }, vscode.languages, 'registerHoverProvider');
	testSameId(WorkspaceSymbolRequest.method, {}, vscode.languages, 'registerWorkspaceSymbolProvider');
	testSameId(DidChangeConfigurationNotification.method, {}, vscode.workspace, 'onDidChangeConfiguration');
	testSameId(DidChangeWorkspaceFoldersNotification.method, undefined, vscode.workspace, 'onDidChangeWorkspaceFolders');
	testSameId(NotebookDocumentSyncRegistrationType.method, { notebookSelector: [{ notebook: 'test' }] }, vscode.workspace, 'onDidChangeNotebookDocument');
	testSameId(TextDocumentContentRequest.method, { schemes: ['test'] }, vscode.workspace, 'registerTextDocumentContentProvider');
	testSameId(ExecuteCommandRequest.method, { commands: ['test.command'] }, vscode.commands, 'registerCommand');

	test('Commands before one that fails to register can be unregistered', () => {
		const client = new TestLanguageClient('foo', 'bar', {});
		const active = new Set<string>();
		sinon.stub(vscode.commands, 'registerCommand').callsFake((command) => {
			if (command === 'test.existing') {
				throw new Error(`command '${command}' already exists`);
			}
			active.add(command);
			return new vscode.Disposable(() => { active.delete(command); });
		});
		const feature = client.getFeature(ExecuteCommandRequest.method);
		assert.throws(() => feature.register({ id: '1', registerOptions: { commands: ['test.command', 'test.existing'] } }), /already exists/);
		feature.unregister('1');
		assert.deepStrictEqual([...active], []);
	});
});
