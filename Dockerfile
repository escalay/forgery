FROM node:26-trixie-slim AS build
WORKDIR /service
RUN npm install -g pnpm@12.29.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY src src
COPY tsconfig.json .
RUN pnpm build && pnpm prune --prod --ignore-scripts
FROM node:26-trixie-slim
WORKDIR /service
COPY --from=build /service/dist dist
COPY --from=build /service/node_modules node_modules
COPY package.json .
ENV NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=4s CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","dist/server.js"]
