# The build context is this folder, so Compose can build it straight from the repository's URL.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
# The one dependency is pinned and has none of its own.
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-package-lock
COPY src ./src
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
CMD ["node", "src/main.ts"]
