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
	let client: TestLanguageClient;
	let document: vscode.TextDocument;
	let other: vscode.TextDocument;
	let last: vscode.TextDocument;
	let pulls: string[];
	let hold: Promise<void> | undefined;

	setup(() => {
		clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		client = new TestLanguageClient('foo', 'bar', { documentSelector });
		document = createDocument('document.txt');
		other = createDocument('other.txt');
		last = createDocument('last.txt');
		pulls = [];
		hold = undefined;
		const visible = { onOpen: () => new vscode.Disposable(() => {}), onClose: () => new vscode.Disposable(() => {}), isVisible: (textDocument: vscode.TextDocument) => !textDocument.isClosed };
		sinon.stub(client, 'visibleDocuments').get(() => visible);
		sinon.stub(client, 'isRunning').returns(true);
		sinon.stub(client, 'sendRequest').callsFake(async (_type: any, params: any) => {
			pulls.push(params.textDocument.uri);
			await hold;
			return { kind: 'full', items: [] };
		});
	});

	teardown(async () => {
		client.getFeature(DocumentDiagnosticRequest.method).clear();
		// VS Code fires `languages.onDidChangeDiagnostics` after 50 ms. Run that timer, otherwise the event never fires again.
		await clock.tickAsync(50);
		clock.restore();
		sinon.restore();
	});

	function createDocument(name: string): vscode.TextDocument {
		return { uri: vscode.Uri.parse(`test-background-pull:/${name}`), languageId: 'plaintext', version: 1, isClosed: false } as any;
	}

	function notificationSent(method: string, textDocument: vscode.TextDocument): void {
		(client as any).getFeature(method).notificationSent(textDocument, undefined, undefined);
	}

	function close(): void {
		(client as any).getFeature(DidCloseTextDocumentNotification.method).aboutToSendNotification(document, undefined, undefined);
	}

	function pullsOf(textDocument: vscode.TextDocument): number {
		return pulls.filter(uri => uri === textDocument.uri.toString()).length;
	}

	function register(workspaceDiagnostics: boolean): void {
		// The client doesn't pull the workspace for this identifier.
		const registerOptions = { identifier: 'da348dc5-c30a-4515-9d98-31ff3be38d14', documentSelector, interFileDependencies: true, workspaceDiagnostics };
		client.getFeature(DocumentDiagnosticRequest.method).register({ id: '1', registerOptions });
	}

	// Returns while the background pull of the document is running.
	async function startBackgroundPull(workspaceDiagnostics: boolean): Promise<() => void> {
		register(workspaceDiagnostics);
		notificationSent(DidOpenTextDocumentNotification.method, other);
		notificationSent(DidOpenTextDocumentNotification.method, document);
		notificationSent(DidOpenTextDocumentNotification.method, last);
		await clock.tickAsync(0);
		notificationSent(DidChangeTextDocumentNotification.method, other);
		// Pulls the other document in the background and moves it to the end, so the document is next.
		await clock.tickAsync(500);
		assert.strictEqual(pullsOf(document), 1, 'after opening the document');

		let release!: () => void;
		hold = new Promise(resolve => { release = resolve; });
		await clock.tickAsync(500);
		assert.strictEqual(pullsOf(document), 2, 'pulled in the background');
		return release;
	}

	async function changeOther(): Promise<void> {
		await clock.tickAsync(0);
		notificationSent(DidChangeTextDocumentNotification.method, other);
		await clock.tickAsync(2000);
	}

	test('A document closed during a background pull is not pulled again', async () => {
		const release = await startBackgroundPull(false);
		Object.assign(document, { isClosed: true });
		close();
		release();
		// Without the fix, this also pulls the closed document again.
		await changeOther();
		assert.strictEqual(pullsOf(document), 2);
	});

	test('A document closed and opened again during a background pull is still pulled in the background', async () => {
		const release = await startBackgroundPull(true);
		close();
		notificationSent(DidOpenTextDocumentNotification.method, document);
		release();
		await clock.tickAsync(0);
		const before = pullsOf(document);
		await changeOther();
		assert.strictEqual(pullsOf(document), before + 1);
	});

	test('A document closed and opened again during a background pull does not stop the pulls of the other documents', async () => {
		const release = await startBackgroundPull(true);
		close();
		notificationSent(DidOpenTextDocumentNotification.method, document);
		release();
		await clock.tickAsync(2000);
		assert.strictEqual(pullsOf(last), 2);
	});

	test('The active document is not pulled in the background when it is opened with a copy', async () => {
		sinon.stub(vscode.window, 'activeTextEditor').get(() => ({ document }));
		register(true);
		// After the registration, since that pulls all open documents.
		sinon.stub(vscode.workspace, 'textDocuments').get(() => [document, other]);
		notificationSent(DidOpenTextDocumentNotification.method, other);
		notificationSent(DidOpenTextDocumentNotification.method, document);
		// This happens with `delayOpenNotifications`.
		notificationSent(DidOpenTextDocumentNotification.method, { ...document });
		await changeOther();
		assert.strictEqual(pullsOf(document), 1);
	});
});
