const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

module.exports = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'subsetu-dev-secret-key-2026',
  dbDriver: (process.env.DB_DRIVER || 'sqlite').toLowerCase(),
  databaseUrl: process.env.DATABASE_URL || '',
  supabaseCaCertPath: process.env.SUPABASE_CA_CERT_PATH || '',
  supabaseCaCert: process.env.SUPABASE_CA_CERT || '',
  dbPath: path.resolve(__dirname, '../..', process.env.DB_PATH || './data/subsetu.db'),
  get uploadDir() {
    return path.resolve(__dirname, '../..', process.env.UPLOAD_DIR || './uploads');
  },
};
