# Build stage
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install
COPY . .
RUN bun run build

# Runtime stage
FROM oven/bun:1
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY package.json bun.lock tsconfig.json server.ts ./
COPY server ./server
COPY src ./src
COPY --from=build /app/dist ./dist
RUN bun install --production
EXPOSE 3000
CMD ["bun", "run", "start"]
