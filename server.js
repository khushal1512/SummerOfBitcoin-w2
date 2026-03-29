const express = require('express');
const cors = require('cors');
const { buildPSBT } = require('./src/index.js');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.post('/api/build', (req, res) => {
  try {
    const fixture = req.body;
    // We pass req.body and res to a modified buildPSBT that returns an object instead of writing file
    const result = buildPSBT(fixture);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: {
        code: err.code || "BUILD_ERROR",
        message: err.message || "Unknown error occurred"
      }
    });
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${PORT}`);
});
