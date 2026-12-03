# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS frontend-deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY md-portal-homepage/package.json md-portal-homepage/package.json
COPY agent-contro-plane/package.json agent-contro-plane/package.json
COPY md-data-hub/package.json md-data-hub/package.json
COPY personnel-web/package.json personnel-web/package.json

RUN npm ci

FROM frontend-deps AS frontend-build
COPY . .

RUN npm run build -w md-portal-homepage \
 && npm run build -w agent-control-plane-console \
 && npm run build -w md-data-hub-console \
 && npm run build -w md-personnel-web

FROM nginx:1.27-alpine AS frontends

ENV MD_GATEWAY_UPSTREAM=http://md-gateway:8080

COPY docker/frontends/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=frontend-build /app/md-portal-homepage/dist /usr/share/nginx/html
COPY --from=frontend-build /app/agent-contro-plane/dist /usr/share/nginx/html/agent
COPY --from=frontend-build /app/md-data-hub/dist /usr/share/nginx/html/data
COPY --from=frontend-build /app/personnel-web/dist /usr/share/nginx/html/personnel

EXPOSE 80
