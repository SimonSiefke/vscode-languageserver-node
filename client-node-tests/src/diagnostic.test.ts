/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import {
	BaseLanguageClient, MessageTransports, DidChangeTextDocumentNotification, DidCloseTextDocumentNotification, DidOpenTextDocumentNotification,
	DocumentDiagnosticRequest
} from 'vscode-languageclient/node';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Diagnostic Feature Tests', () => {

	// Other tests leave plain text documents open, so use a scheme that only the documents of this test have.
	const documentSelector = [{ scheme: 'test-background-pull', language: 'plaintext' }];
	let clock: sinon.SinonFakeTimers;

	setup(() => {
		clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});

	teardown(() => {
		clock.restore();
		sinon.restore();
	});

	function createDocument(name: string): vscode.TextDocument {
		return { uri: vscode.Uri.parse(`test-background-pull:/${name}`), languageId: 'plaintext', version: 1, isClosed: false } as any;
	}

	test('A document closed during a background pull is not pulled again', async () => {
		const client = new TestLanguageClient('foo', 'bar', { documentSelector });
		const visible = { onOpen: () => new vscode.Disposable(() => {}), onClose: () => new vscode.Disposable(() => {}), isVisible: (document: vscode.TextDocument) => !document.isClosed };
		sinon.stub(client, 'visibleDocuments').get(() => visible);
		sinon.stub(client, 'isRunning').returns(true);
		const report = { kind: 'full', items: [] };
		const pulls: string[] = [];
		let hold: Promise<void> | undefined;
		sinon.stub(client, 'sendRequest').callsFake(async (_type: any, params: any) => {
			pulls.push(params.textDocument.uri);
			await hold;
			return report;
		});

		const notificationSent = (method: string, textDocument: vscode.TextDocument) => (client as any).getFeature(method).notificationSent(textDocument, undefined, undefined);
		const closed = createDocument('closed.txt');
		const other = createDocument('other.txt');
		const pullsOfClosed = () => pulls.filter(uri => uri === closed.uri.toString()).length;

		const feature = client.getFeature(DocumentDiagnosticRequest.method);
		feature.register({ id: '1', registerOptions: { documentSelector, interFileDependencies: true, workspaceDiagnostics: false } as any });
		try {
			notificationSent(DidOpenTextDocumentNotification.method, closed);
			notificationSent(DidOpenTextDocumentNotification.method, other);
			await clock.tickAsync(0);
			notificationSent(DidChangeTextDocumentNotification.method, other);
			await clock.tickAsync(0);
			assert.strictEqual(pullsOfClosed(), 1, 'after opening the document');

			let release!: () => void;
			hold = new Promise(resolve => { release = resolve; });
			await clock.tickAsync(500);
			assert.strictEqual(pullsOfClosed(), 2, 'pulled in the background');
			Object.assign(closed, { isClosed: true });
			(client as any).getFeature(DidCloseTextDocumentNotification.method).aboutToSendNotification(closed, undefined, undefined);
			release();
			hold = undefined;
			await clock.tickAsync(0);

			// Without the fix, this also pulls the closed document again.
			notificationSent(DidChangeTextDocumentNotification.method, other);
			await clock.tickAsync(2000);
			assert.strictEqual(pullsOfClosed(), 2, 'after closing the document');
		} finally {
			feature.clear();
			// VS Code fires `languages.onDidChangeDiagnostics` after 50 ms. Run that timer, otherwise the event never fires again.
			await clock.tickAsync(50);
		}
	});
});
