import { loadEnv, type Env } from '@crewledger/config';

export const ENV = Symbol('ENV');
export type { Env };

export const envProvider = { provide: ENV, useFactory: () => loadEnv() };
