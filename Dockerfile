FROM node:24-slim
WORKDIR /app
COPY package*.json .npmrc ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY src ./src
COPY public ./public
ENV NODE_ENV=production DATABASE_PATH=/data/quiz.db
VOLUME /data
USER node
EXPOSE 3000
CMD ["node", "src/server.ts"]
