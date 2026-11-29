const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

module.exports = {
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'subsetu-dev-secret-key-2026',
  dbPath: path.resolve(__dirname, '../..', process.env.DB_PATH || './data/subsetu.db'),
  uploadDir: path.resolve(__dirname, '../..', process.env.UPLOAD_DIR || './uploads'),
};
