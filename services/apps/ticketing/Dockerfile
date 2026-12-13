FROM node:24-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npx prisma generate --config apps/ticketing/prisma.config.ts \
  && npx nest build ticketing \
  && npm prune --omit=dev

ENV NODE_ENV=production

# Run as the unprivileged user that ships with the Node image, not as root.
USER node

# Apply pending migrations as the schema owner (MIGRATION_DATABASE_URL, if
# set), then start the service with its own, less privileged DATABASE_URL.
# Prisma Migrate takes a lock, so several replicas starting at once apply
# each migration only once.
CMD ["sh", "-c", "DATABASE_URL=\"${MIGRATION_DATABASE_URL:-$DATABASE_URL}\" npx prisma migrate deploy --config apps/ticketing/prisma.config.ts && exec node dist/apps/ticketing/main.js"]
