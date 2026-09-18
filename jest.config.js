const src = {
  '^@crewledger/(.*)$': '<rootDir>/packages/$1/src',
};
const typescript = (tsconfig) => ({
  '^.+\\.tsx?$': [
    'ts-jest',
    { diagnostics: false, tsconfig: { isolatedModules: true, ...tsconfig } },
  ],
});
const node = {
  target: 'ES2023',
  module: 'CommonJS',
  esModuleInterop: true,
  experimentalDecorators: true,
  emitDecoratorMetadata: true,
};

/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: 'unit',
      testMatch: ['<rootDir>/packages/*/src/**/*.spec.ts', '<rootDir>/apps/*/src/**/*.spec.ts'],
      moduleNameMapper: src,
      transform: typescript(node),
    },
    {
      displayName: 'integration',
      testMatch: ['<rootDir>/apps/api/test/**/*.spec.ts'],
      moduleNameMapper: src,
      transform: typescript(node),
      globalSetup: '<rootDir>/packages/testing/global-setup.js',
      globalTeardown: '<rootDir>/packages/testing/global-teardown.js',
      setupFiles: ['<rootDir>/packages/testing/env.js'],
    },
    {
      displayName: 'web',
      testEnvironment: 'jsdom',
      testMatch: ['<rootDir>/apps/web/src/**/*.spec.tsx'],
      moduleNameMapper: { '\\.css$': '<rootDir>/apps/web/test/style-stub.js', ...src },
      transform: typescript({
        target: 'ES2023',
        module: 'CommonJS',
        jsx: 'react-jsx',
        esModuleInterop: true,
      }),
      setupFilesAfterEnv: ['<rootDir>/apps/web/test/setup.ts'],
    },
  ],
};
