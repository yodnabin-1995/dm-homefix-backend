FROM node:20-alpine
WORKDIR /app
COPY server.js .
RUN mkdir -p /alerts
EXPOSE 5001
CMD ["node", "server.js"]
