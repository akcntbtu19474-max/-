// PM2 production configuration for No Limits Fitness Club WhatsApp Bot (Ubuntu VPS)
// CRITICAL: Always run a SINGLE fork instance (instances: 1, exec_mode: 'fork').
// Never enable cluster mode with Baileys, or multiple processes will fight over the same WhatsApp session!

module.exports = {
  apps: [
    {
      name: 'nolimits-whatsapp-bot',
      script: './dist-server/server.mjs',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_restarts: 15,
      min_uptime: '15s',
      restart_delay: 5000,
      exp_backoff_restart_delay: 2000,
      max_memory_restart: '512M',
      // Must exceed server.ts graceful shutdown timeout (5s) so WhatsApp closes cleanly and releases lock
      kill_timeout: 8000,
      listen_timeout: 15000,
      // Secrets, DATA_DIR, and WHATSAPP_AUTO_START are loaded from `.env` via `dotenv/config`
      // Do NOT place secrets inside this file.
      env_production: {
        NODE_ENV: 'production',
      },
      time: true,
      merge_logs: true,
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
    },
  ],
};
