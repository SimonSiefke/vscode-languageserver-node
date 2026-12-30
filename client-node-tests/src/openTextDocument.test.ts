/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import { BaseLanguageClient, MessageTransports, DidCloseTextDocumentNotification, DidOpenTextDocumentNotification } from 'vscode-languageclient/node';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Did Open Text Document Feature Tests', () => {

	// Other tests can leave documents open, so use a scheme that only this test has.
	const documentSelector = [{ scheme: 'did-open-test' }];

	teardown(() => {
		sinon.restore();
	});

	async function openDocumentsAfterClose(delayOpenNotifications: boolean): Promise<number> {
		let release!: () => void;
		const released = new Promise<void>(resolve => { release = resolve; });
		const client = new TestLanguageClient('foo', 'bar', {
			documentSelector,
			textSynchronization: { delayOpenNotifications },
			middleware: {
				didOpen: async (document, next) => {
					await released;
					await next(document);
				}
			}
		});
		sinon.stub(client, 'sendNotification').resolves();
		sinon.stub(client, 'visibleDocuments').get(() => ({ isVisible: () => false, onOpen: () => ({ dispose: () => {} }), onClose: () => ({ dispose: () => {} }) }));
		const openFeature = client.getFeature(DidOpenTextDocumentNotification.method);
		const closeFeature = client.getFeature(DidCloseTextDocumentNotification.method);
		openFeature.register({ id: '1', registerOptions: { documentSelector } });
		closeFeature.register({ id: '2', registerOptions: { documentSelector } });
		try {
			const document = {
				uri: vscode.Uri.parse('did-open-test:///test.txt'), languageId: 'plaintext', version: 1, isClosed: false, getText: () => ''
			} as any as vscode.TextDocument;
			const sent = openFeature.getProvider(document)!.send(document);
			const opened = delayOpenNotifications ? (openFeature as any).sendPendingOpenNotifications() : sent;
			Object.assign(document, { isClosed: true });
			await closeFeature.getProvider(document)!.send(document);
			release();
			await opened;
			return Array.from(openFeature.openDocuments).length;
		} finally {
			openFeature.clear();
			closeFeature.clear();
		}
	}

	test('A document closed while a middleware delays didOpen is not recorded as open', async () => {
		assert.strictEqual(await openDocumentsAfterClose(false), 0);
	});

	test('A document closed while a middleware delays a pending didOpen is not recorded as open', async () => {
		assert.strictEqual(await openDocumentsAfterClose(true), 0);
	});
});
