FROM node:24-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npx nest build billing && npm prune --omit=dev

ENV NODE_ENV=production
CMD ["node", "dist/apps/billing/main.js"]
