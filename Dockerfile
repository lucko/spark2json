FROM node:26-alpine AS build
WORKDIR /app

RUN npm install -g yarn@1

COPY package.json yarn.lock tsconfig.json ./
RUN yarn install --frozen-lockfile

COPY src/ ./src/
RUN yarn build && yarn install --frozen-lockfile --production --ignore-scripts --prefer-offline



FROM node:26-alpine

RUN addgroup -S app && adduser -S -G app app
USER app
WORKDIR /app

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist

ENV NODE_ENV=production
ENTRYPOINT ["node", "dist/cli/main.js"]
CMD ["serve"]
EXPOSE 3000/tcp
