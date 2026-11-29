const fs = require('node:fs');
const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const { errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const orderRoutes = require('./routes/orders');
const productionRoutes = require('./routes/production');
const podRoutes = require('./routes/pod');
const ledgerRoutes = require('./routes/ledger');
const financialRoutes = require('./routes/financials');
const reliabilityRoutes = require('./routes/reliability');
const notificationRoutes = require('./routes/notifications');
const supportRoutes = require('./routes/support');

function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  fs.mkdirSync(env.uploadDir, { recursive: true });
  app.use('/uploads', express.static(env.uploadDir));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'subsetu-backend' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/production', productionRoutes);
  app.use('/api/pod', podRoutes);
  app.use('/api/ledger', ledgerRoutes);
  app.use('/api/financials', financialRoutes);
  app.use('/api/reliability', reliabilityRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/support', supportRoutes);

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
