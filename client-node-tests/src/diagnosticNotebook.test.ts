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

	test('A deleted cell is only pulled in the background when it is opened again', async () => {
		const client = new TestLanguageClient('foo', 'bar', { documentSelector });
		const cells: vscode.NotebookCell[] = [];
		// Like in the client, a cell is only visible as long as it is in the notebook.
		const isVisible = (document: vscode.TextDocument | vscode.Uri): boolean => document instanceof vscode.Uri || cells.some(cell => cell.document === document);
		const visible = { onOpen: () => new vscode.Disposable(() => {}), onClose: () => new vscode.Disposable(() => {}), isVisible };
		sinon.stub(client, 'visibleDocuments').get(() => visible);
		sinon.stub(client, 'isRunning').returns(true);
		const pulls: string[] = [];
		sinon.stub(client, 'sendRequest').callsFake((async (_type: any, params: any) => {
			pulls.push(params.textDocument.uri);
			return { kind: 'full', items: [] };
		}) as any);

		const notebook: vscode.NotebookDocument = { uri: vscode.Uri.parse('test-notebook-pull:/test.ipynb'), getCells: () => cells.slice() } as any;
		const createCell = (name: string): vscode.NotebookCell => ({
			notebook,
			document: { uri: vscode.Uri.parse(`test-notebook-pull:/${name}`), languageId: 'plaintext', version: 1 }
		} as any);
		const kept = createCell('kept');
		const deleted = createCell('deleted');
		cells.push(kept, deleted);
		const uriOf = (cell: vscode.NotebookCell) => cell.document.uri.toString();

		const notebookFeature = client.getFeature(NotebookDocumentSyncRegistrationType.method) as any;
		const feature = client.getFeature(DocumentDiagnosticRequest.method);
		feature.register({ id: '1', registerOptions: { documentSelector, interFileDependencies: true, workspaceDiagnostics: false } as any });
		// Changes the kept cell and returns the cells that are pulled in the background after it.
		const changeKeptCell = async (): Promise<string[]> => {
			notebookFeature._onChangeNotificationSent.fire({ notebook, cells: { textContent: [{ document: kept.document }] } });
			// The change pulls all cells of the notebook right away. Only the later pulls are background pulls.
			await clock.tickAsync(0);
			pulls.length = 0;
			await clock.tickAsync(2000);
			return pulls.slice();
		};
		const openCell = () => {
			cells.push(deleted);
			notebookFeature._onChangeNotificationSent.fire({ notebook, cells: { structure: { array: { start: 1, deleteCount: 0 }, didOpen: [deleted], didClose: [] } } });
		};
		const deleteCell = () => {
			cells.pop();
			notebookFeature._onChangeNotificationSent.fire({ notebook, cells: { structure: { array: { start: 1, deleteCount: 1 }, didOpen: [], didClose: [deleted] } } });
		};
		try {
			notebookFeature._onOpenNotificationSent.fire(notebook);
			await clock.tickAsync(0);
			assert.deepStrictEqual(await changeKeptCell(), [uriOf(kept), uriOf(deleted)], 'before deleting the cell');

			deleteCell();
			assert.deepStrictEqual(await changeKeptCell(), [uriOf(kept)], 'after deleting the cell');

			openCell();
			deleteCell();
			assert.deepStrictEqual(await changeKeptCell(), [uriOf(kept)], 'after deleting the cell during its first pull');

			// Also happens when the language of a cell changes: it is closed and opened again.
			openCell();
			assert.deepStrictEqual(await changeKeptCell(), [uriOf(kept), uriOf(deleted)], 'after opening the cell again');
		} finally {
			feature.clear();
			// VS Code fires `languages.onDidChangeDiagnostics` after 50 ms. Run that timer, otherwise the event never fires again.
			await clock.tickAsync(50);
		}
	});
});
