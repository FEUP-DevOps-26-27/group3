// Prints a token for a test user, signed by the local gateway.
//
//   npm run local:token -- promoter
//   npm run local:token -- client --ttl -60      (already expired)
//   npm run local:token -- client --untrusted    (key not in the JWKS)
//
// Personas: client, client2, promoter, promoter2, admin.

import { tokenFor, type Persona } from './lib.mts';

const PERSONAS = ['client', 'client2', 'promoter', 'promoter2', 'admin'];

const args = process.argv.slice(2);
const persona = (args.find((arg) => !arg.startsWith('--')) ??
  'client') as Persona;
if (!PERSONAS.includes(persona)) {
  console.error(
    `Unknown persona "${persona}". Use one of: ${PERSONAS.join(', ')}`,
  );
  process.exit(1);
}
const ttlIndex = args.indexOf('--ttl');
const ttl = ttlIndex >= 0 ? Number(args[ttlIndex + 1]) : undefined;

try {
  console.log(
    await tokenFor(persona, { ttl, untrusted: args.includes('--untrusted') }),
  );
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
