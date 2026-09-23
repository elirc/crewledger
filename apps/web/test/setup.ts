import '@testing-library/jest-dom';
import { TextDecoder, TextEncoder } from 'node:util';

// jsdom leaves these out, and React Router needs them.
Object.assign(globalThis, { TextEncoder, TextDecoder });
window.scrollTo = () => {};
