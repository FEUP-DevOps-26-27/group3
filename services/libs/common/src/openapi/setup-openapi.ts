import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import { BEARER_AUTH } from '../auth/access';

function titleOf(app: INestApplication): string {
  const name = app.get(ConfigService).getOrThrow<string>('SERVICE_NAME');
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} API`;
}

/** Builds the OpenAPI document from the app's controllers. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle(titleOf(app))
    .setVersion('0.1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          "The token from Group 4's Users service (RS256, audience dcn-event-platform), forwarded by the Gateway",
      },
      BEARER_AUTH,
    )
    .build();
  return SwaggerModule.createDocument(app, config, {
    // Operation ids are the method names, e.g. createReservation.
    operationIdFactory: (_controllerKey, methodKey) => methodKey,
  });
}

/**
 * Serves Swagger UI at /docs and the OpenAPI document at /openapi.json,
 * except in production.
 */
export function setupOpenApi(app: INestApplication): void {
  if (process.env.NODE_ENV === 'production') {
    return;
  }
  SwaggerModule.setup('docs', app, () => createOpenApiDocument(app), {
    jsonDocumentUrl: 'openapi.json',
  });
}
