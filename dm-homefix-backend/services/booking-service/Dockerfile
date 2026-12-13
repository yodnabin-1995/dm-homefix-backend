# syntax=docker/dockerfile:1
FROM node:20-alpine AS builder
WORKDIR /app

# Copy manifests first for better layer caching
COPY package*.json nest-cli.json tsconfig*.json ./
COPY libs ./libs
COPY services/booking-service ./services/booking-service

# Install ALL deps (devDeps needed for nest build + prisma generate)
RUN npm ci

# Generate Prisma client for this service into src/prisma/generated
# This is what prisma.service.ts imports from at runtime
RUN cd services/booking-service && npx prisma generate --schema=./prisma/schema.prisma

# Compile TypeScript
RUN npx nest build booking-service

# ── Runtime stage ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# OpenSSL required by Prisma query engine on Alpine
RUN apk add --no-cache openssl

COPY --from=builder /app/package*.json ./
RUN npm ci --omit=dev

# Copy compiled service and libs
COPY --from=builder /app/dist/services/booking-service/services/booking-service/src ./dist/services/booking-service/services/booking-service/src
COPY --from=builder /app/dist/services/booking-service/libs ./dist/services/booking-service/libs

# Copy Prisma query engines
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

# Copy the booking-service generated Prisma client so the relative import resolves
# prisma.service.ts imports from './generated' which at runtime resolves relative
# to the dist file location
COPY --from=builder /app/services/booking-service/src/prisma/generated ./dist/services/booking-service/services/booking-service/src/prisma/generated

COPY --from=builder /app/services/booking-service/prisma ./prisma

EXPOSE 3004
CMD ["node", "dist/services/booking-service/services/booking-service/src/main"]
