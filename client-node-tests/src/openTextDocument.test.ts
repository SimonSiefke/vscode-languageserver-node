/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import { BaseLanguageClient, MessageTransports, DidCloseTextDocumentNotification, DidOpenTextDocumentNotification } from 'vscode-languageclient/node';
import { DidOpenTextDocumentFeature } from 'vscode-languageclient/$test/common/textSynchronization';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Did Open Text Document Feature Tests', () => {

	// Other tests can leave documents open, so use a scheme that only this test has.
	const documentSelector = [{ scheme: 'did-open-test', language: 'plaintext' }];

	teardown(() => {
		sinon.restore();
	});

	/**
	 * Opens a document and calls `whileDelayed` before the middleware sends the open notification.
	 * Returns how many documents are recorded as open.
	 */
	async function countOpenDocuments(delayOpenNotifications: boolean, whileDelayed?: (document: any, close: () => Promise<void>) => Promise<void>): Promise<number> {
		let release!: () => void;
		const released = new Promise<void>(resolve => { release = resolve; });
		const client = new TestLanguageClient('foo', 'bar', {
			textSynchronization: { delayOpenNotifications },
			middleware: {
				didOpen: async (document, next) => {
					await released;
					await next(document);
				}
			}
		});
		sinon.stub(client, 'sendNotification').resolves();
		const openFeature = client.getFeature(DidOpenTextDocumentNotification.method) as DidOpenTextDocumentFeature;
		const closeFeature = client.getFeature(DidCloseTextDocumentNotification.method);
		openFeature.register({ id: '1', registerOptions: { documentSelector } });
		closeFeature.register({ id: '2', registerOptions: { documentSelector } });
		try {
			const document = {
				uri: vscode.Uri.parse('did-open-test:///test.txt'), languageId: 'plaintext', version: 1, isClosed: false, getText: () => ''
			} as any as vscode.TextDocument;
			const sent = openFeature.getProvider(document)!.send(document);
			const opened = delayOpenNotifications ? openFeature.sendPendingOpenNotifications() : sent;
			await whileDelayed?.(document, () => closeFeature.getProvider(document)!.send(document));
			release();
			await opened;
			return Array.from(openFeature.openDocuments).length;
		} finally {
			openFeature.clear();
			closeFeature.clear();
		}
	}

	for (const delayOpenNotifications of [false, true]) {
		const name = `while a middleware delays didOpen (delayOpenNotifications: ${delayOpenNotifications})`;

		test(`A document that stays open ${name} is recorded as open`, async () => {
			assert.strictEqual(await countOpenDocuments(delayOpenNotifications), 1);
		});

		test(`A document closed ${name} is not recorded as open`, async () => {
			assert.strictEqual(await countOpenDocuments(delayOpenNotifications, async (document, close) => {
				document.isClosed = true;
				await close();
			}), 0);
		});

		test(`A document whose language changes ${name} is not recorded as open`, async () => {
			// VS Code closes the document and opens it again with the new language.
			assert.strictEqual(await countOpenDocuments(delayOpenNotifications, async (document, close) => {
				await close();
				document.languageId = 'markdown';
			}), 0);
		});
	}
});
