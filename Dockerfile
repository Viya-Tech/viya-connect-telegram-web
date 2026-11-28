# Viya Connect's Telegram tab (this fork of Telegram Web K, branch viya), built and served by
# Atlas (see atlas.json) under /apps/telegram/. The server's Caddy routes that prefix here
# without stripping it.
#
# The build is the one Viya Connect's `pnpm telegram:build` (scripts/telegram.ts) makes:
# - `vite build` only (not this repo's `build`, which also runs vitest, tsc, the changelog and
#   the bundle check), with VITE_EMBED=1;
# - Viya Connect's variable names mapped to the fork's (TELEGRAM_API_ID -> VITE_API_ID,
#   TELEGRAM_API_HASH -> VITE_API_HASH, TELEGRAM_TEST_DC -> VITE_TEST_DC,
#   TELEGRAM_BOT_USERNAME -> VITE_EMBED_LINK_BOT), each only when set, so .env keeps the rest;
# - VITE_EMBED_BLENO_URL = VITE_BLENO_URL, else /apps/bleno/;
# - then the files of public/ that keepAsset.js keeps, LICENSE, and SOURCE.md naming the commit.
# The src/solid and src/opus-recorder submodules are not needed: the build uses src/vendor/solid
# and public/recorder.min.js.

FROM docker.io/library/node:24-bookworm-slim AS build
WORKDIR /app

# The pnpm version package.json pins in `packageManager`.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches
RUN npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")" \
 && pnpm install --frozen-lockfile

# No defaults: Atlas passes each build-scope variable as --build-arg. TELEGRAM_API_HASH is a
# secret (it ends up in the bundle, as in any Telegram web client); it only exists in this stage.
ARG TELEGRAM_API_ID
ARG TELEGRAM_API_HASH
ARG TELEGRAM_TEST_DC
ARG TELEGRAM_BOT_USERNAME
ARG VITE_BLENO_URL
ENV TELEGRAM_API_ID=$TELEGRAM_API_ID \
    TELEGRAM_API_HASH=$TELEGRAM_API_HASH \
    TELEGRAM_TEST_DC=$TELEGRAM_TEST_DC \
    TELEGRAM_BOT_USERNAME=$TELEGRAM_BOT_USERNAME \
    VITE_BLENO_URL=$VITE_BLENO_URL

COPY . .
RUN if [ -z "$TELEGRAM_API_ID" ] || [ -z "$TELEGRAM_API_HASH" ]; then \
      echo "Set TELEGRAM_API_ID, TELEGRAM_API_HASH (build args)." >&2; exit 1; \
    fi \
 && export VITE_EMBED=1 \
 && export VITE_EMBED_BLENO_URL="${VITE_BLENO_URL:-/apps/bleno/}" \
 && export VITE_API_ID="$TELEGRAM_API_ID" VITE_API_HASH="$TELEGRAM_API_HASH" \
 && if [ -n "$TELEGRAM_TEST_DC" ]; then export VITE_TEST_DC="$TELEGRAM_TEST_DC"; fi \
 && if [ -n "$TELEGRAM_BOT_USERNAME" ]; then export VITE_EMBED_LINK_BOT="$TELEGRAM_BOT_USERNAME"; fi \
 && pnpm exec vite build --outDir /out/apps/telegram --emptyOutDir \
 && node -e ' \
      const {cpSync, statSync, copyFileSync, writeFileSync, readFileSync, existsSync} = require("node:fs"); \
      const {join, relative, sep} = require("node:path"); \
      const out = "/out/apps/telegram"; \
      const keepAsset = require("/app/keepAsset.js"); \
      cpSync("/app/public", out, {recursive: true, filter: (source) => statSync(source).isDirectory() || keepAsset(relative("/app/public", source).split(sep).join("/"))}); \
      copyFileSync("/app/LICENSE", join(out, "LICENSE")); \
      const git = (file) => existsSync(join("/app/.git", file)) ? readFileSync(join("/app/.git", file), "utf8") : ""; \
      const head = git("HEAD").trim(); \
      const ref = head.startsWith("ref: ") ? head.slice(5) : ""; \
      const packed = git("packed-refs").split("\n").find((line) => ref && line.endsWith(" " + ref)); \
      const commit = (ref ? (git(ref).trim() || (packed ? packed.split(" ")[0] : "")) : head) || ""; \
      const tree = /^[0-9a-f]{40}$/.test(commit) ? commit : "viya"; \
      writeFileSync(join(out, "SOURCE.md"), `# Telegram Web K, Viya Connect build\n\nThis folder is a build of our modified fork of Telegram Web K, licensed under the GNU GPL v3 (see LICENSE). The changes (the embedded tab lock, bridge and Bleno mode) are in src/lib/embed/; see EMBED.md.\n\nSource: https://github.com/Viya-Tech/viya-connect-telegram-web/tree/${tree}\nUpstream: https://github.com/morethanwords/tweb\n`); \
      console.log("SOURCE.md: tree " + tree); \
    '


FROM docker.io/library/caddy:2-alpine
# The Caddyfile is written here rather than with a heredoc, which the VPS's Podman 4.9 cannot parse.
# Directives inside `route` run in the order written.
# - Only /apps/telegram/ is served; /apps/telegram (no slash) redirects to /apps/telegram/.
# - A missing asset (by extension, file absent) is a 404, never the app's page.
# - Pages (anything that is not an asset) get Cache-Control: no-cache, so a deploy shows at once.
# - Fallback: try_files {path} {path}/index.html /apps/telegram/index.html
RUN printf '%s\n' \
    '{' \
    '  admin off' \
    '  auto_https off' \
    '}' \
    ':8080 {' \
    '  root * /srv' \
    '  encode zstd gzip' \
    '  @missingAsset {' \
    '    path_regexp \.(js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|webp|ico|wasm|json|webmanifest|tgs|mp3|wav)$' \
    '    not file' \
    '  }' \
    '  @page not path_regexp \.(js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|webp|ico|wasm|json|webmanifest|tgs|mp3|wav)$' \
    '  @outside not path /apps/telegram /apps/telegram/*' \
    '  route {' \
    '    respond @outside 404' \
    '    redir /apps/telegram /apps/telegram/ 308' \
    '    respond @missingAsset 404' \
    '    header @page Cache-Control "no-cache"' \
    '    try_files {path} {path}/index.html /apps/telegram/index.html' \
    '    file_server' \
    '  }' \
    '}' \
    > /etc/caddy/Caddyfile \
 && caddy fmt --overwrite /etc/caddy/Caddyfile \
 && caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
COPY --from=build /out /srv
EXPOSE 8080
