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

	let client: lsclient.LanguageClient;
	let server: lsclient.ProtocolConnection;
	let toClient: PassThrough;
	let called: string[];

	setup(() => {
		called = [];
		client = new lsclient.LanguageClient('test-handlers', 'Test Handlers', async (): Promise<lsclient.StreamInfo> => {
			const toServer = new PassThrough();
			toClient = new PassThrough();
			server = lsclient.createProtocolConnection(toServer, toClient);
			server.onRequest(lsclient.InitializeRequest.type, () => ({ capabilities: {} }));
			server.onRequest(lsclient.ShutdownRequest.type, () => undefined);
			server.listen();
			return { reader: toClient, writer: toServer };
		}, {});
	});

	teardown(() => client.dispose());

	function registerNotificationAndRequest(name: string): vscode.Disposable[] {
		return [
			client.onNotification('test/notification', () => { called.push(`${name} notification`); }),
			client.onRequest('test/request', () => { called.push(`${name} request`); return null; })
		];
	}

	function register(name: string): vscode.Disposable[] {
		return [client.onProgress(progress, 'token', () => { called.push(`${name} progress`); }), ...registerNotificationAndRequest(name)];
	}

	function dispose(disposables: vscode.Disposable[]): void {
		disposables.forEach(disposable => disposable.dispose());
	}

	/** Closes the connection like a server crash and calls `onStarting` while the client restarts. */
	async function crash(onStarting?: () => void): Promise<void> {
		await new Promise<void>(resolve => {
			const listener = client.onDidChangeState(event => {
				if (event.newState === lsclient.State.Starting) {
					onStarting?.();
				} else if (event.newState === lsclient.State.Running) {
					listener.dispose();
					resolve();
				}
			});
			toClient.destroy();
		});
	}

	/** Returns which handlers are called for messages from the server. */
	async function callHandlers(): Promise<string[]> {
		called = [];
		await server.sendProgress(progress, 'token', 1);
		await server.sendNotification('test/notification');
		await server.sendRequest('test/request').catch(() => { called.push('request not handled'); });
		return called;
	}

	const second = ['second progress', 'second notification', 'second request'];

	test('Handlers disposed during a restart are not registered on the new connection', async () => {
		await client.start();
		const first = register('first');
		await crash(() => dispose(first));
		assert.deepStrictEqual(await callHandlers(), ['request not handled']);
	}).timeout(10000);

	test('Handlers registered before disposing the old ones during a restart are kept', async () => {
		await client.start();
		const first = register('first');
		await crash(() => {
			register('second');
			dispose(first);
		});
		assert.deepStrictEqual(await callHandlers(), second);
		await crash();
		assert.deepStrictEqual(await callHandlers(), second, 'after another restart');
	}).timeout(10000);

	test('Handlers registered before disposing the old ones before the start are kept', async () => {
		const first = register('first');
		register('second');
		dispose(first);
		await client.start();
		assert.deepStrictEqual(await callHandlers(), second);
	}).timeout(10000);

	test('Handlers registered before disposing the old ones while the client runs are kept', async () => {
		await client.start();
		const first = registerNotificationAndRequest('first');
		registerNotificationAndRequest('second');
		dispose(first);
		assert.deepStrictEqual(await callHandlers(), ['second notification', 'second request']);
	}).timeout(10000);

	test('Handlers registered when the client is running again replace the old ones', async () => {
		await client.start();
		const first = register('first');
		const listener = client.onDidChangeState(event => {
			if (event.newState === lsclient.State.Running) {
				register('second');
			}
		});
		await crash();
		listener.dispose();
		dispose(first);
		assert.deepStrictEqual(await callHandlers(), second);
	}).timeout(10000);

	test('A function registered again during a restart is kept when disposing the first registration', async () => {
		await client.start();
		const handler = () => { called.push('notification'); };
		const first = client.onNotification('test/notification', handler);
		await crash(() => {
			client.onNotification('test/notification', handler);
			first.dispose();
		});
		assert.deepStrictEqual(await callHandlers(), ['notification', 'request not handled']);
	}).timeout(10000);

	test('A progress handler is kept when registering its token again fails', async () => {
		await client.start();
		const first = register('first');
		assert.throws(() => client.onProgress(progress, 'token', () => { called.push('second progress'); }));
		await crash();
		assert.deepStrictEqual(await callHandlers(), ['first progress', 'first notification', 'first request']);
		dispose(first);
		assert.deepStrictEqual(await callHandlers(), ['request not handled']);
	}).timeout(10000);
});
