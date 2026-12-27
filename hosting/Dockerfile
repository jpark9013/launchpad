# Launchpad for the internet: the same program behind a passkey. See "On the internet" in the README.
FROM node:26.8.1-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx vite build --logLevel warn && npm prune --omit=dev --ignore-scripts

FROM node:26.8.1-trixie-slim
# bubblewrap is the sandbox for code a model wrote; chromium goes through live apps after a deploy.
RUN apt-get update -qq && apt-get install -yqq --no-install-recommends bubblewrap ca-certificates chromium curl git procps && rm -rf /var/lib/apt/lists/*
RUN useradd --uid 10001 --no-create-home --home-dir /data/home --shell /usr/sbin/nologin launchpad
WORKDIR /app
# Owned by root, so nothing Launchpad starts can change Launchpad.
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/desktop ./desktop
COPY --from=build /app/dist ./dist
COPY --from=build /app/templates ./templates
COPY --from=build /app/library ./library
COPY --from=build /app/skills ./skills
COPY hosting/start.sh /start.sh
ENV NODE_ENV=production HOME=/data/home LAUNCHPAD_DATA=/data/launchpad LAUNCHPAD_PARENT=/data/apps LAUNCHPAD_PORT=8080 LAUNCHPAD_IDLE_MINUTES=20
CMD ["sh", "/start.sh"]
