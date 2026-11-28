# GTM Radar background worker (a persistent Node process — NOT serverless).
# The web app deploys separately (Vercel); both talk to the same Postgres.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY db ./db
COPY src ./src
COPY worker ./worker
# Runs migrations on start, then the scheduler tick + queue workers (see worker/index.ts).
CMD ["npx", "tsx", "worker/index.ts"]
