import '@testing-library/jest-dom';
import { TextDecoder, TextEncoder } from 'node:util';

// jsdom leaves these out, and React Router needs them. It makes a Request for every
// navigation, also when there is no loader to read it.
class Request {
  readonly method = 'GET';
  readonly signal?: AbortSignal | null;
  constructor(
    readonly url: string,
    init: RequestInit,
  ) {
    this.signal = init.signal;
  }
}
Object.assign(globalThis, { TextEncoder, TextDecoder, Request });
window.scrollTo = () => {};

// jsdom knows the element, but cannot open it. Where the focus goes is up to the browser, so
// that part belongs in the end-to-end tests.
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  this.open = false;
};
