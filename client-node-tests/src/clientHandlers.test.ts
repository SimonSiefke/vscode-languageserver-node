/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
'use strict';

import * as assert from 'assert';
import { PassThrough } from 'stream';
import * as vscode from 'vscode';

import * as lsclient from 'vscode-languageclient/node';

suite('Client Handler Tests', () => {

	const progress = new lsclient.ProgressType<number>();

	/**
	 * Registers handlers, lets the server crash and calls `onStarting` with them while the client restarts.
	 * Returns what the handlers received after the restart.
	 */
	async function restart(onStarting: (register: (name: string) => vscode.Disposable[], first: vscode.Disposable[]) => void): Promise<string[]> {
		let server!: lsclient.ProtocolConnection;
		let crash!: () => void;
		const startServer = async (): Promise<lsclient.StreamInfo> => {
			const toServer = new PassThrough();
			const toClient = new PassThrough();
			const connection = lsclient.createProtocolConnection(new lsclient.StreamMessageReader(toServer), new lsclient.StreamMessageWriter(toClient));
			connection.onRequest(lsclient.InitializeRequest.type, () => ({ capabilities: {} }));
			connection.onRequest(lsclient.ShutdownRequest.type, () => undefined);
			connection.onNotification(lsclient.ExitNotification.type, () => { toClient.end(); });
			connection.listen();
			server = connection;
			crash = () => {
				connection.dispose();
				toClient.destroy();
				toServer.destroy();
			};
			return { reader: toClient, writer: toServer };
		};
		let restarted = false;
		const client = new lsclient.LanguageClient('test-handlers', 'Test Handlers', startServer, {
			errorHandler: {
				error: () => ({ action: lsclient.ErrorAction.Continue }),
				closed: () => {
					const action = restarted ? lsclient.CloseAction.DoNotRestart : lsclient.CloseAction.Restart;
					restarted = true;
					return { action, handled: true };
				}
			}
		});
		const called: string[] = [];
		const register = (name: string): vscode.Disposable[] => [
			client.onProgress(progress, 'token', () => { called.push(`${name} progress`); }),
			client.onNotification('test/notification', () => { called.push(`${name} notification`); }),
			client.onRequest('test/request', () => { called.push(`${name} request`); return null; })
		];
		await client.start();
		try {
			const first = register('first');
			const running = new Promise<void>(resolve => {
				client.onDidChangeState(event => {
					if (event.newState === lsclient.State.Starting) {
						onStarting(register, first);
					} else if (event.newState === lsclient.State.Running) {
						resolve();
					}
				});
			});
			crash();
			await running;

			await server.sendProgress(progress, 'token', 1);
			await server.sendNotification('test/notification');
			await server.sendRequest('test/request').catch(() => { called.push('request not handled'); });
			return called;
		} finally {
			await client.dispose();
		}
	}

	const second = ['second progress', 'second notification', 'second request'];

	test('Handlers disposed during a restart are not registered on the new connection', async () => {
		const called = await restart((_register, first) => first.forEach(disposable => disposable.dispose()));
		assert.deepStrictEqual(called, ['request not handled']);
	}).timeout(10000);

	test('Handlers registered after disposing the old ones during a restart are kept', async () => {
		const called = await restart((register, first) => {
			first.forEach(disposable => disposable.dispose());
			register('second');
		});
		assert.deepStrictEqual(called, second);
	}).timeout(10000);

	test('Handlers registered before disposing the old ones during a restart are kept', async () => {
		const called = await restart((register, first) => {
			register('second');
			first.forEach(disposable => disposable.dispose());
		});
		assert.deepStrictEqual(called, second);
	}).timeout(10000);
});
