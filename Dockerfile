FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache git
COPY package*.json .npmrc* ./
RUN npm install --omit=dev --no-audit --no-fund --loglevel=error
COPY . .
CMD ["node", "."]
