const fs = require('node:fs');
const path = require('node:path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');

function createUploader(subFolder) {
  const targetDir = path.join(env.uploadDir, subFolder);
  fs.mkdirSync(targetDir, { recursive: true });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(targetDir, { recursive: true });
      cb(null, targetDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '');
      cb(null, `${uuidv4()}${ext}`);
    },
  });

  return multer({
    storage,
    limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB
  });
}

const blueprintUpload = createUploader('blueprints');
const podUpload = createUploader('pod');

module.exports = { blueprintUpload, podUpload };
