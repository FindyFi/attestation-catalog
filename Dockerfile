FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=2282
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY registry ./registry
COPY spec ./spec
COPY src ./src
COPY docs ./docs
COPY templates ./templates
# Fetches the registered files, so the image holds the catalogue as of its build.
RUN npm run build
# The signing key (CATALOG_SIGNING_KEY) is given when the container starts, never built in.
USER node
EXPOSE 2282
CMD ["npm", "start"]
