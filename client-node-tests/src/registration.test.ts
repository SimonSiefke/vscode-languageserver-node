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

	const documentSelector = [{ language: 'plaintext' }];

	teardown(() => {
		sinon.restore();
	});

	function testSameId(method: string, registerOptions: any, target: () => any, name: string): void {
		test(`${method}: a registration replaces the one with the same id`, () => {
			const client = new TestLanguageClient('foo', 'bar', { documentSelector });
			sinon.stub(client, 'sendNotification').resolves();
			let active = 0;
			sinon.stub(target(), name).callsFake((...args: any[]) => {
				active++;
				const disposable = new vscode.Disposable(() => { active--; });
				if (Array.isArray(args[2])) {
					args[2].push(disposable);
				}
				return disposable;
			});
			const feature = client.getFeature(method as any) as any;
			feature.register({ id: '1', registerOptions });
			feature.register({ id: '1', registerOptions });
			assert.strictEqual(active, 1, 'after registering twice');
			feature.unregister('1');
			assert.strictEqual(active, 0, 'after unregistering');
		});
	}

	testSameId(HoverRequest.method, { documentSelector }, () => vscode.languages, 'registerHoverProvider');
	testSameId(WorkspaceSymbolRequest.method, {}, () => vscode.languages, 'registerWorkspaceSymbolProvider');
	testSameId(DidChangeConfigurationNotification.method, {}, () => vscode.workspace, 'onDidChangeConfiguration');
	testSameId(DidChangeWorkspaceFoldersNotification.method, undefined, () => vscode.workspace, 'onDidChangeWorkspaceFolders');
	testSameId(NotebookDocumentSyncRegistrationType.method, { notebookSelector: [{ notebook: 'test' }] }, () => vscode.workspace, 'onDidChangeNotebookDocument');
	testSameId(TextDocumentContentRequest.method, { schemes: ['test'] }, () => vscode.workspace, 'registerTextDocumentContentProvider');
	testSameId(ExecuteCommandRequest.method, { commands: ['test.command'] }, () => vscode.commands, 'registerCommand');
});
