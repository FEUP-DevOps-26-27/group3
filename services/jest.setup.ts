import { jest as jestGlobal } from '@jest/globals';

Object.assign(globalThis, { jest: jestGlobal });
