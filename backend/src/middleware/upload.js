const fs = require('node:fs');
const path = require('node:path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const env = require('../config/env');

const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15 MB

function createUploader(subFolder, options = {}) {
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      const targetDir = path.join(env.uploadDir, subFolder);
      fs.mkdirSync(targetDir, { recursive: true });
      cb(null, targetDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `${uuidv4()}${ext}`);
    },
  });

  return multer({
    storage,
    limits: { fileSize: MAX_FILE_SIZE },
    ...(options.fileFilter ? { fileFilter: options.fileFilter } : {}),
  });
}

function pdfFileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();
  const validExt = ext === '.pdf';
  const validMime = mime === 'application/pdf' || mime === 'application/x-pdf';
  if (!validExt || !validMime) {
    const err = new Error('Only PDF files are allowed for blueprints');
    err.statusCode = 400;
    return cb(err);
  }
  cb(null, true);
}

function isPdfFileSignature(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(5);
    const bytesRead = fs.readSync(fd, buf, 0, 5, 0);
    return bytesRead === 5 && buf.toString('ascii') === '%PDF-';
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup errors
  }
}

const blueprintUpload = createUploader('blueprints', { fileFilter: pdfFileFilter });
const podUpload = createUploader('pod');

module.exports = {
  blueprintUpload,
  podUpload,
  isPdfFileSignature,
  safeUnlink,
  MAX_FILE_SIZE,
};
