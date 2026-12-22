FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir /data && chown node /data
COPY packages ./packages
COPY services ./services
COPY apps/web ./apps/web
USER node
CMD ["node", "services/signaling-server/server.js"]
