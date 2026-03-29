const fs = require('fs');
const path = require('path');
const { buildPSBT } = require('./builder');

// ── CLI Entry Point ──
function runCLI() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error("Usage: node src/index.js <fixture.json> <output.json>");
    process.exit(1);
  }

  const fixturePath = args[0];
  const outputPath = args[1];

  const outDir = path.dirname(outputPath);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  let rawData;
  try {
    rawData = fs.readFileSync(fixturePath, 'utf8');
  } catch (err) {
    fs.writeFileSync(outputPath, JSON.stringify({
      ok: false, error: { code: "FILE_NOT_FOUND", message: err.message }
    }, null, 2));
    process.exit(1);
  }

  let data;
  try {
    data = JSON.parse(rawData);
  } catch (err) {
    fs.writeFileSync(outputPath, JSON.stringify({
      ok: false, error: { code: "INVALID_FIXTURE", message: "Invalid JSON: " + err.message }
    }, null, 2));
    process.exit(1);
  }

  try {
    const report = buildPSBT(data);
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  } catch (err) {
    const code = err.code || (err.message === "INSUFFICIENT_FUNDS" ? "INSUFFICIENT_FUNDS" : "BUILD_ERROR");
    const msg = err.message || "Unknown error";
    fs.writeFileSync(outputPath, JSON.stringify({
      ok: false, error: { code, message: msg }
    }, null, 2));
    process.exit(1);
  }
}

if (require.main === module) {
  runCLI();
}

module.exports = { buildPSBT };