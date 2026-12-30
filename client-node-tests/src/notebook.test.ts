/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import { BaseLanguageClient, MessageTransports, NotebookDocumentSyncRegistrationType } from 'vscode-languageclient';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Notebook Document Sync Feature Tests', () => {

	const registerOptions = { notebookSelector: [{ cells: [{ language: 'python' }] }] };
	let listeners: number;

	function countListeners(name: 'onDidOpenTextDocument' | 'onDidChangeTextDocument' | 'onDidCloseTextDocument'): void {
		sinon.stub(vscode.workspace, name).callsFake((_listener: any, _thisArgs?: any, disposables?: vscode.Disposable[]) => {
			listeners++;
			const disposable = new vscode.Disposable(() => { listeners--; });
			disposables?.push(disposable);
			return disposable;
		});
	}

	setup(() => {
		listeners = 0;
		countListeners('onDidOpenTextDocument');
		countListeners('onDidChangeTextDocument');
		countListeners('onDidCloseTextDocument');
	});

	teardown(() => {
		sinon.restore();
	});

	test('Listens to cell documents only while there are registrations', () => {
		const feature = new TestLanguageClient('foo', 'bar', {}).getFeature(NotebookDocumentSyncRegistrationType.method);
		assert.strictEqual(listeners, 0, 'after creating the client');

		feature.register({ id: '1', registerOptions });
		feature.register({ id: '2', registerOptions });
		assert.strictEqual(listeners, 3, 'after registering');

		feature.unregister('1');
		assert.strictEqual(listeners, 3, 'after removing the first registration');
		feature.unregister('2');
		assert.strictEqual(listeners, 0, 'after removing the last registration');

		feature.register({ id: '3', registerOptions });
		assert.strictEqual(listeners, 3, 'after registering again');
		feature.clear();
		assert.strictEqual(listeners, 0, 'after clearing the feature');
	});
});
