function errorHandler(err, _req, res, _next) {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'File exceeds 15MB size limit' });
  }
  const status = err.statusCode || 500;
  const message = err.message || 'Internal server error';
  if (status >= 500) {
    console.error('[SubSetu API Error]', err);
  }
  res.status(status).json({ error: message });
}

module.exports = { errorHandler };
