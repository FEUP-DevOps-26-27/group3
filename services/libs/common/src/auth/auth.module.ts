import { Global, Module } from '@nestjs/common';
import { AccessGuard, TOKEN_VERIFIER } from './access';
import { JwksTokenVerifier } from './jwks-token-verifier';

/** Token checks for `@Access()`. Import it once, in the service's root module. */
@Global()
@Module({
  providers: [
    { provide: TOKEN_VERIFIER, useClass: JwksTokenVerifier },
    AccessGuard,
  ],
  exports: [TOKEN_VERIFIER, AccessGuard],
})
export class AuthModule {}
