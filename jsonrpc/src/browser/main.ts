/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */

import RIL from './ril';

// Install the browser runtime abstract.
RIL.install();

import {
	AbstractMessageReader, DataCallback, AbstractMessageWriter, Message, Disposable, Emitter, NullLogger, ConnectionStrategy, ConnectionOptions,
	createMessageConnection as _createMessageConnection, MessageReader, MessageWriter, Logger, MessageConnection
} from '../common/api';

export * from '../common/api';

export class BrowserMessageReader extends AbstractMessageReader implements MessageReader {

	private _onData: Emitter<Message>;
	private _messageListener: (event: MessageEvent) => void;
	private _portListeners: Disposable;

	public constructor(port: MessagePort | Worker | DedicatedWorkerGlobalScope) {
		super();
		this._onData = new Emitter<Message>();
		this._messageListener = (event: MessageEvent) => {
			this._onData.fire(event.data);
		};
		const errorListener = (event: Event) => this.fireError(event);
		port.addEventListener('error', errorListener);
		port.onmessage = this._messageListener;
		this._portListeners = Disposable.create(() => {
			port.removeEventListener('error', errorListener);
			// A newer reader could already use the port.
			if (port.onmessage === this._messageListener) {
				port.onmessage = null;
			}
		});
	}

	public dispose(): void {
		super.dispose();
		this._portListeners.dispose();
	}

	public listen(callback: DataCallback): Disposable {
		return this._onData.event(callback);
	}
}

export class BrowserMessageWriter extends AbstractMessageWriter implements MessageWriter {

	private errorCount: number;
	private _portListeners: Disposable;

	public constructor(private port: MessagePort | Worker | DedicatedWorkerGlobalScope) {
		super();
		this.errorCount = 0;
		const errorListener = (event: Event) => this.fireError(event);
		port.addEventListener('error', errorListener);
		this._portListeners = Disposable.create(() => port.removeEventListener('error', errorListener));
	}

	public dispose(): void {
		super.dispose();
		this._portListeners.dispose();
	}

	public write(msg: Message): Promise<void> {
		try {
			this.port.postMessage(msg);
			return Promise.resolve();
		} catch (error) {
			this.handleError(error, msg);
			return Promise.reject(error);
		}
	}

	private handleError(error: any, msg: Message): void {
		this.errorCount++;
		this.fireError(error, msg, this.errorCount);
	}

	public end(): void {
	}
}

export function createMessageConnection(reader: MessageReader, writer: MessageWriter, logger?: Logger, options?: ConnectionStrategy | ConnectionOptions): MessageConnection {
	if (logger === undefined) {
		logger = NullLogger;
	}

	if (ConnectionStrategy.is(options)) {
		options = { connectionStrategy: options } as ConnectionOptions;
	}

	return _createMessageConnection(reader, writer, logger, options);
}