FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
COPY . .
RUN npm install
EXPOSE 3001
CMD ["npm", "run", "start"]
