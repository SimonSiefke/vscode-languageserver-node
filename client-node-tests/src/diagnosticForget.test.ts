/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import { BaseLanguageClient, MessageTransports, DidOpenTextDocumentNotification, DocumentDiagnosticRequest } from 'vscode-languageclient/node';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Diagnostic Feature Forget Tests', () => {

	// Other tests leave plain text documents open, so use a scheme that only the documents of this test have.
	const documentSelector = [{ scheme: 'test-forget', language: 'plaintext' }];

	teardown(() => {
		sinon.restore();
	});

	async function testForget(lastPullFails: boolean): Promise<void> {
		const client = new TestLanguageClient('foo', 'bar', { documentSelector });
		const visible = { onOpen: () => new vscode.Disposable(() => {}), onClose: () => new vscode.Disposable(() => {}), isVisible: () => true };
		sinon.stub(client, 'visibleDocuments').get(() => visible);
		sinon.stub(client, 'isRunning').returns(true);
		sinon.stub(client, 'error');
		let fail = false;
		let pulls = 0;
		sinon.stub(client, 'sendRequest').callsFake((async (type: any) => {
			if (type.method !== DocumentDiagnosticRequest.method) {
				return { items: [] };
			}
			pulls++;
			if (fail) {
				throw new Error('The file does not exist');
			}
			return { kind: 'full', items: [] };
		}) as any);
		const settle = () => new Promise(resolve => setImmediate(resolve));

		const document: vscode.TextDocument = { uri: vscode.Uri.parse('test-forget:/test.txt'), languageId: 'plaintext', version: 1 } as any;
		const feature = client.getFeature(DocumentDiagnosticRequest.method);
		feature.register({ id: '1', registerOptions: { documentSelector, interFileDependencies: false, workspaceDiagnostics: true } as any });
		try {
			(client.getFeature(DidOpenTextDocumentNotification.method) as any).notificationSent(document, undefined, undefined);
			await settle();
			assert.strictEqual(pulls, 1, 'after opening the document');

			fail = lastPullFails;
			const provider = feature.getProvider(document)!;
			provider.forget(document);
			await settle();
			assert.strictEqual(pulls, 2, 'pulled a last time');

			// The document is unknown now, so there is nothing left to pull.
			provider.forget(document);
			await settle();
			assert.strictEqual(pulls, 2, 'after forgetting the document again');
		} finally {
			feature.clear();
		}
	}

	test('A document is forgotten after its last pull', () => testForget(false));

	test('A document is forgotten when its last pull fails', () => testForget(true));
});
