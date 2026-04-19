FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

# Create data dir for resume signals and set ownership before switching user
RUN mkdir -p /app/data

# Run as non-root — required by most security scanners and AWS ECS best practice
# node user (uid 1000) is built into node:alpine images
RUN chown -R node:node /app
USER node

EXPOSE 3001
CMD ["node", "dist/main"]
