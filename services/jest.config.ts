import type { Config } from 'jest';
import { pathsToModuleNameMapper } from 'ts-jest';
import ts from 'typescript';

// Path aliases (e.g. the ones added by `nest g library`) live in tsconfig.json,
// so they are read from there instead of being duplicated here.
const { config: tsconfig } = ts.readConfigFile(
  './tsconfig.json',
  ts.sys.readFile,
);
const paths = tsconfig?.compilerOptions?.paths ?? {};

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testRegex: '.*\\.spec\\.ts$',
  extensionsToTreatAsEsm: ['.ts'],
  transform: {
    '^.+\\.(t|j)s$': [
      'ts-jest',
      {
        useESM: true,
        tsconfig: {
          allowJs: true,
          module: 'ESNext',
          moduleResolution: 'NodeNext',
        },
      },
    ],
  },
  transformIgnorePatterns: [
    '/node_modules/(?!(@golevelup/nestjs-rabbitmq|@willsoto/nestjs-prometheus)/)',
  ],
  moduleNameMapper: {
    ...pathsToModuleNameMapper(paths, { prefix: '<rootDir>/' }),
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^@golevelup/nestjs-rabbitmq$': '<rootDir>/test/mocks/nestjs-rabbitmq.ts',
    '^@willsoto/nestjs-prometheus$':
      '<rootDir>/test/mocks/nestjs-prometheus.ts',
  },
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  collectCoverageFrom: [
    'src/**/*.(t|j)s',
    'libs/**/*.(t|j)s',
    'apps/**/*.(t|j)s',
    '!**/generated/**',
    '!**/main.ts',
    '!**/testing/**',
    '!apps/*/test/**',
    '!apps/*/prisma.config.ts',
  ],
  coverageDirectory: './coverage',
  // The course's CI gate: `npm run test:cov` fails below 50%.
  coverageThreshold: {
    global: { lines: 50, statements: 50, functions: 50, branches: 50 },
  },
  testEnvironment: 'node',
};

export default config;
