/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as sinon from 'sinon';

import { BaseLanguageClient, MessageTransports, DocumentDiagnosticRequest, NotebookDocumentSyncRegistrationType } from 'vscode-languageclient/node';

class TestLanguageClient extends BaseLanguageClient {
	protected createMessageTransports(): Promise<MessageTransports> {
		throw new Error('Method not implemented.');
	}
}

suite('Diagnostic Feature Notebook Tests', () => {

	// Other tests leave plain text documents open, so use a scheme that only the documents of this test have.
	const documentSelector = [{ scheme: 'test-notebook-pull', language: 'plaintext' }];
	let clock: sinon.SinonFakeTimers;

	setup(() => {
		clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});

	teardown(() => {
		clock.restore();
		sinon.restore();
	});

	test('A deleted cell is not pulled again in the background', async () => {
		const client = new TestLanguageClient('foo', 'bar', { documentSelector });
		const visible = { onOpen: () => new vscode.Disposable(() => {}), onClose: () => new vscode.Disposable(() => {}), isVisible: () => true };
		sinon.stub(client, 'visibleDocuments').get(() => visible);
		sinon.stub(client, 'isRunning').returns(true);
		const pulls: string[] = [];
		sinon.stub(client, 'sendRequest').callsFake((async (_type: any, params: any) => {
			pulls.push(params.textDocument.uri);
			return { kind: 'full', items: [] };
		}) as any);

		const cells: vscode.NotebookCell[] = [];
		const notebook: vscode.NotebookDocument = { uri: vscode.Uri.parse('test-notebook-pull:/test.ipynb'), getCells: () => cells.slice() } as any;
		const createCell = (name: string): vscode.NotebookCell => ({
			notebook,
			document: { uri: vscode.Uri.parse(`test-notebook-pull:/${name}`), languageId: 'plaintext', version: 1 }
		} as any);
		const kept = createCell('kept');
		const deleted = createCell('deleted');
		cells.push(kept, deleted);
		const pullsOf = (cell: vscode.NotebookCell) => pulls.filter(uri => uri === cell.document.uri.toString()).length;

		const notebookFeature = client.getFeature(NotebookDocumentSyncRegistrationType.method) as any;
		const feature = client.getFeature(DocumentDiagnosticRequest.method);
		feature.register({ id: '1', registerOptions: { documentSelector, interFileDependencies: true, workspaceDiagnostics: false } as any });
		const changeKeptCell = async () => {
			notebookFeature._onChangeNotificationSent.fire({ notebook, cells: { textContent: [{ document: kept.document }] } });
			await clock.tickAsync(2000);
		};
		try {
			notebookFeature._onOpenNotificationSent.fire(notebook);
			await clock.tickAsync(0);
			const opened = pullsOf(deleted);
			await clock.tickAsync(2000);
			await changeKeptCell();
			assert.ok(pullsOf(deleted) > opened, 'pulled after a change of the other cell');

			cells.splice(1, 1);
			notebookFeature._onChangeNotificationSent.fire({ notebook, cells: { structure: { array: { start: 1, deleteCount: 1 }, didOpen: [], didClose: [deleted] } } });
			const beforeDelete = pullsOf(deleted);
			const keptBefore = pullsOf(kept);
			await changeKeptCell();
			await changeKeptCell();
			assert.strictEqual(pullsOf(deleted), beforeDelete, 'after deleting the cell');
			assert.ok(pullsOf(kept) > keptBefore, 'the other cell is still pulled');
		} finally {
			feature.clear();
		}
	});
});
