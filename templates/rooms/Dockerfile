FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
USER node
CMD ["node", "main.ts"]
