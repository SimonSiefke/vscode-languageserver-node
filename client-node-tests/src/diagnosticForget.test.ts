/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import { BaseLanguageClient, MessageTransports, DidChangeTextDocumentNotification, DidOpenTextDocumentNotification, DocumentDiagnosticRequest } from 'vscode-languageclient/node';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Diagnostic Feature Forget Tests', () => {

	// Other tests leave plain text documents open, so use a scheme that only the documents of this test have.
	const documentSelector = [{ scheme: 'test-forget', language: 'plaintext' }];
	const createDocument = (path: string): vscode.TextDocument => ({ uri: vscode.Uri.parse(`test-forget:/${path}`), languageId: 'plaintext', version: 1 } as any);
	const document = createDocument('test.txt');
	const settle = () => new Promise(resolve => setImmediate(resolve));

	let client: TestLanguageClient;
	let onTabOpen: vscode.EventEmitter<Set<vscode.Uri>>;
	let isVisible: boolean;
	let fail: boolean;
	let pulls: number;
	let textDocuments: vscode.TextDocument[];

	setup(() => {
		onTabOpen = new vscode.EventEmitter();
		isVisible = true;
		fail = false;
		pulls = 0;
		textDocuments = [document];
		const provideDiagnostics = async () => {
			pulls++;
			if (fail) {
				throw new Error('The file does not exist');
			}
			return undefined;
		};
		client = new TestLanguageClient('foo', 'bar', { documentSelector, middleware: { provideDiagnostics } });
		const visible = { onOpen: onTabOpen.event, onClose: () => new vscode.Disposable(() => {}), isVisible: () => isVisible };
		sinon.stub(client, 'visibleDocuments').get(() => visible);
		sinon.stub(client, 'error');
		const registerOptions = { documentSelector, interFileDependencies: true, workspaceDiagnostics: true };
		client.getFeature(DocumentDiagnosticRequest.method).register({ id: '1', registerOptions });
		// After the registration, since that pulls all open documents.
		sinon.stub(vscode.workspace, 'textDocuments').get(() => textDocuments);
	});

	teardown(() => {
		client.getFeature(DocumentDiagnosticRequest.method).clear();
		onTabOpen.dispose();
		sinon.restore();
	});

	function open(textDocument = document): void {
		(client.getFeature(DidOpenTextDocumentNotification.method) as any).notificationSent(textDocument, undefined, undefined);
	}

	function change(textDocument = document): void {
		(client.getFeature(DidChangeTextDocumentNotification.method) as any).notificationSent(textDocument, undefined, undefined);
	}

	function forget(): void {
		client.getFeature(DocumentDiagnosticRequest.method).getProvider(document)!.forget(document);
	}

	for (const lastPullFails of [false, true]) {
		const name = lastPullFails ? 'fails' : 'succeeds';

		test(`A document is forgotten when its last pull ${name}`, async () => {
			open();
			await settle();
			fail = lastPullFails;
			forget();
			await settle();
			assert.strictEqual(pulls, 2, 'pulled a last time');

			// The document is unknown now, so there is nothing left to pull.
			forget();
			await settle();
			assert.strictEqual(pulls, 2, 'after forgetting the document again');
		});

		test(`A document that is closed during a pull is forgotten when that pull ${name}`, async () => {
			fail = lastPullFails;
			open();
			// The first pull is still running here.
			isVisible = false;
			forget();
			await settle();

			// The document is unknown now, so opening it again pulls it again.
			isVisible = true;
			open();
			await settle();
			assert.strictEqual(pulls, 2);
		});

		test(`A document that is shown again during its last pull stays known when that pull ${name}`, async () => {
			open();
			await settle();
			fail = lastPullFails;
			forget();
			// The tab is shown again, but the text document was never closed.
			onTabOpen.fire(new Set([document.uri]));
			await settle();
			change();
			await settle();
			assert.strictEqual(pulls, 3);
		});
	}

	test('A document that is shown again during its last pull is pulled when another document changes', async () => {
		const other = createDocument('other.txt');
		textDocuments = [document, other];
		open();
		open(other);
		await settle();
		forget();
		onTabOpen.fire(new Set([document.uri]));
		await settle();
		const pulled = new Promise<void>(resolve => {
			client.middleware.provideDiagnostics = async pulledDocument => {
				if (pulledDocument === document) {
					resolve();
				}
				return undefined;
			};
		});
		// The background pulls wait 500 ms before each document.
		change(other);
		await pulled;
	}).timeout(5000);

	test('A document that is shown again without a text document is forgotten after its last pull', async () => {
		open();
		await settle();
		forget();
		// For example a tab that is not loaded yet, or the hex editor.
		textDocuments = [];
		onTabOpen.fire(new Set([document.uri]));
		await settle();

		// The document is unknown now, so there is nothing left to pull.
		forget();
		await settle();
		assert.strictEqual(pulls, 2);
	});
});
