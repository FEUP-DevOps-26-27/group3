import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const serviceDir = resolve(dirname(process.argv[1]), '..');
process.chdir(serviceDir);

const force = process.argv.includes('--force');

function substitutePasswords(template: string): string {
  return template.replace(
    /^([A-Z_][A-Z0-9_]*)=change-me$/gm,
    (_match, name: string) => `${name}=${randomBytes(16).toString('hex')}`,
  );
}

function initializeRootEnv(): void {
  if (existsSync('.env') && !force) {
    console.log('kept    .env');
    return;
  }

  const template = readFileSync('.env.example', 'utf8');
  writeFileSync('.env', substitutePasswords(template), 'utf8');
  console.log('created .env');
}

function initializeServiceEnv(service: 'ticketing' | 'billing'): void {
  const target = resolve('apps', service, '.env');
  if (existsSync(target) && !force) {
    console.log(`kept    apps/${service}/.env`);
    return;
  }

  let content = readFileSync(resolve('apps', service, '.env.example'), 'utf8');

  const rootEnv = readFileSync('.env', 'utf8');
  const values = new Map<string, string>();

  for (const line of rootEnv.split(/\r?\n/)) {
    const separator = line.indexOf('=');
    if (separator > 0) {
      values.set(line.slice(0, separator), line.slice(separator + 1));
    }
  }

  content = content.replace(
    /\$\{([A-Z_][A-Z0-9_]*)\}/g,
    (_match, name: string) => {
      const value = values.get(name);
      if (value === undefined) {
        throw new Error(`Missing ${name} in .env`);
      }
      return value;
    },
  );

  writeFileSync(target, content, 'utf8');
  console.log(`created apps/${service}/.env`);
}

initializeRootEnv();
initializeServiceEnv('ticketing');
initializeServiceEnv('billing');
