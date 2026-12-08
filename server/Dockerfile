FROM node:20-alpine

# Prisma's query engine is a native binary that links against OpenSSL at
# runtime. node:20-alpine does not ship a usable libssl by default, so install
# it explicitly. libc6-compat covers glibc-style binaries on musl.
RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

# Install dependencies first so this layer is cached unless the manifests change.
COPY package*.json ./
RUN npm install

# Copy the Prisma schema and generate the Client for THIS image's platform
# (linux-musl). This must happen inside the build — the host generates a
# Windows-only engine, which is excluded via .dockerignore. Generating here is
# what produces the linux-musl query engine the VPS needs.
COPY prisma ./prisma
RUN npx prisma generate

# Copy the rest of the application source. node_modules (and the freshly
# generated Prisma Client inside it) is preserved because .dockerignore keeps
# the host's node_modules out of this COPY.
COPY . .

EXPOSE 3001

CMD ["npm", "run", "dev"]
