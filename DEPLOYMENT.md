# Production Deployment Guide

## Option 1: Deploy with Nginx (Recommended for Production)

### Step 1: Build the React App

```bash
cd client
npm run build
```

This creates an optimized production build in `client/dist/`

### Step 2: Set Up Backend as a Service

Create a systemd service file `/etc/systemd/system/blueprint-api.service`:

```ini
[Unit]
Description=Blueprint Measurement API
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/var/www/blueprint-prototype/server
Environment=NODE_ENV=production
Environment=PORT=3001
EnvironmentFile=/var/www/blueprint-prototype/.env
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
```

Enable and start the service:
```bash
sudo systemctl enable blueprint-api
sudo systemctl start blueprint-api
sudo systemctl status blueprint-api
```

### Step 3: Configure Nginx

Copy the `nginx.conf` file to your Nginx sites directory:

```bash
sudo cp nginx.conf /etc/nginx/sites-available/takeoff.asccreative.com
sudo ln -s /etc/nginx/sites-available/takeoff.asccreative.com /etc/nginx/sites-enabled/
```

Update SSL certificate paths in the config, then:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

### Step 4: Upload Files to Server

```bash
# On your local machine
cd "e:\Web Development\ASC\Projects\Blueprint Prototype"
npm run build  # This builds the client

# Upload to server
scp -r client/dist/* user@takeoff.asccreative.com:/var/www/blueprint-prototype/client/dist/
scp -r server user@takeoff.asccreative.com:/var/www/blueprint-prototype/
scp .env user@takeoff.asccreative.com:/var/www/blueprint-prototype/
```

---

## Option 2: Run with PM2 (Process Manager)

### Install PM2

```bash
npm install -g pm2
```

### Create PM2 Ecosystem File

Create `ecosystem.config.js` in the project root:

```javascript
module.exports = {
  apps: [
    {
      name: 'blueprint-api',
      cwd: './server',
      script: 'server.js',
      env: {
        NODE_ENV: 'production',
        PORT: 3001
      },
      instances: 1,
      exec_mode: 'cluster',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G'
    }
  ]
};
```

### Start with PM2

```bash
# Start the API
pm2 start ecosystem.config.js

# Save PM2 configuration
pm2 save

# Set up PM2 to start on system boot
pm2 startup
```

### Serve Frontend with PM2 + HTTP Server

```bash
# Install http-server globally
npm install -g http-server

# Add to ecosystem.config.js
pm2 serve client/dist 80 --name blueprint-frontend --spa
```

---

## Option 3: Quick Deploy with Port Forwarding

If you want to quickly test on the server without building:

### 1. Allow External Access (Already Done)

The Vite config has been updated with `host: '0.0.0.0'`

### 2. Run on Custom Ports

```bash
# Run backend
cd server
PORT=3001 npm start &

# Run frontend
cd client
npm run dev
```

### 3. Configure Firewall

```bash
# Allow ports
sudo ufw allow 5173/tcp
sudo ufw allow 3001/tcp
```

### 4. Access via URL

- Direct access: `https://takeoff.asccreative.com:5173`
- You'll need to set up SSL separately or use a reverse proxy

---

## Option 4: Apache Configuration (Alternative to Nginx)

Create `/etc/apache2/sites-available/takeoff.asccreative.com.conf`:

```apache
<VirtualHost *:80>
    ServerName takeoff.asccreative.com
    Redirect permanent / https://takeoff.asccreative.com/
</VirtualHost>

<VirtualHost *:443>
    ServerName takeoff.asccreative.com
    
    SSLEngine on
    SSLCertificateFile /path/to/certificate.crt
    SSLCertificateKeyFile /path/to/private.key
    
    DocumentRoot /var/www/blueprint-prototype/client/dist
    
    <Directory /var/www/blueprint-prototype/client/dist>
        Options -Indexes +FollowSymLinks
        AllowOverride All
        Require all granted
        
        # SPA routing
        RewriteEngine On
        RewriteBase /
        RewriteRule ^index\.html$ - [L]
        RewriteCond %{REQUEST_FILENAME} !-f
        RewriteCond %{REQUEST_FILENAME} !-d
        RewriteRule . /index.html [L]
    </Directory>
    
    # Proxy API requests
    ProxyPreserveHost On
    ProxyPass /api http://localhost:3001/api
    ProxyPassReverse /api http://localhost:3001/api
</VirtualHost>
```

Enable modules and site:
```bash
sudo a2enmod ssl rewrite proxy proxy_http
sudo a2ensite takeoff.asccreative.com
sudo systemctl reload apache2
```

---

## Recommended Production Setup

### 1. Build and Deploy

```bash
# On your development machine
cd "e:\Web Development\ASC\Projects\Blueprint Prototype"

# Build the client
cd client
npm run build

# The built files are in client/dist/
```

### 2. Upload to Server

```bash
# Create directory on server
ssh user@takeoff.asccreative.com "mkdir -p /var/www/blueprint-prototype"

# Upload files
scp -r client/dist user@takeoff.asccreative.com:/var/www/blueprint-prototype/client/
scp -r server user@takeoff.asccreative.com:/var/www/blueprint-prototype/
scp .env user@takeoff.asccreative.com:/var/www/blueprint-prototype/
scp package.json user@takeoff.asccreative.com:/var/www/blueprint-prototype/
```

### 3. Install Dependencies on Server

```bash
ssh user@takeoff.asccreative.com
cd /var/www/blueprint-prototype/server
npm install --production
```

### 4. Set Up Process Manager

```bash
# Install PM2
npm install -g pm2

# Start backend
cd /var/www/blueprint-prototype/server
pm2 start server.js --name blueprint-api
pm2 save
pm2 startup
```

### 5. Configure Web Server

Use the nginx.conf provided and reload Nginx.

---

## Environment Variables on Server

Make sure your `.env` file on the server contains:

```
OPENAI_API_KEY=your_api_key_here
PORT=3001
NODE_ENV=production
```

---

## Troubleshooting

### Can't access on port 5173

**Issue:** Port 5173 is for development only
**Solution:** Build the app and serve through Nginx/Apache on port 80/443

### API calls failing

**Issue:** Backend not running or wrong proxy configuration
**Solution:** 
- Check backend is running: `pm2 status` or `systemctl status blueprint-api`
- Verify proxy configuration in Nginx/Apache

### Build fails

**Issue:** Missing dependencies
**Solution:** 
```bash
cd client
rm -rf node_modules
npm install
npm run build
```

### SSL/HTTPS issues

**Issue:** Mixed content or certificate errors
**Solution:** 
- Use Let's Encrypt for free SSL: `sudo certbot --nginx -d takeoff.asccreative.com`
- Update nginx.conf with certificate paths

---

## Quick Production Checklist

- [ ] Build React app: `cd client && npm run build`
- [ ] Upload built files to server
- [ ] Install server dependencies: `cd server && npm install --production`
- [ ] Set up `.env` file on server with OpenAI API key
- [ ] Start backend with PM2 or systemd
- [ ] Configure Nginx/Apache to serve built files
- [ ] Set up SSL certificate
- [ ] Test at https://takeoff.asccreative.com

---

## Performance Tips

1. **Enable Gzip** in Nginx (already in config)
2. **Set up CDN** for static assets
3. **Enable caching** for images and fonts
4. **Use HTTP/2** (already in nginx.conf)
5. **Optimize images** in PDFs before upload
6. **Monitor API usage** for OpenAI calls

---

## Security Recommendations

1. **Set up firewall** - only allow ports 80, 443, 22
2. **Use environment variables** - never commit `.env` to git
3. **Implement rate limiting** for API endpoints
4. **Regular updates** - keep dependencies updated
5. **Monitor logs** - check for suspicious activity
6. **Backup data** - if you add database later

---

Your site is ready for production deployment at https://takeoff.asccreative.com! 🚀
