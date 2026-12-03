# ── Build stage: install deps, generate Prisma client, build the frontend ──
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY . .
RUN npx prisma generate && npm run build

# ── Runtime stage ──
# tsx and the prisma CLI live in devDependencies and are needed at runtime
# (npm start runs tsx; bootstrap runs `prisma migrate deploy`), so we reuse
# the build stage's node_modules instead of pruning.
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
COPY prisma ./prisma
COPY server ./server
EXPOSE 3000
# bootstrap.ts applies migrations, ensures the admin account exists,
# seeds two sample events on an empty database, then starts the API.
CMD ["npm", "start"]
